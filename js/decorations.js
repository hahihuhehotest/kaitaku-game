// ===== このファイルについて =====
// 店の装飾品（製作物）：所持・装備の管理、効果の集計（最大値ルール）、
// 工房での製作欄、店の情報の「装飾品」タブ、冒険者の手土産。
// マスタは data/decorations.json、設定は config.js の装飾品の節。
// 効果そのものの数値はすべて【仮置き】（マスタ側の effect.value）。
//
// 効果の効き先（各ファイルのフック）：
// visitorConcept → tavern.js の来客抽選の重み（広場の宣伝とは別枠で乗算）
// softenBad → pair-events.js の険悪の緩和
// pairExtraBonus → pair-events.js の追加イベント発生率
// generalBonus → tavern.js の一般客の人数（宣伝倍率の前に加算、最後にキャパで切る）
// abilityBoost → dispatch.js のチェックポイント判定のみ（表示には効かない）
// evalBonus → adventurer.js の好み評価の平均
// talkExtra → tavern.js／morning.js の好みの会話・能力の会話の判明数
// infoRegionBonus → regions.js の情報交換（指定した地方のとき）
// infoBonus → regions.js の情報交換
// questRewardBonus → dispatch.js の礼金（キーは旧名のまま）
// moodSave → dispatch.js の機嫌判定（その日1回だけ抽選し、結果を使い回す）
// tagChanceBonus → dishes.js の特殊タグ付与率（調理場の品）
// dishProfitBonus → dishes.js の料理生成時の利益（調理場の品。生成時に焼き込む）

// ===== マスタと所持・装備 =====

// IDから装飾品のマスタを引く（無ければ null）
function getDecorationById(id) {
const item = decorationsData.find(function (decoration) {
return decoration.id === id;
});
return item || null;
}

// その装飾品を持っているか
function isDecorationOwned(id) {
return Boolean(
state &&
isPlainObject(state.decorations) &&
Array.isArray(state.decorations.owned) &&
state.decorations.owned.includes(id),
);
}

// 装飾品を所持品に加える（すでに持っていたら false）
function giveDecoration(id) {
if (!getDecorationById(id) || isDecorationOwned(id)) {
return false;
}

if (!isPlainObject(state.decorations) ||!Array.isArray(state.decorations.owned)) {
state.decorations = { owned: [], equipped: {}};
}
state.decorations.owned.push(id);
saveGame();
return true;
}

// スロットの定義を key から引く（無ければ null）
function getDecorationSlot(slotKey) {
const slot = DECORATION_SLOTS.find(function (candidate) {
return candidate.key === slotKey;
});
return slot || null;
}

// そのスロットが今の増築段階で解放されているか
function isDecorationSlotUnlocked(slot) {
if (!slot) {
return false;
}
const stage =
typeof getExpansionStage === "function"? getExpansionStage(): 0;
return stage >= slot.requiredStage;
}

// そのスロットに装備中の装飾品ID（未装備なら null）
function getEquippedDecorationId(slotKey) {
if (
!state ||
!isPlainObject(state.decorations) ||
!isPlainObject(state.decorations.equipped)
) {
return null;
}
const id = state.decorations.equipped[slotKey];
return typeof id === "string"? id: null;
}

// 装飾品をスロットに装備する（decorationId が null なら外すだけ）
// 置ける場所が違う品、未解放のスロット、持っていない品は装備できない。
// 同じ品が別のスロットに付いていたら、そちらを外してから付け替える。
// 成功したら true
function equipDecoration(slotKey, decorationId) {
const slot = getDecorationSlot(slotKey);
if (!slot ||!isDecorationSlotUnlocked(slot)) {
return false;
}
if (!isPlainObject(state.decorations) ||!isPlainObject(state.decorations.equipped)) {
return false;
}

if (decorationId) {
const item = getDecorationById(decorationId);
if (!item || item.placeType!== slot.placeType ||!isDecorationOwned(decorationId)) {
return false;
}

// 同じ品は1か所にしか置けないので、他のスロットからは外す
DECORATION_SLOTS.forEach(function (otherSlot) {
if (state.decorations.equipped[otherSlot.key] === decorationId) {
state.decorations.equipped[otherSlot.key] = null;
}
});
}

state.decorations.equipped[slot.key] = decorationId || null;
saveGame();
return true;
}

// 今、効果が効いている装飾品の一覧（解放済みスロットに装備中のものだけ）
function getEquippedDecorationItems() {
const items = [];
DECORATION_SLOTS.forEach(function (slot) {
if (!isDecorationSlotUnlocked(slot)) {
return;
}
const id = getEquippedDecorationId(slot.key);
if (!id) {
return;
}
const item = getDecorationById(id);
if (item) {
items.push(item);
}
});
return items;
}

// ===== 効果の集計（同じ効果は最大のものだけが効く） =====

// 数値系の効果の、装備中での最大値（無ければ0）
function getDecorationEffectValue(kind) {
let max = 0;
getEquippedDecorationItems().forEach(function (item) {
if (
item.effect &&
item.effect.kind === kind &&
typeof item.effect.value === "number"
) {
max = Math.max(max, item.effect.value);
}
});
return max;
}

// 能力+の、能力ごとの最大値（無ければ0）。効くのはチェックポイント判定だけ
function getDecorationAbilityBoost(abilityKey) {
let max = 0;
getEquippedDecorationItems().forEach(function (item) {
if (
item.effect &&
item.effect.kind === "abilityBoost" &&
item.effect.ability === abilityKey &&
typeof item.effect.value === "number"
) {
max = Math.max(max, item.effect.value);
}
});
return max;
}

// 指定した地方の情報交換ボーナス（無ければ0）
function getDecorationRegionInfoBonus(area) {
let max = 0;
getEquippedDecorationItems().forEach(function (item) {
if (
item.effect &&
item.effect.kind === "infoRegionBonus" &&
item.effect.area === area &&
typeof item.effect.value === "number"
) {
max = Math.max(max, item.effect.value);
}
});
return max;
}

// 来客抽選での装飾品の重み倍率：その主材が好き（評価が下限以上）な
// visitorConcept の品のうち最大の倍率（無ければ1）
// 広場の宣伝の重みとは別枠で、tavern.js 側で乗算される
function getDecorationVisitorConceptMultiplier(adventurer) {
if (
!adventurer ||
!adventurer.preferences ||
!adventurer.preferences.dish ||
!adventurer.preferences.dish.main
) {
return 1;
}

let multiplier = 1;
getEquippedDecorationItems().forEach(function (item) {
if (!item.effect || item.effect.kind!== "visitorConcept") {
return;
}
const rating = adventurer.preferences.dish.main[item.effect.concept];
if (
typeof rating === "number" &&
rating >= DECORATION_CONCEPT_MIN_RATING &&
typeof item.effect.value === "number"
) {
multiplier = Math.max(multiplier, item.effect.value);
}
});
return multiplier;
}

// ===== 効果の説明文 =====

// 能力キーの表示名を引く
function getDecorationAbilityLabel(abilityKey) {
const field = abilityFields.find(function (candidate) {
return candidate.key === abilityKey;
});
return field? field.label: abilityKey;
}

// 装飾品1つの効果の説明文
function describeDecorationEffect(item) {
if (!item ||!item.effect) {
return "";
}

const effect = item.effect;
const percent = Math.round(effect.value * 100);

switch (effect.kind) {
case "visitorConcept":
return effect.concept + "が好きな冒険者が集まりやすくなる（現在は効果なし）";
case "softenBad":
return "冒険者同士が険悪になっても、" + percent + "％の確率で空気が和らぐ（現在は効果なし）";
case "pairExtraBonus":
return "冒険者同士の良イベントで、追加イベントの発生率 +" + percent + "ポイント（現在は効果なし）";
case "generalBonus":
return "開拓拠点の賑わい +" + effect.value + "（現在は表示のみ）";
case "abilityBoost":
return "調査のチェックポイント判定で" + getDecorationAbilityLabel(effect.ability) + " +" + effect.value;
case "evalBonus":
return "料理と飲み物の好み評価の平均 +" + effect.value;
case "talkExtra":
return "話しかけた時の判明 +" + effect.value + "項目";
case "infoRegionBonus":
return "情報交換で" + effect.area + "の情報量 +" + effect.value;
case "infoBonus":
return "情報交換の情報量 +" + effect.value;
case "questRewardBonus":
return "開拓本部からの礼金 +" + percent + "％";
case "moodSave":
return "食事をしなかった冒険者が、" + percent + "％の確率で不機嫌にならない（現在は効果なし）";
case "tagChanceBonus":
return "料理開発で特殊タグが付く確率 +" + effect.value + "ポイント";
case "dishProfitBonus":
return "料理開発で作る料理の利益 +" + percent + "％（現在は効果なし）";
default:
return "";
}
}

// 今効いている効果のまとめ（最大値適用後。店の情報の「装飾品」タブに出す）
function getActiveDecorationEffectLines() {
const items = getEquippedDecorationItems();
const lines = [];

// 対象ごとに分かれる効果（主材・能力・地方）は、対象ごとに最大をまとめる
const conceptMax = {};
const abilityMax = {};
const areaMax = {};
items.forEach(function (item) {
const effect = item.effect;
if (!effect) {
return;
}
if (effect.kind === "visitorConcept") {
conceptMax[effect.concept] = Math.max(conceptMax[effect.concept] || 0, effect.value);
} else if (effect.kind === "abilityBoost") {
abilityMax[effect.ability] = Math.max(abilityMax[effect.ability] || 0, effect.value);
} else if (effect.kind === "infoRegionBonus") {
areaMax[effect.area] = Math.max(areaMax[effect.area] || 0, effect.value);
}
});
Object.keys(conceptMax).forEach(function (concept) {
lines.push(
describeDecorationEffect({
effect: { kind: "visitorConcept", concept: concept, value: conceptMax[concept]},
}),
);
});
Object.keys(abilityMax).forEach(function (ability) {
lines.push(
describeDecorationEffect({
effect: { kind: "abilityBoost", ability: ability, value: abilityMax[ability]},
}),
);
});
Object.keys(areaMax).forEach(function (area) {
lines.push(
describeDecorationEffect({
effect: { kind: "infoRegionBonus", area: area, value: areaMax[area]},
}),
);
});

// それ以外の効果は、種類ごとに最大のものだけ
[
"softenBad", "pairExtraBonus", "generalBonus", "evalBonus", "talkExtra",
"infoBonus", "questRewardBonus", "moodSave", "tagChanceBonus", "dishProfitBonus",
].forEach(function (kind) {
const value = getDecorationEffectValue(kind);
if (value > 0) {
lines.push(describeDecorationEffect({ effect: { kind: kind, value: value}}));
}
});

return lines;
}

// ===== 工房での製作（旧・商会での購入の置き換え） =====
// 装飾品マスター・設置・全体効果はそのまま流用し、入手だけを
// 工房での製作に替える（2026-12-28 第4段階）。製作コストは
// レア度別の木材・鉄・石＋お金（config.js の
// WORKSHOP_CRAFT_COST_BY_RARITY【仮置き】）。
// sources.commerce がある品だけが製作でき、その condition（地域条件）は
// 製作可否の条件として残す。資源・お金が足りなければ作れず、
// 何も消費しない。

// 工房で製作できる製作物の一覧（sources.commerce がある品だけ。
// 手土産・イベント入手の品は工房には出ない）
function getDecorationCommerceItems() {
return decorationsData.filter(function (item) {
return item.sources && item.sources.commerce;
});
}
// 新しい呼び方（同じもの）
function getWorkshopCraftItems() {
return getDecorationCommerceItems();
}

// 解放条件を満たしているか（条件が無ければ常に true）
// 条件の判定は資材集め部門のレア品と同じ isCommerceConditionMet を使う
function isDecorationCommerceAvailable(item) {
if (!item ||!item.sources ||!item.sources.commerce) {
return false;
}
const condition = item.sources.commerce.condition;
if (!condition) {
return true;
}
return isCommerceConditionMet({ condition: condition});
}

// その製作物の工房での状態："owned"（所持済み）／"available"（作れる）／
// "locked"（条件未達）／"unavailable"（工房では作れない）
function getDecorationShopState(item) {
if (!item) {
return "unavailable";
}
if (isDecorationOwned(item.id)) {
return "owned";
}
if (!item.sources ||!item.sources.commerce) {
return "unavailable";
}
return isDecorationCommerceAvailable(item)? "available": "locked";
}

// 製作コスト（レア度ごと。config.js）【仮置き】
function getWorkshopCraftCost(item) {
const rarity = item && Number.isInteger(item.rarity)? item.rarity: 1;
const clamped = Math.min(5, Math.max(1, rarity));
return WORKSHOP_CRAFT_COST_BY_RARITY[clamped];
}

// 資源の表示名（meals.js の getResourceLabel があれば使う）
function workshopResourceLabel(key) {
if (typeof getResourceLabel === "function") {
return getResourceLabel(key);
}
return { wood: "木材", iron: "鉄", stone: "石" }[key] || key;
}

// 製作コストを1行の文字列にする（例：「木材10・鉄5・石5・5000 G」。
// 0の資源は省く）
function formatWorkshopCraftCost(cost) {
const parts = [];
["wood", "iron", "stone"].forEach(function (key) {
if (cost[key] > 0) {
parts.push(workshopResourceLabel(key) + cost[key]);
}
});
if (cost.money > 0) {
parts.push(cost.money + " G");
}
return parts.length > 0? parts.join("・"): "なし";
}

// 製作に足りない分の文の一覧（足りていれば空配列）
// 例：["木材あと3", "お金あと2000 G"]
function getWorkshopCraftShortages(cost) {
const shortages = [];
["wood", "iron", "stone"].forEach(function (key) {
const owned =
typeof getResourceAmount === "function"? getResourceAmount(key): 0;
if (owned < cost[key]) {
shortages.push(workshopResourceLabel(key) + "あと" + (cost[key] - owned));
}
});
if (money < cost.money) {
shortages.push("お金あと" + (cost.money - money) + " G");
}
return shortages;
}

// 製作物を工房で1つ作る。結果の文章を返す。
// 所持済み・条件未達・資源不足・お金不足のときは作れず、
// 資源もお金も消費しない。作れたらコストを消費して所持に加わり、
// 朝の行動は確定する
function craftDecoration(id) {
const item = getDecorationById(id);

if (!item) {
return "その製作物は取り扱っていません。";
}

if (!item.sources ||!item.sources.commerce) {
return "「" + item.name + "」は工房では作れません。";
}

if (isDecorationOwned(item.id)) {
return "製作物「" + item.name + "」は、もう持っています。";
}

if (!isDecorationCommerceAvailable(item)) {
return (
"製作物「" + item.name + "」は、まだ条件を満たしていません（条件：" +
(item.sources.commerce.conditionText || "不明") + "）。"
);
}

const cost = getWorkshopCraftCost(item);
const shortages = getWorkshopCraftShortages(cost);

if (shortages.length > 0) {
return (
"製作物「" + item.name + "」を作るには " +
formatWorkshopCraftCost(cost) +
" が必要ですが、足りません（不足：" + shortages.join("・") + "）。"
);
}

// ここまで来たら全コストを払える。念のため、消費に失敗したら
// 消費済みの分を戻して、何も消費しない状態で終える
const consumed = [];
let consumeFailed = false;
["wood", "iron", "stone"].forEach(function (key) {
if (consumeFailed || cost[key] <= 0) return;
if (typeof consumeResource === "function" && consumeResource(key, cost[key])) {
consumed.push(key);
} else {
consumeFailed = true;
}
});
if (consumeFailed) {
consumed.forEach(function (key) {
if (typeof addResource === "function") {
addResource(key, cost[key]);
}
});
return "製作物「" + item.name + "」を作れませんでした。（資源が足りません）";
}

money -= cost.money;
giveDecoration(item.id);
markMorningActed();
updateStatus();

addLog(
"工房で製作物「" + item.name + "」（レア度" + item.rarity + "）を作った（" +
formatWorkshopCraftCost(cost) + "）。設置は開拓団の情報からできる。",
);

return (
"工房で製作物「" + item.name + "」（レア度" + item.rarity + "）を作りました（" +
formatWorkshopCraftCost(cost) + "）。設置は開拓団の情報からできます。"
);
}

// 旧名（互換用。製作に置き換えた）
function buyDecoration(id) {
return craftDecoration(id);
}

// ===== 環境特性への対策の製作（2026-12-29） =====
// 炎暑さ対応・毒対応・氷寒さ対応の3種。製作物の設置スロットとは別枠で、
// 作ったら開拓団全体に常時効く（state.countermeasures）。
// コストは config.js の ENVIRONMENT_HAZARDS【仮置き】

// 環境特性への対策を工房で1つ作る。結果の文章を返す。
// 製作済み・資源不足・お金不足のときは作れず、何も消費しない
function craftCountermeasure(hazardKey) {
const def =
typeof getEnvironmentHazardDef === "function"
? getEnvironmentHazardDef(hazardKey)
: null;
if (!def) {
return "その対策は取り扱っていません。";
}
if (
typeof hasEnvironmentCountermeasure === "function" &&
hasEnvironmentCountermeasure(hazardKey)
) {
return "「" + def.counterName + "」は、もう作っています。";
}
const cost = def.cost;
const shortages = getWorkshopCraftShortages(cost);
if (shortages.length > 0) {
return (
"「" +
def.counterName +
"」を作るには " +
formatWorkshopCraftCost(cost) +
" が必要ですが、足りません（不足：" +
shortages.join("・") +
"）。"
);
}
const consumed = [];
let consumeFailed = false;
["wood", "iron", "stone"].forEach(function (key) {
if (consumeFailed || cost[key] <= 0) return;
if (typeof consumeResource === "function" && consumeResource(key, cost[key])) {
consumed.push(key);
} else {
consumeFailed = true;
}
});
if (consumeFailed) {
consumed.forEach(function (key) {
if (typeof addResource === "function") {
addResource(key, cost[key]);
}
});
return "「" + def.counterName + "」を作れませんでした。（資源が足りません）";
}
money -= cost.money;
if (!isPlainObject(state.countermeasures)) {
state.countermeasures = {};
}
state.countermeasures[hazardKey] = true;
markMorningActed();
updateStatus();
saveGame();
addLog(
"工房で「" +
def.counterName +
"」を作った（" +
formatWorkshopCraftCost(cost) +
"）。" +
def.label +
"の厳しい場所でも通常のスタミナ消費で調査できるようになった。",
);
return (
"工房で「" +
def.counterName +
"」を作りました（" +
formatWorkshopCraftCost(cost) +
"）。" +
def.description
);
}

// 工房の一覧の対策の行を作る
function buildCountermeasureRow(def) {
const row = document.createElement("div");
row.className = "market-option";
const owned =
typeof hasEnvironmentCountermeasure === "function" &&
hasEnvironmentCountermeasure(def.key);
const shortages = owned ? [] : getWorkshopCraftShortages(def.cost);
const head = document.createElement("p");
head.textContent =
def.counterName +
"（" +
def.label +
"対策）：製作コスト " +
formatWorkshopCraftCost(def.cost);
row.appendChild(head);
const effectLine = document.createElement("p");
effectLine.textContent = "効果：" + def.description;
row.appendChild(effectLine);
const statusLine = document.createElement("p");
if (owned) {
statusLine.textContent = "製作済みです。開拓団全体に効いています。";
} else if (shortages.length === 0) {
statusLine.textContent = "製作できます。";
} else {
statusLine.textContent =
"材料・お金が足りません（不足：" + shortages.join("・") + "）。";
}
row.appendChild(statusLine);
if (!owned) {
const button = document.createElement("button");
button.type = "button";
button.textContent =
shortages.length === 0
? "「" + def.counterName + "」を作る（" + formatWorkshopCraftCost(def.cost) + "）"
: "材料・お金が足りません";
button.disabled = shortages.length > 0;
button.addEventListener("click", function () {
craftCountermeasureFromList(def.key);
});
row.appendChild(button);
}
return row;
}

// 工房の一覧から対策を作る（ボタンの処理）
function craftCountermeasureFromList(hazardKey) {
const result = document.getElementById("commerceResult");
if (phase !== "commerce") {
if (result) {
result.textContent = "今は工房にいません。";
result.hidden = false;
}
return;
}
const message = craftCountermeasure(hazardKey);
if (result) {
result.textContent = message;
result.hidden = false;
}
renderCommerceLists();
updateStatus();
}

// 工房の一覧の製作物の行を作る
function buildDecorationCommerceRow(item) {
const row = document.createElement("div");
row.className = "market-option";

const cost = getWorkshopCraftCost(item);
const shopState = getDecorationShopState(item);
const shortages =
shopState === "available"? getWorkshopCraftShortages(cost): [];

const head = document.createElement("p");
head.textContent =
item.name +
"（" + (DECORATION_PLACE_LABELS[item.placeType] || item.placeType) +
"・レア度" + item.rarity + "）：製作コスト " + formatWorkshopCraftCost(cost);
row.appendChild(head);

const effectLine = document.createElement("p");
effectLine.textContent = "効果：" + describeDecorationEffect(item);
row.appendChild(effectLine);

const statusLine = document.createElement("p");

if (shopState === "owned") {
statusLine.textContent = "所持済みです。設置は開拓団の情報からできます。";
} else if (shopState === "available" && shortages.length === 0) {
statusLine.textContent = "製作できます。";
} else if (shopState === "available") {
statusLine.textContent =
"材料・お金が足りません（不足：" + shortages.join("・") + "）。";
} else {
statusLine.textContent =
"まだ製作できません（条件：" + (item.sources.commerce.conditionText || "不明") + "）。";
}
row.appendChild(statusLine);

if (shopState === "available") {
const button = document.createElement("button");
button.type = "button";
button.textContent =
shortages.length === 0
? "「" + item.name + "」を作る（" + formatWorkshopCraftCost(cost) + "）"
: "材料・お金が足りません";
button.disabled = shortages.length > 0;
button.addEventListener("click", function () {
purchaseDecorationFromList(item.id);
});
row.appendChild(button);
}

return row;
}

// 工房画面の製作物リストを描く（commerce.js の renderCommerceLists から呼ばれる）
function renderDecorationCommerceList() {
const box = document.getElementById("commerceDecorations");
if (!box) {
return;
}

box.replaceChildren();

// 環境特性への対策3種を先頭に出す（設置スロットとは別枠）
const counterHeading = document.createElement("h4");
counterHeading.textContent = "環境対策（開拓団全体に常時効く）";
box.appendChild(counterHeading);
ENVIRONMENT_HAZARDS.forEach(function (def) {
box.appendChild(buildCountermeasureRow(def));
});
const craftHeading = document.createElement("h4");
craftHeading.textContent = "製作物（設置して使う）";
box.appendChild(craftHeading);

const items = getDecorationCommerceItems();
if (items.length === 0) {
const empty = document.createElement("p");
empty.textContent = "今は製作できるものがありません。";
box.appendChild(empty);
return;
}

items.forEach(function (item) {
box.appendChild(buildDecorationCommerceRow(item));
});
}
// 新しい呼び方（同じもの）
function renderWorkshopCraftList() {
renderDecorationCommerceList();
}

// 工房の一覧から製作物を作る（ボタンの処理）
function purchaseDecorationFromList(id) {
const result = document.getElementById("commerceResult");

if (phase!== "commerce") {
if (result) {
result.textContent = "今は工房にいません。";
result.hidden = false;
}
return;
}

const message = craftDecoration(id);

if (result) {
result.textContent = message;
result.hidden = false;
}

renderCommerceLists();
updateStatus();
}
// 新しい呼び方（同じもの）
function craftDecorationFromList(id) {
purchaseDecorationFromList(id);
}

// ===== 冒険者の手土産 =====

// 派遣調査の完了時に呼ばれる。友好度が高いほど確率が上がる【仮置き】
// gift 区分の未所持品からランダムに1つもらう。もらえたら装飾品、無ければ null
function maybeGiveDecorationGift(adventurer) {
if (!adventurer) {
return null;
}

const friendship =
typeof getFriendship === "function"? getFriendship(adventurer.id): 0;
const chance = Math.min(
DECORATION_GIFT_CHANCE_MAX,
friendship * DECORATION_GIFT_CHANCE_PER_FRIENDSHIP,
);

if (chance <= 0 || Math.random() >= chance) {
return null;
}

const candidates = decorationsData.filter(function (item) {
return item.sources && item.sources.gift &&!isDecorationOwned(item.id);
});

if (candidates.length === 0) {
return null;
}

const item = pickRandom(candidates);
giveDecoration(item.id);

addLog(
adventurer.name + "が手土産に「" + item.name + "」を持ってきてくれた。" +
"開拓団の情報の「製作物」タブで設置できる。",
);
pushTelop(
adventurer.name + "が手土産に「" + item.name + "」を持ってきてくれた",
);

return item;
}

// ===== 店の情報の「装飾品」タブ =====

// 装飾品タブの中身を作る（ui.js の renderShopInfo から呼ばれる）
// スロット一覧（解放状態＋装備のプルダウン）、今効いている効果、
// 未装備の所持品の一覧を出す
function buildShopDecorationsPanel(container) {
const heading = document.createElement("h4");
heading.textContent = "店の装飾品";
container.appendChild(heading);

const note = document.createElement("p");
note.textContent =
"装飾品を店に設置すると、効果が得られます。同じ効果は重ねがけできず、" +
"一番大きいものだけが効きます。付け替えは自由です。";
container.appendChild(note);

// スロット一覧
DECORATION_SLOTS.forEach(function (slot) {
const box = document.createElement("div");
box.className = "info-box";

const title = document.createElement("p");
const unlocked = isDecorationSlotUnlocked(slot);
title.textContent =
"【" + slot.label + "】" +
(unlocked ? "" : "（増築段階" + slot.requiredStage + "で解放）");
box.appendChild(title);

if (!unlocked) {
container.appendChild(box);
return;
}

const select = document.createElement("select");
select.className = "decoration-slot-select";

const noneOption = document.createElement("option");
noneOption.value = "";
noneOption.textContent = "（なし）";
select.appendChild(noneOption);

// 所持している、同じ場所に置ける品だけが候補になる
decorationsData
.filter(function (item) {
return item.placeType === slot.placeType && isDecorationOwned(item.id);
})
.forEach(function (item) {
const option = document.createElement("option");
option.value = item.id;

// 別のスロットに設置中の品は、その旨を出す（選ぶと付け替わる）
let suffix = "";
DECORATION_SLOTS.forEach(function (otherSlot) {
if (getEquippedDecorationId(otherSlot.key) === item.id && otherSlot.key!== slot.key) {
suffix = "（" + otherSlot.label + "に設置中）";
}
});
option.textContent =
item.name + "（レア度" + item.rarity + "）：" + describeDecorationEffect(item) + suffix;
select.appendChild(option);
});

select.value = getEquippedDecorationId(slot.key) || "";
select.addEventListener("change", function () {
equipDecoration(slot.key, select.value || null);
renderShopInfo();
updateStatus();
});
box.appendChild(select);

container.appendChild(box);
});

// 今効いている効果
const effectsHeading = document.createElement("h4");
effectsHeading.textContent = "今効いている効果";
container.appendChild(effectsHeading);

const effectLines = getActiveDecorationEffectLines();
container.appendChild(
createShopInfoBox(
effectLines.length > 0? effectLines: ["（装飾品の効果は、まだ何も効いていません）"],
),
);

// 未装備の所持品
const unequippedHeading = document.createElement("h4");
unequippedHeading.textContent = "所持している装飾品（未設置）";
container.appendChild(unequippedHeading);

const equippedIds = DECORATION_SLOTS.map(function (slot) {
return getEquippedDecorationId(slot.key);
});
const unequippedLines = decorationsData
.filter(function (item) {
return isDecorationOwned(item.id) &&!equippedIds.includes(item.id);
})
.map(function (item) {
return (
item.name +
"（" + (DECORATION_PLACE_LABELS[item.placeType] || item.placeType) +
"・レア度" + item.rarity + "）：" + describeDecorationEffect(item)
);
});
container.appendChild(
createShopInfoBox(
unequippedLines.length > 0? unequippedLines: ["（未設置の所持品はありません）"],
),
);
}
