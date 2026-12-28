// ===== このファイルについて =====
// 朝の行動（2026-12-28 開拓指揮者リデザイン第4段階で置き換え）。
// 行き先と内部 phase（旧画面の流用）の対応：
//   食堂に行く（cook）→レシピ開発（既存の料理開発）
//   資源集め部門（market）→入手報告を受ける（食糧・資材＋新しい種類）
//   資材集め部門（commerce, dept "materials"）→話をする＋少しレアな品の候補
//   調査部門（commerce, dept "survey"）→調査報告を受ける
//   工房（commerce, dept "workshop"）→製作物を作る（decorations.js）
//   広場（plaza）→加入済み冒険者との会話
//   行商人（backAlley、10の倍数日）→珍しい品を買う
// 市場・宣伝・商会救済は廃止。部門モードは commerce.js の
// グローバル変数 commerceDeptMode で保持する。

// ===== 朝の行動の選択 =====

// 今日選べる朝の行動の一覧を返す
function getMorningActions() {
  let list = MORNING_ACTIONS.slice();

  if (day % 10 === 0) {
    list = list.concat(TEN_DAY_MORNING_ACTIONS);
  }

  return list;
}

// 旧セーブの宣伝効果を消す（宣伝は廃止。state.advertising が
// 残っていても壊れず、効果も続かないようにする）
function clearLegacyAdvertising() {
  if (!state || !state.advertising) return;

  const advertising = state.advertising;
  if (
    advertising.marketDaysLeft > 0 ||
    advertising.plazaDaysLeft > 0 ||
    advertising.plazaConcept
  ) {
    advertising.marketDaysLeft = 0;
    advertising.plazaDaysLeft = 0;
    advertising.plazaConcept = null;
    if (typeof saveGame === "function") saveGame();
  }
}

// 画面セクションの見出し（h2）の文言を差し替える
// （index.html の見出しに id が無いため、セクション内から引く。
//   見つからなければ何もしない）
function setSectionHeading(sectionId, text) {
  const section = document.getElementById(sectionId);
  if (!section || typeof section.querySelector !== "function") return;
  const heading = section.querySelector("h2");
  if (heading) heading.textContent = text;
}

// 朝の行動のボタンを作り直す
function renderMorningActions() {
  clearLegacyAdvertising();

  const container = document.getElementById("morningActions");
  container.replaceChildren();

  getMorningActions().forEach(function (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.addEventListener("click", function () {
      morning(action);
    });
    container.appendChild(button);
  });

  renderMorningHighlights();
}

// 朝画面の上部「今日の要点」（該当するものだけ、最大3行）
function renderMorningHighlights() {
  const box = document.getElementById("morningHighlights");
  if (!box) return;

  const lines = [];

  const requests =
    typeof getShopRequests === "function" ? getShopRequests() : [];
  if (requests.length > 0) {
    const nearest = Math.min.apply(
      null,
      requests.map(function (r) {
        return typeof r.deadlineTurns === "number" ? r.deadlineTurns : 99;
      }),
    );
    lines.push(
      "開拓団長への依頼が" + requests.length + "件（最短の期限 あと" + nearest + "日）",
    );
  }

  if (typeof canExpand === "function" && canExpand()) {
    lines.push("施設を拡張できます（開拓団の情報「施設・拡張」タブ）");
  }

  if (
    typeof getDishServeSlots === "function" &&
    typeof getDrinkServeSlots === "function" &&
    typeof getSelectedDishes === "function" &&
    typeof getSelectedDrinks === "function"
  ) {
    const dishSlots = getDishServeSlots();
    const drinkSlots = getDrinkServeSlots();
    const dishCount = getSelectedDishes().length;
    const drinkCount = getSelectedDrinks().length;
    const emptyParts = [];
    if (dishCount < dishSlots)
      emptyParts.push("料理の枠が" + (dishSlots - dishCount) + "つ空いています");
    if (drinkCount < drinkSlots)
      emptyParts.push("飲み物の枠が" + (drinkSlots - drinkCount) + "つ空いています");
    if (emptyParts.length > 0) {
      lines.push("メニューの" + emptyParts.join("、"));
    }
  }

  box.textContent = lines.slice(0, 3).join("\n");
  box.hidden = lines.length === 0;
}

// 朝の行動を選んだときの処理
// 「食堂に行く」はレシピ開発の画面、「資源集め部門に行く」は
// 資源集め部門の画面、「資材集め部門／調査部門／工房に行く」は
// commerce 画面（部門モードを切り替える）、「広場に行く」は広場の
// 画面、「行商人に会う」は行商人の画面、それ以外は次の準備へ進む
function morning(action) {
  if (phase !== "morning") return;

  addLog(day + "日目：朝の行動「" + action.label + "」。");

  if (action.type === "cook") {
    phase = "cooking";
    setSectionHeading("cookingSection", "食堂でレシピ開発");
    updateCookingScreen();
  } else if (action.type === "market") {
    phase = "market";
    resetMarketScreen();
  } else if (action.type === "commerce") {
    phase = "commerce";
    // 部門モード（commerce.js のグローバル変数。ui.js も参照できる）
    commerceDeptMode =
      action.dept && COMMERCE_DEPT_MODES[action.dept]
        ? action.dept
        : "materials";
    resetCommerceScreen();
  } else if (action.type === "plaza") {
    phase = "plaza";
    resetPlazaScreen();
  } else if (action.type === "backAlley") {
    phase = "backAlley";
    resetBackAlleyScreen();
  } else {
    phase = "preparation";
    processDailyShopRequests();
    updateMenuPreview();
    updatePreparationState();
  }

  updateStatus();
}

// ===== 朝の行動の「戻る」 =====
// 行き先（食堂・資源集め部門・資材集め部門／調査部門／工房・広場・
// 行商人）の画面からは、何かを実行するまでは朝の行動の選択に戻って
// 選び直せる。何かを実行した時点で、その日の朝の行動は確定し、
// 戻れなくなる（戻るボタンが消える）。
// 「実行した」とみなすのは、成果や消費が発生したとき：
//   食堂：レシピを1品でも開発したとき
//   資源集め部門：入手報告を受けたとき（食糧・資材が入る）
//   資材集め部門：話をして手がかりが得られたとき、
//         レアな食材・飲み物の購入が成功したとき
//   調査部門：調査報告を受けたとき
//   工房：製作物を作ったとき
//   行商人：香辛料・飲み物の購入が成功したとき
//   広場：噂話で冒険者の情報が分かったとき、冒険者との会話を
//         実行したとき（広場の行動は、このうち1つだけ）
// （条件未達・所持金不足・材料不足で買えなかった／作れなかった場合、
//   話をして何も聞けなかった場合、広場の噂話で何も分からなかった
//   場合は、実行したことにならない）
// この変数は保存しない（その日の朝だけの話。cookedThisVisit と同じ扱い）
var morningActed = false;

// 朝の行動が確定したことにする（行き先で成果・消費が発生したときに呼ぶ）
function markMorningActed() {
  morningActed = true;
  refreshMorningBackButtons();
}

// 「朝の行動に戻る」ボタンの表示をそろえる
// （行き先の画面にいて、まだ何も実行していないときだけ出す）
function refreshMorningBackButtons() {
  const canBack =
    !morningActed &&
    (phase === "cooking" ||
      phase === "market" ||
      phase === "commerce" ||
      phase === "plaza" ||
      phase === "backAlley");

  [
    "backToMorningFromCookingButton",
    "backToMorningFromMarketButton",
    "backToMorningFromCommerceButton",
    "backToMorningFromPlazaButton",
    "backToMorningFromBackAlleyButton",
  ].forEach(function (id) {
    const button = document.getElementById(id);
    if (button) button.hidden = !canBack;
  });
}

// 「朝の行動に戻る」ボタンの処理
// 何かを実行したあとは戻れない。戻った場合、朝の行動は未消費のままなので、
// 別の行き先を選べる（行き先の画面は、入り直したときに作り直される）
function backToMorning() {
  if (morningActed) return;
  if (
    phase !== "cooking" &&
    phase !== "market" &&
    phase !== "commerce" &&
    phase !== "plaza" &&
    phase !== "backAlley"
  ) {
    return;
  }

  phase = "morning";
  addLog(day + "日目：朝の行動を選び直すことにした。");
  updateStatus();
}

// ===== 資源集め部門（旧・市場画面） =====

// その品が今、入手報告の候補に入っているか
// 入手経路が market（acquisition.route が "market"）の品だけが対象で、
// 地域連動品（area と minInfo があるもの）は、その地方の情報度が
// minInfo 以上になってから候補に加わる（2026-12-12 ユーザー決定）
function isMarketItemAvailable(item) {
  const acq = item.acquisition;
  if (!acq || acq.route !== "market") return false;
  if (acq.area) {
    return getRegionProgress(acq.area).info >= acq.minInfo;
  }
  return true;
}

// 入手報告の新しい種類：候補に入っていて、まだ持っていない
// 食材・調味料・飲み物から、ランダムに1つ手に入れる（旧・市場の買い物）
// 飲み物は「新しい種類を入手」する扱い（すでに持っている種類は
// 候補にならない）。お金はかからない
// 手に入れたものを返す（候補がなければ null）
function buyRandomMaterial() {
  const candidates = [];

  [
    ["ingredients", "食材", ingredients],
    ["seasonings", "調味料", seasonings],
    ["drinks", "飲み物", drinks],
  ].forEach(function (def) {
    def[2].forEach(function (item) {
      if (
        isMarketItemAvailable(item) &&
        isItemUnlocked(def[0], item.id) &&
        !isItemOwned(def[0], item.id)
      ) {
        candidates.push({ kind: def[0], kindLabel: def[1], item: item });
      }
    });
  });

  if (candidates.length === 0) {
    return null;
  }

  const picked = pickRandom(candidates);

  if (giveItem(picked.kind, picked.item.id) === false) {
    return null;
  }

  return picked;
}

// 資源集め部門の画面を開いたときの準備（選択肢を出し、結果の表示は隠す）
function resetMarketScreen() {
  setSectionHeading("marketSection", "資源集め部門");

  const prompt = document.getElementById("marketPrompt");
  prompt.textContent = "資源集め部門で何をしますか？";
  prompt.hidden = false;

  renderMarketOptions();

  document.getElementById("marketOptions").hidden = false;
  document.getElementById("marketResult").hidden = true;
  document.getElementById("finishMarketButton").hidden = true;
}

// 資源集め部門で選べる行動のボタンを作る（説明つき）
function renderMarketOptions() {
  const container = document.getElementById("marketOptions");
  container.replaceChildren();

  RESOURCE_DEPT_OPTIONS.forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.addEventListener("click", function () {
      chooseMarketOption(option);
    });

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// ===== 資材集め部門：話をする（旧・市場の噂話） =====

// 資材集め部門の候補品の解放条件が指す地域が解放済みかを返す。
// 現在の条件種別（areaInfo／placeSurvey／development）はすべて地域を
// 持つ。地域を特定できない条件は、未開拓地域の名前や品名を先に
// 明かさないよう、噂の候補から外す。
function isMarketRumorCommerceConditionAreaUnlocked(condition) {
  if (
    !condition ||
    !["areaInfo", "placeSurvey", "development"].includes(condition.type) ||
    typeof condition.area !== "string" ||
    condition.area === ""
  ) {
    return false;
  }

  return isAreaUnlocked(condition.area);
}

// 噂話のヒント文を作る。候補は2種類：
// ①資材集め部門の少しレアな食材・調味料・飲み物のうち、解放条件があり、まだ持っていないもの
//   （条件なしの基本品は最初から買えるので、ヒントの対象にしない）。
//   条件が指す地域が未開拓のものも、名前や品名を先に明かさないよう外す。
//   解放条件の種類ごとに、config の MARKET_RUMOR_TEXTS のテンプレートへ、
//   品物の名前・地方名・場所名を差し込む（条件の数値そのものは言わない）。
//   場所条件でも、その場所が未発見の間は場所名を伏せて地域名だけ言う。
// ②地域限定イベント（region-events.js）のうち、解放済み地域の未入手のもの。
//   地域・場所のヒントだけを言い、発生条件の数字は出さない。
// 両方の候補があるときは MARKET_RUMOR_REGION_EVENT_CHANCE の確率で②、
// それ以外は①。対象が無ければ null
function buildMarketRumorText() {
  const unowned = getCommerceEntries().filter(function (entry) {
    return (
      entry.condition &&
      isMarketRumorCommerceConditionAreaUnlocked(entry.condition) &&
      !isItemOwned(commerceStateKind(entry), entry.id)
    );
  });
  const regionEvents =
    typeof getMarketRumorRegionEvents === "function"
      ? getMarketRumorRegionEvents()
      : [];

  if (unowned.length === 0 && regionEvents.length === 0) return null;

  const useRegionEvent =
    regionEvents.length > 0 &&
    (unowned.length === 0 ||
      Math.random() < MARKET_RUMOR_REGION_EVENT_CHANCE);

  if (useRegionEvent) {
    const rumor = buildRegionEventRumor(pickRandom(regionEvents));
    return { entry: null, event: rumor.event, name: rumor.name, text: rumor.text };
  }

  const entry = pickRandom(unowned);
  const master = getCommerceMasterItem(entry);
  const name = master ? master.name : entry.name;
  const condition = entry.condition || {};

  const placeDiscovered =
    condition.type === "placeSurvey" &&
    Number.isInteger(condition.placeIndex) &&
    getRegionPlace(condition.area, condition.placeIndex) !== null &&
    isPlaceUnlocked(condition.area, condition.placeIndex);

  let texts = MARKET_RUMOR_TEXTS[condition.type];

  if (condition.type === "placeSurvey" && !placeDiscovered) {
    // 未発見の場所名は伏せ、地域名だけのヒントにする
    texts = MARKET_RUMOR_TEXTS.areaInfo;
  } else if (condition.type === "placeSurvey" && entry.kind === "ingredient") {
    texts = MARKET_RUMOR_TEXTS.placeSurveyIngredient;
  }

  if (!texts) texts = MARKET_RUMOR_TEXTS.areaInfo;

  const place = placeDiscovered
    ? getRegionPlaceName(condition.area, condition.placeIndex)
    : "";

  const text = pickRandom(texts)
    .split("{name}")
    .join(name)
    .split("{area}")
    .join(condition.area || "")
    .split("{place}")
    .join(place || "");

  return { entry: entry, event: null, name: name, text: text };
}

// 資材集め部門の「話をする」の中身（chooseCommerceOption から呼ばれる）。
// 手がかりが得られたら朝の行動は確定する。未所持のレアが無くて
// 何も聞けなかった場合は、確定しない（朝の行動に戻れる）
function listenToMarketRumor() {
  const rumor = buildMarketRumorText();

  if (rumor === null) {
    return "資材集め部門で話を聞いたが、目新しい話は聞けなかった。（手がかりのある品は、もうすべて持っている）";
  }

  // 聞いた品の名前を図鑑（世界の情報）に記録する（encyclopedia.js）
  if (rumor.entry) {
    recordRumoredItem(commerceStateKind(rumor.entry), rumor.entry.id);
  } else if (rumor.event && rumor.event.reward) {
    recordRumoredItem(
      regionEventStateKind(rumor.event.reward.kind),
      rumor.event.reward.id
    );
  }

  pushTelop("資材集め部門で「" + rumor.name + "」の手がかりを聞いた");

  // ヒントが得られたら実行したことにする（朝の行動は確定し、戻れなくなる）
  markMorningActed();

  return "資材集め部門で話を聞いた。\n「" + rumor.text + "」";
}

// 資源集め部門で行動を選んだときの処理
// 「入手報告を受ける」：食糧（ランダムな1種に RESOURCE_DEPT_FOOD_GAIN）と
// 資材（木材・鉄・石のランダムな1種に RESOURCE_DEPT_MATERIAL_GAIN）が入り、
// 新しい食材・調味料・飲み物の種類が1つ手に入る（旧・市場の買い物の流用）。
// ついでに聞いた話で、地方の情報も少し集まる（regions.js の applyMarketRumor）
function chooseMarketOption(option) {
  if (phase !== "market") return;

  let message = "";

  if (option.id === "report") {
    const bought = buyRandomMaterial();

    // 食糧と資材の入手【仮置き：config】
    // 支援配置の資源集めとは重ならない、朝の行動1回ぶんの量
    const gainLines = [];
    if (typeof addResource === "function") {
      const foodDefs = RESOURCE_DEFS.filter(function (def) {
        return def.kind === "food";
      });
      const materialDefs = RESOURCE_DEFS.filter(function (def) {
        return def.kind === "material";
      });
      const foodDef = pickRandom(foodDefs);
      const materialDef = pickRandom(materialDefs);
      addResource(foodDef.key, RESOURCE_DEPT_FOOD_GAIN);
      addResource(materialDef.key, RESOURCE_DEPT_MATERIAL_GAIN);
      gainLines.push(
        "食糧として" + foodDef.label + "を" + RESOURCE_DEPT_FOOD_GAIN + "入手した。",
      );
      gainLines.push(
        "資材として" +
          materialDef.label +
          "を" +
          RESOURCE_DEPT_MATERIAL_GAIN +
          "入手した。",
      );
      if (typeof saveGame === "function") saveGame();
    }

    if (bought && bought.kind === "drinks") {
      message =
        "資源集め部門で入手報告を受け、新しい飲み物「" +
        bought.item.name +
        "」（レア度" +
        bought.item.rarity +
        "）を手に入れた。出せる飲み物の種類が増えた。" +
        (bought.item.description ? "\n" + bought.item.description : "");
    } else if (bought) {
      message =
        "資源集め部門で入手報告を受け、" +
        bought.kindLabel +
        "「" +
        bought.item.name +
        "」（レア度" +
        bought.item.rarity +
        "）を手に入れた。\n" +
        bought.item.description;
    } else {
      message =
        "資源集め部門で入手報告を受けた。新しい食材・調味料・飲み物の種類は、" +
        "もう残っていないらしい。（地方の情報が集まると、候補が増えるらしい）";
    }

    if (gainLines.length > 0) {
      message += "\n" + gainLines.join("\n");
    }

    // 入手報告のついでに聞いた話で、地方の情報が少し集まる（regions.js）
    message += "\n" + applyMarketRumor();

    // 手に入れたものはテロップでも知らせる（詳細は結果と記録に残る）
    if (bought) {
      pushTelop(
        bought.kind === "drinks"
          ? "資源集め部門で新しい飲み物「" + bought.item.name + "」を手に入れた"
          : "資源集め部門で" +
              bought.kindLabel +
              "「" +
              bought.item.name +
              "」を手に入れた",
      );
    } else if (gainLines.length > 0) {
      pushTelop("資源集め部門で食糧と資材の入手報告を受けた");
    }

    // 入手報告は食糧・資材が入るので、実行したことにする
    // （朝の行動は確定し、戻れなくなる）
    markMorningActed();
  } else {
    message = "「" + option.label + "」を選んだ。（効果は未実装）";
  }

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  document.getElementById("marketPrompt").hidden = true;
  document.getElementById("marketOptions").hidden = true;

  const resultBox = document.getElementById("marketResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  document.getElementById("finishMarketButton").hidden = false;

  // 選択肢から結果の表示に切り替わったら先頭に戻す
  scrollToTop();
}

// 次へ進むボタンの処理（資源集め部門から次の準備へ）
function finishMarket() {
  if (phase !== "market") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}

// ===== 資材集め部門／調査部門／工房（旧・商会画面） =====
// 部門モードは commerceDeptMode（commerce.js のグローバル変数）。
// 見出し・説明文は config.js の COMMERCE_DEPT_MODES、選択肢は
// getCommerceOptions(mode)、タブ・リストは commerce.js が描く。

// commerce 画面を開いたときの準備（部門モードに合わせて見出し・
// 選択肢・タブ・リストを出し、結果の表示は隠す）
// リストで買い物・製作だけして終えることもあるので、次へ進むボタンは
// 最初から出しておく
function resetCommerceScreen() {
  const modeDef =
    COMMERCE_DEPT_MODES[commerceDeptMode] || COMMERCE_DEPT_MODES.materials;

  setSectionHeading("commerceSection", modeDef.label);

  const prompt = document.getElementById("commercePrompt");
  prompt.textContent = modeDef.prompt;
  prompt.hidden = false;

  // 工房の製作物パネルの見出し・説明（index.html の文言を上書きする）
  const decorationPanel = document.getElementById("commercePanelDecoration");
  if (decorationPanel && typeof decorationPanel.querySelector === "function") {
    const panelHeading = decorationPanel.querySelector("h3");
    if (panelHeading) panelHeading.textContent = "製作物";
    const panelNote = decorationPanel.querySelector("p");
    if (panelNote) {
      panelNote.textContent =
        "資源とお金を使って作る品です。設置すると全体に効果が得られます。" +
        "条件のある品は、条件を満たすと作れるようになります。";
    }
  }

  // 部門ごとに最初に出すタブを決める（タブ自体の切り替えは commerce.js）
  commerceTab = commerceDeptMode === "workshop" ? "decoration" : "ingredient";

  renderCommerceOptions();
  renderCommerceLists();

  document.getElementById("commerceOptions").hidden = false;
  document.getElementById("commerceResult").hidden = true;
  document.getElementById("finishCommerceButton").hidden = false;
  // 上部のボタンはリストが長い資材集め部門・工房だけ。
  // 調査部門はリストが無く、上下に並ぶと重複して見えるため出さない
  document.getElementById("finishCommerceButtonTop").hidden =
    commerceDeptMode === "survey";
}

// commerce 画面で選べる行動のボタンを作る（説明つき。部門モードごと）
function renderCommerceOptions() {
  const container = document.getElementById("commerceOptions");
  container.replaceChildren();

  getCommerceOptions(commerceDeptMode).forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.addEventListener("click", function () {
      chooseCommerceOption(option);
    });

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// commerce 画面で行動を選んだときの処理
// 資材集め部門の選択肢は「話をする」だけ（少しレアな食材・飲み物は、
// 画面の候補リストから買う。commerce.js）。
// 調査部門の選択肢は「調査報告を受ける」だけ（regions.js）。
// 工房に選択肢は無く、製作物のリストから作る（decorations.js）。
function chooseCommerceOption(option) {
  if (phase !== "commerce") return;

  let message = "";

  if (option.id === "talk") {
    // 話をする：手がかりが得られたときだけ、実行したことにする
    // （listenToMarketRumor の中で markMorningActed する）
    message = listenToMarketRumor();
  } else if (option.id === "buyInfo") {
    // 調査報告を受ける（お金が足りなければ何も消費しない。regions.js）
    message = buyRegionInfo();

    // 報告を受けられたときだけ、要点をテロップでも知らせる
    if (message.startsWith("調査部門で調査報告を受けた")) {
      pushTelop(message.split("。")[0] + "。");

      // 報告を受けられたら実行したことにする
      // （所持金不足で受けられなかった場合は、まだ戻れる）
      markMorningActed();
    }
  } else {
    message = "「" + option.label + "」を選んだ。（効果は未実装）";
  }

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  document.getElementById("commercePrompt").hidden = true;
  document.getElementById("commerceOptions").hidden = true;

  const resultBox = document.getElementById("commerceResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  document.getElementById("finishCommerceButton").hidden = false;
  // 上部のボタンはリストが長い資材集め部門・工房だけ（調査部門は重複回避）
  document.getElementById("finishCommerceButtonTop").hidden =
    commerceDeptMode === "survey";

  // 話・調査報告で地域の情報・調査が進み、候補の解放条件を新たに
  // 満たすことがあるので、リストを最新の状態に描き直す
  // （リスト自体は隠さない）
  renderCommerceLists();

  // 選択肢から結果の表示に切り替わったら先頭に戻す
  scrollToTop();
}

// 次へ進むボタンの処理（commerce 画面から次の準備へ）
function finishCommerce() {
  if (phase !== "commerce") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}


// ===== 行商人（旧・裏路地画面） =====
// 10の倍数日（10日目・20日目・30日目…）の朝だけ会える、危険を犯して
// 船で単独で来た行商人。できることは物の購入のみで、「香辛料を買う」
// （行商人限定の香辛料5種）と「飲み物を買う」（行商人限定の飲み物4種）
// から選ぶ。品物はレア度3〜4で、価格は高め【仮置き：config】。
// 複数購入でき、1つでも買えたら朝の行動は確定する
// （朝の行動に戻れなくなる）。所持金不足・所持済みでは買えない。

// 行商人で表示中の品目（"seasonings" / "drinks"。未選択は null）
var backAlleySelectedKind = null;

// 行商人の品物一覧を返す（kind は "seasonings" / "drinks"）
function getBackAlleyItems(kind) {
  const list = kind === "seasonings" ? seasonings : drinks;
  return list.filter(function (item) {
    return item.acquisition && item.acquisition.route === "backAlley";
  });
}

// 行商人の品物の価格を返す（レア度ごと。config.js）【仮置き】
function getBackAlleyPrice(item) {
  return BACK_ALLEY_PRICE_BY_RARITY[item.rarity] || 0;
}

// 行商人の画面を開いたときの準備（選択肢を出し、品一覧と結果は隠す）
// 次へ進むボタンは最初から出しておく（買わずに進むこともできる）
function resetBackAlleyScreen() {
  backAlleySelectedKind = null;

  setSectionHeading("backAlleySection", "行商人");

  const prompt = document.getElementById("backAlleyPrompt");
  prompt.textContent =
    "危険を犯して船で単独で来た行商人が、珍しい品物を売っている。" +
    "何を買いますか？（10ターンごとに来る）";
  prompt.hidden = false;

  renderBackAlleyOptions();

  document.getElementById("backAlleyOptions").hidden = false;
  document.getElementById("backAlleyListBox").hidden = true;
  document.getElementById("backAlleyResult").hidden = true;
  document.getElementById("finishBackAlleyButton").hidden = false;
}

// 行商人で選べる行動のボタンを作る（説明つき）
function renderBackAlleyOptions() {
  const container = document.getElementById("backAlleyOptions");
  if (!container) return;
  container.replaceChildren();

  BACK_ALLEY_OPTIONS.forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    if (option.id === backAlleySelectedKind) {
      button.className = "selected";
    }
    button.addEventListener("click", function () {
      chooseBackAlleyOption(option);
    });

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// 行商人で行動を選んだときの処理：その品目の一覧を出す
// （選んだだけでは朝の行動は確定しない。香辛料と飲み物を行き来できる）
function chooseBackAlleyOption(option) {
  if (phase !== "backAlley") return;
  if (option.id !== "seasonings" && option.id !== "drinks") return;

  backAlleySelectedKind = option.id;
  renderBackAlleyOptions();
  renderBackAlleyList();

  document.getElementById("backAlleyListBox").hidden = false;

  // 品一覧の表示に切り替わったら先頭に戻す
  scrollToTop();
}

// 品一覧を閉じて、選択肢だけの状態に戻る
function closeBackAlleyList() {
  if (phase !== "backAlley") return;

  backAlleySelectedKind = null;
  renderBackAlleyOptions();
  document.getElementById("backAlleyListBox").hidden = true;

  // 選択肢だけの表示に戻ったら先頭に戻す
  scrollToTop();
}

// 品物の属性を1行で表す
// 香辛料：確定する項目と値、fixedTag があればその旨
// 飲み物：種類・度数・香り・口当たりと利益
function buildBackAlleyAttributeText(kind, item) {
  if (kind === "seasonings") {
    return (
      item.fieldLabel +
      "：" +
      item.dishValue +
      (item.fixedTag
        ? "／特殊タグ「" + item.fixedTag + "」がつきやすい"
        : "")
    );
  }

  return (
    "原料：" + item.type +
    "／度数：" + item.alcohol +
    "／大衆向け度：" + item.popularity +
    "／利益 " + item.profit + "G" +
    "（香り・口当たり・温度は入手時に決まる）"
  );
}

// 品一覧を描く（名前・レア度・価格・属性・説明、所持済み表示、購入ボタン）
function renderBackAlleyList() {
  const kind = backAlleySelectedKind;
  const title = document.getElementById("backAlleyListTitle");
  const container = document.getElementById("backAlleyList");
  if (!container) return;

  if (title) {
    title.textContent =
      kind === "seasonings" ? "珍しい香辛料" : "珍しい飲み物";
  }

  container.replaceChildren();
  if (!kind) return;

  getBackAlleyItems(kind).forEach(function (item) {
    const price = getBackAlleyPrice(item);
    const owned = isItemOwned(kind, item.id);

    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const label = document.createElement("p");
    label.textContent =
      item.name + "（レア度" + item.rarity + "）：" + price + " G";

    const attribute = document.createElement("p");
    attribute.textContent = buildBackAlleyAttributeText(kind, item);

    const description = document.createElement("p");
    description.textContent = item.description || "";

    const status = document.createElement("p");

    if (owned) {
      status.textContent = "所持済み";
    } else {
      status.textContent =
        money >= price ? "購入できます" : "所持金不足（所持金 " + money + " G）";

      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "買う（" + price + " G）";
      button.addEventListener("click", function () {
        purchaseBackAlleyItemFromList(kind, item.id);
      });
      wrapper.appendChild(button);
    }

    wrapper.appendChild(label);
    wrapper.appendChild(attribute);
    wrapper.appendChild(description);
    wrapper.appendChild(status);
    container.appendChild(wrapper);
  });
}

// 行商人から品物を1つ買う。結果の文章を返す。
// 所持済み・所持金不足のときは買えず、所持金は減らない。
// 買えたら所持金が価格ぶん減り、所持に加わり、朝の行動は確定する
function buyBackAlleyItem(kind, itemId) {
  if (phase !== "backAlley") return "";

  const item = getBackAlleyItems(kind).find(function (candidate) {
    return candidate.id === itemId;
  });

  if (!item) {
    return "その品物は行商人の品物にありません。";
  }

  const kindLabel = kind === "seasonings" ? "香辛料" : "飲み物";
  const price = getBackAlleyPrice(item);

  if (isItemOwned(kind, item.id)) {
    return kindLabel + "「" + item.name + "」は、もう持っています。";
  }

  if (money < price) {
    return (
      kindLabel +
      "「" +
      item.name +
      "」を買うには " +
      price +
      " G が必要ですが、所持金が " +
      money +
      " G しかありません。"
    );
  }

  money -= price;
  giveItem(kind, item.id);

  // 買えたら、その日の朝の行動は確定する（朝の行動に戻れなくなる）
  markMorningActed();

  const message =
    "行商人から" +
    kindLabel +
    "「" +
    item.name +
    "」（レア度" +
    item.rarity +
    "）を買った（" +
    price +
    " G）。" +
    (kind === "drinks" ? "出せる飲み物の種類が増えた。" : "") +
    (item.description ? "\n" + item.description : "");

  addLog(day + "日目：" + message.replace(/\n/g, " "));
  pushTelop("行商人から" + kindLabel + "「" + item.name + "」を手に入れた");

  return message;
}

// 品一覧の購入ボタンから買う（結果を出し、一覧と所持金を更新する）
function purchaseBackAlleyItemFromList(kind, itemId) {
  if (phase !== "backAlley") return;

  const message = buyBackAlleyItem(kind, itemId);

  const resultBox = document.getElementById("backAlleyResult");
  if (resultBox) {
    resultBox.textContent = message;
    resultBox.hidden = false;
  }

  renderBackAlleyList();
  updateStatus();
}

// 次へ進むボタンの処理（行商人から次の準備へ）
function finishBackAlley() {
  if (phase !== "backAlley") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}

// ===== 広場 =====
// 加入済み冒険者との会話の場所（2026-12-28 第4段階。宣伝は廃止）。
// できることは2つ：
//   ① 噂話を聞く（加入済み冒険者の噂。ランダムな冒険者の、まだ
//      分かっていない情報が1つ分かる）
//   ② 冒険者と話す（その場にいる加入済み冒険者3人の名前が選択肢に
//      並び、1人を選ぶと対応4種（好みの会話／能力の会話／情報交換／
//      雑談）ができる。派遣は広場ではしない）
// ①は誰の話が聞けるかランダムで、②は狙った冒険者と（候補に
// いれば）話せる、という違いがある。未加入の冒険者は対象にならない。
// 広場の行動は、①②のうち1回の訪問につき1つだけ。どれかを実行すると、
// その訪問での行動は終わり、朝の行動も確定する（戻れなくなる）。
// 冒険者を1人選んでパネルを開いただけでは消費しない（パネルから
// 選択肢の一覧に戻れる）。
// その場にいる冒険者3人は、その日1回だけ抽選し、日が変わるまで
// 入れ替わらない（広場を出て入り直しても同じ3人）。
// 広場の状態は保存しない（その朝だけの話）。
// （少しレアな食材・飲み物の入手条件の手がかりは、資材集め部門の担当）

// 広場の訪問状態（保存しない）
var plazaActed = false; // この訪問で行動（噂話・会話）を実行したか
var plazaCandidateIndexes = []; // その場にいる冒険者（adventurers の添字）
var plazaCandidatesDay = 0; // 候補を抽選した日（0は未抽選。その日は固定）
var plazaSelectedIndex = null; // 話しかける相手に選んだ冒険者の添字

// 広場の画面を開いたときの準備（訪問状態をリセットする。
// 候補は、その日はじめて広場に入ったときにだけ抽選する）
function resetPlazaScreen() {
  plazaActed = false;
  plazaSelectedIndex = null;

  if (plazaCandidatesDay !== day) {
    plazaCandidateIndexes = drawPlazaCandidateIndexes();
    plazaCandidatesDay = day;
  }

  const prompt = document.getElementById("plazaPrompt");
  prompt.textContent =
    "広場で何をしますか？（行動は、噂話・冒険者との会話のうち1つだけです）";
  prompt.hidden = false;
  document.getElementById("plazaOptions").hidden = false;
  document.getElementById("plazaResult").hidden = true;
  document.getElementById("plazaTalkPanel").hidden = true;

  // 旧・宣伝の欄（index.html に残っている間は隠す。無ければ何もしない）
  const advertiseBox = document.getElementById("plazaAdvertiseBox");
  if (advertiseBox) advertiseBox.hidden = true;

  renderPlazaOptions();
}

// 加入済みかどうか（adventurer.js の isAdventurerJoined。
// isAdventurerUnlocked も同じ判定だが、広場の対象を明示する）
function isJoinedAdventurer(adventurer) {
  if (typeof isAdventurerJoined === "function") {
    return isAdventurerJoined(adventurer);
  }
  return isAdventurerUnlocked(adventurer);
}

// その場にいる冒険者を引く：派遣で不在でなく、加入済みの
// 冒険者からランダムに3人（候補が3人未満なら全員。未加入は対象外）
function drawPlazaCandidateIndexes() {
  checkRankUnlocks();
  const available = [];

  adventurers.forEach(function (adventurer, index) {
    if (!isAdventurerAway(adventurer.id) && isJoinedAdventurer(adventurer)) {
      available.push(index);
    }
  });

  const shuffled = available.slice();

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  return shuffled.slice(0, 3);
}

// 広場で選べる行動を並べる
//   ・「噂話を聞く」：加入済み冒険者の噂（ランダムな冒険者の情報が1つ分かる）
//   ・その場にいる冒険者の名前（「○○がいる」）：選ぶと、その冒険者との
//     やりとりのパネルが出る
// 行動は1つだけなので、どれかを実行したら全部押せなくなる
function renderPlazaOptions() {
  const container = document.getElementById("plazaOptions");
  if (!container) return;
  container.replaceChildren();

  const options = [
    {
      label: "噂話を聞く",
      description:
        "冒険者の噂話。ランダムな冒険者の、まだ分かっていない情報が1つ分かる",
      disabled: plazaActed,
      selected: false,
      onClick: listenToPlazaGossip,
    },
  ];

  plazaCandidateIndexes.forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;

    options.push({
      label: adventurer.name + "がいる",
      description:
        adventurer.name +
        "（レベル" +
        getAdventurerLevel(adventurer) +
        "）に話しかけられる",
      disabled: plazaActed,
      selected: index === plazaSelectedIndex,
      onClick: function () {
        selectPlazaCandidate(index);
      },
    });
  });

  if (plazaCandidateIndexes.length === 0) {
    options.push({
      label: "広場に冒険者はいない",
      description: "今日は、話しかけられる冒険者がいない",
      disabled: true,
      selected: false,
      onClick: function () {},
    });
  }

  options.forEach(function (option) {
    const wrapper = document.createElement("div");
    wrapper.className = "market-option";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.disabled = !!option.disabled;
    if (option.selected) {
      button.className = "selected";
    }
    button.addEventListener("click", option.onClick);

    const description = document.createElement("p");
    description.textContent = option.description;

    wrapper.appendChild(button);
    wrapper.appendChild(description);
    container.appendChild(wrapper);
  });
}

// ===== 広場：噂話（冒険者の噂） =====

// 噂話で話題にできる、冒険者の「まだ分かっていない情報」を、種類ごとに集める
//   ability：能力、personality：性格、preference：料理・飲み物の好み（値ごと）
function listGossipCandidates(adventurer) {
  const candidates = { ability: [], personality: [], preference: [] };

  abilityFields.concat([expeditionStaminaField]).forEach(function (field) {
    if (knowledge[adventurer.id][field.key] < ABILITY_KNOWLEDGE_MAX_STAGE) {
      candidates.ability.push({ type: "ability", field: field });
    }
  });

  personalityFields.forEach(function (field) {
    if (knowledge[adventurer.id][field.key] < 3) {
      candidates.personality.push({ type: "personality", field: field });
    }
  });

  // 好み（特殊な好みは噂話の対象にしない）
  candidates.preference = listUnknownPreferenceCandidates(adventurer, false);

  return candidates;
}

// 噂話の相手と話題を、ランダムに1つ選ぶ
// 加入済みで、まだ分かっていない情報が残っている冒険者の中から選び、
// 情報の種類（能力・性格・好み）を先に選んでから、その中の1つを選ぶ
// どの冒険者にも話題が残っていなければ null
function pickGossip() {
  checkRankUnlocks();
  const shuffled = adventurers
    .filter(function (adventurer) {
      return isJoinedAdventurer(adventurer);
    })
    .sort(function () {
      return Math.random() - 0.5;
    });

  for (const adventurer of shuffled) {
    const candidates = listGossipCandidates(adventurer);

    const types = Object.keys(candidates).filter(function (type) {
      return candidates[type].length > 0;
    });

    if (types.length === 0) continue;

    const type = pickRandom(types);

    return {
      adventurer: adventurer,
      item: pickRandom(candidates[type]),
    };
  }

  return null;
}

// 好みの値の評価点に合わせた、噂話のセリフを作る
function buildGossipPreferenceText(adventurer, item, rating) {
  const topicMap =
    GOSSIP_TOPIC_TEXTS[item.category] &&
    GOSSIP_TOPIC_TEXTS[item.category][item.key];

  const topic = (topicMap && topicMap[item.value]) || item.value;
  const tier = RATING_TIERS[String(rating)];

  return pickRandom(GOSSIP_PREFERENCE_TEXTS[tier])
    .split("{n}")
    .join(adventurer.name)
    .split("{t}")
    .join(topic);
}

// 能力の値の高さを、high / mid / low に分ける
function getAbilityBand(value) {
  if (value >= 66) return "high";
  if (value <= 35) return "low";
  return "mid";
}

// 噂話を1つ聞いて、情報を判明させる。話の内容を返す
// 情報が分かったら、テロップで知らせ、朝の行動は確定する
function listenToGossip() {
  const picked = pickGossip();

  if (picked === null) {
    return "広場で噂話を聞いたが、新しい話は聞けなかった。（どの冒険者の情報も、すべて分かっている）";
  }

  const adventurer = picked.adventurer;
  const item = picked.item;

  let talk = "";
  let result = "";

  if (item.type === "preference") {
    const info = PREF_CATEGORIES[item.category];
    const rating = adventurer.preferences[item.category][item.key][item.value];

    if (item.numericIdeal) {
      validDrinkValues[item.key].forEach(function (value) {
        knowledge[adventurer.id][info.storeKey][item.key][value] =
          adventurer.preferences.drink[item.key][value];
      });
    } else {
      knowledge[adventurer.id][info.storeKey][item.key][item.value] = rating;
    }
    saveGame();

    talk = buildGossipPreferenceText(adventurer, item, rating);
    result = item.numericIdeal
      ? info.prefix + info.labels[item.key] + "の理想は" + item.value + "だと分かった。"
      : info.prefix +
        info.labels[item.key] +
        "「" +
        item.value +
        "」は" +
        getRatingLabel(rating) +
        "（" +
        rating +
        "）だと分かった。";
  } else if (item.type === "ability") {
    const isStamina = item.field.key === expeditionStaminaField.key;
    const value = isStamina
      ? ensureExpeditionStamina(adventurer)
      : adventurer.abilities[item.field.key];
    const band = isStamina
      ? { "低": "low", "中": "mid", "高": "high" }[
          getExpeditionStaminaTier(value).label
        ]
      : getAbilityBand(value);

    talk = GOSSIP_ABILITY_TEXTS[item.field.key][band]
      .split("{n}")
      .join(adventurer.name);

    // 酒場で話を聞くのと同じ効果（1段階進む）
    result = advanceField(adventurer, item.field, STAGE_ADVANCE_NORMAL);
  } else {
    const value = adventurer.personality[item.field.key];

    talk = GOSSIP_PERSONALITY_TEXTS[item.field.key][value]
      .split("{n}")
      .join(adventurer.name);

    // 酒場で話を聞くのと同じ効果（性格は1回で確定する）
    result = advanceField(adventurer, item.field, STAGE_ADVANCE_NORMAL);
  }

  pushTelop("噂話で、冒険者の情報が1つ分かった");

  // 情報が分かったら実行したことにする（朝の行動は確定し、戻れなくなる）
  markMorningActed();

  return "広場で噂話を聞いた。\n「" + talk + "」\n→ " + result;
}

// 「噂話を聞く」ボタンの処理（広場の行動は1つだけなので、
// 他の行動を実行済みなら聞けない）
// すべて判明済みで何も分からなかった場合は、広場の行動も朝の行動も
// 確定しない（朝の行動に戻れる。listenToGossip の中で、分かったとき
// だけ markMorningActed するので、その前後で判定する）
function listenToPlazaGossip() {
  if (phase !== "plaza") return null;
  if (plazaActed) return null;

  const actedBefore = morningActed;

  const message = listenToGossip();

  addLog(day + "日目：" + message.replace(/\n/g, " "));

  const resultBox = document.getElementById("plazaResult");
  resultBox.textContent = message;
  resultBox.hidden = false;

  // 情報が分かったら、この訪問での行動は終わり
  if (morningActed && !actedBefore) {
    plazaActed = true;
  }

  renderPlazaOptions();
  refreshPlazaTalkPanel();
  refreshMorningBackButtons();

  return message;
}

// ===== 広場：冒険者と話す =====
// 候補の冒険者は、広場の選択肢に名前（「○○がいる」）で並ぶ
// （renderPlazaOptions）。選ぶと、下のやりとりパネルが出る

// 話しかける相手を選んだときの処理：やりとりのパネルを出す
// パネルを開いただけでは、広場の行動は消費しない
function selectPlazaCandidate(index) {
  if (phase !== "plaza") return;
  if (plazaActed) return;
  if (!plazaCandidateIndexes.includes(index)) return;

  plazaSelectedIndex = index;

  const adventurer = adventurers[index];

  document.getElementById("plazaTalkTargetName").textContent =
    adventurer.name + "と話す";

  const infoBox = document.getElementById("plazaAdventurerInfo");
  if (infoBox && typeof renderAdventurerInfo === "function") {
    renderAdventurerInfo(adventurer, infoBox);
  }

  const resultBox = document.getElementById("plazaTalkResult");
  resultBox.textContent = "";
  resultBox.hidden = true;

  document.getElementById("plazaTalkPanel").hidden = false;

  refreshPlazaTalkPanel();
  renderPlazaOptions();

  // やりとりのパネル表示に切り替わったら先頭に戻す
  scrollToTop();
}

// やりとりのパネルを閉じて、選択肢の一覧に戻る
// （パネルを開いただけでは消費していないので、そのまま戻れる）
function closePlazaTalkPanel() {
  if (phase !== "plaza") return;

  plazaSelectedIndex = null;
  document.getElementById("plazaTalkPanel").hidden = true;

  renderPlazaOptions();

  // 選択肢の一覧に戻ったら先頭に戻す
  scrollToTop();
}

// 広場のやりとりパネルのボタンの有効／無効をそろえる
// （広場の行動を実行済みなら、すべて押せなくする）
function refreshPlazaTalkPanel() {
  const used = plazaActed;
  const noSelection = plazaSelectedIndex === null;

  [
    "plazaPrefTalkButton",
    "plazaAbilityTalkButton",
    "plazaExchangeButton",
    "plazaChatButton",
  ].forEach(function (id) {
    const button = document.getElementById(id);
    if (button) button.disabled = used || noSelection;
  });
}

// 広場の会話の結果を表示し、会話を消費する（広場の行動は1つだけ）
// 朝の会話は夜の営業中のやりとり（todaysActionsUsed）とは別枠なので、
// そちらは消費しない。夜に来店したら、通常どおりやりとりできる
function finishPlazaTalk(resultText) {
  plazaActed = true;

  // 会話で判明した分を、情報パネルにも反映する
  const infoBox = document.getElementById("plazaAdventurerInfo");
  const target =
    plazaSelectedIndex !== null ? adventurers[plazaSelectedIndex] : null;
  if (infoBox && target && typeof renderAdventurerInfo === "function") {
    renderAdventurerInfo(target, infoBox);
  }

  const resultBox = document.getElementById("plazaTalkResult");
  if (resultBox) {
    resultBox.textContent = resultText;
    resultBox.hidden = false;
  }

  // 会話を実行したら、朝の行動は確定する（朝の行動に戻れなくなる）
  markMorningActed();

  renderPlazaOptions();
  refreshPlazaTalkPanel();
  refreshMorningBackButtons();
}

// 広場で会話系3種（好みの会話／能力の会話／雑談）のボタンの処理
// kind："pref"／"ability"／"chat"。営業中の対応と同じ中身。
// 朝は料理・飲み物を出していないので、機嫌は「普通」として扱う。
// 好みの会話の判明は機嫌普通ぶんの1項目（2026-12-18。
// config の PREF_TALK_DISCOVER_COUNT_NORMAL。装飾品 talkExtra の
// 分だけ上乗せされる）。
// 能力の会話の判明は従来どおり通常の会話1回ぶん
// （STAGE_ADVANCE_NORMAL × 2項目）にする。
// 友好度が上がるのは雑談だけ。
function plazaTalkToAdventurer(kind) {
  if (phase !== "plaza") return;
  if (plazaActed || plazaSelectedIndex === null) return;
  if (!["pref", "ability", "chat"].includes(kind)) return;

  const adventurer = adventurers[plazaSelectedIndex];
  if (!adventurer) return;

  if (kind === "chat") {
    addFriendship(adventurer.id, FRIENDSHIP_GAIN_CHAT);

    const line = buildChatLine(adventurer);
    const text =
      adventurer.name +
      "「" +
      line +
      "」\n（→友好度が+" +
      FRIENDSHIP_GAIN_CHAT +
      "上がった。）";

    addLog(
      day +
        "日目：広場で" +
        adventurer.name +
        "と雑談。友好度 +" +
        FRIENDSHIP_GAIN_CHAT +
        "。",
    );

    finishPlazaTalk(text);
    return;
  }

  // 装飾品の talkExtra：営業中の会話と同じく、判明が増える【仮置き】
  const talkExtra =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("talkExtra")
      : 0;

  let messages;
  let logLabel;
  if (kind === "pref") {
    // 機嫌は普通扱いなので1項目（＋装飾品 talkExtra の分）
    const count = PREF_TALK_DISCOVER_COUNT_NORMAL + talkExtra;
    messages = discoverPreferencesByTalk(adventurer, count);
    logLabel = "好みの会話";
  } else {
    const advances = [STAGE_ADVANCE_NORMAL, STAGE_ADVANCE_NORMAL];
    for (let i = 0; i < talkExtra; i++) {
      advances.push(STAGE_ADVANCE_NORMAL);
    }
    messages = discoverByAdvances(adventurer, advances);
    logLabel = "能力の会話";
  }

  // messages は会話ブロック（{ dialogue, summary }）の一覧。
  // 画面には会話を、ログには要約だけを残す（営業中と同じ文面）
  // 好みの会話も能力の会話も、最初の一言（雑談風の汎用セリフ）は
  // 出さず、見出しも付けない（2026-12-19。営業中と同じ文面）
  const text = messages
    .map(function (message) {
      return message.dialogue;
    })
    .join("\n\n");

  addLog(
    day +
      "日目：広場で" +
      adventurer.name +
      "と" +
      logLabel +
      "。情報収集：「" +
      messages
        .map(function (message) {
          return message.summary;
        })
        .join(" / ") +
      "」",
  );

  finishPlazaTalk(text);
}

// 広場で「情報交換」ボタンの処理
// 中身は営業中と同じ performInfoExchange（regions.js）。
// 朝は機嫌が「普通」なので、不機嫌による制限はかからない
function plazaExchangeInfo() {
  if (phase !== "plaza") return;
  if (plazaActed || plazaSelectedIndex === null) return;

  const adventurer = adventurers[plazaSelectedIndex];
  if (!adventurer) return;

  const result = performInfoExchange(adventurer);

  addLog(day + "日目：広場で" + result.logText);

  finishPlazaTalk(result.dialogue);
}

// ===== 宣伝（廃止・旧セーブ互換） =====
// 宣伝は2026-12-28 第4段階で廃止した。旧セーブの state.advertising は
// 朝の行動画面で clearLegacyAdvertising が消す。以下の関数は、
// main.js のボタン結線・tavern.js・ui.js からの呼び出しが残っている間、
// 壊れないようにするための互換用。

// 旧・宣伝のコンセプト選択欄を閉じる（main.js の結線用。
// 欄が index.html から消えたら、この関数も消してよい）
function closePlazaAdvertiseBox() {
  const box = document.getElementById("plazaAdvertiseBox");
  if (box) box.hidden = true;

  const options = document.getElementById("plazaOptions");
  if (options && phase === "plaza") options.hidden = false;
}

// 1日が終わるときに呼ばれる（tavern.js）。旧セーブの宣伝効果が
// 残っていたら、ここでも消しておく
function tickAdvertiseEffects() {
  clearLegacyAdvertising();
}

// 宣伝の状態表示（ui.js の updateStatus から呼ばれる）。
// 宣伝は廃止したので、常に隠す
function renderAdvertiseStatus() {
  const box = document.getElementById("advertiseStatus");
  if (!box) return;

  box.textContent = "";
  box.hidden = true;
}

// 次へ進むボタンの処理（広場から次の準備へ）
function finishPlaza() {
  if (phase !== "plaza") return;

  phase = "preparation";
  processDailyShopRequests();
  updateMenuPreview();
  updatePreparationState();
  updateStatus();
}
