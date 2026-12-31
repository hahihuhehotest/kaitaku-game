// ===== このファイルについて =====
// ゲームの起動（データの読み込み、ボタンの登録、最初の表示）。
// index.html が、すべてのファイルを読み込み終えたあとに、startGame() を呼ぶ。

// ボタンなどの登録
function setupEventListeners() {
  // 派遣の準備
  document
    .getElementById("openTavernButton")
    .addEventListener("click", openTavern);
  document.getElementById("skipDayButton").addEventListener("click", skipDay);
  document
    .getElementById("menuChangeFromPrepButton")
    .addEventListener("click", function () {
      shopInfoTab = "menu";
      showView("shop");
    });

  // 1日の締め：全員の対応終了→派遣→1日の結果→次の日
  // （endDayButton は相手0人の日だけ押せる。その日は直接1日の結果へ）
  document
    .getElementById("endDayButton")
    .addEventListener("click", finishTavernBusiness);
  document
    .getElementById("confirmDispatchButton")
    .addEventListener("click", confirmDispatch);
  document
    .getElementById("finishDispatchButton")
    .addEventListener("click", finishDispatchPhase);
  document
    .getElementById("showDayResultButton")
    .addEventListener("click", finishPairEventStep);
  document
    .getElementById("nextDayButton")
    .addEventListener("click", goToNextDay);

  // 派遣の報告（旧セーブ救済用）
  document
    .getElementById("finishDispatchReportButton")
    .addEventListener("click", finishDispatchReport);

  // 調査状況ビューのタブ切り替え
  document
    .querySelectorAll("#dispatchTabBar [data-dispatch-tab]")
    .forEach(function (button) {
      button.addEventListener("click", function () {
        showDispatchTab(button.getAttribute("data-dispatch-tab"));
      });
    });

  // 下部固定ナビ（ビュー切り替え。どのフェイズでも押せる）
  document
    .querySelectorAll("#bottomNav [data-view]")
    .forEach(function (button) {
      button.addEventListener("click", function () {
        showView(button.getAttribute("data-view"));
      });
    });

  // 食堂でレシピ開発
  document.getElementById("cookButton").addEventListener("click", cookDish);
  document
    .getElementById("finishCookingButton")
    .addEventListener("click", finishCooking);
  // 料理開発後に表示される「メニュー変更」（開拓団の情報「メニュー」タブへ）
  document
    .getElementById("menuChangeFromCookingButton")
    .addEventListener("click", goToMenuChangeFromCooking);

  // 同じ名前の料理ができたときの、選択ボタン
  document
    .getElementById("keepOldDishButton")
    .addEventListener("click", function () {
      resolveDishChoice(false);
    });

  document
    .getElementById("keepNewDishButton")
    .addEventListener("click", function () {
      resolveDishChoice(true);
    });

  // 朝の行き先から派遣の準備へ進むボタン
  document
    .getElementById("finishMarketButton")
    .addEventListener("click", finishMarket);
  document
    .getElementById("finishCommerceButton")
    .addEventListener("click", finishCommerce);
  // 資材集め部門の上部にも置いた「派遣の準備へ進む」（リストが長いため）
  document
    .getElementById("finishCommerceButtonTop")
    .addEventListener("click", finishCommerce);
  document
    .getElementById("finishPlazaButton")
    .addEventListener("click", finishPlaza);
  document
    .getElementById("finishBackAlleyButton")
    .addEventListener("click", finishBackAlley);

  // 裏路地の品一覧を閉じて選択肢に戻るボタン
  document
    .getElementById("backAlleyListBackButton")
    .addEventListener("click", closeBackAlleyList);

  // 広場の冒険者への対応（好みの会話・能力の会話・情報交換・雑談。
  // 調査派遣は広場では頼めない）
  document
    .getElementById("plazaPrefTalkButton")
    .addEventListener("click", function () {
      plazaTalkToAdventurer("pref");
    });
  document
    .getElementById("plazaAbilityTalkButton")
    .addEventListener("click", function () {
      plazaTalkToAdventurer("ability");
    });
  document
    .getElementById("plazaExchangeButton")
    .addEventListener("click", plazaExchangeInfo);
  document
    .getElementById("plazaChatButton")
    .addEventListener("click", function () {
      plazaTalkToAdventurer("chat");
    });
  document
    .getElementById("plazaTalkBackButton")
    .addEventListener("click", closePlazaTalkPanel);

  // 広場の宣伝：コンセプト選択欄を閉じるボタン
  document
    .getElementById("plazaAdvertiseCancelButton")
    .addEventListener("click", closePlazaAdvertiseBox);

  // 朝の行き先から、朝の行動の選択に戻るボタン（何かを実行するまでは戻れる）
  document
    .getElementById("backToMorningFromCookingButton")
    .addEventListener("click", backToMorning);
  document
    .getElementById("backToMorningFromMarketButton")
    .addEventListener("click", backToMorning);
  document
    .getElementById("backToMorningFromCommerceButton")
    .addEventListener("click", backToMorning);
  document
    .getElementById("backToMorningFromPlazaButton")
    .addEventListener("click", backToMorning);
  document
    .getElementById("backToMorningFromBackAlleyButton")
    .addEventListener("click", backToMorning);

  // 食材・調味料を選び直したときに、説明を更新する
  ["ingredientSelect", "seasoningSelect"].forEach(function (id) {
    document.getElementById(id).addEventListener("change", updateCookDetails);
  });

  // 料理・飲み物の選択（チェックボックス）は、選択UIを作る側
  // （dishes.js の renderDishSelect / tavern.js の renderDrinkSelect）が
  // 変更のたびに updateMenuPreview を呼ぶので、ここでは登録しない
}

async function initGame() {
  try {
    // マスターデータの読み込み
    await loadSettings();
    await loadAdventurers();
    await loadIngredients();
    await loadSeasonings();
    await loadPresetDishes();
    await loadDrinks();
    await loadRegions();
    await loadCommerce();
    await loadRegionEvents();
    await loadDecorations();
    await loadPersonalities();
    await loadNames();

    // セーブデータの読み込み（なければ新しいゲーム）
    const isNewGame = loadGame();

    // 旧セーブで報告日を迎えた報告待ちが残っていれば、朝の行動の前に出す
    // （通常の派遣結果はそのターンの最後に反映済みなので、ここには残らない。
    //   派遣確定後に結果画面へ進む前に閉じた場合は報告日がまだ来ていないので
    //   出ず、そのターンの最後の報告で反映される）
    if (typeof showDispatchReportStep === "function") {
      showDispatchReportStep();
    }

    // 画面の準備
    renderAdventurers();
    renderDishSelect();
    renderDrinkSelect();
    renderIngredientSelect();
    renderSeasoningSelect();
    updateCookDetails();
    updateMenuPreview();
    updateStatus();

    addLog(
      "データを読み込みました。（冒険者" +
        adventurers.length +
        "人、食材" +
        ingredients.length +
        "種、調味料" +
        seasonings.length +
        "種、飲み物" +
        drinks.length +
        "種）",
    );

    addLog(
      (isNewGame
        ? "新しいゲームを始めました。"
        : "前回の続きから始めました。") +
        "（" +
        day +
        "日目、所持金 " +
        money +
        " G）",
    );

    addLog(
      "持っている食材：" +
        ownedIngredientIds.length +
        "種、調味料：" +
        ownedSeasoningIds.length +
        "種、飲み物：" +
        ownedDrinkIds.length +
        "種、料理：" +
        getOwnedDishes().length +
        "品。",
    );

    dataWarnings.forEach(function (warning) {
      addLog("【データ警告】" + warning);
    });
  } catch (error) {
    document.getElementById("phase").textContent = "データ読み込みエラー";

    document.getElementById("loadError").hidden = false;
    document.getElementById("loadErrorMessage").textContent = error.message;

    [
      "dispatchReportSection",
      "morningSection",
      "cookingSection",
      "marketSection",
      "commerceSection",
      "plazaSection",
      "backAlleySection",
      "preparationSection",
      "tavernSection",
    ].forEach(function (id) {
      document.getElementById(id).hidden = true;
    });

    addLog("エラー：" + error.message);
  }
}

function startGame() {
  document.getElementById("versionLabel").textContent =
    "試作品 " + GAME_VERSION;
  document.title = "開拓指揮者ゲーム 試作品" + GAME_VERSION;

  setupEventListeners();
  initGame();
}
