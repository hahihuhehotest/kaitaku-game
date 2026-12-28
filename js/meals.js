// ===== 資源・食事（2026-12-28 開拓指揮者リデザイン第2段階）=====
// 資源7種（食糧4種＋木材・鉄・石）の在庫、レシピ（料理）の
// 消費食糧・食事経験値・追加効果、派遣組の出発前食事と
// 全員用食事の一括処理を担当する。数字は config.js【仮置き】。
//
// 食事の流れ：
//   派遣組：派遣確定時（confirmDispatch）に、派遣先が決まった人を
//           1人ずつ処理する。所持レシピの中から好み評価が高いものを
//           自分で選んで食べ、食糧を消費する。食糧が足りるレシピが
//           無ければ食べられず、スタミナが減って出発する。
//   全員用：派遣組以外（休み中・不在中を含む加入済み全員）を
//           一括処理する。メニューは最大3種類設定でき、日替わりで
//           周期的に回る。食べる・食べないの判定はしない。
// どちらも食事経験値が入り、追加効果（スタミナ回復アップ／
// 経験値アップ／能力一時ボーナス）が付く。
// しょぼい食事（消費食糧が少ない・レア度が低い）は食事経験値
// 自体が少なく、それが成長の鈍化として働く（追加ペナルティなし）。

// ===== 資源の在庫 =====

// state.resources が無ければ初期在庫で用意し、壊れた値は0に整える
function ensureResources() {
  if (!state) return null;
  if (!isPlainObject(state.resources)) {
    state.resources = Object.assign({}, INITIAL_RESOURCES);
  }
  RESOURCE_DEFS.forEach(function (def) {
    const value = state.resources[def.key];
    if (!Number.isInteger(value) || value < 0) {
      state.resources[def.key] =
        typeof value === "number" && Number.isFinite(value) && value > 0
          ? Math.floor(value)
          : 0;
    }
  });
  return state.resources;
}

function getResourceAmount(key) {
  const resources = ensureResources();
  return resources ? resources[key] || 0 : 0;
}

function getResourceLabel(key) {
  const def = RESOURCE_DEFS.find(function (d) {
    return d.key === key;
  });
  return def ? def.label : key;
}

// 資源を増やす（入手）。増えた量を返す
function addResource(key, amount) {
  const resources = ensureResources();
  if (!resources || !RESOURCE_DEFS.some(function (d) { return d.key === key; })) {
    return 0;
  }
  const gain = Math.max(0, Math.floor(amount) || 0);
  resources[key] += gain;
  return gain;
}

// 資源を消費する。足りなければ何も減らさず false
function consumeResource(key, amount) {
  const resources = ensureResources();
  const cost = Math.max(0, Math.floor(amount) || 0);
  if (!resources || (resources[key] || 0) < cost) return false;
  resources[key] -= cost;
  return true;
}

// 在庫を1行の文字列にする（例：「肉20・魚20・野菜20・穀類20・木材10・鉄10・石10」）
function resourcesToText() {
  const resources = ensureResources();
  if (!resources) return "";
  return RESOURCE_DEFS.map(function (def) {
    return def.label + (resources[def.key] || 0);
  }).join("・");
}

// ヘッダーの資源表示を更新する（要素が無ければ何もしない）
function renderResourceStatus() {
  const el = document.getElementById("resourceStatus");
  if (!el) return;
  el.textContent = "資源：" + resourcesToText();
}

// ===== レシピ（料理）の食事まわり =====

// 素材（食材・調味料・手設定料理）の固有の追加効果を、
// レシピの追加効果 { stamina, exp, ability } へ換算する。
// 効果量は素材のレア度に比例する【仮置き：config】
function mealEffectFromItem(item) {
  const effects = { stamina: 0, exp: 0, ability: 0 };
  if (!item || typeof item.mealEffect !== "string") return effects;
  const rarity = clampRarity(item.rarity);
  if (item.mealEffect === "stamina") {
    effects.stamina = MEAL_EFFECT_STAMINA_PER_RARITY * rarity;
  } else if (item.mealEffect === "exp") {
    effects.exp = MEAL_EFFECT_EXP_PER_RARITY * rarity;
  } else if (item.mealEffect === "ability") {
    effects.ability = MEAL_EFFECT_ABILITY_PER_RARITY * rarity;
  }
  return effects;
}

function addMealEffects(a, b) {
  return {
    stamina: (a.stamina || 0) + (b.stamina || 0),
    exp: (a.exp || 0) + (b.exp || 0),
    ability: (a.ability || 0) + (b.ability || 0),
  };
}

// 食事経験値の基準値（ばらつきなし）：消費食糧に比例＋レア度加算
function calculateMealExpBase(foodCost, rarity) {
  return Math.max(
    1,
    foodCost * MEAL_EXP_PER_FOOD + clampRarity(rarity) * MEAL_EXP_PER_RARITY,
  );
}

// レシピに消費食糧・食事経験値・追加効果が無ければ決めて持たせる。
// 生成料理は開発時（generateDish）にばらつき付きで決まり、
// ここでは手設定料理・旧セーブの料理を基準値で補うだけ。
// レシピ開発自体では資源は減らない（消費は食べるとき）
function ensureRecipeMealFields(dish) {
  if (!dish) return dish;
  const rarity = clampRarity(dish.rarity);
  if (!Number.isInteger(dish.foodCost) || dish.foodCost < 1) {
    dish.foodCost = MEAL_FOOD_COST_BY_RARITY[rarity - 1];
  }
  if (!Number.isInteger(dish.mealExp) || dish.mealExp < 1) {
    dish.mealExp = calculateMealExpBase(dish.foodCost, rarity);
  }
  if (!isPlainObject(dish.mealEffects)) {
    const ingredient = dish.ingredientId
      ? ingredients.find(function (item) { return item.id === dish.ingredientId; })
      : null;
    const seasoning = dish.seasoningId
      ? seasonings.find(function (item) { return item.id === dish.seasoningId; })
      : null;
    if (ingredient || seasoning) {
      dish.mealEffects = addMealEffects(
        mealEffectFromItem(ingredient),
        mealEffectFromItem(seasoning),
      );
    } else {
      // 手設定料理は料理自体の mealEffect を使う
      dish.mealEffects = mealEffectFromItem(dish);
    }
  }
  ["stamina", "exp", "ability"].forEach(function (key) {
    if (!Number.isInteger(dish.mealEffects[key]) || dish.mealEffects[key] < 0) {
      dish.mealEffects[key] = 0;
    }
  });
  return dish;
}

// レシピが消費する食糧の資源キー（主材に対応する食糧）
function getRecipeFoodResourceKey(dish) {
  return MAIN_TO_RESOURCE_KEY[dish && dish.main] || "grain";
}

// レシピの追加効果を短い文にする（効果が無ければ空文字）
function mealEffectsToText(dish) {
  ensureRecipeMealFields(dish);
  const effects = dish.mealEffects;
  const parts = [];
  if (effects.stamina > 0) parts.push("スタミナ回復+" + effects.stamina);
  if (effects.exp > 0) parts.push("経験値+" + effects.exp);
  if (effects.ability > 0) parts.push("能力一時+" + effects.ability);
  return parts.join("・");
}

// レシピの食事まわりを1行にする（店の情報・料理一覧用）
function recipeMealToText(dish) {
  ensureRecipeMealFields(dish);
  const effectsText = mealEffectsToText(dish);
  return (
    "消費：" +
    getResourceLabel(getRecipeFoodResourceKey(dish)) +
    dish.foodCost +
    "／食事経験値" +
    dish.mealExp +
    (effectsText ? "／" + effectsText : "")
  );
}

// ===== 食事の実行 =====

// 能力一時ボーナスを記録する（その日のチェックポイント判定で加算。
// dispatch.js の rollCheckpoint が読む。日付が変われば効かない）
function applyMealAbilityBonus(adventurer, amount) {
  if (!amount || amount <= 0) return 0;
  const progress = getAdventurerProgress(adventurer.id);
  if (!progress) return 0;
  const current =
    progress.mealAbilityBonusDay === day &&
    Number.isInteger(progress.mealAbilityBonus)
      ? progress.mealAbilityBonus
      : 0;
  progress.mealAbilityBonus = current + amount;
  progress.mealAbilityBonusDay = day;
  return progress.mealAbilityBonus;
}

// その日の能力一時ボーナス（食事由来。無ければ0）
function getMealAbilityBonus(adventurer) {
  const progress =
    state && isPlainObject(state.adventurerProgress)
      ? state.adventurerProgress[adventurer.id]
      : null;
  if (
    !progress ||
    progress.mealAbilityBonusDay !== day ||
    !Number.isInteger(progress.mealAbilityBonus)
  ) {
    return 0;
  }
  return progress.mealAbilityBonus;
}

// 食事が取れなかったときのスタミナ減少（上限の10％【仮置き】）。
// 実際に減った量を返す
function applyMealShortagePenalty(adventurer) {
  const max = getMaxExpeditionStamina(adventurer);
  const loss = Math.max(1, Math.round(max * MEAL_SHORTAGE_STAMINA_LOSS_RATE));
  const before = getCurrentExpeditionStamina(adventurer);
  const after = setCurrentExpeditionStamina(adventurer, before - loss);
  return before - after;
}

// レシピを1食食べる。食糧を消費し、スタミナ回復・食事経験値・
// 追加効果を適用する。食糧が足りなければ何もせず { ate:false }。
// isFavorite：好物として食べたか（スタミナ回復量が増える。既存の料理回復を流用）
function eatRecipe(adventurer, dish, isFavorite) {
  ensureRecipeMealFields(dish);
  const resourceKey = getRecipeFoodResourceKey(dish);
  if (!consumeResource(resourceKey, dish.foodCost)) {
    return { ate: false, reason: "shortage", dish: dish };
  }

  const staminaRecovered = recoverExpeditionStamina(
    adventurer,
    getDishStaminaRecovery(adventurer, !!isFavorite) + dish.mealEffects.stamina,
  );
  const expGain = dish.mealExp + dish.mealEffects.exp;
  const expResult =
    typeof addExperience === "function"
      ? addExperience(adventurer, expGain)
      : { gained: 0, levelUps: [] };
  const abilityBonus = applyMealAbilityBonus(
    adventurer,
    dish.mealEffects.ability,
  );

  return {
    ate: true,
    dish: dish,
    resourceKey: resourceKey,
    foodCost: dish.foodCost,
    staminaRecovered: staminaRecovered,
    expGain: expResult.gained,
    levelUps: expResult.levelUps || [],
    abilityBonus: abilityBonus,
  };
}

// 食事結果を短い文にする
function mealResultToText(adventurer, result) {
  if (!result.ate) {
    if (result.reason === "shortage") {
      return (
        adventurer.name +
        "は食糧が足りず食事が取れなかった（スタミナ-" +
        (result.staminaLoss || 0) +
        "）。"
      );
    }
    if (result.reason === "noRecipe") {
      return adventurer.name + "は食べられるレシピがなく、食事を取らなかった。";
    }
    return adventurer.name + "は食事を取らなかった。";
  }
  let text =
    adventurer.name +
    "は「" +
    result.dish.name +
    "」を食べた（" +
    getResourceLabel(result.resourceKey) +
    "-" +
    result.foodCost +
    "、スタミナ+" +
    result.staminaRecovered +
    "、経験値+" +
    result.expGain +
    (result.abilityBonus > 0 ? "、能力一時+" + result.abilityBonus : "") +
    "）。";
  (result.levelUps || []).forEach(function (levelUp) {
    text +=
      "レベル" +
      levelUp.level +
      "に上がった（" +
      formatLevelUpGrowthText(levelUp) +
      "）。";
  });
  return text;
}

// 派遣組の出発前食事：所持レシピから好み評価が高いものを選んで食べる。
// 食糧が足りるレシピの中から選ぶ（1人ずつ処理するので、先に食べた人の
// 消費で後の人の分が足りなくなることがある）。
// 食べられるレシピが食糧不足で無いときは、スタミナが減って出発する。
// 好みに合うレシピが無いときは食べない（ペナルティなし）
function processDispatchMeal(adventurer) {
  const recipes = getOwnedDishes();
  if (recipes.length === 0) {
    return { ate: false, reason: "noRecipe", dish: null };
  }
  const affordable = recipes.filter(function (dish) {
    ensureRecipeMealFields(dish);
    return (
      getResourceAmount(getRecipeFoodResourceKey(dish)) >= dish.foodCost
    );
  });
  if (affordable.length === 0) {
    const staminaLoss = applyMealShortagePenalty(adventurer);
    return {
      ate: false,
      reason: "shortage",
      dish: null,
      staminaLoss: staminaLoss,
    };
  }
  // 足切りは掛けず、好み評価（注文できる＞好物＞平均）で選ぶ
  const pick = pickDishForAdventurer(adventurer, affordable, []);
  if (!pick.dish || !pick.evaluation || !pick.evaluation.dishOrdered) {
    return { ate: false, reason: "preference", dish: pick.dish || null };
  }
  return eatRecipe(adventurer, pick.dish, pick.evaluation.dishFavorite);
}

// ===== 全員用食事 =====

// 全員用メニューの設定（state.allMemberMenus：レシピIDか null の配列、
// 最大 ALL_MEMBER_MENU_SLOTS 種類）。無ければ未設定として用意する
function ensureAllMemberMenus() {
  if (!state) return [];
  if (!Array.isArray(state.allMemberMenus)) {
    state.allMemberMenus = [];
  }
  state.allMemberMenus = state.allMemberMenus
    .slice(0, ALL_MEMBER_MENU_SLOTS)
    .map(function (id) {
      return typeof id === "string" && id !== "" ? id : null;
    });
  while (state.allMemberMenus.length < ALL_MEMBER_MENU_SLOTS) {
    state.allMemberMenus.push(null);
  }
  return state.allMemberMenus;
}

// その日の全員用メニュー（レシピ）を返す。
// 設定されたメニューを日替わりで周期的に回す。未設定なら
// 手持ちレシピの先頭を既定にする。レシピが無ければ null
function getTodaysAllMemberMenuDish() {
  const menus = ensureAllMemberMenus();
  const owned = getOwnedDishes();
  const configured = menus
    .map(function (id) {
      return id
        ? owned.find(function (dish) { return dish.id === id; }) || null
        : null;
    })
    .filter(Boolean);
  if (configured.length === 0) {
    return owned.length > 0 ? owned[0] : null;
  }
  return configured[(day - 1) % configured.length];
}

// 全員用食事を一括処理する。対象は加入済み全員のうち、
// excludeIds（その日派遣に出発した人）を除いた人
// （休み中・不在中も含む。食べる・食べないの判定はしない）。
// 食糧が足りない分は食事なしで、スタミナが減り経験値も入らない。
// 同じ日に二重処理しない（state.mealProcessedDay で記録）。
// 戻り値：{ dish, ateCount, shortageCount, expTotal, levelUpCount, lines }
function processAllMemberMeals(excludeIds) {
  const summary = {
    dish: null,
    ateCount: 0,
    shortageCount: 0,
    expTotal: 0,
    levelUpCount: 0,
    lines: [],
  };
  if (!state || state.mealProcessedDay === day) return summary;
  state.mealProcessedDay = day;
  // 食糧不足で食べられなかった人を記録する（support.js の効果低下用）
  state.mealShortageDay = day;
  state.mealShortageIds = [];

  const dish = getTodaysAllMemberMenuDish();
  summary.dish = dish;
  const excluded = Array.isArray(excludeIds) ? excludeIds : [];
  const targets = adventurers.filter(function (adventurer) {
    return (
      isAdventurerJoined(adventurer) && !excluded.includes(adventurer.id)
    );
  });
  if (targets.length === 0) return summary;

  if (!dish) {
    summary.shortageCount = targets.length;
    state.mealShortageIds = targets.map(function (adventurer) {
      return adventurer.id;
    });
    summary.lines.push(
      "全員用食事：レシピがないため、" + targets.length + "人とも食事なし。",
    );
    return summary;
  }

  ensureRecipeMealFields(dish);
  targets.forEach(function (adventurer) {
    const result = eatRecipe(adventurer, dish, false);
    if (result.ate) {
      summary.ateCount++;
      summary.expTotal += result.expGain;
      summary.levelUpCount += (result.levelUps || []).length;
    } else {
      summary.shortageCount++;
      state.mealShortageIds.push(adventurer.id);
      applyMealShortagePenalty(adventurer);
    }
  });

  let line =
    "全員用食事：「" +
    dish.name +
    "」を" +
    summary.ateCount +
    "人が食べた（経験値合計+" +
    summary.expTotal +
    "）。";
  if (summary.shortageCount > 0) {
    line +=
      "食糧不足で" +
      summary.shortageCount +
      "人は食事なし（スタミナ減・経験値なし）。";
  }
  if (summary.levelUpCount > 0) {
    line += "レベルアップ" + summary.levelUpCount + "件。";
  }
  summary.lines.push(line);
  return summary;
}
