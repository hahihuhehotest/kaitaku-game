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
//           食糧消費はレシピの「数量」だけを採用し、総消費量
//           （食べる人数×1人分の消費量）を食糧4種で均等割する
//           （2026-12-28 ユーザー指定。余りは主材の食糧から順に
//           1ずつ多く割り当て、主材が一番多くなる）。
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

// 料理の「スタミナ＋」の範囲（レア度ごと。config【仮置き】）
function getDishStaminaPlusRange(rarity) {
  return MEAL_STAMINA_PLUS_BY_RARITY[clampRarity(rarity) - 1];
}

// レシピ開発時に決まるスタミナ＋（レア度の範囲でランダム）
function rollDishStaminaPlus(rarity) {
  const range = getDishStaminaPlusRange(rarity);
  return range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
}

// 手設定料理・旧セーブの基準値（範囲の真ん中。読み込むたびに
// 変わらないよう、決定的な値にする）
function baseDishStaminaPlus(rarity) {
  const range = getDishStaminaPlusRange(rarity);
  return Math.floor((range[0] + range[1]) / 2);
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
  // スタミナ＋（2026-12-31）。無い料理は補う：生成料理は開発時の
  // 抽選と同じく範囲で決めて保存し、手設定料理は基準値。
  // 範囲外の値はレア度の範囲に収める
  const plusRange = getDishStaminaPlusRange(rarity);
  if (!Number.isInteger(dish.staminaPlus)) {
    dish.staminaPlus = dish.generated
      ? rollDishStaminaPlus(rarity)
      : baseDishStaminaPlus(rarity);
  }
  dish.staminaPlus = Math.min(
    plusRange[1],
    Math.max(plusRange[0], dish.staminaPlus),
  );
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
    "／スタミナ＋" +
    dish.staminaPlus +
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

// 料理のスタミナ＋を付ける（2026-12-31 ユーザー指定）。
// 派遣前の食事でのみ付く一時効果で、その派遣で使えるスタミナ
// （撤退ラインまでの予算）に加算される。現在スタミナそのものは
// 増えない。一度派遣されたら消える（dispatch.js の planDispatch が
// 消費する）。派遣されなかった場合は次の派遣まで残る。
// すでに付いている場合は、最後に食べた料理の値で上書きする
// （重ねがけはしない）
function applyMealStaminaPlus(adventurer, amount) {
  if (!amount || amount <= 0) return 0;
  const progress = getAdventurerProgress(adventurer.id);
  if (!progress) return 0;
  progress.mealStaminaPlus = amount;
  progress.mealStaminaPlusDay = day;
  return progress.mealStaminaPlus;
}

// 今付いているスタミナ＋（無ければ0）
function getMealStaminaPlus(adventurer) {
  const progress =
    state && isPlainObject(state.adventurerProgress)
      ? state.adventurerProgress[adventurer.id]
      : null;
  if (!progress || !Number.isInteger(progress.mealStaminaPlus)) {
    return 0;
  }
  return Math.max(0, progress.mealStaminaPlus);
}

// スタミナ＋を消費して消す（派遣が確定したときに呼ぶ）。消えた量を返す
function consumeMealStaminaPlus(adventurer) {
  const amount = getMealStaminaPlus(adventurer);
  if (amount > 0) {
    const progress = getAdventurerProgress(adventurer.id);
    if (progress) {
      progress.mealStaminaPlus = 0;
      progress.mealStaminaPlusDay = null;
    }
  }
  return amount;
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

// レシピを1食食べたときの効果（スタミナ回復・食事経験値・追加効果）を
// 適用する。食糧の消費は呼び出し側で行う（派遣組は主材の食糧、
// 全員用は4種均等割と、消費の仕方が違うため分けてある）。
// isFavorite：好物として食べたか（スタミナ回復量が増える。既存の料理回復を流用）
// options.forDispatch：派遣前の食事か。スタミナ＋はこのときだけ付く
// （全員用食事では付かない）
function applyMealEffects(adventurer, dish, isFavorite, expRate, options) {
  ensureRecipeMealFields(dish);
  const staminaRecovered = recoverExpeditionStamina(
    adventurer,
    getDishStaminaRecovery(adventurer, !!isFavorite) + dish.mealEffects.stamina,
  );
  // 全員用食事の食糧不足は、充足率を食事経験値に掛ける
  // （2026-12-29 ユーザー指定。端数切り捨て）
  const rate =
    typeof expRate === "number" && Number.isFinite(expRate)
      ? Math.min(1, Math.max(0, expRate))
      : 1;
  const expGain = Math.floor((dish.mealExp + dish.mealEffects.exp) * rate);
  const expResult =
    typeof addExperience === "function"
      ? addExperience(adventurer, expGain)
      : { gained: 0, levelUps: [] };
  const abilityBonus = applyMealAbilityBonus(
    adventurer,
    dish.mealEffects.ability,
  );
  const staminaPlus =
    options && options.forDispatch
      ? applyMealStaminaPlus(adventurer, dish.staminaPlus)
      : 0;

  return {
    ate: true,
    dish: dish,
    staminaRecovered: staminaRecovered,
    expGain: expResult.gained,
    levelUps: expResult.levelUps || [],
    abilityBonus: abilityBonus,
    staminaPlus: staminaPlus,
  };
}

// レシピを1食食べる。主材に対応する食糧を消費し、効果を適用する。
// 食糧が足りなければ何もせず { ate:false }（派遣組の食事用）
function eatRecipe(adventurer, dish, isFavorite, options) {
  ensureRecipeMealFields(dish);
  const resourceKey = getRecipeFoodResourceKey(dish);
  if (!consumeResource(resourceKey, dish.foodCost)) {
    return { ate: false, reason: "shortage", dish: dish };
  }
  const result = applyMealEffects(adventurer, dish, isFavorite, 1, options);
  result.resourceKey = resourceKey;
  result.foodCost = dish.foodCost;
  return result;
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
    (result.staminaPlus > 0
      ? "、スタミナ＋" + result.staminaPlus + "（この派遣のみ）"
      : "") +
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
  return eatRecipe(adventurer, pick.dish, pick.evaluation.dishFavorite, {
    forDispatch: true,
  });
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

// 食糧4種の資源キー（RESOURCE_DEFS の kind: "food"、定義順）
function getFoodResourceKeys() {
  return RESOURCE_DEFS.filter(function (def) {
    return def.kind === "food";
  }).map(function (def) {
    return def.key;
  });
}

// 全員用食事の食糧消費の計画（2026-12-28 ユーザー指定）：
// レシピの消費量の「数量」だけを採用し、総消費量
// （食べる人数×1人分の消費量）を食糧4種で均等割する。
// 余りが出る場合は、主材に対応する食糧から順に1ずつ多く
// 割り当てる（主材が一番多くなる。例：肉3消費×40人＝120なら
// 30ずつ、121なら肉31・他30）。
// 戻り値：{ total, shares: { 資源キー: 消費量 } }
function planAllMemberMealConsumption(dish, eaterCount) {
  ensureRecipeMealFields(dish);
  const keys = getFoodResourceKeys();
  const total = Math.max(0, Math.floor(eaterCount) || 0) * dish.foodCost;
  const base = Math.floor(total / keys.length);
  let remainder = total % keys.length;
  const shares = {};
  keys.forEach(function (key) {
    shares[key] = base;
  });
  // 余りは主材の食糧を先頭に、定義順で1ずつ配る
  const mainKey = getRecipeFoodResourceKey(dish);
  const order = [mainKey].concat(
    keys.filter(function (key) {
      return key !== mainKey;
    }),
  );
  order.forEach(function (key) {
    if (remainder > 0) {
      shares[key]++;
      remainder--;
    }
  });
  return { total: total, shares: shares };
}

// 支援設備（施設拡張段階）による毎ターンの食糧供給
// （2026-12-29 ユーザー指定）。供給量は config
// FACILITY_FOOD_SUPPLY_BY_STAGE【仮置き】で、食糧4種へ均等に入る
// （余りは日替わりで回し、特定の種類に偏らせない）。
// 全員用食事の前に1日1回だけ入れる。戻り値：{ total, shares }
function applyFacilityFoodSupply() {
  const keys = getFoodResourceKeys();
  const empty = { total: 0, shares: {} };
  keys.forEach(function (key) { empty.shares[key] = 0; });
  if (!state || state.facilitySupplyDay === day) return empty;
  state.facilitySupplyDay = day;
  const stage =
    typeof getExpansionStage === "function" ? getExpansionStage() : 0;
  const total =
    FACILITY_FOOD_SUPPLY_BY_STAGE[
      Math.min(stage, FACILITY_FOOD_SUPPLY_BY_STAGE.length - 1)
    ] || 0;
  const base = Math.floor(total / keys.length);
  let remainder = total % keys.length;
  const shares = {};
  keys.forEach(function (key) { shares[key] = base; });
  const offset = ((day - 1) % keys.length + keys.length) % keys.length;
  for (let i = 0; remainder > 0; i++, remainder--) {
    shares[keys[(offset + i) % keys.length]]++;
  }
  keys.forEach(function (key) { addResource(key, shares[key]); });
  return { total: total, shares: shares };
}

// 全員用食事の充足率と消費（2026-12-29 ユーザー指定）：
// 均等割した各種類について、在庫で賄える割合
// （min(1, 在庫÷必要量)）のうち最も低いものを充足率とする。
// 例：必要100で食糧90しかなければ充足率0.9で、全員の食事経験値が
// 10％減る（端数切り捨て）。下の方の人に皺寄せは行かない。
// 消費は各種類とも在庫の範囲で均等割分まで（補填はしない。
// 一種類だけ尖って減るのは管理の問題、という2026-12-28の指定は維持）。
// 戻り値：{ rate, total, planned, actual }
function consumeAllMemberMealFood(dish, eaterCount) {
  const plan = planAllMemberMealConsumption(dish, eaterCount);
  const resources = ensureResources();
  const keys = getFoodResourceKeys();
  let rate = 1;
  keys.forEach(function (key) {
    if (plan.shares[key] > 0) {
      rate = Math.min(rate, (resources[key] || 0) / plan.shares[key]);
    }
  });
  rate = Math.min(1, Math.max(0, rate));
  const actual = {};
  let actualTotal = 0;
  keys.forEach(function (key) {
    actual[key] = Math.min(plan.shares[key], resources[key] || 0);
    resources[key] -= actual[key];
    actualTotal += actual[key];
  });
  return { rate: rate, total: actualTotal, planned: plan.shares, actual: actual };
}

// 食糧消費の内訳を短い文にする（例：「肉30・魚30・野菜30・穀類30」）。
// 消費0の種類は出さない
function foodConsumptionToText(consumption) {
  return getFoodResourceKeys()
    .filter(function (key) {
      return (consumption[key] || 0) > 0;
    })
    .map(function (key) {
      return getResourceLabel(key) + consumption[key];
    })
    .join("・");
}

// 全員用食事を一括処理する。対象は加入済み全員のうち、
// excludeIds（その日派遣に出発した人）を除いた人
// （休み中・不在中も含む。食べる・食べないの判定はしない）。
// 処理の前に支援設備の食糧供給（applyFacilityFoodSupply）を入れる。
// 食糧消費は数量だけ採用して食糧4種で均等割する
// （planAllMemberMealConsumption）。食糧が不足する場合は
// 下の方の人に皺寄せを行かせず、充足率（均等割の各種類を
// 在庫で賄える割合の最小値）を全員の食事経験値に掛ける
// （2026-12-29 ユーザー指定。端数切り捨て）。個人のスタミナ減は
// 付けない。充足率は state.mealFulfillmentRate に記録し、
// 支援効果にも同じ率が掛かる（support.js）。
// 同じ日に二重処理しない（state.mealProcessedDay で記録）。
// 戻り値：{ dish, ateCount, shortageCount, fulfillmentRate, expTotal,
//           levelUpCount, foodTotal, foodConsumption, supply, lines }
// shortageCount は互換のため残す（不足があった日は対象人数、無ければ0）
function processAllMemberMeals(excludeIds) {
  const summary = {
    dish: null,
    ateCount: 0,
    shortageCount: 0,
    fulfillmentRate: 1,
    expTotal: 0,
    levelUpCount: 0,
    foodTotal: 0,
    foodConsumption: null,
    supply: null,
    lines: [],
  };
  if (!state || state.mealProcessedDay === day) return summary;
  state.mealProcessedDay = day;
  state.mealShortageDay = day;
  state.mealShortageIds = [];

  // 支援設備の供給を先に入れる（その日の食事に使える）
  summary.supply = applyFacilityFoodSupply();
  if (summary.supply.total > 0) {
    summary.lines.push(
      "支援設備の供給：食糧" +
        foodConsumptionToText(summary.supply.shares) +
        "＝計" +
        summary.supply.total +
        "。",
    );
  }

  const dish = getTodaysAllMemberMenuDish();
  summary.dish = dish;
  const excluded = Array.isArray(excludeIds) ? excludeIds : [];
  const targets = adventurers.filter(function (adventurer) {
    return (
      isAdventurerJoined(adventurer) && !excluded.includes(adventurer.id)
    );
  });
  if (targets.length === 0) {
    state.mealFulfillmentDay = day;
    state.mealFulfillmentRate = 1;
    return summary;
  }

  if (!dish) {
    summary.fulfillmentRate = 0;
    summary.shortageCount = targets.length;
    state.mealFulfillmentDay = day;
    state.mealFulfillmentRate = 0;
    summary.lines.push(
      "全員用食事：レシピがないため、" + targets.length + "人とも食事なし。",
    );
    return summary;
  }

  ensureRecipeMealFields(dish);
  const consumption = consumeAllMemberMealFood(dish, targets.length);
  const rate = consumption.rate;
  summary.fulfillmentRate = rate;
  summary.foodTotal = consumption.total;
  summary.foodConsumption = consumption.actual;
  state.mealFulfillmentDay = day;
  state.mealFulfillmentRate = rate;
  if (rate < 1) summary.shortageCount = targets.length;

  targets.forEach(function (adventurer) {
    const result = applyMealEffects(adventurer, dish, false, rate);
    summary.ateCount++;
    summary.expTotal += result.expGain;
    summary.levelUpCount += (result.levelUps || []).length;
  });

  let line =
    "全員用食事：「" +
    dish.name +
    "」を" +
    summary.ateCount +
    "人が食べた（経験値合計+" +
    summary.expTotal;
  if (summary.foodConsumption) {
    line +=
      "、食糧消費 " +
      foodConsumptionToText(summary.foodConsumption) +
      "＝計" +
      summary.foodTotal;
  }
  line += "）。";
  if (rate < 1) {
    line +=
      "食糧が不足し、充足率" +
      Math.floor(rate * 100) +
      "％で全員の食事経験値が減った。";
  }
  if (summary.levelUpCount > 0) {
    line += "レベルアップ" + summary.levelUpCount + "件。";
  }
  summary.lines.push(line);
  return summary;
}
