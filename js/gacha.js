// ===== ガチャ・引き継ぎ・評価による上限下限（第5段階）=====
//
// ガチャ券と引き継ぎ（ストック）登録は、周回をまたぐプレイヤーデータ側で
// 管理する。セーブ（kaitakuGame_save_v1）とは別キーなので、
// 「最初からやり直す」（resetAllGame。セーブだけ消す）でも残る。
//
// ガチャ券：開拓団の評価が GACHA_TICKET_REPUTATION_STEP ごとに1枚。
//   この周回で受け取り済みの枚数は state.gachaTicketMilestonesClaimed に
//   記録する（周回が変われば state ごと新しくなるので、また貯められる）。
// ガチャ：券1枚で未加入プールからランダムに1人加入する。
// 評価帯：加入時（ガチャ／自動補充）に能力合計を JOIN_ABILITY_BANDS の
//   帯へ寄せる。自動補充は下限固定、ガチャは評価で下限も上がる。
// 引き継ぎ：この周回で1人だけ登録できる（state.carryoverRegisteredId）。
//   登録した冒険者のスナップショットをプレイヤーデータに残し、
//   次周以降の名簿の未加入プールへ入れる。加入したときに
//   登録回数ぶんのボーナス（能力・レベル・スタミナ上限）が付く。
//   同じ人を周回ごとに重ねて登録すれば集中強化、別の人を登録すれば分散。
//   登録した周回そのものではボーナスは付かない（sourceRunId で判別）。

const KAITAKU_PLAYER_DATA_STORAGE_KEY = "kaitakuGame_playerData_v1";

// プレイヤーデータの実行中キャッシュ（読み込みは loadPlayerData）
let playerDataCache = null;

// 直近のガチャ結果・登録結果の表示文（画面の再描画で消えないよう保持）
let gachaResultText = "";

function createEmptyPlayerData() {
  return { version: 1, gachaTickets: 0, carryover: [] };
}

// プレイヤーデータの形を整える（壊れた値は初期値に寄せる）
function normalizePlayerData(saved) {
  const result = createEmptyPlayerData();
  if (!isPlainObject(saved)) return result;

  if (Number.isInteger(saved.gachaTickets) && saved.gachaTickets > 0) {
    result.gachaTickets = saved.gachaTickets;
  }

  if (Array.isArray(saved.carryover)) {
    saved.carryover.forEach(function (entry) {
      if (!isPlainObject(entry)) return;
      if (typeof entry.id !== "string" || entry.id === "") return;
      if (typeof entry.name !== "string" || entry.name === "") return;
      if (!isPlainObject(entry.snapshot)) return;
      if (!isPlainObject(entry.snapshot.preferences)) return;
      if (
        result.carryover.some(function (existing) {
          return existing.id === entry.id;
        })
      ) {
        return;
      }
      result.carryover.push({
        id: entry.id,
        name: entry.name,
        count:
          Number.isInteger(entry.count) && entry.count > 0 ? entry.count : 1,
        // 登録した周回のID（その周回ではプールへ入れない・ボーナスを付けない）
        sourceRunId:
          typeof entry.sourceRunId === "string" ? entry.sourceRunId : null,
        snapshot: entry.snapshot,
      });
    });
  }

  return result;
}

function loadPlayerData() {
  if (playerDataCache) return playerDataCache;

  let saved = null;
  try {
    const raw = localStorage.getItem(KAITAKU_PLAYER_DATA_STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch (error) {
    console.error("プレイヤーデータの読み込みに失敗しました", error);
    saved = null;
  }

  playerDataCache = normalizePlayerData(saved);
  return playerDataCache;
}

function savePlayerData() {
  const data = loadPlayerData();
  try {
    localStorage.setItem(
      KAITAKU_PLAYER_DATA_STORAGE_KEY,
      JSON.stringify(data),
    );
  } catch (error) {
    console.error("プレイヤーデータの保存に失敗しました", error);
  }
  return data;
}

function getGachaTickets() {
  return loadPlayerData().gachaTickets;
}

function getCarryoverEntries() {
  return loadPlayerData().carryover;
}

// ===== ガチャ券の入手 =====

// 評価の到達でガチャ券を渡す。updateStatus から呼ばれる想定で、
// 何度呼ばれても二重に渡さない（受け取り済み枚数を state に記録）。
// 戻り値：今回渡した枚数
function checkGachaTicketMilestones() {
  if (!state || typeof reputation !== "number") return 0;

  if (
    !Number.isInteger(state.gachaTicketMilestonesClaimed) ||
    state.gachaTicketMilestonesClaimed < 0
  ) {
    state.gachaTicketMilestonesClaimed = 0;
  }

  const earned = Math.floor(reputation / GACHA_TICKET_REPUTATION_STEP);
  const grant = earned - state.gachaTicketMilestonesClaimed;
  if (grant <= 0) return 0;

  state.gachaTicketMilestonesClaimed = earned;
  const data = loadPlayerData();
  data.gachaTickets += grant;
  savePlayerData();

  if (typeof addLog === "function") {
    addLog(
      day +
        "日目：開拓団の評価が" +
        earned * GACHA_TICKET_REPUTATION_STEP +
        "に達し、ガチャ券を" +
        grant +
        "枚受け取った（所持" +
        data.gachaTickets +
        "枚）。",
    );
  }
  if (typeof pushTelop === "function") {
    pushTelop("ガチャ券を" + grant + "枚受け取った");
  }

  return grant;
}

// ===== 評価による能力帯 =====

// 今の評価に対応する加入時の能力帯を返す
function getJoinAbilityBand(rep) {
  const value = typeof rep === "number" ? rep : reputation;
  let band = JOIN_ABILITY_BANDS[0];
  JOIN_ABILITY_BANDS.forEach(function (entry) {
    if (value >= entry.minReputation) band = entry;
  });
  return band;
}

function getAbilitySum(adventurer) {
  if (!adventurer || !isPlainObject(adventurer.abilities)) return 0;
  return abilityFields.reduce(function (sum, field) {
    const value = adventurer.abilities[field.key];
    return sum + (typeof value === "number" && Number.isFinite(value) ? value : 0);
  }, 0);
}

// 能力合計を [minSum, maxSum] の中へ寄せる。
// 得意・苦手の形を保つため、まず比例で縮小・拡大し、
// 丸めの誤差は一番高い／低い能力で1点ずつ調整する。
// 戻り値：調整前後の合計 { before, after }
function adjustAbilitiesToBand(adventurer, minSum, maxSum) {
  const before = getAbilitySum(adventurer);
  if (!adventurer || !isPlainObject(adventurer.abilities) || before <= 0) {
    return { before: before, after: before };
  }
  if (before >= minSum && before <= maxSum) {
    return { before: before, after: before };
  }

  const target = before < minSum ? minSum : maxSum;
  const keys = abilityFields.map(function (field) {
    return field.key;
  });

  keys.forEach(function (key) {
    const value = adventurer.abilities[key];
    const scaled = Math.round(
      ((typeof value === "number" && Number.isFinite(value) ? value : 0) *
        target) /
        before,
    );
    adventurer.abilities[key] = Math.min(
      ABILITY_MAX,
      Math.max(ABILITY_MIN, scaled),
    );
  });

  // 丸め誤差を1点ずつ詰める（上限・下限に当たった能力は避ける）
  let guard = 0;
  while (getAbilitySum(adventurer) !== target && guard < 1000) {
    guard++;
    const diff = target - getAbilitySum(adventurer);
    const candidates = keys.filter(function (key) {
      return diff > 0
        ? adventurer.abilities[key] < ABILITY_MAX
        : adventurer.abilities[key] > ABILITY_MIN;
    });
    if (candidates.length === 0) break;
    const key = candidates.reduce(function (best, candidate) {
      if (diff > 0) {
        // 増やすときは一番低い能力から（苦手を埋める方向）
        return adventurer.abilities[candidate] < adventurer.abilities[best]
          ? candidate
          : best;
      }
      // 減らすときは一番高い能力から（得意を削りすぎないよう1点ずつ）
      return adventurer.abilities[candidate] > adventurer.abilities[best]
        ? candidate
        : best;
    }, candidates[0]);
    adventurer.abilities[key] += diff > 0 ? 1 : -1;
  }

  return { before: before, after: getAbilitySum(adventurer) };
}

// ===== 引き継ぎボーナス =====

// 登録回数ぶんのボーナス内容を返す
function getCarryoverBonus(count) {
  const times = Number.isInteger(count) && count > 0 ? count : 0;
  return {
    count: times,
    ability: CARRYOVER_BONUS_ABILITY_PER_COUNT * times,
    level: CARRYOVER_BONUS_LEVEL_PER_COUNT * times,
    stamina: CARRYOVER_BONUS_STAMINA_PER_COUNT * times,
  };
}

function formatCarryoverBonusText(count) {
  const bonus = getCarryoverBonus(count);
  if (bonus.count === 0) return "ボーナスなし";
  return (
    "登録" +
    bonus.count +
    "回：全能力+" +
    bonus.ability +
    "、レベル+" +
    bonus.level +
    "、スタミナ上限+" +
    bonus.stamina
  );
}

// 加入した冒険者に、未適用の引き継ぎボーナスを付ける。
// 適用済み回数を冒険者本体に記録するので、リロードで二重に付かない。
// 戻り値：今回付けた回数分（0なら何もしていない）
function applyCarryoverBonusOnJoin(adventurer) {
  if (!adventurer) return 0;

  const pending =
    Number.isInteger(adventurer.carryoverBonusPendingCount) &&
    adventurer.carryoverBonusPendingCount > 0
      ? adventurer.carryoverBonusPendingCount
      : 0;
  const applied =
    Number.isInteger(adventurer.carryoverBonusAppliedCount) &&
    adventurer.carryoverBonusAppliedCount > 0
      ? adventurer.carryoverBonusAppliedCount
      : 0;
  const times = pending - applied;
  if (times <= 0) return 0;

  const bonus = getCarryoverBonus(times);

  if (!isPlainObject(adventurer.abilities)) adventurer.abilities = {};
  abilityFields.forEach(function (field) {
    const value = adventurer.abilities[field.key];
    const base =
      typeof value === "number" && Number.isFinite(value) ? value : ABILITY_MIN;
    adventurer.abilities[field.key] = Math.min(
      ABILITY_MAX,
      base + bonus.ability,
    );
  });

  // スタミナ上限（現在値が記録されていれば、伸びた分だけ増やす）
  if (typeof ensureExpeditionStamina === "function") {
    const before = ensureExpeditionStamina(adventurer);
    adventurer.expeditionStamina = Math.min(
      DISPATCH_STAMINA_MAX,
      before + bonus.stamina,
    );
    const progress =
      state && isPlainObject(state.adventurerProgress)
        ? state.adventurerProgress[adventurer.id]
        : null;
    if (progress && Number.isInteger(progress.currentStamina)) {
      progress.currentStamina = Math.min(
        adventurer.expeditionStamina,
        progress.currentStamina +
          (adventurer.expeditionStamina - before),
      );
    }
  }

  // レベル（経験値はそのまま。レベルアップ成長は別途付けない。
  // 能力・スタミナの上乗せがその代わり）
  if (typeof getLevelProgress === "function") {
    const progress = getLevelProgress(adventurer);
    if (progress) {
      progress.level += bonus.level;
      if (typeof syncLevelMirror === "function") {
        syncLevelMirror(adventurer, progress);
      }
    }
  } else {
    adventurer.level =
      (Number.isInteger(adventurer.level) ? adventurer.level : 1) +
      bonus.level;
  }

  adventurer.carryoverBonusAppliedCount = pending;
  return times;
}

// ===== 加入の共通処理 =====

// 未加入の冒険者を加入させる（ガチャ／自動補充の共通処理）。
// 評価帯へ能力合計を寄せてから、引き継ぎボーナスを上乗せする。
// 戻り値：{ adventurer, band, abilitySumBefore, abilitySumAfter,
//           carryoverBonusCount }
function joinAdventurer(adventurer, source) {
  if (!adventurer || isAdventurerJoined(adventurer)) return null;

  const band = getJoinAbilityBand(reputation);
  const minSum = source === "gacha" ? band.gachaMinSum : band.autoMinSum;
  const adjusted = adjustAbilitiesToBand(adventurer, minSum, band.maxSum);

  adventurer.joined = true;
  const carryoverBonusCount = applyCarryoverBonusOnJoin(adventurer);

  if (typeof ensureAdventurerState === "function" && state) {
    ensureAdventurerState(adventurer);
  }

  return {
    adventurer: adventurer,
    band: band,
    abilitySumBefore: adjusted.before,
    abilitySumAfter: getAbilitySum(adventurer),
    carryoverBonusCount: carryoverBonusCount,
  };
}

// 未加入プールの一覧
function getUnjoinedPool() {
  return (typeof adventurers !== "undefined" ? adventurers : []).filter(
    function (adventurer) {
      return !isAdventurerJoined(adventurer);
    },
  );
}

// ガチャを1回引く。券が無い・プールが空なら引かずに理由を返す。
// 戻り値：{ ok, reason, result }（result は joinAdventurer の戻り値）
function drawGacha() {
  const data = loadPlayerData();
  const pool = getUnjoinedPool();

  if (data.gachaTickets <= 0) {
    return { ok: false, reason: "ガチャ券がありません。", result: null };
  }
  if (pool.length === 0) {
    return {
      ok: false,
      reason: "未加入の冒険者がいません（プールが空です）。",
      result: null,
    };
  }

  const picked = pickRandom(pool);
  const result = joinAdventurer(picked, "gacha");
  if (!result) {
    return { ok: false, reason: "加入処理に失敗しました。", result: null };
  }

  data.gachaTickets--;
  savePlayerData();

  const bonusNote =
    result.carryoverBonusCount > 0
      ? "引き継ぎボーナス（" +
        formatCarryoverBonusText(result.carryoverBonusCount) +
        "）が付いた。"
      : "";
  gachaResultText =
    picked.name +
    "（" +
    picked.race +
    "）が開拓団に加入した。" +
    bonusNote +
    "ガチャ券の残りは" +
    data.gachaTickets +
    "枚。";

  if (typeof addLog === "function") {
    addLog(day + "日目：ガチャで" + gachaResultText);
  }
  if (typeof pushTelop === "function") {
    pushTelop(picked.name + "が開拓団に加入しました");
  }
  if (typeof saveGame === "function") saveGame();

  return { ok: true, reason: "", result: result };
}

// ===== 引き継ぎ登録 =====

// 冒険者を引き継ぎに登録する。この周回で登録できるのは1人だけ。
// 同じ人を別の周回で登録すると回数が積み上がる（集中強化）。
// 戻り値：{ ok, reason, entry }
function registerCarryover(adventurer) {
  if (!state || !adventurer) {
    return { ok: false, reason: "登録する冒険者がいません。", entry: null };
  }
  if (!isAdventurerJoined(adventurer)) {
    return {
      ok: false,
      reason: "加入済みの冒険者だけ登録できます。",
      entry: null,
    };
  }
  if (state.carryoverRegisteredId) {
    return {
      ok: false,
      reason: "この周回ではすでに引き継ぎ登録を済ませています。",
      entry: null,
    };
  }

  // 周回IDが無い旧セーブでは、ここで付けて保存側に残す
  // （登録した周回でボーナスが付かないよう判別するため）
  if (typeof state.runId !== "string" || state.runId === "") {
    state.runId = createRunId();
  }

  const carryoverId =
    typeof adventurer.carryoverId === "string" && adventurer.carryoverId !== ""
      ? adventurer.carryoverId
      : adventurer.id;
  adventurer.carryoverId = carryoverId;

  // スナップショット：今の姿（能力・レベル・スタミナ上限・好み・性格）を残す。
  // 加入状態とボーナス適用記録は次周用に初期化する
  const snapshot = cloneGameData(adventurer);
  snapshot.joined = false;
  snapshot.carryoverId = carryoverId;
  snapshot.carryoverBonusPendingCount = 0;
  snapshot.carryoverBonusAppliedCount = 0;
  if (typeof getLevelProgress === "function") {
    const progress = getLevelProgress(adventurer);
    if (progress) {
      snapshot.level = progress.level;
      snapshot.exp = progress.exp;
      snapshot.bossClearedPlaces = progress.bossClearedPlaces.slice();
    }
  }

  const data = loadPlayerData();
  let entry = data.carryover.find(function (existing) {
    return existing.id === carryoverId;
  });
  if (entry) {
    entry.count++;
    entry.name = adventurer.name;
    entry.sourceRunId = state.runId;
    entry.snapshot = snapshot;
  } else {
    entry = {
      id: carryoverId,
      name: adventurer.name,
      count: 1,
      sourceRunId: state.runId,
      snapshot: snapshot,
    };
    data.carryover.push(entry);
  }
  savePlayerData();

  state.carryoverRegisteredId = carryoverId;
  gachaResultText =
    adventurer.name +
    "を引き継ぎに登録した（" +
    formatCarryoverBonusText(entry.count) +
    "）。次周以降、加入したときにボーナスが付く。";

  if (typeof addLog === "function") {
    addLog(day + "日目：" + gachaResultText);
  }
  if (typeof saveGame === "function") saveGame();

  return { ok: true, reason: "", entry: entry };
}

// 周回のIDを作る（state.js の createNewState でも使う）
function createRunId() {
  return (
    "run-" +
    Date.now().toString(36) +
    "-" +
    Math.floor(Math.random() * 0xffffffff).toString(36)
  );
}

// ===== 次周の名簿への引き継ぎ注入 =====

// 引き継ぎ登録済みの冒険者を名簿へ入れる（state.js の
// applyRosterToGame から、名簿を用意した直後に呼ばれる）。
// - 登録した周回そのものでは入れない（sourceRunId が一致したら飛ばす）
// - 同じID・同じ名前の未加入が既にいれば、その枠をスナップショットで置き換える
// - 固定コアなど加入済みで既にいる人は、その場でボーナスを付ける
// - IDだけ衝突する別人がいれば、IDに接尾辞を付けて別人として入れる
// 戻り値：プールへ入れた／ボーナスを付けた冒険者の一覧
function injectCarryoverIntoRoster(roster) {
  const injected = [];
  if (!Array.isArray(roster)) return injected;

  getCarryoverEntries().forEach(function (entry) {
    if (
      entry.sourceRunId &&
      state &&
      typeof state.runId === "string" &&
      entry.sourceRunId === state.runId
    ) {
      return;
    }

    const already = roster.find(function (adventurer) {
      return adventurer.carryoverId === entry.id;
    });
    if (already) {
      // 注入済み。加入済みで未適用ボーナスが残っていれば付ける
      if (isAdventurerJoined(already)) {
        if (applyCarryoverBonusOnJoin(already) > 0) injected.push(already);
      }
      return;
    }

    const samePersonIndex = roster.findIndex(function (adventurer) {
      return adventurer.id === entry.id && adventurer.name === entry.name;
    });

    if (samePersonIndex >= 0 && isAdventurerJoined(roster[samePersonIndex])) {
      // 固定コアなど、最初から加入済みの人：その場でボーナス
      const target = roster[samePersonIndex];
      target.carryoverId = entry.id;
      target.carryoverBonusPendingCount = entry.count;
      if (!Number.isInteger(target.carryoverBonusAppliedCount)) {
        target.carryoverBonusAppliedCount = 0;
      }
      if (applyCarryoverBonusOnJoin(target) > 0) injected.push(target);
      return;
    }

    const clone = cloneGameData(entry.snapshot);
    clone.carryoverId = entry.id;
    clone.joined = false;
    clone.carryoverBonusPendingCount = entry.count;
    clone.carryoverBonusAppliedCount = 0;

    if (samePersonIndex >= 0) {
      // 同じID・同じ名前の未加入生成冒険者の枠を置き換える
      clone.id = roster[samePersonIndex].id;
      roster[samePersonIndex] = clone;
    } else {
      // IDが別人に使われていたら接尾辞で分ける
      if (
        roster.some(function (adventurer) {
          return adventurer.id === clone.id;
        })
      ) {
        let suffix = 2;
        while (
          roster.some(function (adventurer) {
            return adventurer.id === clone.id + "_stock" + suffix;
          })
        ) {
          suffix++;
        }
        clone.id = clone.id + "_stock" + suffix;
      }
      roster.push(clone);
    }
    injected.push(clone);
  });

  return injected;
}

// ===== ガチャタブの画面（開拓団の情報）=====

function buildShopGachaPanel(container) {
  const heading = document.createElement("h3");
  heading.textContent = "ガチャ・引き継ぎ";
  container.appendChild(heading);

  const band = getJoinAbilityBand(reputation);
  const pool = getUnjoinedPool();
  const tickets = getGachaTickets();

  const infoBox = document.createElement("div");
  infoBox.className = "info-box";
  infoBox.textContent =
    "ガチャ券：" +
    tickets +
    "枚（開拓団の評価" +
    GACHA_TICKET_REPUTATION_STEP +
    "ごとに1枚。券は周回をまたいで残る）\n" +
    "未加入の冒険者：" +
    pool.length +
    "人\n" +
    "今の評価（" +
    reputation +
    "）での加入時の能力合計の帯：ガチャ " +
    band.gachaMinSum +
    "〜" +
    band.maxSum +
    "／自動補充 " +
    band.autoMinSum +
    "〜" +
    band.maxSum +
    "（評価が上がると上限が解放され、ガチャは下限も上がる）";
  container.appendChild(infoBox);

  const drawButton = document.createElement("button");
  drawButton.type = "button";
  drawButton.textContent = "ガチャを引く（券1枚）";
  drawButton.disabled = tickets <= 0 || pool.length === 0;
  drawButton.addEventListener("click", function () {
    const drawn = drawGacha();
    if (!drawn.ok) {
      gachaResultText = drawn.reason;
    }
    renderShopInfo();
    if (typeof updateStatus === "function") updateStatus();
  });
  container.appendChild(drawButton);

  if (gachaResultText) {
    const resultBox = document.createElement("div");
    resultBox.className = "info-box";
    resultBox.textContent = gachaResultText;
    container.appendChild(resultBox);
  }

  // 引き継ぎ登録（この周回で1人だけ）
  const carryHeading = document.createElement("h4");
  carryHeading.textContent = "引き継ぎ登録";
  container.appendChild(carryHeading);

  const carryNote = document.createElement("p");
  carryNote.className = "action-note";
  carryNote.textContent =
    "この周回で1人だけ登録できる。次周以降、その冒険者が加入したときに" +
    "登録回数ぶんのボーナス（全能力+" +
    CARRYOVER_BONUS_ABILITY_PER_COUNT +
    "、レベル+" +
    CARRYOVER_BONUS_LEVEL_PER_COUNT +
    "、スタミナ上限+" +
    CARRYOVER_BONUS_STAMINA_PER_COUNT +
    "／回）が付く。" +
    "同じ人を周回ごとに登録すれば集中強化、別の人を登録すれば分散になる。" +
    "「最初からやり直す」でもガチャ券と登録は残る。";
  container.appendChild(carryNote);

  if (state && state.carryoverRegisteredId) {
    const doneBox = document.createElement("div");
    doneBox.className = "info-box";
    const registered = getCarryoverEntries().find(function (entry) {
      return entry.id === state.carryoverRegisteredId;
    });
    doneBox.textContent =
      "この周回の引き継ぎ登録は済んでいる" +
      (registered ? "（" + registered.name + "）" : "") +
      "。";
    container.appendChild(doneBox);
  } else {
    const joined = getJoinedAdventurers();
    const select = document.createElement("select");
    select.id = "carryoverRegisterSelect";
    joined.forEach(function (adventurer) {
      const option = document.createElement("option");
      option.value = adventurer.id;
      option.textContent =
        adventurer.name +
        "（" +
        adventurer.race +
        "、Lv" +
        (typeof getAdventurerLevel === "function"
          ? getAdventurerLevel(adventurer)
          : adventurer.level || 1) +
        "）";
      select.appendChild(option);
    });
    container.appendChild(select);

    const registerButton = document.createElement("button");
    registerButton.type = "button";
    registerButton.textContent = "引き継ぎに登録する";
    registerButton.disabled = joined.length === 0;
    registerButton.addEventListener("click", function () {
      const target = joined.find(function (adventurer) {
        return adventurer.id === select.value;
      });
      const registered = registerCarryover(target);
      if (!registered.ok) {
        gachaResultText = registered.reason;
      }
      renderShopInfo();
    });
    container.appendChild(registerButton);
  }

  // 登録済み一覧
  const listHeading = document.createElement("h4");
  listHeading.textContent = "引き継ぎ登録済み";
  container.appendChild(listHeading);

  const entries = getCarryoverEntries();
  const listBox = document.createElement("div");
  listBox.className = "info-box";
  listBox.textContent =
    entries.length > 0
      ? entries
          .map(function (entry) {
            return (
              entry.name +
              "：" +
              formatCarryoverBonusText(entry.count) +
              "（次周以降、加入時に付く）"
            );
          })
          .join("\n")
      : "まだ登録されていない。";
  container.appendChild(listBox);
}
