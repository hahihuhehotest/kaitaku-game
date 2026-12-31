// ===== このファイルについて =====
// 派遣調査システム（2026-12-23、旧・依頼システムの抜本置き換え）。
//
// 旧仕様（毎日5件提示・自動受注・依頼傾向）は廃止し、プレイヤーが
// その日の来店者に場所を指定して調査派遣を頼む形にした。
// 設定上、開拓本部が調査活動に金を出し、斡旋した酒場には
// 礼金（基礎報酬＋新規に進んだ調査度に応じた額）が出る。
// プレイヤーが冒険者に払うことはない。
//
// 流れ：
//   営業後（全員の対応終了後）に派遣フェイズが開く。
//   来店者ごとに派遣先（解放済み地域の発見済み場所）を選ぶか
//   「派遣しない」を選ぶ。不機嫌な冒険者と、スタミナが受諾ラインまで
//   回復していない冒険者は受けない。
//   判定（進行・イベント抽選）は派遣時に内部で確定して
//   state.pendingDispatchReports に保持し、そのターンの最後
//   （1日の結果。食事・支援・収支の清算のあと）に表示・反映する
//   （2026-12-31。旧は翌朝の報告ステップで、テンポが悪いため変更。
//     礼金・評判・調査度・獲得物・経験値／レベルアップはその時点で加算。
//     派遣確定後・結果画面の前に閉じた場合は報告待ちのまま保存され、
//     再開後のそのターンの最後に反映される。リロードしても結果は
//     変わらず、二重にも反映されない。
//     旧セーブで報告日を迎えた報告待ちが残っている場合だけ、
//     従来の朝の「派遣の報告」ステップで救済する）。
//   派遣した冒険者は到達した深さで1〜6ターン来店しない【仮置き】。
//   不在が明ければスタミナ未回復でも来店するが、受諾ライン
//   （志向2軸で決まる50〜100％【仮置き】）まで回復していない間は
//   派遣の依頼を断る。料理のスタミナ回復で届かせることもできる。
//
// 調査の進み方（2026-12-24に4エリア制、2026-12-29に消費方式を変更）：
//   場所は4つのエリア（A〜D）に分かれ、各エリアに調査度0〜25がある。
//   場所の調査度合計（0〜100）は4エリアの合計で、場所解放条件・
//   地域イベント条件・開拓度・礼金・評判マイルストーンは合計で判定する。
//   エリアを進むスタミナ消費は、調査済みポイントの再通過が1点あたり2、
//   未調査ポイントを新規に進めるのが1点あたり3、
//   未調査が全くない（調査度25で完了した）エリアの通過が10【仮置き】。
//   未完了エリアを最後まで通過する消費は「調査済み×2＋未調査×3」
//   （例：調査度15なら60、5なら70、0なら75、完了エリアは10）。
//   派遣者は撤退ラインまでの予算の範囲で進み、予算が足りなければ
//   エリアの途中で止まって、進んだ分だけ調査度が増える（整数ポイント）。
//   完了エリアの通過コスト10に予算が足りない場合は、そのエリアに
//   入れず手前で止まる（消費なし）。
//   例：A25・B25・C15・D5の場所は、予算150（10+10+C60＋D70）で1回で踏破できる。
//   撤退ラインは行動志向×判断志向で決まり（普通×普通30％、勇敢・直感は各-10％、慎重・熟考は各+10％で
//   10〜50％【仮置き】）、残りがそこまで減ったら撤退して帰還する。
//   スタミナ0で帰還すると休養が長引く（不在+1、最大6ターン）。
//   エリアの境目にはチェックポイント（固定イベント）があり、
//   境界に到達した派遣で判定し、失敗するとそこで帰還する。
//   突破したら次回以降は素通り。
//   道中イベントでスタミナ増減・調査度追加・地域限定の品の獲得がある。
//
// スタミナは能力「力」とは独立のパラメータ。
// 上限は adventurer.expeditionStamina（生成時にランクごとの範囲で決まる）、
// 現在値は adventurerProgress.currentStamina に保持する。
// 派遣で消費した分が残り、1ターンごとに回復する（不在中も回復）。
// 回復量は残量が多いほど増える【仮置き】ので、温存して戻る
// 冒険者は回転が速く、深く行く冒険者は回復が遅い。
// 来店して料理を食べると追加で回復する（お気に入りは多め。tavern.js）。
// 能力の会話・噂話で判明する（段階1：上限の帯 低／中／高、
// 段階2：現在値／上限の正確な数字）。未判明の間は派遣画面でも
// 現在値と到達見込みを出さない。
//
// レベル・経験値（2026-12-28 開拓指揮者リデザイン第1段階）：
//   主表示はレベル。経験値は派遣の新規調査度1％＝2点＋場所踏破
//   （ボス突破）初回100点【仮置き】で、報告の反映時に加算する。
//   次レベルまでの必要量は初回50、以降5％アップ切り上げ
//   （config の getLevelUpExpRequired）。レベルアップで得意分野に
//   寄せて能力が計+5点、スタミナ上限が+2伸びる【仮置き】
//   （冒険者本体の能力値・スタミナ上限に直接反映する）。
// ランクアップは当面内部で残す。獲得した調査度の加算式で判定する
// （今のランクで稼いだ新規調査度の累計が閾値を超えたら上がる。
//   余りは持ち越し。閾値は config の DISPATCH_RANK_UP_SURVEY【仮置き】）。
// 能力は1〜100（力・洞察・速さ・熟練。熟練の内部キーは experience）、
// スタミナ上限は生成時50〜80【仮置き。下限は2026-12-31に40から50へ引き上げ】・レベルアップで最大100。
//
// 保存するもの：
//   state.dispatchCheckpoints：突破済みチェックポイントのキー一覧
//     （"地方:場所番号:境目" の文字列）
//   state.lastDispatchByAdventurer：冒険者ごとの前回の派遣先
//     （「前回と同じ」を繰り返す導線用）
//   state.dispatchHistory：派遣の記録（新しい順、保持件数は上限あり）
//   state.pendingDispatchReports：報告待ちの派遣結果（そのターンの最後に反映・表示）
//   state.adventurerProgress[id]：rank（ランクアップ後のランク）、
//     totalSurvey（累計獲得調査度）、surveySinceRankUp（今のランクで
//     稼いだ調査度）、totalDispatches（派遣回数）、awayUntilDay
//     （この日までは派遣の都合で来店しない）、currentStamina
//     （スタミナの現在値。null は満タン）、level（レベル）、
//     exp（今のレベルで貯めた経験値）、bossClearedPlaces
//     （踏破ボーナスを受け取った場所のキー一覧。"地方:場所番号"）
//     ※ level / exp / bossClearedPlaces は state.js の正規化でも
//       未知項目としてそのまま引き継がれる（2026-12-28確認）。
//       それでも冒険者本体（adventurer.level 等）にも同じ値を
//       写して持つ：progress 側に記録が無い場合の復元元になるのと、
//       表示側が本体だけ見てもレベルを出せるようにするため

// ===== ランク・実績 =====

// 冒険者ランクの並び（強い順）
const ADVENTURER_RANKS = ["S", "A", "B", "C", "D", "E", "F", "G"];

// 旧名（pair-events.js 等が参照していた名前）の互換
const QUEST_RANKS = ADVENTURER_RANKS;

// 冒険者の実績を返す（なければ初期値で作る）
function getAdventurerProgress(adventurerId) {
  if (!state) return null;

  if (!isPlainObject(state.adventurerProgress)) {
    state.adventurerProgress = {};
  }

  if (!isPlainObject(state.adventurerProgress[adventurerId])) {
    state.adventurerProgress[adventurerId] = {
      rank: null,
      totalSurvey: 0,
      surveySinceRankUp: 0,
      totalDispatches: 0,
      awayUntilDay: 0,
      currentStamina: null,
      // レベル・経験値・ボス突破記録は null にしておく。
      // getLevelProgress が冒険者本体の写し（引き継ぎスナップショット等）
      // から復元できるようにするため（1 / 0 / [] で作ると写しが潰れる）
      level: null,
      exp: null,
      bossClearedPlaces: null,
    };
  }

  return state.adventurerProgress[adventurerId];
}

// 冒険者の今のランクを返す
// ランクアップで実績にランクが入っていればそちら、なければマスターデータの rank
function getAdventurerRank(adventurer) {
  if (!adventurer) return "G";

  if (state && isPlainObject(state.adventurerProgress)) {
    const progress = state.adventurerProgress[adventurer.id];
    if (
      progress &&
      typeof progress.rank === "string" &&
      ADVENTURER_RANKS.includes(progress.rank)
    ) {
      return progress.rank;
    }
  }

  return adventurer.rank;
}

// 次のランクへ上がるのに必要な、今のランクで稼ぐ調査度（最高ランクなら null）
function getRankUpSurveyNeeded(adventurer) {
  const rank = getAdventurerRank(adventurer);
  const needed = DISPATCH_RANK_UP_SURVEY[rank];
  return typeof needed === "number" ? needed : null;
}

// 獲得した調査度を実績に加算し、ランクアップを判定する
// 戻り値：上がったランクの一覧（例 ["E", "D"]。上がらなければ空）
function addSurveyToProgress(adventurer, gained) {
  const progress = getAdventurerProgress(adventurer.id);
  const rankUps = [];
  if (!progress || gained <= 0) return rankUps;

  progress.totalSurvey += gained;
  progress.surveySinceRankUp += gained;

  // 余りを持ち越して、複数段上がることもある
  let currentRank = getAdventurerRank(adventurer);
  while (true) {
    const needed = DISPATCH_RANK_UP_SURVEY[currentRank];
    if (typeof needed !== "number") break;
    if (progress.surveySinceRankUp < needed) break;

    const rankIndex = ADVENTURER_RANKS.indexOf(currentRank);
    if (rankIndex <= 0) break;

    progress.surveySinceRankUp -= needed;
    currentRank = ADVENTURER_RANKS[rankIndex - 1];
    progress.rank = currentRank;
    rankUps.push(currentRank);
  }

  return rankUps;
}

// ===== レベル・経験値 =====

// レベル関係の値を冒険者本体にも写す（保存の写し。冒頭コメント参照）
function syncLevelMirror(adventurer, progress) {
  if (!adventurer || !progress) return;
  adventurer.level = progress.level;
  adventurer.exp = progress.exp;
  adventurer.bossClearedPlaces = progress.bossClearedPlaces.slice();
}

// レベル・経験値の保存先を返す（遅延初期化）
// progress 側に値が無ければ冒険者本体の写しから、それも無ければ
// 初期値（Lv1・経験値0）から始める。戻り値：adventurerProgress[id]
function getLevelProgress(adventurer) {
  if (!adventurer) return null;
  const progress = getAdventurerProgress(adventurer.id);
  if (!progress) return null;

  if (!Number.isInteger(progress.level) || progress.level < 1) {
    progress.level =
      Number.isInteger(adventurer.level) && adventurer.level >= 1
        ? adventurer.level
        : 1;
  }
  if (!Number.isInteger(progress.exp) || progress.exp < 0) {
    progress.exp =
      Number.isInteger(adventurer.exp) && adventurer.exp >= 0
        ? adventurer.exp
        : 0;
  }
  if (!Array.isArray(progress.bossClearedPlaces)) {
    progress.bossClearedPlaces = Array.isArray(adventurer.bossClearedPlaces)
      ? adventurer.bossClearedPlaces.filter(function (key) {
          return typeof key === "string";
        })
      : [];
  }

  syncLevelMirror(adventurer, progress);
  return progress;
}

// 冒険者の今のレベルを返す（記録が無ければ1）
function getAdventurerLevel(adventurer) {
  if (!adventurer) return 1;
  if (state && isPlainObject(state.adventurerProgress)) {
    const progress = getLevelProgress(adventurer);
    if (progress) return progress.level;
  }
  return Number.isInteger(adventurer.level) && adventurer.level >= 1
    ? adventurer.level
    : 1;
}

// レベルアップ1回ぶんの成長を冒険者本体に反映する【仮置き】
// 得意分野（一番高い能力。同点はランダム）+3、
// それ以外の能力からランダムに1つ +2、スタミナ上限 +2。
// 能力・スタミナ上限とも100で頭打ち。スタミナ現在値も
// 上限の伸びた分だけ増やす（上がった分は回復した扱い）。
// 戻り値：{ abilityGains: { 能力キー: 伸びた量 }, staminaGain }
function applyLevelUpGrowth(adventurer, progress) {
  const abilityGains = {};
  if (!isPlainObject(adventurer.abilities)) adventurer.abilities = {};

  const keys = abilityFields.map(function (field) {
    return field.key;
  });
  const valueOf = function (key) {
    const value = adventurer.abilities[key];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  };
  const grow = function (key, amount) {
    const before = valueOf(key);
    const after = Math.min(ABILITY_MAX, before + amount);
    adventurer.abilities[key] = after;
    if (after > before) abilityGains[key] = after - before;
  };

  // 得意分野：上限に達していない能力の中で一番高いもの
  const growable = keys.filter(function (key) {
    return valueOf(key) < ABILITY_MAX;
  });
  if (growable.length > 0) {
    const forteValue = Math.max.apply(
      null,
      growable.map(function (key) {
        return valueOf(key);
      }),
    );
    const forte = pickRandom(
      growable.filter(function (key) {
        return valueOf(key) === forteValue;
      }),
    );
    grow(forte, LEVEL_UP_ABILITY_GAIN_FORTE);

    const others = growable.filter(function (key) {
      return key !== forte && valueOf(key) < ABILITY_MAX;
    });
    if (others.length > 0) {
      grow(pickRandom(others), LEVEL_UP_ABILITY_GAIN_OTHER);
    }
  }

  // スタミナ上限の成長
  const staminaBefore = ensureExpeditionStamina(adventurer);
  const staminaAfter = Math.min(
    DISPATCH_STAMINA_MAX,
    staminaBefore + LEVEL_UP_STAMINA_GAIN,
  );
  adventurer.expeditionStamina = staminaAfter;
  const staminaGain = staminaAfter - staminaBefore;
  if (
    staminaGain > 0 &&
    progress &&
    Number.isInteger(progress.currentStamina)
  ) {
    progress.currentStamina = Math.min(
      staminaAfter,
      progress.currentStamina + staminaGain,
    );
  }

  return { abilityGains: abilityGains, staminaGain: staminaGain };
}

// 経験値を加算し、レベルアップを判定する
// 余りは次のレベルへ持ち越す。複数段上がることもある。
// 戻り値：{ gained, levelUps: [{ level, abilityGains, staminaGain }],
//           level, exp, nextRequired }
function addExperience(adventurer, amount) {
  const progress = getLevelProgress(adventurer);
  const gained = Math.max(0, Math.floor(amount) || 0);
  const levelUps = [];
  if (!progress) {
    return {
      gained: 0,
      levelUps: levelUps,
      level: getAdventurerLevel(adventurer),
      exp: 0,
      nextRequired: getLevelUpExpRequired(getAdventurerLevel(adventurer)),
    };
  }

  progress.exp += gained;
  while (progress.exp >= getLevelUpExpRequired(progress.level)) {
    progress.exp -= getLevelUpExpRequired(progress.level);
    progress.level++;
    const growth = applyLevelUpGrowth(adventurer, progress);
    levelUps.push({
      level: progress.level,
      abilityGains: growth.abilityGains,
      staminaGain: growth.staminaGain,
    });
  }

  syncLevelMirror(adventurer, progress);
  return {
    gained: gained,
    levelUps: levelUps,
    level: progress.level,
    exp: progress.exp,
    nextRequired: getLevelUpExpRequired(progress.level),
  };
}

// レベルアップの成長内容を短い文にする
// 例：「力+3、速さ+2、スタミナ上限+2」
function formatLevelUpGrowthText(levelUp) {
  const parts = [];
  abilityFields.forEach(function (field) {
    const gain = levelUp.abilityGains[field.key];
    if (gain > 0) parts.push(field.label + "+" + gain);
  });
  if (levelUp.staminaGain > 0) {
    parts.push("スタミナ上限+" + levelUp.staminaGain);
  }
  return parts.join("、");
}

// ===== スタミナ =====

// ランクに応じたスタミナを1つ抽選する（下限50【仮置き】）
function rollExpeditionStamina(rank) {
  const range =
    DISPATCH_STAMINA_BY_RANK[rank] || DISPATCH_STAMINA_BY_RANK.G;
  const rolled =
    range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
  return Math.max(DISPATCH_STAMINA_MIN, rolled);
}

// 冒険者にスタミナが無ければ付与する（旧セーブ・固定コア用）
// 上限100を超える旧スケールの値は100に丸め、下限50【仮置き】未満の
// 旧セーブの値は50に引き上げる（2026-12-31 試遊所見：下限40だと
// 入ってすぐ帰るだけになるため）。引き上げ時は現在値も割合を保って
// 引き上げる（満タン＝記録なしはそのまま満タン）。
// （旧セーブの能力・スタミナの本格的な移行は state.js 側の担当）
function ensureExpeditionStamina(adventurer) {
  if (!adventurer) return 0;
  if (
    !Number.isInteger(adventurer.expeditionStamina) ||
    adventurer.expeditionStamina <= 0
  ) {
    adventurer.expeditionStamina = rollExpeditionStamina(adventurer.rank);
  }
  if (adventurer.expeditionStamina > DISPATCH_STAMINA_MAX) {
    adventurer.expeditionStamina = DISPATCH_STAMINA_MAX;
  }
  if (adventurer.expeditionStamina < DISPATCH_STAMINA_MIN) {
    const before = adventurer.expeditionStamina;
    adventurer.expeditionStamina = DISPATCH_STAMINA_MIN;
    const progress =
      state && isPlainObject(state.adventurerProgress)
        ? state.adventurerProgress[adventurer.id]
        : null;
    if (progress && Number.isInteger(progress.currentStamina)) {
      progress.currentStamina = Math.min(
        DISPATCH_STAMINA_MIN,
        Math.max(
          0,
          Math.round(
            (progress.currentStamina * DISPATCH_STAMINA_MIN) / before,
          ),
        ),
      );
    }
  }
  return adventurer.expeditionStamina;
}

// スタミナの判明段階の帯（低／中／高）を返す
function getExpeditionStaminaTier(value) {
  for (let i = 0; i < DISPATCH_STAMINA_TIERS.length; i++) {
    if (value <= DISPATCH_STAMINA_TIERS[i].max) {
      return DISPATCH_STAMINA_TIERS[i];
    }
  }
  return DISPATCH_STAMINA_TIERS[DISPATCH_STAMINA_TIERS.length - 1];
}

// スタミナの上限（生成時に決まる値）
function getMaxExpeditionStamina(adventurer) {
  return ensureExpeditionStamina(adventurer);
}

// スタミナの現在値（記録が無ければ満タン。0〜上限に収める）
function getCurrentExpeditionStamina(adventurer) {
  const max = getMaxExpeditionStamina(adventurer);
  const progress =
    state && isPlainObject(state.adventurerProgress)
      ? state.adventurerProgress[adventurer.id]
      : null;
  if (!progress || !Number.isInteger(progress.currentStamina)) {
    return max;
  }
  return Math.min(max, Math.max(0, progress.currentStamina));
}

// スタミナの現在値を記録する（0〜上限に収める）
function setCurrentExpeditionStamina(adventurer, value) {
  const max = getMaxExpeditionStamina(adventurer);
  const progress = getAdventurerProgress(adventurer.id);
  const clamped = Math.min(max, Math.max(0, Math.floor(value)));
  if (progress) progress.currentStamina = clamped;
  return clamped;
}

// スタミナを回復する。戻り値：実際に回復した量（上限で頭打ち）
function recoverExpeditionStamina(adventurer, amount) {
  const before = getCurrentExpeditionStamina(adventurer);
  const after = setCurrentExpeditionStamina(adventurer, before + amount);
  return after - before;
}

// 1ターンのスタミナ回復量【仮置き】
// 基礎＋割合分×（現在／上限）。残量が多いほど回復量も増える
// （残り80％で約20、20％で約10）。上限で頭打ちになるのは回復側の処理
function getExpeditionStaminaRecoveryPerTurn(adventurer) {
  const max = getMaxExpeditionStamina(adventurer);
  const current = getCurrentExpeditionStamina(adventurer);
  if (max <= 0) return DISPATCH_STAMINA_RECOVERY_BASE;
  return Math.round(
    DISPATCH_STAMINA_RECOVERY_BASE +
      DISPATCH_STAMINA_RECOVERY_RATE * (current / max),
  );
}

// 料理を食べたときのスタミナ回復量【仮置き】
// 固定値ではなくスタミナ上限への割合（通常10％、お気に入り20％）。
// 上限60で通常+6／お気に入り+12、上限100で+10／+20
function getDishStaminaRecovery(adventurer, isFavorite) {
  const max = getMaxExpeditionStamina(adventurer);
  const rate = isFavorite
    ? DISPATCH_STAMINA_RECOVERY_DISH_FAVORITE_RATE
    : DISPATCH_STAMINA_RECOVERY_DISH_RATE;
  return Math.round(max * rate);
}

// 1ターンぶんのスタミナ回復（日付が進むときに全員へ。不在中も回復する）
function recoverAllExpeditionStamina() {
  if (!Array.isArray(adventurers)) return;
  adventurers.forEach(function (adventurer) {
    recoverExpeditionStamina(
      adventurer,
      getExpeditionStaminaRecoveryPerTurn(adventurer),
    );
  });
}

// 撤退ラインの割合（行動志向×判断志向で決まる）【仮置き】
// 基準は普通×普通＝30％。勇敢・直感は各-10％、慎重・熟考は各+10％で、
// 勇敢×直感＝10％から慎重×熟考＝50％までの範囲になる。
// 志向が不明なデータは、その軸を普通扱いにする
function getDispatchRetreatRateFor(bravery, judgment) {
  const braveryOffset = DISPATCH_RETREAT_BRAVERY_OFFSET[bravery];
  const judgmentOffset = DISPATCH_RETREAT_JUDGMENT_OFFSET[judgment];
  const rate =
    DISPATCH_RETREAT_STAMINA_BASE_RATE +
    (typeof braveryOffset === "number" ? braveryOffset : 0) +
    (typeof judgmentOffset === "number" ? judgmentOffset : 0);
  // 浮動小数点の誤差を落として、10〜50％の範囲に収める
  return Math.min(0.5, Math.max(0.1, Math.round(rate * 100) / 100));
}

function getDispatchRetreatRate(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  return getDispatchRetreatRateFor(personality.bravery, personality.judgment);
}

// 撤退ラインのスタミナ値（残りがここまで減ったら撤退する）
function getDispatchRetreatStamina(adventurer) {
  return Math.ceil(
    getMaxExpeditionStamina(adventurer) *
      getDispatchRetreatRate(adventurer),
  );
}

// 志向が正確に判明しているか（段階3で確定）
// 撤退ラインの表示は、判明している軸だけを反映し、
// 未判明の軸は可能な範囲の幅として出す（真の値を漏らさない）
function isPersonalityAxisKnown(adventurer, axis) {
  const entry = knowledge[adventurer.id];
  return !!entry && (entry[axis] || 0) >= 3;
}

// 判明している志向だけからあり得る撤退ラインの範囲
// 両軸とも判明していれば min＝max、片方だけならその軸を固定した幅、
// 両方未判明なら10〜50％の全体の幅になる
function getDispatchRetreatRateRange(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  const braveryKnown = isPersonalityAxisKnown(adventurer, "bravery");
  const judgmentKnown = isPersonalityAxisKnown(adventurer, "judgment");
  const braveryValues = braveryKnown
    ? [personality.bravery]
    : Object.keys(DISPATCH_RETREAT_BRAVERY_OFFSET);
  const judgmentValues = judgmentKnown
    ? [personality.judgment]
    : Object.keys(DISPATCH_RETREAT_JUDGMENT_OFFSET);
  const rates = [];
  braveryValues.forEach(function (bravery) {
    judgmentValues.forEach(function (judgment) {
      rates.push(getDispatchRetreatRateFor(bravery, judgment));
    });
  });
  return {
    min: Math.min.apply(null, rates),
    max: Math.max.apply(null, rates),
    braveryKnown: braveryKnown,
    judgmentKnown: judgmentKnown
  };
}

// 受諾ラインの割合（行動志向×判断志向で決まる）【仮置き】
// 基準は普通×普通＝75％。慎重+15％・熟考+10％、勇敢-15％・直感-10％で、
// 勇敢×直感＝50％から慎重×熟考＝100％までの範囲になる。
// スタミナが上限のこの割合まで回復していない冒険者は派遣を断る
// （来店・会話・料理は通常どおり。料理回復で届かせることもできる）。
// 志向が不明なデータは、その軸を普通扱いにする
function getDispatchAcceptRateFor(bravery, judgment) {
  const braveryOffset = DISPATCH_ACCEPT_BRAVERY_OFFSET[bravery];
  const judgmentOffset = DISPATCH_ACCEPT_JUDGMENT_OFFSET[judgment];
  const rate =
    DISPATCH_ACCEPT_STAMINA_BASE_RATE +
    (typeof braveryOffset === "number" ? braveryOffset : 0) +
    (typeof judgmentOffset === "number" ? judgmentOffset : 0);
  // 浮動小数点の誤差を落として、50〜100％の範囲に収める
  return Math.min(1, Math.max(0.5, Math.round(rate * 100) / 100));
}

function getDispatchAcceptRate(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  return getDispatchAcceptRateFor(personality.bravery, personality.judgment);
}

// 受諾ラインのスタミナ値（現在値がここ以上なら派遣を受ける）
function getDispatchAcceptStamina(adventurer) {
  return Math.ceil(
    getMaxExpeditionStamina(adventurer) *
      getDispatchAcceptRate(adventurer),
  );
}

// 今この冒険者が派遣を受けられるか（スタミナが受諾ライン以上か）
function canAcceptDispatch(adventurer) {
  return (
    getCurrentExpeditionStamina(adventurer) >=
    getDispatchAcceptStamina(adventurer)
  );
}

// 判明している志向だけからあり得る受諾ラインの範囲
// （撤退ラインの範囲と同じ考え方で、未判明の軸は幅で出す）
function getDispatchAcceptRateRange(adventurer) {
  const personality =
    adventurer && adventurer.personality ? adventurer.personality : {};
  const braveryKnown = isPersonalityAxisKnown(adventurer, "bravery");
  const judgmentKnown = isPersonalityAxisKnown(adventurer, "judgment");
  const braveryValues = braveryKnown
    ? [personality.bravery]
    : Object.keys(DISPATCH_ACCEPT_BRAVERY_OFFSET);
  const judgmentValues = judgmentKnown
    ? [personality.judgment]
    : Object.keys(DISPATCH_ACCEPT_JUDGMENT_OFFSET);
  const rates = [];
  braveryValues.forEach(function (bravery) {
    judgmentValues.forEach(function (judgment) {
      rates.push(getDispatchAcceptRateFor(bravery, judgment));
    });
  });
  return {
    min: Math.min.apply(null, rates),
    max: Math.max.apply(null, rates),
    braveryKnown: braveryKnown,
    judgmentKnown: judgmentKnown
  };
}

// スタミナの判明段階（0：未判明／1：上限の帯／2：正確な数字）
function getExpeditionStaminaKnowledgeStage(adventurer) {
  const entry = knowledge[adventurer.id];
  return entry ? entry.expeditionStamina || 0 : 0;
}

// スタミナの表示（判明段階に応じて「？」／上限の帯名／現在値／上限）
function getExpeditionStaminaDisplay(adventurer) {
  const stage = getExpeditionStaminaKnowledgeStage(adventurer);
  if (stage === 0) return "？";

  const max = getMaxExpeditionStamina(adventurer);
  if (stage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
    return getCurrentExpeditionStamina(adventurer) + "／" + max;
  }
  return getExpeditionStaminaTier(max).label;
}

// 調査支援の配置による消費の倍率（support.js。配置が無ければ1）
// 軽減率は配置者1人5％・上限10％【仮置き】で、消費全体に掛かる
function getDispatchStaminaCostMultiplier() {
  const reduction =
    typeof getSupportStaminaCostReductionRate === "function"
      ? getSupportStaminaCostReductionRate()
      : 0;
  return 1 - Math.min(1, Math.max(0, reduction));
}

// その環境特性への対策を工房で製作済みか（開拓団全体に常時効く）
function hasEnvironmentCountermeasure(hazardKey) {
  return Boolean(
    hazardKey &&
      state &&
      isPlainObject(state.countermeasures) &&
      state.countermeasures[hazardKey] === true,
  );
}

// 場所の環境特性による消費倍率（2026-12-29）
// 特性があり対策が無ければ ENVIRONMENT_HAZARD_COST_MULTIPLIER【仮置き：1.5倍】、
// 特性が無い・対策済みなら1
function getPlaceHazardCostMultiplier(area, placeIndex) {
  const hazard =
    typeof getPlaceHazard === "function"
      ? getPlaceHazard(area, placeIndex)
      : null;
  if (!hazard || hasEnvironmentCountermeasure(hazard)) return 1;
  return ENVIRONMENT_HAZARD_COST_MULTIPLIER;
}

// エリア1つを最後まで通過するスタミナ消費（2026-12-29指定方式）
// 完了エリア（調査度25）は10【仮置き】。未完了エリアは
// 「調査済み×2＋未調査×3」（例：15→60、5→70、0→75）に
// 調査支援の軽減倍率と、環境特性の倍率（対策なしで1.5倍【仮置き】）を掛けたもの
function getDispatchAreaPassCost(areaSurvey, hazardMultiplier) {
  const surveyed = clampPlaceAreaValue(areaSurvey);
  const multiplier =
    getDispatchStaminaCostMultiplier() * (hazardMultiplier || 1);
  if (surveyed >= DISPATCH_SEGMENT_SIZE) {
    return DISPATCH_STAMINA_COST_COMPLETED_AREA * multiplier;
  }
  const baseCost =
    surveyed * DISPATCH_STAMINA_COST_SURVEYED_POINT +
    (DISPATCH_SEGMENT_SIZE - surveyed) *
      DISPATCH_STAMINA_COST_UNSURVEYED_POINT;
  return baseCost * multiplier;
}

// 予算（撤退ラインまでに使えるスタミナ）の範囲でエリアを進んだ結果
// 完了エリアは通過に10【仮置き】消費し、予算が足りなければ
// そのエリアに入れず手前で止まる（消費なし・depthInArea 0）。
// 未完了エリアは調査済み部分を1点あたり2で再通過し、残りで
// 未調査部分を1点あたり3で進める（どちらも調査支援の軽減倍率が掛かる）。
// 調査度は整数ポイントで増え、次の1点に足りない端数の予算は
// 消費せずに残す（スタミナは整数で保存されるため、軽減で生じた
// 小数部分は保存時に切り捨てられる）。
// 戻り値：{ gain（増えた調査度）, spent（消費したスタミナ）,
//           depthInArea（エリア内で到達した位置0〜25）, completed }
function getDispatchAreaProgress(areaSurvey, budget, hazardMultiplier) {
  const surveyed = clampPlaceAreaValue(areaSurvey);
  const usable = Math.max(0, budget || 0);
  const multiplier =
    getDispatchStaminaCostMultiplier() * (hazardMultiplier || 1);
  if (surveyed >= DISPATCH_SEGMENT_SIZE) {
    const passCost = DISPATCH_STAMINA_COST_COMPLETED_AREA * multiplier;
    if (usable < passCost) {
      // 通過コストに足りないのでエリアに入れず手前で止まる
      return {
        gain: 0,
        spent: 0,
        depthInArea: 0,
        completed: false,
      };
    }
    return {
      gain: 0,
      spent: passCost,
      depthInArea: DISPATCH_SEGMENT_SIZE,
      completed: true,
    };
  }

  const retraceCost =
    surveyed * DISPATCH_STAMINA_COST_SURVEYED_POINT * multiplier;
  if (usable < retraceCost) {
    // 調査済み部分の再通過の途中で予算が尽きた（調査度は増えない）
    return {
      gain: 0,
      spent: usable,
      depthInArea:
        usable /
        (DISPATCH_STAMINA_COST_SURVEYED_POINT * multiplier),
      completed: false,
    };
  }

  const perPoint =
    DISPATCH_STAMINA_COST_UNSURVEYED_POINT * multiplier;
  const gain = Math.min(
    DISPATCH_SEGMENT_SIZE - surveyed,
    Math.floor((usable - retraceCost) / perPoint + 1e-9),
  );
  return {
    gain: gain,
    spent: retraceCost + gain * perPoint,
    depthInArea: surveyed + gain,
    completed: surveyed + gain >= DISPATCH_SEGMENT_SIZE,
  };
}

// 残りスタミナでその場所の調査度合計がどこまで進むかの見込み
// チェックポイント判定と道中イベントは含めない、素の進行だけの計算。
// initialAreas は現在のエリア調査度 [A, B, C, D]
// （報告待ちの分を含む見込み値でもよい。合計の数字でも受け付ける）
// retreatStamina は撤退ラインで、使えるのは残りからそれを引いた分だけ
// hazardMultiplier は環境特性の倍率（対策なしで1.5倍【仮置き】。省略時は1）
// staminaPlus は料理のスタミナ＋（その派遣で使える分への加算。省略時は0）
function estimateDispatchReachSurvey(
  stamina,
  initialAreas,
  retreatStamina,
  hazardMultiplier,
  staminaPlus,
) {
  const areas = Array.isArray(initialAreas)
    ? normalizePlaceAreas(initialAreas, 0)
    : distributePlaceSurveyToAreas(initialAreas || 0);
  let budget =
    Math.max(0, stamina - (retreatStamina || 0)) +
    Math.max(0, staminaPlus || 0);

  for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
    const progress = getDispatchAreaProgress(
      areas[i],
      budget,
      hazardMultiplier,
    );
    areas[i] += progress.gain;
    budget -= progress.spent;
    if (!progress.completed) break;
  }

  return sumPlaceAreas(areas);
}

// ===== 機嫌・不在 =====

// その日の、その冒険者の機嫌を返す（"good"／"normal"／"bad"）
// 来店時の評価（todaysDrinkOrders に保存してある evaluateMenu の結果）から決める：
//   両方とも好物 → "good"（ご機嫌）
//   両方とも注文しなかった → "bad"（不機嫌。派遣を受けない）
//   それ以外 → "normal"
// 装飾品の moodSave：両方とも注文しなかった場合でも、確率で不機嫌にならず
// "normal" 扱いになる【仮置き】。抽選はその日1回だけ行い、結果を
// 来店時の記録（stored.moodSaved）に保存して使い回す
function getTodaysMood(adventurerIndex) {
  if (typeof todaysDrinkOrders === "undefined") return "normal";

  const stored = todaysDrinkOrders[adventurerIndex];
  if (!stored || !stored.evaluation) return "normal";

  const evaluation = stored.evaluation;

  if (evaluation.dishFavorite && evaluation.drinkFavorite) return "good";
  if (!evaluation.dishOrdered && !evaluation.drinkOrdered) {
    const saveChance =
      typeof getDecorationEffectValue === "function"
        ? getDecorationEffectValue("moodSave")
        : 0;

    if (saveChance > 0) {
      if (typeof stored.moodSaved !== "boolean") {
        stored.moodSaved = Math.random() < saveChance;
      }
      if (stored.moodSaved) return "normal";
    }

    return "bad";
  }
  return "normal";
}

// 機嫌の表示名
function getMoodLabel(mood) {
  if (mood === "good") return "ご機嫌";
  if (mood === "bad") return "不機嫌";
  return "普通";
}

// 冒険者が今日は来店しない状態か（派遣の都合で不在）
// 実績の記録は作らない（読むだけ）
function isAdventurerAway(adventurerId) {
  if (!state || !isPlainObject(state.adventurerProgress)) return false;

  const progress = state.adventurerProgress[adventurerId];
  return !!(
    progress &&
    typeof progress.awayUntilDay === "number" &&
    progress.awayUntilDay >= day
  );
}

// 派遣後の不在期間（ターン）。到達した深さ（0〜100）で決まる【仮置き】
// 0〜19％で1ターン、以後20％ごとに+1、踏破（100％）で6ターン。
// スタミナ0帰還は+1ターンするが、最大6ターンの範囲に収める
function getDispatchAbsenceTurns(reachedDepth, exhausted) {
  const depth = Math.min(100, Math.max(0, reachedDepth || 0));
  let turns =
    DISPATCH_ABSENCE_MIN_TURNS +
    Math.floor(depth / DISPATCH_ABSENCE_DEPTH_PER_TURN);
  if (exhausted) turns += DISPATCH_EXHAUSTED_EXTRA_ABSENCE_TURNS;
  return Math.min(DISPATCH_ABSENCE_MAX_TURNS, turns);
}

// ===== 派遣先とチェックポイント =====

// 報告待ちの派遣結果の一覧（そのターンの最後の報告で反映・表示する）
function getPendingDispatchReports() {
  if (!state || !Array.isArray(state.pendingDispatchReports)) return [];
  return state.pendingDispatchReports;
}

// 報告待ちの分まで含めた、その場所のエリア調査度の見込み値
// （同じ夜に複数人を同じ場所へ派遣しても、進行が二重にならないように）
function getProjectedPlaceAreas(area, placeIndex) {
  const progress = getRegionProgress(area);
  const areas = normalizePlaceAreas(
    progress.placeAreas[placeIndex],
    progress.places[placeIndex],
  );

  getPendingDispatchReports().forEach(function (report) {
    if (report.area !== area || report.placeIndex !== placeIndex) return;

    if (Array.isArray(report.finalAreas)) {
      // 報告待ちで確定しているエリア調査度まで進んだものとして扱う
      for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
        areas[i] = Math.max(
          areas[i],
          clampPlaceAreaValue(report.finalAreas[i]),
        );
      }
    } else if (report.gained > 0) {
      // エリア内訳の無い旧形式の報告待ちは、反映時と同じく
      // Aから順に空きへ配分した見込みにする
      let remaining = report.gained;
      for (let i = 0; i < DISPATCH_AREA_COUNT && remaining > 0; i++) {
        const gain = Math.min(DISPATCH_SEGMENT_SIZE - areas[i], remaining);
        areas[i] += gain;
        remaining -= gain;
      }
    }
  });

  return areas;
}

// 報告待ちの分まで含めた、その場所の調査度合計の見込み値
function getProjectedPlaceSurvey(area, placeIndex) {
  return sumPlaceAreas(getProjectedPlaceAreas(area, placeIndex));
}

// 報告待ちで突破が確定しているチェックポイントか
function isCheckpointPendingCleared(area, placeIndex, boundary) {
  return getPendingDispatchReports().some(function (report) {
    return (
      report.area === area &&
      report.placeIndex === placeIndex &&
      Array.isArray(report.clearedCheckpoints) &&
      report.clearedCheckpoints.some(function (cp) {
        return cp.boundary === boundary;
      })
    );
  });
}

// 派遣できる場所の一覧（解放済み地域の、発見済み場所）
// survey / areas は現在の調査度合計とエリア別、
// projectedSurvey / projectedAreas は報告待ち分を含む見込み値
// 戻り値：[{ area, placeIndex, placeName, survey, areas,
//             projectedSurvey, projectedAreas, checkpoints }]
function getDispatchDestinations() {
  const destinations = [];

  getUnlockedAreas().forEach(function (area) {
    getUnlockedPlaceIndexes(area).forEach(function (placeIndex) {
      const progress = getRegionProgress(area);
      const projectedAreas = getProjectedPlaceAreas(area, placeIndex);
      destinations.push({
        area: area,
        placeIndex: placeIndex,
        placeName: getRegionPlaceName(area, placeIndex),
        hazard:
          typeof getPlaceHazard === "function"
            ? getPlaceHazard(area, placeIndex)
            : null,
        hazardLabel:
          typeof getPlaceHazardLabel === "function"
            ? getPlaceHazardLabel(area, placeIndex)
            : "",
        hazardCountered: hasEnvironmentCountermeasure(
          typeof getPlaceHazard === "function"
            ? getPlaceHazard(area, placeIndex)
            : null,
        ),
        hazardMultiplier: getPlaceHazardCostMultiplier(area, placeIndex),
        survey: progress.places[placeIndex] || 0,
        areas: normalizePlaceAreas(
          progress.placeAreas[placeIndex],
          progress.places[placeIndex],
        ),
        projectedSurvey: sumPlaceAreas(projectedAreas),
        projectedAreas: projectedAreas,
        checkpoints: getPlaceCheckpoints(area, placeIndex),
      });
    });
  });

  return destinations;
}

// 文字列から決定的なハッシュ値を作る（チェックポイント配置用）
function dispatchHash(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash;
}

// その場所のチェックポイント一覧を返す（場所ごとに1〜2個、決定的に決まる）
// 戻り値：[{ boundary, kind, label, ability, difficulty, cleared }]
function getPlaceCheckpoints(area, placeIndex) {
  const hash = dispatchHash(area + ":" + placeIndex);
  const boundaries = [25, 50, 75];

  // 個数は1〜2個。位置はハッシュで選ぶ（2個のときは重ならない2か所）
  const count = 1 + (hash % 2);
  const firstIndex = Math.floor(hash / 2) % boundaries.length;
  const chosen = [boundaries[firstIndex]];
  if (count === 2) {
    const secondIndex =
      (firstIndex + 1 + (Math.floor(hash / 6) % (boundaries.length - 1))) %
      boundaries.length;
    chosen.push(boundaries[secondIndex]);
  }
  chosen.sort(function (a, b) {
    return a - b;
  });

  return chosen.map(function (boundary, index) {
    const type =
      DISPATCH_CHECKPOINT_TYPES[
        Math.floor(hash / (18 + index * 7)) % DISPATCH_CHECKPOINT_TYPES.length
      ];
    const difficulty =
      (DISPATCH_CHECKPOINT_DIFFICULTY_BY_BOUNDARY[boundary] || 60) +
      Math.min(
        DISPATCH_CHECKPOINT_DIFFICULTY_PLACE_BONUS_MAX,
        (Math.floor(hash / (54 + index * 13)) % 3) *
          DISPATCH_CHECKPOINT_DIFFICULTY_PLACE_BONUS_STEP,
      );
    return {
      boundary: boundary,
      kind: type.kind,
      label: type.label,
      ability: type.ability,
      experienceBonus: !!type.experienceBonus,
      difficulty: difficulty,
      cleared: isCheckpointCleared(area, placeIndex, boundary),
    };
  });
}

// チェックポイントの保存キー
function checkpointKey(area, placeIndex, boundary) {
  return area + ":" + placeIndex + ":" + boundary;
}

// そのチェックポイントを突破済みか
function isCheckpointCleared(area, placeIndex, boundary) {
  if (
    state &&
    Array.isArray(state.dispatchCheckpoints) &&
    state.dispatchCheckpoints.includes(
      checkpointKey(area, placeIndex, boundary),
    )
  ) {
    return true;
  }
  // 報告待ちの派遣で突破が確定している分も、突破済みとして扱う
  // （同じ夜の次の派遣や、報告前の表示で二重に判定しないため）
  return isCheckpointPendingCleared(area, placeIndex, boundary);
}

// チェックポイントを突破済みとして記録する
function markCheckpointCleared(area, placeIndex, boundary) {
  if (!Array.isArray(state.dispatchCheckpoints)) {
    state.dispatchCheckpoints = [];
  }
  const key = checkpointKey(area, placeIndex, boundary);
  if (!state.dispatchCheckpoints.includes(key)) {
    state.dispatchCheckpoints.push(key);
  }
}

// チェックポイント判定。戻り値：{ success, score, difficulty, abilityLabel }
function rollCheckpoint(adventurer, checkpoint) {
  const abilityValue =
    adventurer.abilities && typeof adventurer.abilities[checkpoint.ability] === "number"
      ? adventurer.abilities[checkpoint.ability]
      : 0;
  // 装飾品の abilityBoost は旧スケール値（+1／+2）なので換算倍率を掛ける
  const decorationBoost =
    (typeof getDecorationAbilityBoost === "function"
      ? getDecorationAbilityBoost(checkpoint.ability)
      : 0) * DECORATION_ABILITY_BOOST_SCALE;
  const experienceValue =
    adventurer.abilities &&
    typeof adventurer.abilities.experience === "number"
      ? adventurer.abilities.experience
      : 0;
  const experienceBonus = checkpoint.experienceBonus
    ? Math.floor(experienceValue / DISPATCH_CHECKPOINT_EXPERIENCE_DIVISOR)
    : 0;
  const roll =
    Math.floor(Math.random() * (DISPATCH_CHECKPOINT_ROLL_RANGE * 2 + 1)) -
    DISPATCH_CHECKPOINT_ROLL_RANGE;
  // 食事の能力一時ボーナス（その日だけ。meals.js）
  const mealBonus =
    typeof getMealAbilityBonus === "function"
      ? getMealAbilityBonus(adventurer)
      : 0;
  // 能力底上げの支援ボーナス（support.js。配置が無ければ0）
  const supportBonus =
    typeof getSupportAbilityBonus === "function"
      ? getSupportAbilityBonus()
      : 0;
  const score =
    abilityValue +
    decorationBoost +
    experienceBonus +
    mealBonus +
    supportBonus +
    roll;

  const field = abilityFields.find(function (f) {
    return f.key === checkpoint.ability;
  });

  return {
    success: score >= checkpoint.difficulty,
    score: score,
    difficulty: checkpoint.difficulty,
    abilityLabel: field ? field.label : checkpoint.ability,
  };
}

// ===== 派遣の実行（判定を確定し、そのターンの最後の報告で反映する）=====

// 派遣1件の判定を確定し、報告待ちとして保持する。
// 礼金・評判・調査度・獲得物・経験値／レベルアップは、そのターンの
// 最後の報告（applyPendingDispatchReports）で反映する。
// スタミナの消費と不在の設定だけは派遣時に確定する
// （回復・来店判定に使うため）。
// 不機嫌な冒険者と、スタミナが受諾ラインまで回復していない
// 冒険者は受けない（不在が明ければ来店自体はする）。
// adventurerIndex は来店者としての添字（機嫌判定用。省略時は機嫌を問わない）
// 戻り値：報告待ち結果オブジェクト。受けなかった場合は { accepted: false, reason }
function planDispatch(adventurer, area, placeIndex, adventurerIndex) {
  const placeName = getRegionPlaceName(area, placeIndex);

  // 不機嫌な冒険者は受けない
  if (
    typeof adventurerIndex === "number" &&
    getTodaysMood(adventurerIndex) === "bad"
  ) {
    return {
      accepted: false,
      adventurerId: adventurer.id,
      adventurerName: adventurer.name,
      area: area,
      placeIndex: placeIndex,
      placeName: placeName,
      reason: "不機嫌で受けなかった",
      lines: [
        adventurer.name + "は機嫌が悪く、調査の依頼を受けなかった。",
      ],
    };
  }

  // スタミナが受諾ラインまで回復していない冒険者は受けない
  // （来店・会話・料理はできる。料理回復で届けば受けられる）
  if (!canAcceptDispatch(adventurer)) {
    return {
      accepted: false,
      adventurerId: adventurer.id,
      adventurerName: adventurer.name,
      area: area,
      placeIndex: placeIndex,
      placeName: placeName,
      reason: "まだ回復していない",
      lines: [
        adventurer.name +
          "はまだ回復していないので、調査の依頼を受けなかった。",
      ],
    };
  }

  // 報告待ちの分まで含めたエリア調査度から進む
  // （同じターンに複数人を同じ場所へ派遣しても二重に進まない）
  const initialAreas = getProjectedPlaceAreas(area, placeIndex);
  const initialSurvey = sumPlaceAreas(initialAreas);
  const areas = initialAreas.slice();
  const areaGains = [0, 0, 0, 0];
  const checkpoints = getPlaceCheckpoints(area, placeIndex);

  const staminaBefore = getCurrentExpeditionStamina(adventurer);
  // 料理のスタミナ＋（派遣前の食事で付いた一時効果）。その派遣で
  // 使えるスタミナ（撤退ラインまでの予算）に加算し、一度派遣されたら
  // 消える（2026-12-31 ユーザー指定）。現在スタミナそのものは増えず、
  // 余った分も現在値には戻らない（消費はスタミナ＋から先に引く）
  const staminaPlus =
    typeof consumeMealStaminaPlus === "function"
      ? consumeMealStaminaPlus(adventurer)
      : 0;
  let stamina = staminaBefore + staminaPlus;
  let staminaSpentTotal = 0;
  let staminaEventDelta = 0;
  // 撤退ライン（行動志向×判断志向で決まる）。残りがここまで減ったら撤退する
  const retreatStamina = getDispatchRetreatStamina(adventurer);
  // 入口からA→B→C→Dの順に進む（2026-12-29指定方式）。
  // 完了エリアは通過に10、未完了エリアは調査済み部分を
  // 1点あたり2で再通過し、未調査部分を1点あたり3で進める。
  // 撤退ラインまでの予算が尽きたらエリアの途中で止まり、
  // 進んだ分だけ調査度が増える。完了エリアの通過コストに
  // 予算が足りない場合はそのエリアに入れず手前で止まる。
  // depth は到達した深さ（0〜100。不在期間の判定に使う）
  let depth = 0;
  const lines = [];
  if (staminaPlus > 0) {
    lines.push(
      "食事のスタミナ＋" +
        staminaPlus +
        "が効いて、この派遣で使えるスタミナが増えた。",
    );
  }
  const clearedNow = [];
  // 環境特性（暑さ／毒／寒さ）と対策の有無。対策が無ければ
  // スタミナ消費全体に1.5倍【仮置き】が掛かる
  const hazard =
    typeof getPlaceHazard === "function"
      ? getPlaceHazard(area, placeIndex)
      : null;
  const hazardMultiplier = getPlaceHazardCostMultiplier(area, placeIndex);
  if (hazard && hazardMultiplier > 1) {
    const hazardDef =
      typeof getEnvironmentHazardDef === "function"
        ? getEnvironmentHazardDef(hazard)
        : null;
    lines.push(
      "この場所は" +
        (hazardDef ? hazardDef.label : hazard) +
        "が厳しく、対策が無いためスタミナ消費が増えた（工房で" +
        (hazardDef ? hazardDef.counterName : "対策") +
        "を作ると通常どおりになる）。",
    );
  }
  let stoppedAtCheckpoint = null;
  let stoppedForStamina = false;
  let eventCount = 0;

  for (let i = 0; i < DISPATCH_AREA_COUNT; i++) {
    // 撤退ライン以下では、完了エリアの通過（10）も未完了エリアへの
    // 進入もできないので帰還する
    if (stamina <= retreatStamina) {
      stoppedForStamina = true;
      break;
    }

    const progress = getDispatchAreaProgress(
      areas[i],
      stamina - retreatStamina,
      hazardMultiplier,
    );
    stamina -= progress.spent;
    staminaSpentTotal += progress.spent;
    areas[i] += progress.gain;
    areaGains[i] += progress.gain;
    depth = i * DISPATCH_SEGMENT_SIZE + progress.depthInArea;

    if (!progress.completed) {
      // エリアの途中で予算が尽きた。進んだ分だけ調査度が増えている
      stoppedForStamina = true;
      break;
    }

    // チェックポイント（エリアの境目にあり、未突破のもの）は
    // 境界に到達したこの派遣で判定する。失敗したらそこで帰還
    // （通過したエリアの調査度は進んだまま）
    const checkpoint = checkpoints.find(function (cp) {
      return cp.boundary === depth && !cp.cleared;
    });
    if (checkpoint) {
      const result = rollCheckpoint(adventurer, checkpoint);
      if (result.success) {
        checkpoint.cleared = true;
        clearedNow.push(checkpoint);
        lines.push(
          checkpoint.label +
            "を突破した（" +
            result.abilityLabel +
            "判定 " +
            result.score +
            "／難易度" +
            result.difficulty +
            "）。次回からは素通りできる。",
        );
      } else {
        stoppedAtCheckpoint = checkpoint;
        lines.push(
          checkpoint.label +
            "に阻まれて引き返した（" +
            result.abilityLabel +
            "判定 " +
            result.score +
            "／難易度" +
            result.difficulty +
            "）。",
        );
        break;
      }
    }

    // 道中イベント（エリアの境目を越えるたびに抽選）
    if (
      depth < 100 &&
      eventCount < DISPATCH_EVENT_MAX_PER_DISPATCH &&
      Math.random() < DISPATCH_EVENT_CHANCE
    ) {
      eventCount++;
      const outcome = rollDispatchEventOutcome();
      if (outcome.stamina) {
        const staminaBeforeEvent = stamina;
        stamina = Math.max(0, stamina + outcome.stamina);
        staminaEventDelta += stamina - staminaBeforeEvent;
        lines.push(
          outcome.label +
            "（スタミナ" +
            (outcome.stamina > 0 ? "+" : "") +
            outcome.stamina +
            "）。",
        );
      }
      if (outcome.survey) {
        // 近道などの調査度の追加進行は、次に入るエリアの調査度に加わる
        // （各エリア25で頭打ち。未突破チェックポイントの先のエリアには
        //   境界を越えてからでないと加わらない）
        const nextIndex = i + 1;
        const eventGain = Math.min(
          outcome.survey,
          DISPATCH_SEGMENT_SIZE - areas[nextIndex],
        );
        areas[nextIndex] += eventGain;
        areaGains[nextIndex] += eventGain;
        lines.push(
          outcome.label + "（調査度+" + eventGain + "％）。",
        );
      }
    }
  }

  // 撤退ラインまで減って帰還した場合の報告文
  // （スタミナ0の場合は、後段の休養ペナルティの文に寄せる）
  if (
    depth < 100 &&
    !stoppedAtCheckpoint &&
    stamina > 0 &&
    (stamina <= retreatStamina || stoppedForStamina)
  ) {
    lines.push(
      depth === 0 && staminaBefore + staminaPlus <= retreatStamina
        ? "出発時点でスタミナが少なく、無理をせずすぐに引き返した。"
        : "スタミナの残りが少なくなったので、無理をせず撤退した。",
    );
  }

  // 調査度合計は4エリアの合計。後退はしない
  const reachedSurvey = Math.min(100, Math.floor(depth));
  const finalSurvey = sumPlaceAreas(areas);
  const gained = Math.max(0, finalSurvey - initialSurvey);
  const completed = initialSurvey < 100 && finalSurvey >= 100;

  // 評判マイルストーン（合計調査度が新規に越えた25／50／75／100の数）
  let segmentsReached = 0;
  [25, 50, 75, 100].forEach(function (boundary) {
    if (initialSurvey < boundary && finalSurvey >= boundary) {
      segmentsReached++;
    }
  });

  // 地域連動（情報度・街道・大型・竜）の加算量。反映はそのターンの最後の報告で
  let largeGain = 0;
  clearedNow.forEach(function (checkpoint) {
    if (checkpoint.kind === "large") {
      largeGain += DISPATCH_LARGE_SURVEY_GAIN;
    }
  });
  const dragonGain = completed ? DISPATCH_DRAGON_SURVEY_GAIN : 0;
  const infoGain =
    gained > 0 ? Math.ceil(gained * DISPATCH_REGION_INFO_RATE) : 0;
  const roadGain =
    gained > 0 ? Math.ceil(gained * DISPATCH_REGION_ROAD_RATE) : 0;

  // 地域限定の品の獲得抽選（入手の反映はそのターンの最後の報告で。
  // 報告待ちで予約済みのイベントは候補から外す）
  let itemEvent = null;
  if (
    typeof getEligibleRegionEventsForDispatch === "function" &&
    Math.random() < DISPATCH_ITEM_EVENT_CHANCE
  ) {
    const reservedIds = getPendingDispatchReports()
      .map(function (report) {
        return report.itemEventId;
      })
      .filter(Boolean);
    const eligible = getEligibleRegionEventsForDispatch(
      area,
      placeIndex,
    ).filter(function (event) {
      return !reservedIds.includes(event.id);
    });
    if (eligible.length > 0) {
      itemEvent = pickRandom(eligible);
      lines.push(itemEvent.text || formatRegionEventRewardText(itemEvent));
    }
  }

  // 礼金（開拓本部から。装飾品の割合補正が乗る）
  const rewardBonusRate =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("questRewardBonus")
      : 0;
  const reward = Math.round(
    (DISPATCH_REWARD_BASE + gained * DISPATCH_REWARD_PER_SURVEY) *
      (1 + rewardBonusRate),
  );

  // 評判（合計マイルストーン・踏破・チェックポイント初突破）
  const reputationGain =
    segmentsReached * DISPATCH_REPUTATION_SEGMENT +
    (completed ? DISPATCH_REPUTATION_COMPLETE : 0) +
    clearedNow.length * DISPATCH_REPUTATION_CHECKPOINT;

  // 友好度（完了で+5、踏破・突破で追加）
  const friendshipGain =
    FRIENDSHIP_GAIN_DISPATCH +
    (completed || clearedNow.length > 0
      ? FRIENDSHIP_GAIN_DISPATCH_BONUS
      : 0);

  // スタミナ0で帰還したら、休養が長引く【仮置き。不在+1、最大6ターン】
  // （本格的な行方不明・負傷は未実装で、まずは休養が長引く程度に留める）
  const exhausted = stamina <= 0;
  const extraAbsenceTurns = exhausted
    ? DISPATCH_EXHAUSTED_EXTRA_ABSENCE_TURNS
    : 0;
  if (exhausted) {
    lines.push(
      "スタミナを使い果たして帰還した。しばらく休養が必要だ（不在+" +
        extraAbsenceTurns +
        "ターン）。",
    );
  }

  // 不在（到達した深さで1〜6ターン＋スタミナ0の追加分、最大6）。
  // 来店判定に使うので派遣時に確定する
  const absenceTurns = getDispatchAbsenceTurns(reachedSurvey, exhausted);
  const advProgress = getAdventurerProgress(adventurer.id);
  advProgress.awayUntilDay = day + absenceTurns;

  // スタミナの消費を確定する（残りは持続し、ターンごとに回復する。
  // 道中イベントで増えた分も上限を超えない）。
  // スタミナ＋は消費から先に引かれ、余っても現在値には戻らない：
  // 現在値の残り＝min(出発時, 出発時＋スタミナ＋−消費合計)＋イベント増減
  const staminaAfter = setCurrentExpeditionStamina(
    adventurer,
    Math.min(staminaBefore, staminaBefore + staminaPlus - staminaSpentTotal) +
      staminaEventDelta,
  );

  // 前回の派遣先として記録（繰り返し導線用）
  if (!isPlainObject(state.lastDispatchByAdventurer)) {
    state.lastDispatchByAdventurer = {};
  }
  state.lastDispatchByAdventurer[adventurer.id] = {
    area: area,
    placeIndex: placeIndex,
  };

  const report = {
    accepted: true,
    dispatchDay: day,
    reportDay: day + 1,
    adventurerId: adventurer.id,
    adventurerName: adventurer.name,
    area: area,
    placeIndex: placeIndex,
    placeName: placeName,
    hazard: hazard,
    hazardMultiplier: hazardMultiplier,
    initialSurvey: initialSurvey,
    finalSurvey: finalSurvey,
    initialAreas: initialAreas,
    finalAreas: areas,
    areaGains: areaGains,
    reachedDepth: reachedSurvey,
    gained: gained,
    completed: completed,
    segmentsReached: segmentsReached,
    clearedCheckpoints: clearedNow.map(function (cp) {
      return { boundary: cp.boundary, kind: cp.kind, label: cp.label };
    }),
    stoppedCheckpointLabel: stoppedAtCheckpoint
      ? stoppedAtCheckpoint.label
      : null,
    itemEventId: itemEvent ? itemEvent.id : null,
    reward: reward,
    reputationGain: reputationGain,
    friendshipGain: friendshipGain,
    absenceTurns: absenceTurns,
    exhausted: exhausted,
    extraAbsenceTurns: extraAbsenceTurns,
    retreatStamina: retreatStamina,
    staminaBefore: staminaBefore,
    staminaAfter: staminaAfter,
    staminaPlus: staminaPlus,
    regionGains: {
      info: infoGain,
      road: roadGain,
      large: largeGain,
      dragon: dragonGain,
    },
    lines: lines,
  };

  if (!Array.isArray(state.pendingDispatchReports)) {
    state.pendingDispatchReports = [];
  }
  state.pendingDispatchReports.push(report);
  saveGame();
  return report;
}

// 報告待ちを反映する。経験値（新規調査度分＋場所踏破の初回ボーナス）の
// 加算とレベルアップもここで行う。
// 通常は1日の結果（そのターンの最後）から
// applyPendingDispatchReports({ includeTodayReports: true }) で呼ぶ。
// このとき、そのターン（以前）に派遣した報告は報告日（翌日）を待たずに
// すべて反映する。派遣確定後・結果画面の前に閉じた場合も、報告待ちが
// 保存されているので再開後のそのターンの最後にここで反映される。
// オプション無しでは報告日を迎えたものだけを反映する
// （旧セーブの報告待ち救済＝朝の報告ステップ用）。
// 戻り値：反映した報告の一覧（expGain / levelUps / rankUps 等を
// 付けたもの）。無ければ空
function applyPendingDispatchReports(options) {
  const includeTodayReports = !!(options && options.includeTodayReports);
  const isDue = function (report) {
    if (report.reportDay <= day) return true;
    return (
      includeTodayReports &&
      Number.isInteger(report.dispatchDay) &&
      report.dispatchDay <= day
    );
  };
  const pending = getPendingDispatchReports();
  const due = pending.filter(isDue);
  if (due.length === 0) return [];

  // 先に一覧から外してから反映する（反映中の保存で二重にならないように）
  state.pendingDispatchReports = pending.filter(function (report) {
    return !isDue(report);
  });

  const applied = [];
  due.forEach(function (report) {
    const adventurer = adventurers.find(function (a) {
      return a.id === report.adventurerId;
    });

    // 調査度と地域連動を反映する
    // エリア内訳のある報告はエリアごとに、無い旧形式の報告は
    // 合計をAから順に配分して反映する
    const gains = report.regionGains || {};
    addRegionInfo(report.area, {
      info: gains.info || 0,
      road: gains.road || 0,
      place: Array.isArray(report.areaGains) ? 0 : report.gained,
      placeAreas: Array.isArray(report.areaGains)
        ? report.areaGains
        : null,
      placeIndex: report.placeIndex,
      large: gains.large || 0,
      dragon: gains.dragon || 0,
    });

    // チェックポイント突破を記録する
    (report.clearedCheckpoints || []).forEach(function (cp) {
      markCheckpointCleared(report.area, report.placeIndex, cp.boundary);
    });

    // 地域限定の品の入手
    if (report.itemEventId && typeof getRegionEvents === "function") {
      const event = getRegionEvents().find(function (e) {
        return e.id === report.itemEventId;
      });
      if (event) grantRegionEventReward(event);
    }

    // 礼金と評判
    money += report.reward || 0;
    reputation += report.reputationGain || 0;

    // 友好度・実績・経験値／レベルアップ・ランクアップ（内部）
    let rankUps = [];
    let expGain = 0;
    let bossExpBonus = 0;
    let levelUps = [];
    let levelAfter = null;
    let expAfter = null;
    let expNextRequired = null;
    if (adventurer) {
      if (typeof addFriendship === "function") {
        addFriendship(adventurer.id, report.friendshipGain || 0);
      }
      const advProgress = getAdventurerProgress(adventurer.id);
      advProgress.totalDispatches++;
      rankUps = addSurveyToProgress(adventurer, report.gained);

      // 経験値：新規調査度1％＝2点＋場所踏破（ボス突破）の初回100点
      expGain = (report.gained || 0) * DISPATCH_EXP_PER_SURVEY;
      if (report.completed) {
        const levelProgress = getLevelProgress(adventurer);
        const placeKey = report.area + ":" + report.placeIndex;
        if (
          levelProgress &&
          !levelProgress.bossClearedPlaces.includes(placeKey)
        ) {
          levelProgress.bossClearedPlaces.push(placeKey);
          bossExpBonus = DISPATCH_EXP_BOSS_FIRST_CLEAR;
          expGain += bossExpBonus;
          syncLevelMirror(adventurer, levelProgress);
        }
      }
      if (expGain > 0) {
        const expResult = addExperience(adventurer, expGain);
        levelUps = expResult.levelUps;
        levelAfter = expResult.level;
        expAfter = expResult.exp;
        expNextRequired = expResult.nextRequired;
      }

      // 手土産（友好度に応じた確率。装飾品の gift 区分）
      if (typeof maybeGiveDecorationGift === "function") {
        maybeGiveDecorationGift(adventurer);
      }
    }

    const result = Object.assign({}, report, {
      rankUps: rankUps,
      expGain: expGain,
      bossExpBonus: bossExpBonus,
      levelUps: levelUps,
      levelAfter: levelAfter,
      expAfter: expAfter,
      expNextRequired: expNextRequired,
    });
    applied.push(result);

    // 記録とログ
    recordDispatchHistory(result);
    addLog(
      day + "日目：派遣の報告。" + formatDispatchResultText(result),
    );
    if (report.reputationGain > 0 && typeof pushTelop === "function") {
      pushTelop(
        report.area +
          "「" +
          report.placeName +
          "」の調査が進み、開拓団の評価が上がった",
      );
    }
    // レベルアップが主表示（テロップもこちら）。ランクアップは
    // 当面内部扱いなので、ログにだけ残す
    if (levelUps.length > 0 && typeof pushTelop === "function") {
      pushTelop(
        report.adventurerName +
          "のレベルが" +
          levelUps[levelUps.length - 1].level +
          "に上がった",
      );
    }
    rankUps.forEach(function (rank) {
      addLog(
        day +
          "日目：" +
          report.adventurerName +
          "のランクが" +
          rank +
          "に上がった。",
      );
    });
  });

  saveGame();
  updateStatus();
  return applied;
}

// 報告日を迎えた報告待ちがあるか（旧セーブの救済判定用。
// そのターンの派遣は報告日が翌日なので、ここには掛からない）
function hasDueDispatchReports() {
  return getPendingDispatchReports().some(function (report) {
    return report.reportDay <= day;
  });
}

// 旧セーブ救済用の「派遣の報告」ステップを表示する（報告が無ければ false）
// 反映はこの時点で済ませ、画面には結果の一覧を出す
function showDispatchReportStep() {
  if (!hasDueDispatchReports()) return false;

  phase = "dispatchReport";
  const applied = applyPendingDispatchReports();
  const list = document.getElementById("dispatchReportList");
  if (list) {
    list.replaceChildren();
    applied.forEach(function (result) {
      const row = document.createElement("div");
      row.className = "brokerage-row";
      const line = document.createElement("p");
      line.textContent = formatDispatchResultText(result);
      row.appendChild(line);
      list.appendChild(row);
    });
  }

  updateStatus();
  scrollToTop();
  return true;
}

// 派遣の報告を終えて、朝の行動へ進む
function finishDispatchReport() {
  if (phase !== "dispatchReport") return;
  phase = "morning";
  updateStatus();
}

// 道中イベントの内容を1つ選ぶ
function rollDispatchEventOutcome() {
  const total = DISPATCH_EVENT_OUTCOMES.reduce(function (sum, entry) {
    return sum + entry.rate;
  }, 0);
  let roll = Math.random() * total;
  for (const entry of DISPATCH_EVENT_OUTCOMES) {
    roll -= entry.rate;
    if (roll < 0) return entry;
  }
  return DISPATCH_EVENT_OUTCOMES[DISPATCH_EVENT_OUTCOMES.length - 1];
}

// 派遣結果の要約文（ログ・記録・報告表示で共用）
function formatDispatchResultText(result) {
  if (!result.accepted) {
    return result.lines.join("");
  }

  const parts = [];
  parts.push(
    result.adventurerName +
      "は" +
      result.area +
      "「" +
      result.placeName +
      "」を調査した（調査度 " +
      result.initialSurvey +
      "％→" +
      result.finalSurvey +
      "％" +
      (Array.isArray(result.finalAreas)
        ? "、" + formatPlaceAreaSurveys(result.finalAreas)
        : "") +
      (result.completed ? "・踏破" : "") +
      "）。",
  );
  (result.lines || []).forEach(function (line) {
    parts.push(line);
  });
  parts.push(
    "開拓本部から礼金" +
      result.reward +
      " G" +
      (result.reputationGain > 0
        ? "、開拓団の評価+" + result.reputationGain
        : "") +
      "。",
  );
  // 経験値・レベルが主表示。ランクアップはその後ろに添えるだけにする
  if (result.expGain > 0) {
    parts.push(
      "経験値+" +
        result.expGain +
        (result.bossExpBonus > 0
          ? "（踏破ボーナス+" + result.bossExpBonus + "を含む）"
          : "") +
        "。",
    );
  }
  (result.levelUps || []).forEach(function (levelUp) {
    const growthText = formatLevelUpGrowthText(levelUp);
    parts.push(
      "レベルが" +
        levelUp.level +
        "に上がった" +
        (growthText ? "（" + growthText + "）" : "") +
        "。",
    );
  });
  if (result.expGain > 0 && result.levelAfter) {
    parts.push(
      "Lv" +
        result.levelAfter +
        "（次のレベルまであと" +
        Math.max(0, result.expNextRequired - result.expAfter) +
        "）。",
    );
  }
  if (result.rankUps && result.rankUps.length > 0) {
    parts.push(
      "ランクが" + result.rankUps[result.rankUps.length - 1] + "に上がった。",
    );
  }
  return parts.join("");
}

// 派遣の記録に残す（新しい順、上限件数まで）
function recordDispatchHistory(result) {
  if (!Array.isArray(state.dispatchHistory)) {
    state.dispatchHistory = [];
  }
  state.dispatchHistory.unshift({
    day: result.dispatchDay || day,
    adventurerId: result.adventurerId,
    adventurerName: result.adventurerName,
    area: result.area,
    placeName: result.placeName,
    initialSurvey: result.initialSurvey,
    finalSurvey: result.finalSurvey,
    finalAreas: Array.isArray(result.finalAreas)
      ? result.finalAreas.slice()
      : null,
    gained: result.gained,
    completed: result.completed,
    reward: result.reward,
    reputationGain: result.reputationGain,
    expGain: result.expGain || 0,
    levelAfter: result.levelAfter || null,
  });
  state.dispatchHistory = state.dispatchHistory.slice(
    0,
    DISPATCH_HISTORY_MAX,
  );
}

// ===== 調査状況ビューの描画 =====

// 調査進捗タブ：解放済み地域の場所ごとの調査度とチェックポイント、不在者
function renderDispatchStatus(container) {
  if (!container) return;
  container.replaceChildren();

  const destinations = getDispatchDestinations();
  if (destinations.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "まだ派遣できる場所がありません。";
    container.appendChild(empty);
    return;
  }

  const table = document.createElement("table");
  table.className = "summary-table";

  const addRow = function (cells, isHeader) {
    const tr = document.createElement("tr");
    cells.forEach(function (cell) {
      const el = document.createElement(isHeader ? "th" : "td");
      el.textContent = cell;
      tr.appendChild(el);
    });
    table.appendChild(tr);
  };

  addRow(["地方", "場所", "調査度", "チェックポイント"], true);

  destinations.forEach(function (dest) {
    const checkpointText =
      dest.checkpoints.length > 0
        ? dest.checkpoints
            .map(function (cp) {
              return (
                cp.boundary +
                "％：" +
                cp.label +
                (cp.cleared ? "（突破済み）" : "")
              );
            })
            .join("、")
        : "なし";
    addRow(
      [
        dest.area,
        dest.placeName,
        dest.survey +
          "％（" +
          formatPlaceAreaSurveys(dest.areas) +
          "）" +
          (dest.survey >= 100 ? "（踏破）" : "") +
          (dest.projectedSurvey > dest.survey
            ? "（報告待ちで" +
              dest.projectedSurvey +
              "％：" +
              formatPlaceAreaSurveys(dest.projectedAreas) +
              "）"
            : ""),
        checkpointText,
      ],
      false,
    );
  });
  container.appendChild(table);

  // 派遣で不在の冒険者
  const absent = adventurers.filter(function (adventurer) {
    return isAdventurerAway(adventurer.id);
  });
  const absentLine = document.createElement("p");
  absentLine.textContent =
    absent.length > 0
      ? "派遣で不在：" +
        absent
          .map(function (adventurer) {
            const progress = state.adventurerProgress[adventurer.id];
            const returnIn = progress.awayUntilDay - day + 1;
            return adventurer.name + "（あと" + returnIn + "日で復帰）";
          })
          .join("、")
      : "派遣で不在の冒険者はいません。";
  container.appendChild(absentLine);

  // 報告待ちの派遣（そのターンの最後の報告で反映される）
  const pending = getPendingDispatchReports();
  if (pending.length > 0) {
    const pendingLine = document.createElement("p");
    pendingLine.textContent =
      "報告待ちの派遣：" +
      pending
        .map(function (report) {
          return (
            report.adventurerName +
            "（" +
            report.area +
            "・" +
            report.placeName +
            "）"
          );
        })
        .join("、") +
      "。結果は1日の結果の派遣報告で分かる。";
    container.appendChild(pendingLine);
  }
}

// 派遣の記録タブ：最近の派遣結果
function renderDispatchHistory(container) {
  if (!container) return;
  container.replaceChildren();

  const history =
    state && Array.isArray(state.dispatchHistory)
      ? state.dispatchHistory
      : [];
  if (history.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "まだ派遣の記録がありません。";
    container.appendChild(empty);
    return;
  }

  history.forEach(function (entry) {
    const line = document.createElement("p");
    line.textContent =
      entry.day +
      "日目：" +
      entry.adventurerName +
      "が" +
      entry.area +
      "「" +
      entry.placeName +
      "」を調査（" +
      entry.initialSurvey +
      "％→" +
      entry.finalSurvey +
      "％" +
      (Array.isArray(entry.finalAreas)
        ? "、" + formatPlaceAreaSurveys(entry.finalAreas)
        : "") +
      (entry.completed ? "・踏破" : "") +
      "）。礼金" +
      entry.reward +
      " G" +
      (entry.reputationGain > 0
        ? "、開拓団の評価+" + entry.reputationGain
        : "") +
      (entry.expGain > 0
        ? "、経験値+" +
          entry.expGain +
          (entry.levelAfter ? "（Lv" + entry.levelAfter + "）" : "")
        : "") +
      "。";
    container.appendChild(line);
  });
}
