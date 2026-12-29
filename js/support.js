// ===== 支援配置・給料・投資（2026-12-28 開拓指揮者リデザイン第3段階）=====
// 支援配置10枠（調査／資金集め／資源集め／調査支援／能力底上げ、各2名）、
// 毎ターンの支援効果と、給料・国の投資の毎ターン清算を担当する。
// 数字は config.js【仮置き】。
//
// 支援効果の効くタイミング：
//   調査支援（通過コスト軽減）・能力底上げ（判定ボーナス）は
//   その日の派遣判定（dispatch.js）で読む。食糧不足は
//   全員用食事（meals.js）が記録する充足率 state.mealFulfillmentRate を見る
//   （派遣確定時は全員用食事を先に処理してから派遣判定する）。
//   調査・資金集め・資源集めは1日の締め（showDayResult）で
//   給料・投資と一緒に清算する（settleDailySupportAndFinance）。

// ===== お金の表示 =====

// 万G／千G単位で表示する（例：500000→「50万G」、8050→「8.1千G」、
// 800→「800G」、-12345→「-1.2万G」）
function formatMoney(value) {
  const amount = Math.round(value || 0);
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const trim = function (text) {
    return text.replace(/\.0$/, "");
  };
  if (abs >= 10000) {
    return sign + trim((abs / 10000).toFixed(1)) + "万G";
  }
  if (abs >= 1000) {
    return sign + trim((abs / 1000).toFixed(1)) + "千G";
  }
  return sign + abs + "G";
}

// ===== 配置の保持 =====

// state.supportAssignments（部門キー→冒険者IDか null の配列）を整える。
// 同じ人が複数枠に入っていたら先の枠だけ残す
function ensureSupportAssignments() {
  if (!state) return {};
  if (!isPlainObject(state.supportAssignments)) {
    state.supportAssignments = {};
  }
  const used = new Set();
  SUPPORT_ROLES.forEach(function (role) {
    const saved = Array.isArray(state.supportAssignments[role.key])
      ? state.supportAssignments[role.key]
      : [];
    const slots = [];
    for (let i = 0; i < role.slots; i++) {
      let id = typeof saved[i] === "string" && saved[i] !== "" ? saved[i] : null;
      if (id && used.has(id)) id = null;
      if (id) used.add(id);
      slots.push(id);
    }
    state.supportAssignments[role.key] = slots;
  });
  return state.supportAssignments;
}

function getSupportRoleDef(roleKey) {
  return (
    SUPPORT_ROLES.find(function (role) {
      return role.key === roleKey;
    }) || null
  );
}

// その日の派遣に出る（選ばれている）冒険者IDの一覧。
// 派遣の選択がまだ無い日は、営業準備の選択（既定含む）で見る
function getTodaysDispatchMemberIdsForSupport() {
  if (typeof todaysVisitorIndexes !== "undefined" && todaysVisitorIndexes) {
    return todaysVisitorIndexes
      .map(function (index) {
        return adventurers[index] ? adventurers[index].id : null;
      })
      .filter(Boolean);
  }
  if (typeof getSelectedDispatchMemberIds === "function") {
    return getSelectedDispatchMemberIds();
  }
  return [];
}

// 支援に配置できる冒険者（加入済み・不在でない・派遣に出ない人）
function getSupportCandidates() {
  const dispatchIds = getTodaysDispatchMemberIdsForSupport();
  return getJoinedAdventurers().filter(function (adventurer) {
    return (
      !isAdventurerAway(adventurer.id) && !dispatchIds.includes(adventurer.id)
    );
  });
}

// 1枠に配置する。配置できない人（未加入・不在・派遣組・他枠と重複）は
// 配置せず false を返す。id が null なら空きにする
function setSupportAssignment(roleKey, slotIndex, adventurerId) {
  const role = getSupportRoleDef(roleKey);
  if (!role || slotIndex < 0 || slotIndex >= role.slots) return false;
  const assignments = ensureSupportAssignments();
  if (!adventurerId) {
    assignments[roleKey][slotIndex] = null;
    return true;
  }
  const candidate = getSupportCandidates().some(function (adventurer) {
    return adventurer.id === adventurerId;
  });
  if (!candidate) return false;
  // 他の枠に入っていたら外す（重複防止）
  SUPPORT_ROLES.forEach(function (other) {
    assignments[other.key] = assignments[other.key].map(function (id) {
      return id === adventurerId ? null : id;
    });
  });
  assignments[roleKey][slotIndex] = adventurerId;
  return true;
}

// 能力合計（力・洞察・速さ・熟練）
function getAbilitySum(adventurer) {
  if (!adventurer || !adventurer.abilities) return 0;
  return abilityFields.reduce(function (total, field) {
    const value = adventurer.abilities[field.key];
    return total + (typeof value === "number" ? value : 0);
  }, 0);
}

// 部門の適性スコア【仮置き】：適性能力の合計。
// 資源集めは主材の好みの最高評価も少し見る
function getSupportAptitudeScore(adventurer, role) {
  let score = role.aptitude.reduce(function (total, key) {
    const value =
      adventurer.abilities && typeof adventurer.abilities[key] === "number"
        ? adventurer.abilities[key]
        : 0;
    return total + value;
  }, 0);
  if (role.key === "resources") {
    score += getFavoriteMainRating(adventurer) * 4;
  }
  return score;
}

// 主材の好みの最高評価（無ければ0）
function getFavoriteMainRating(adventurer) {
  const entry =
    adventurer &&
    adventurer.preferences &&
    adventurer.preferences.dish &&
    adventurer.preferences.dish.main;
  if (!entry) return 0;
  return Math.max.apply(
    null,
    Object.keys(entry).map(function (key) {
      return typeof entry[key] === "number" ? entry[key] : 0;
    }).concat([0]),
  );
}

// 一番好きな主材（同点は先のもの。無ければ null）
function getFavoriteMain(adventurer) {
  const entry =
    adventurer &&
    adventurer.preferences &&
    adventurer.preferences.dish &&
    adventurer.preferences.dish.main;
  if (!entry) return null;
  let best = null;
  let bestRating = -Infinity;
  Object.keys(entry).forEach(function (main) {
    if (typeof entry[main] === "number" && entry[main] > bestRating) {
      bestRating = entry[main];
      best = main;
    }
  });
  return best;
}

// オート配置：配置できる人の中から、部門の適性が高い順に割り当てる。
// 派遣組・不在・未加入は対象外。配置した人数を返す
function autoAssignSupport() {
  const assignments = ensureSupportAssignments();
  const pool = getSupportCandidates().slice();
  let assigned = 0;
  SUPPORT_ROLES.forEach(function (role) {
    assignments[role.key] = assignments[role.key].map(function () {
      return null;
    });
    for (let i = 0; i < role.slots && pool.length > 0; i++) {
      pool.sort(function (a, b) {
        return (
          getSupportAptitudeScore(b, role) - getSupportAptitudeScore(a, role)
        );
      });
      const picked = pool.shift();
      assignments[role.key][i] = picked.id;
      assigned++;
    }
  });
  return assigned;
}

// その部門に配置されていて、今日効果を出せる人（加入済み・不在でない・
// 派遣に出ていない人）。各人に食事不足の倍率を付けた一覧を返す
function getActiveSupportMembers(roleKey) {
  const assignments = ensureSupportAssignments();
  const dispatchIds = getTodaysDispatchMemberIdsForSupport();
  // 食糧不足は個人ではなく充足率で全員に掛かる（2026-12-29）。
  // 全員用食事が処理済みの日はその充足率、未処理の日は1
  const fulfillmentRate =
    state && state.mealFulfillmentDay === day &&
    typeof state.mealFulfillmentRate === "number"
      ? Math.min(1, Math.max(0, state.mealFulfillmentRate))
      : 1;
  return (assignments[roleKey] || [])
    .map(function (id) {
      if (!id) return null;
      const adventurer = adventurers.find(function (a) {
        return a.id === id;
      });
      if (
        !adventurer ||
        !isAdventurerJoined(adventurer) ||
        isAdventurerAway(adventurer.id) ||
        dispatchIds.includes(adventurer.id)
      ) {
        return null;
      }
      return {
        adventurer: adventurer,
        rate: fulfillmentRate,
        shortage: fulfillmentRate < 1,
      };
    })
    .filter(Boolean);
}

// ===== 派遣への支援効果（dispatch.js が読む）=====

// 調査支援によるエリア通過コストの軽減率（0〜上限）
function getSupportStaminaCostReductionRate() {
  const members = getActiveSupportMembers("stamina");
  const rate = members.reduce(function (total, member) {
    return (
      total + SUPPORT_STAMINA_COST_REDUCTION_PER_PERSON * member.rate
    );
  }, 0);
  return Math.min(SUPPORT_STAMINA_COST_REDUCTION_MAX, rate);
}

// 能力底上げによるチェックポイント判定ボーナス（合計、上限あり）
function getSupportAbilityBonus() {
  const members = getActiveSupportMembers("ability");
  const bonus = members.reduce(function (total, member) {
    const average = getAbilitySum(member.adventurer) / abilityFields.length;
    return (
      total + Math.floor(average * SUPPORT_ABILITY_BONUS_RATE * member.rate)
    );
  }, 0);
  return Math.min(SUPPORT_ABILITY_BONUS_MAX, bonus);
}

// ===== 給料・投資 =====

// 1人の給料（毎ターン）【仮置き：800＋能力合計×10】
function getSalaryForAdventurer(adventurer) {
  return SALARY_BASE + getAbilitySum(adventurer) * SALARY_PER_ABILITY;
}

// 加入済み全員の給料合計
function getTotalSalary() {
  return getJoinedAdventurers().reduce(function (total, adventurer) {
    return total + getSalaryForAdventurer(adventurer);
  }, 0);
}

// 解放済み地域の開拓度（％）の合計
function getTotalDevelopmentPoints() {
  return getUnlockedAreas().reduce(function (total, area) {
    return total + getDevelopmentRate(area);
  }, 0);
}

// 国からの投資（毎ターン）【仮置き：基礎＋開拓度合計×係数】
function getDailyInvestment() {
  return (
    INVESTMENT_BASE +
    getTotalDevelopmentPoints() * INVESTMENT_PER_DEVELOPMENT_POINT
  );
}

// ===== 1日の締めの清算（調査・資金・資源＋給料・投資）=====

// 資源集め1人ぶん：種類と量を決める。
// 種類は重み付き抽選【仮置き】：一番好きな主材の食糧が重く、
// 木材は速さ、鉄は力、石は熟練が高いほど出やすい
function rollSupportResourceGain(member) {
  const adventurer = member.adventurer;
  const abilities = adventurer.abilities || {};
  const favoriteMain = getFavoriteMain(adventurer);
  const favoriteKey = favoriteMain ? MAIN_TO_RESOURCE_KEY[favoriteMain] : null;
  const weights = RESOURCE_DEFS.map(function (def) {
    let weight = 10;
    if (def.key === favoriteKey) {
      weight += 30 + getFavoriteMainRating(adventurer) * 6;
    }
    if (def.key === "wood") weight += Math.floor((abilities.speed || 0) / 5);
    if (def.key === "iron") weight += Math.floor((abilities.stamina || 0) / 5);
    if (def.key === "stone") {
      weight += Math.floor((abilities.experience || 0) / 5);
    }
    return { key: def.key, weight: weight };
  });
  let roll =
    Math.random() *
    weights.reduce(function (total, entry) {
      return total + entry.weight;
    }, 0);
  let pickedKey = weights[weights.length - 1].key;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i].weight;
    if (roll < 0) {
      pickedKey = weights[i].key;
      break;
    }
  }
  const baseAmount =
    SUPPORT_RESOURCE_BASE +
    Math.floor(
      ((abilities.stamina || 0) + (abilities.speed || 0)) /
        SUPPORT_RESOURCE_ABILITY_DIVISOR,
    );
  return {
    key: pickedKey,
    amount: Math.max(1, Math.floor(baseAmount * member.rate)),
  };
}

// その日の支援効果（調査・資金集め・資源集め）と給料・投資を清算する。
// 同じ日に二重清算しない（state.financeSettledDay）。
// 所持金は0で止める（赤字ぶんは不足額として記録・表示するだけ【仮置き】）。
// 戻り値：清算結果（内訳と表示行）。清算済みの日は前回の結果を返す
function settleDailySupportAndFinance() {
  if (!state) return null;
  if (state.financeSettledDay === day && state.lastFinanceSettlement) {
    return state.lastFinanceSettlement;
  }
  state.financeSettledDay = day;

  const lines = [];

  // 調査：解放済み地域のうち開拓度が一番低い地域を進める
  getActiveSupportMembers("survey").forEach(function (member) {
    const abilities = member.adventurer.abilities || {};
    const aptitude = (abilities.magic || 0) + (abilities.experience || 0);
    const infoGain = Math.max(
      1,
      Math.floor(
        Math.max(1, Math.round(aptitude / SUPPORT_SURVEY_INFO_DIVISOR)) *
          member.rate,
      ),
    );
    const placeGain = Math.max(
      1,
      Math.floor(
        Math.max(
          1,
          Math.round(aptitude / (SUPPORT_SURVEY_INFO_DIVISOR * 2)),
        ) * member.rate,
      ),
    );
    const areas = getUnlockedAreas().slice().sort(function (a, b) {
      return getDevelopmentRate(a) - getDevelopmentRate(b);
    });
    const area = areas[0];
    if (!area) return;
    const result = addRegionInfo(area, { info: infoGain, place: placeGain });
    lines.push(
      "支援・調査：" +
        member.adventurer.name +
        "が" +
        area +
        "の調査を進めた（情報度+" +
        infoGain +
        (result.placeName
          ? "、場所「" + result.placeName + "」調査度+" + placeGain
          : "") +
        (member.shortage ? "。食糧不足で効果が充足率ぶんに低下" : "") +
        "）。",
    );
  });

  // 資金集め
  let fundsIncome = 0;
  getActiveSupportMembers("funds").forEach(function (member) {
    const income = Math.floor(
      (SUPPORT_FUNDS_BASE +
        getAbilitySum(member.adventurer) * SUPPORT_FUNDS_PER_ABILITY) *
        member.rate,
    );
    fundsIncome += income;
    lines.push(
      "支援・資金集め：" +
        member.adventurer.name +
        "が" +
        formatMoney(income) +
        "を集めた" +
        (member.shortage ? "（食糧不足で効果が充足率ぶんに低下）" : "") +
        "。",
    );
  });

  // 資源集め
  getActiveSupportMembers("resources").forEach(function (member) {
    const gain = rollSupportResourceGain(member);
    addResource(gain.key, gain.amount);
    lines.push(
      "支援・資源集め（供給ブースト）：" +
        member.adventurer.name +
        "が" +
        getResourceLabel(gain.key) +
        "を" +
        gain.amount +
        "集めた" +
        (member.shortage ? "（食糧不足で効果が充足率ぶんに低下）" : "") +
        "。",
    );
  });

  // 給料・投資
  const investment = getDailyInvestment();
  const salary = getTotalSalary();
  const memberCount = getJoinedAdventurers().length;
  const net = investment + fundsIncome - salary;
  const moneyBefore = money;
  money = Math.max(0, money + net);
  const shortfall = Math.max(0, -(moneyBefore + net));

  lines.push(
    "収支：国の投資+" +
      formatMoney(investment) +
      "、資金集め+" +
      formatMoney(fundsIncome) +
      "、給料（" +
      memberCount +
      "人）-" +
      formatMoney(salary) +
      "、差引" +
      (net >= 0 ? "+" : "-") +
      formatMoney(Math.abs(net)) +
      "。所持金は" +
      formatMoney(money) +
      (shortfall > 0
        ? "（資金不足で" + formatMoney(shortfall) + "払えなかった）"
        : "") +
      "。",
  );

  const settlement = {
    day: day,
    investment: investment,
    fundsIncome: fundsIncome,
    salary: salary,
    memberCount: memberCount,
    net: net,
    shortfall: shortfall,
    moneyAfter: money,
    lines: lines,
  };
  state.lastFinanceSettlement = settlement;
  if (typeof saveGame === "function") saveGame();
  return settlement;
}

// 結果画面に出す収支の行（その日か前日の清算があれば）
function getFinanceSummaryLines() {
  const settlement = state && state.lastFinanceSettlement;
  if (
    !settlement ||
    (settlement.day !== day && settlement.day !== day - 1)
  ) {
    return [];
  }
  return settlement.lines.slice();
}

// ===== 店の情報「支援配置」タブ =====

function buildShopSupportPanel(container) {
  const heading = document.createElement("h3");
  heading.textContent = "支援配置（5部門×2名）";
  container.appendChild(heading);

  const note = document.createElement("p");
  note.className = "action-note";
  note.textContent =
    "派遣に出る3人は配置できない。不在中の人も配置できない。" +
    "支援設備（施設拡張）からは毎ターン一定量の食糧供給があり、" +
    "支援配置の冒険者はその供給や各部門へのブースト枠。" +
    "食糧が不足した日は、充足率のぶんだけ全員の食事経験値と支援効果が下がる。" +
    "給料は加入済み全員分を毎ターン払い、国からの投資は開拓の進み具合で決まる。";
  container.appendChild(note);

  const financeBox = document.createElement("div");
  financeBox.className = "info-box";
  financeBox.textContent =
    "所持金：" +
    formatMoney(money) +
    "\n給料（加入済み" +
    getJoinedAdventurers().length +
    "人）：-" +
    formatMoney(getTotalSalary()) +
    "／ターン" +
    "\n国の投資（開拓度合計" +
    getTotalDevelopmentPoints() +
    "）：+" +
    formatMoney(getDailyInvestment()) +
    "／ターン";
  container.appendChild(financeBox);

  const autoButton = document.createElement("button");
  autoButton.type = "button";
  autoButton.textContent = "オート配置";
  autoButton.addEventListener("click", function () {
    const assigned = autoAssignSupport();
    saveGame();
    addLog(day + "日目：支援配置をオートで割り当てた（" + assigned + "人）。");
    renderShopInfo();
  });
  container.appendChild(autoButton);

  const assignments = ensureSupportAssignments();
  const candidates = getSupportCandidates();
  const dispatchIds = getTodaysDispatchMemberIdsForSupport();

  SUPPORT_ROLES.forEach(function (role) {
    const roleHeading = document.createElement("h4");
    roleHeading.textContent = role.label + "（" + role.description + "）";
    container.appendChild(roleHeading);

    assignments[role.key].forEach(function (assignedId, slotIndex) {
      const row = document.createElement("div");
      row.className = "brokerage-row";

      const label = document.createElement("p");
      label.className = "dispatch-heading";
      label.textContent = role.label + (slotIndex + 1);
      row.appendChild(label);

      const select = document.createElement("select");
      select.id = "supportSelect_" + role.key + "_" + slotIndex;
      const noneOption = document.createElement("option");
      noneOption.value = "";
      noneOption.textContent = "配置なし";
      select.appendChild(noneOption);

      // 現在の配置者が候補から外れている場合も、表示だけは残す
      const options = candidates.slice();
      if (
        assignedId &&
        !options.some(function (adventurer) {
          return adventurer.id === assignedId;
        })
      ) {
        const current = adventurers.find(function (a) {
          return a.id === assignedId;
        });
        if (current) options.push(current);
      }
      options.forEach(function (adventurer) {
        const option = document.createElement("option");
        option.value = adventurer.id;
        const ineligible =
          isAdventurerAway(adventurer.id) ||
          dispatchIds.includes(adventurer.id) ||
          !isAdventurerJoined(adventurer);
        option.textContent =
          adventurer.name +
          "（適性" +
          getSupportAptitudeScore(adventurer, role) +
          "、給料" +
          formatMoney(getSalaryForAdventurer(adventurer)) +
          (ineligible ? "、今日は配置できない" : "") +
          "）";
        option.disabled = ineligible && adventurer.id !== assignedId;
        select.appendChild(option);
      });
      select.value = assignedId || "";
      select.addEventListener("change", function () {
        setSupportAssignment(role.key, slotIndex, select.value || null);
        saveGame();
        renderShopInfo();
      });
      row.appendChild(select);
      container.appendChild(row);
    });
  });
}
