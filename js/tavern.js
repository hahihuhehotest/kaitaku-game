// ===== このファイルについて =====
// 派遣の準備（派遣・会話する冒険者の選択とメニュー確認）と、
// 冒険者との会話、調査派遣、1日の結果（開拓指揮者リデザイン第4段階）。
// 一般客・営業（注文・売上・機嫌による拒否）とペアイベントは撤去した。
// 食事は meals.js の派遣組食事／全員用食事に一本化されている。
// 旧・売上／一般客／日次評判の関数は互換のため残すが、呼ばれない。

// ===== 旧・売上・利益（第4段階で撤去。互換のため残すが呼ばれない）=====
var todaysSales = {
  dish: 0,
  drink: 0,
  total: 0,
  dishOrders: 0,
  drinkOrders: 0,
};

function resetTodaysSales() {
  todaysSales = { dish: 0, drink: 0, total: 0, dishOrders: 0, drinkOrders: 0 };
}

// 飲み物1人分あたりの利益。マスターの profit をそのまま使う（金額はマスターで決める）
// profit が無い飲み物は 0
function getDrinkProfit(drink) {
  return drink && typeof drink.profit === "number" ? drink.profit : 0;
}

function calculateOrderSales(evaluation, menu) {
  const dishProfit =
    evaluation.dishOrdered && menu.dish ? getDishProfit(menu.dish) : 0;
  const drinkProfit =
    evaluation.drinkOrdered && menu.drink ? getDrinkProfit(menu.drink) : 0;
  return {
    dishProfit: dishProfit,
    drinkProfit: drinkProfit,
    total: dishProfit + drinkProfit,
    dishOrdered: !!evaluation.dishOrdered,
    drinkOrdered: !!evaluation.drinkOrdered,
  };
}

function formatSales(sales) {
  if (!sales || sales.total === 0) return "注文なし（売上 0 G）";
  const parts = [];
  if (sales.dishOrdered) parts.push("料理 +" + sales.dishProfit + " G");
  if (sales.drinkOrdered) parts.push("飲み物 +" + sales.drinkProfit + " G");
  return parts.join(" / ") + " ＝ 合計 +" + sales.total + " G";
}

// ===== 旧・その日の記録（品目別の売上・一般客。第4段階で撤去）=====

// 品目別の売上（営業結果の表に使う）。キー：種類＋品目ID＋単価
var todaysItemSales = {};

// その日に来た一般客（冒険者以外）の人数
var todaysGeneralCustomers = 0;

// その日の一般客の注文件数（料理＋飲み物の品目数。日次評判②の判定用）
var todaysGeneralOrderCount = 0;

// その日の日次評判の精算結果（営業結果の表示用。保存しない）
// { gain, reasons: [成立した条件の文], satisfactionAverage }。精算前は null
var todaysDailyReputation = null;

// 1日の締めのステップ（保存しない）
//   null       ：冒険者との会話
//   "dispatch"：派遣フェイズ
//   "pair"     ：旧・冒険者同士のイベント画面（撤去済み。遷移しない）
//   "result"   ：1日の結果（「次の日へ」で翌朝へ）
var tavernClosingStep = null;

// その日の結果の精算が済んでいるか（二重精算の防止）
var dayResultSettled = false;

// 精算した日の日数と収支の差引（翌朝のテロップ用に、精算時点で控えておく）
var settledDay = null;
var settledDayTotal = 0;

function resetTodaysItemSales() {
  todaysItemSales = {};
  todaysGeneralCustomers = 0;
  todaysGeneralOrderCount = 0;
  todaysDailyReputation = null;
}

// 売れた品目を1件ぶん記録する
// 集計は「品目 × 単価」単位で分けるので、どの行でも 単価 × 数量 ＝ 小計 が一致する。
// amount を渡すと、その金額がこの1件の単価になる（通常は定価の unitProfit でよい）
function recordItemSale(kind, item, unitProfit, amount) {
  const effectiveUnitProfit =
    typeof amount === "number" ? amount : unitProfit;
  const key = kind + ":" + item.id + ":" + effectiveUnitProfit;
  if (!todaysItemSales[key]) {
    todaysItemSales[key] = {
      kind: kind,
      name: item.name,
      unit: kind === "dish" ? "食" : "杯",
      count: 0,
      unitProfit: effectiveUnitProfit,
      total: 0,
    };
  }
  todaysItemSales[key].count++;
  todaysItemSales[key].total += effectiveUnitProfit;
}

// ===== 飲み物 =====
// 飲み物は「所持している種類」の中から、開拓団の情報の「メニュー」タブで
// 今の増築段階で出せる種類数
// （getDrinkServeSlots()）までを選んで出す。
// 在庫・瓶・仕入れは廃止した（2026-12-07 の簡素化）。出した飲み物は減らない。
// 冒険者は、出ている飲み物の中から好みのものを自分で頼む。

// 選択中の飲み物のID（開拓団の情報の「メニュー」タブの選択UIと連動する。
// state.menuSelection に保存され、読み込み時にここへ戻される）
// drinkSelectionInitialized が false のあいだは「まだ何も選んでいない」扱いで、
// 先頭の所持飲み物を既定として出す。プレイヤーが明示的に全部外したら、
// その日は飲み物を出さない（冒険者は代わりの飲み物を飲む）
var selectedDrinkIds = [];
var drinkSelectionInitialized = false;

// 所持している飲み物の一覧（マスター固定の原料・度数・レア度・大衆向け度に、
// 入手時に決まった個体パラメータ（香り・口当たり・温度）と提供杯数を重ねた形）
function getOwnedDrinks() {
  return drinks
    .filter(function (d) {
      return ownedDrinkIds.includes(d.id);
    })
    .map(function (d) {
      const record = state && state.items.drinks[d.id];
      const merged = Object.assign({}, d);
      if (record) {
        ensureDrinkInstanceParams(record);
        merged.smell = record.smell;
        merged.mouthfeel = record.mouthfeel;
        merged.temperature = record.temperature;
        merged.servedCount = record.servedCount;
      }
      return merged;
    });
}

// 飲み物のパラメータ表示（例：「度数3・香り2・口当たり3・温度2・大衆向け度2」）
function drinkParamsToText(drink) {
  return (
    "度数" + drink.alcohol +
    "・香り" + drink.smell +
    "・口当たり" + drink.mouthfeel +
    "・温度" + drink.temperature +
    "・大衆向け度" + drink.popularity
  );
}

// 今日出す飲み物の一覧（会話・派遣中は確定済みの todaysMenu.drinks、
// それ以外は選択中の飲み物）
function getServedDrinks() {
  if (todaysMenu && Array.isArray(todaysMenu.drinks)) {
    return todaysMenu.drinks;
  }
  return getSelectedDrinks();
}

// メニュー料理の一覧（会話・派遣中は確定済みの todaysMenu.dishes、
// それ以外は選択中の料理）
function getServedDishes() {
  if (todaysMenu && Array.isArray(todaysMenu.dishes)) {
    return todaysMenu.dishes;
  }
  return getSelectedDishes();
}

// 飲み物の原料（マスターの type）の表示順は、米・麦・果実・その他の順で固定
const DRINK_TYPE_DISPLAY_ORDER = ["米", "麦", "果実", "その他"];

// 飲み物の原料の種類を、表示順（米・麦・果実・その他）で返す
// この順に無い原料は、マスターに出てくる順で後ろに付ける
function getDrinkTypes() {
  const types = [];
  drinks.forEach(function (d) {
    if (d.type && !types.includes(d.type)) {
      types.push(d.type);
    }
  });

  return types
    .map(function (type, index) {
      const orderIndex = DRINK_TYPE_DISPLAY_ORDER.indexOf(type);
      return {
        type: type,
        order: orderIndex === -1 ? DRINK_TYPE_DISPLAY_ORDER.length : orderIndex,
        index: index,
      };
    })
    .sort(function (a, b) {
      return a.order - b.order || a.index - b.index;
    })
    .map(function (entry) {
      return entry.type;
    });
}

// 選択中の飲み物を返す（所持していない・重複は除き、
// 今の増築段階で出せる種類数＝getDrinkServeSlots() まで）。
// まだ何も選んでいない（初期化前）ときは、先頭の所持飲み物を既定として返す。
// プレイヤーが明示的に全部外したときは、空の一覧（飲み物を出さない）になる
function getSelectedDrinks() {
  const owned = getOwnedDrinks();
  const slots = getDrinkServeSlots();

  if (!drinkSelectionInitialized && selectedDrinkIds.length === 0) {
    return owned.slice(0, slots);
  }

  const selected = [];

  selectedDrinkIds.forEach(function (id) {
    const drink = owned.find(function (d) {
      return d.id === id;
    });
    if (drink && !selected.includes(drink)) {
      selected.push(drink);
    }
  });

  return selected.slice(0, slots);
}

// 選択中の飲み物のうち、先頭の1つを返す（互換用）
function getSelectedDrink() {
  const selected = getSelectedDrinks();
  return selected.length > 0 ? selected[0] : null;
}

// 原料ごとに、所持している飲み物のまとめを返す
// その原料で一番レア度の高い飲み物だけ名前を出し、あとは「他○種類」にまとめる
function getOwnedDrinkSummaryByType() {
  const ownedDrinks = getOwnedDrinks();

  return getDrinkTypes().map(function (type) {
    const owned = ownedDrinks
      .filter(function (d) {
        return d.type === type;
      })
      .sort(function (a, b) {
        const ra = typeof a.rarity === "number" ? a.rarity : 0;
        const rb = typeof b.rarity === "number" ? b.rarity : 0;
        return rb - ra;
      });

    return {
      type: type,
      topDrink: owned[0] || null,
      otherKindCount: Math.max(0, owned.length - 1),
    };
  });
}

// 所持している飲み物の表示の例：
//   米　　米の清酒
//   麦　　麦のエール
//   果実　（持っていない）
function formatOwnedDrinkSummary() {
  const lines = getOwnedDrinkSummaryByType();

  if (lines.length === 0) {
    return "飲み物のデータがありません。";
  }

  return lines
    .map(function (line) {
      const padding = "　".repeat(Math.max(1, 3 - line.type.length));
      if (!line.topDrink) {
        return line.type + padding + "（持っていない）";
      }
      return (
        line.type +
        padding +
        line.topDrink.name +
        (line.otherKindCount > 0 ? "　他" + line.otherKindCount + "種類" : "")
      );
    })
    .join("\n");
}

// ===== 飲み物の一覧表（開拓団の情報「メニュー」タブの選択UI）=====
// 料理と同じ作り：普段は選択済み表示＋「飲み物を入れ替える」ボタン、
// ボタンを押すと一覧表（複数チェック・ソート・絞り込み）が開く。
// チェック済みの飲み物は絞り込みの対象外でも常に表示する。
var drinkTableOpen = false;
var drinkTableSort = null;
var drinkTableFilter = { type: "", alcohol: "", popularity: "", temperature: "" };

const DRINK_TABLE_COLUMNS = [
  { key: "name", label: "飲み物名" },
  { key: "type", label: "原料" },
  { key: "alcohol", label: "度数" },
  { key: "smell", label: "香り" },
  { key: "mouthfeel", label: "口当たり" },
  { key: "temperature", label: "温度" },
  { key: "rarity", label: "レア度" },
  { key: "popularity", label: "大衆向け度" },
  { key: "profit", label: "利益" },
  { key: "servedCount", label: "提供杯数" },
];

function drinkMatchesFilter(drink) {
  if (drinkTableFilter.type && drink.type !== drinkTableFilter.type) {
    return false;
  }
  const alcoholFilter = drinkTableFilter.alcohol;
  if (alcoholFilter === "weak" && drink.alcohol > 2) return false;
  if (alcoholFilter === "strong" && drink.alcohol < 3) return false;
  if (alcoholFilter === "none" && drink.alcohol !== 1) return false;
  if (drinkTableFilter.popularity === "2+" && drink.popularity < 2) {
    return false;
  }
  if (drinkTableFilter.temperature === "2+" && drink.temperature < 2) {
    return false;
  }
  return true;
}

function getDrinkTableRows(owned) {
  const rows = owned.filter(function (drink) {
    return selectedDrinkIds.includes(drink.id) || drinkMatchesFilter(drink);
  });
  if (!drinkTableSort) return rows;
  const direction = drinkTableSort.direction === "desc" ? -1 : 1;
  return rows.slice().sort(function (a, b) {
    const key = drinkTableSort.key;
    let valueA = a[key];
    let valueB = b[key];
    if (key === "type") {
      valueA = validDrinkValues.type.indexOf(a.type);
      valueB = validDrinkValues.type.indexOf(b.type);
    }
    let compared;
    if (typeof valueA === "number" && typeof valueB === "number") {
      compared = valueA - valueB;
    } else {
      compared = String(valueA).localeCompare(String(valueB), "ja");
    }
    if (compared !== 0) return compared * direction;
    return a.name.localeCompare(b.name, "ja");
  });
}

function toggleDrinkSelection(drinkId, checked) {
  const slots = getDrinkServeSlots();
  if (checked) {
    if (
      !selectedDrinkIds.includes(drinkId) &&
      selectedDrinkIds.length < slots
    ) {
      selectedDrinkIds = selectedDrinkIds.concat([drinkId]);
    }
  } else {
    selectedDrinkIds = selectedDrinkIds.filter(function (id) {
      return id !== drinkId;
    });
  }
  // 設定はその場で保存する（会話・派遣中でも変更でき、反映は次回から）
  if (typeof saveGame === "function") saveGame();
  renderDrinkSelect();
  updateMenuPreview();
}

function createDrinkTableFilterBar() {
  const bar = document.createElement("div");
  bar.className = "dish-table-filter";

  function addFilter(labelText, key, options) {
    const label = document.createElement("label");
    label.className = "dish-table-filter-item";
    label.textContent = labelText;
    const select = document.createElement("select");
    select.className = "drink-filter-" + key;
    options.forEach(function (def) {
      const option = document.createElement("option");
      option.value = def.value;
      option.textContent = def.label;
      select.appendChild(option);
    });
    select.value = drinkTableFilter[key];
    select.addEventListener("change", function () {
      drinkTableFilter[key] = select.value;
      renderDrinkSelect();
    });
    label.appendChild(select);
    bar.appendChild(label);
  }

  addFilter(
    "原料",
    "type",
    [{ value: "", label: "すべて" }].concat(
      validDrinkValues.type.map(function (type) {
        return { value: type, label: type };
      }),
    ),
  );
  addFilter("度数", "alcohol", [
    { value: "", label: "指定なし" },
    { value: "none", label: "なし（1）" },
    { value: "weak", label: "2以下" },
    { value: "strong", label: "3以上" },
  ]);
  addFilter("温度", "temperature", [
    { value: "", label: "指定なし" },
    { value: "2+", label: "2以上" },
  ]);
  addFilter("大衆向け度", "popularity", [
    { value: "", label: "指定なし" },
    { value: "2+", label: "2以上" },
  ]);

  return bar;
}

function openDrinkTable() {
  drinkTableOpen = true;
  renderDrinkSelect();
}

function closeDrinkTable() {
  drinkTableOpen = false;
  renderDrinkSelect();
}

function createSelectedDrinkSummary(owned, slots) {
  const fragment = document.createElement("div");
  fragment.className = "dish-selected-summary";

  const countLine = document.createElement("p");
  countLine.className = "dish-select-count";
  countLine.textContent =
    "選択中 " + selectedDrinkIds.length + " / " + slots + "種";
  fragment.appendChild(countLine);

  const selected = owned.filter(function (drink) {
    return selectedDrinkIds.includes(drink.id);
  });

  if (selected.length === 0) {
    const none = document.createElement("p");
    none.className = "dish-selected-none";
    none.textContent = "飲み物を出さない（選択なし）";
    fragment.appendChild(none);
  } else {
    const list = document.createElement("ul");
    list.className = "dish-selected-list";
    selected.forEach(function (drink) {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.className = "dish-selected-name";
      name.textContent = drink.name;
      item.appendChild(name);
      const detail = document.createElement("span");
      detail.className = "dish-selected-detail";
      detail.textContent =
        drink.type +
        "／レア度" + drink.rarity +
        "・利益" + getDrinkProfit(drink) + " G／" +
        drinkParamsToText(drink);
      item.appendChild(detail);
      list.appendChild(item);
    });
    fragment.appendChild(list);
  }

  const swapButton = document.createElement("button");
  swapButton.type = "button";
  swapButton.className = "dish-swap-button";
  swapButton.textContent = "飲み物を入れ替える";
  swapButton.addEventListener("click", openDrinkTable);
  fragment.appendChild(swapButton);

  return fragment;
}

// 飲み物の選択UIを作り直す（料理と同じ開閉式の一覧表）
function renderDrinkSelect() {
  const owned = getOwnedDrinks();
  const slots = getDrinkServeSlots();

  selectedDrinkIds = selectedDrinkIds.filter(function (id) {
    return owned.some(function (d) {
      return d.id === id;
    });
  });
  // 初回だけ、先頭から出せる種類数ぶんを既定で選んでおく（初期2枠）
  if (!drinkSelectionInitialized) {
    drinkSelectionInitialized = true;
    if (selectedDrinkIds.length === 0 && owned.length > 0) {
      selectedDrinkIds = owned.slice(0, slots).map(function (drink) {
        return drink.id;
      });
    }
  }
  if (selectedDrinkIds.length > slots) {
    selectedDrinkIds = selectedDrinkIds.slice(0, slots);
  }

  const note = document.getElementById("drinkSelectNote");
  if (note) {
    note.textContent =
      "出す飲み物は、持っている種類から最大で" + slots +
      "種類まで選べます（チェックを全部外すと飲み物を出しません）。";
  }

  const box = document.getElementById("drinkSelectBox");
  if (box) {
    box.replaceChildren();

    if (owned.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "持っている飲み物がありません。";
      box.appendChild(empty);
    } else if (!drinkTableOpen) {
      box.appendChild(createSelectedDrinkSummary(owned, slots));
    } else {
      const rows = getDrinkTableRows(owned);
      const atCap = selectedDrinkIds.length >= slots;

      const countLine = document.createElement("p");
      countLine.className = "dish-select-count";
      countLine.textContent =
        "選択中 " + selectedDrinkIds.length + " / " + slots + "種";
      box.appendChild(countLine);
      box.appendChild(createDrinkTableFilterBar());

      const wrap = document.createElement("div");
      wrap.className = "dish-table-wrap";
      const table = document.createElement("table");
      table.className = "dish-select-table";

      const header = document.createElement("tr");
      const checkHeader = document.createElement("th");
      checkHeader.textContent = "出す";
      header.appendChild(checkHeader);
      DRINK_TABLE_COLUMNS.forEach(function (column) {
        const th = document.createElement("th");
        th.className = "dish-sortable";
        th.dataset.sortKey = column.key;
        const active = drinkTableSort && drinkTableSort.key === column.key;
        th.textContent =
          column.label +
          (active ? (drinkTableSort.direction === "desc" ? " ▼" : " ▲") : "");
        if (active) th.classList.add("dish-sort-active");
        th.addEventListener("click", function () {
          if (!drinkTableSort || drinkTableSort.key !== column.key) {
            drinkTableSort = { key: column.key, direction: "desc" };
          } else if (drinkTableSort.direction === "desc") {
            drinkTableSort = { key: column.key, direction: "asc" };
          } else {
            drinkTableSort = null;
          }
          renderDrinkSelect();
        });
        header.appendChild(th);
      });
      table.appendChild(header);

      if (rows.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = DRINK_TABLE_COLUMNS.length + 1;
        cell.textContent = "絞り込み条件に合う飲み物がありません。";
        row.appendChild(cell);
        table.appendChild(row);
      }

      rows.forEach(function (drink) {
        const checked = selectedDrinkIds.includes(drink.id);
        const row = document.createElement("tr");
        if (checked) row.className = "dish-selected";

        const checkCell = document.createElement("td");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "drink-check";
        checkbox.dataset.drinkId = drink.id;
        checkbox.checked = checked;
        checkbox.disabled = !checked && atCap;
        checkbox.setAttribute("aria-label", drink.name + "を出す");
        checkbox.addEventListener("change", function () {
          toggleDrinkSelection(drink.id, checkbox.checked);
        });
        checkCell.appendChild(checkbox);
        row.appendChild(checkCell);

        const values = {
          name: drink.name,
          type: drink.type,
          alcohol: drink.alcohol,
          smell: drink.smell,
          mouthfeel: drink.mouthfeel,
          temperature: drink.temperature,
          rarity: drink.rarity,
          popularity: drink.popularity,
          profit: getDrinkProfit(drink) + " G",
          servedCount: drink.servedCount || 0,
        };
        DRINK_TABLE_COLUMNS.forEach(function (column) {
          const cell = document.createElement("td");
          if (column.key === "name") cell.className = "dish-name";
          cell.textContent = values[column.key];
          row.appendChild(cell);
        });

        table.appendChild(row);
      });

      wrap.appendChild(table);
      box.appendChild(wrap);

      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "dish-table-close-button";
      closeButton.textContent = "決定して戻る";
      closeButton.addEventListener("click", closeDrinkTable);
      box.appendChild(closeButton);
    }
  }

  const detail = document.getElementById("drinkDetail");
  if (detail) {
    detail.textContent = formatOwnedDrinkSummary();
  }
}

function drinkToText(drink) {
  return (
    drink.name +
    "\n" +
    "原料：" + drink.type + "\n" +
    "レア度：" + drink.rarity + "\n" +
    drinkParamsToText(drink) + "\n" +
    "利益：" + getDrinkProfit(drink) + "G"
  );
}

// ===== 派遣の準備（本日のメニューの確認） =====

// 旧・その日の注文評価の記録（第4段階で撤去。機嫌判定の互換のため空のまま残す）
var todaysDrinkOrders = {};

// ===== 冒険者への対応（1人につき1日1つだけ）=====
// 派遣に選んだ冒険者への対応は
// 「好みの会話（pref）」「能力の会話（ability）」「情報交換（exchange）」
// 「雑談（chat）」のうち1つだけ。どれか1つを実行したら、その日のその
// 冒険者への対応は終わり。調査派遣の依頼は対応とは別枠で、全員の対応の後に
// 派遣フェイズでまとめて行う。
// その日だけの記録なので、セーブには含めない。
// { 冒険者ID: "pref" | "ability" | "exchange" | "chat" }
var todaysActionsUsed = {};

// 対応済み（handledCount）に数えた冒険者の添字の一覧。
// 二重に数えないための記録
var todaysHandledIndexes = [];

function resetTodaysActions() {
  todaysActionsUsed = {};
  todaysHandledIndexes = [];
}

// その冒険者が、今日の対応をもう使ったかどうか
function hasUsedTodaysAction(adventurerId) {
  return !!todaysActionsUsed[adventurerId];
}

// 機嫌による会話・派遣の拒否は第4段階で撤去した。
// regions.js の情報交換が互換のため呼ぶので、常に false を返す
function isTodaysMoodBad(index) {
  return false;
}

// 対応の4ボタン（好みの会話／能力の会話／情報交換／雑談）の
// 有効／無効と案内文を、今の状態に合わせて描き直す
const ADVENTURER_ACTION_BUTTON_IDS = [
  "prefTalkButton",
  "abilityTalkButton",
  "infoExchangeButton",
  "chatButton",
];

function refreshAdventurerActionButtons(index) {
  const adventurer = adventurers[index];
  if (!adventurer) return;

  const used = hasUsedTodaysAction(adventurer.id);

  ADVENTURER_ACTION_BUTTON_IDS.forEach(function (idPrefix) {
    const button = document.getElementById(idPrefix + index);
    if (!button) return;
    button.disabled = used;
  });

  const note = document.getElementById("actionNote" + index);
  if (note) {
    note.textContent = used
      ? "今日の対応は済んでいます。派遣は、全員の対応の後にまとめて決めます。"
      : "今日の対応は、好みの会話・能力の会話・情報交換・雑談のうち1つだけです。派遣は、全員の対応の後にまとめて決めます。";
  }
}

// 対応を1つ消費する（好みの会話／能力の会話／情報交換／雑談の実行直後に呼ぶ）。
// まだ対応済みに数えられていない冒険者は、ここで対応済みにして
// 「次へ」ボタンを出す。すでに消費済みなら何もしない（false を返す）
function consumeAdventurerAction(index, kind) {
  const adventurer = adventurers[index];
  if (!adventurer) return false;
  if (todaysActionsUsed[adventurer.id]) return false;

  todaysActionsUsed[adventurer.id] = kind;
  refreshAdventurerActionButtons(index);

  if (!todaysHandledIndexes.includes(index)) {
    todaysHandledIndexes.push(index);
    handledCount++;
    updateHandledCount();

    const nextButton = document.getElementById("nextButton" + index);
    if (nextButton) {
      nextButton.textContent =
        handledCount === getTodaysVisitorCount()
          ? "全員の対応を終える"
          : "次の冒険者へ";
      nextButton.hidden = false;
    }
  }

  // 派遣フェイズは、ここでは始めない。
  // 「全員の対応を終える」ボタンを押した時点で始める
  // （nextAdventurer を見ること）

  return true;
}

// その日に会話・派遣の相手になる冒険者の番号（adventurers の添字）の一覧
// 不在の冒険者は入らない。派遣の準備を終えたとき（openTavern）に決める。
// 決まるまでは null で、その場合は全員が相手として扱う
var todaysVisitorIndexes = null;

// その日に会話・派遣の相手になる冒険者の人数を返す
function getTodaysVisitorCount() {
  return Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes.length
    : adventurers.length;
}

// その日に会話・派遣の相手になった冒険者の名前の一覧を返す（1日の結果の表示用）
function getTodaysVisitorNames() {
  const indexes = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : adventurers.map(function (a, i) {
        return i;
      });

  return indexes.map(function (i) {
    return adventurers[i].name;
  });
}

// ===== 冒険者の足切り判定（2026-12-16 メニュー方式）=====
// 冒険者はメニュー料理の中から食べるものを自分で選ぶが、その前に
// 料理の新パラメータ（量・温度・大衆向け度・価格帯）による足切りがある。
// 足切り項目は冒険者ごとにランダムで選び、量・温度・大衆向け度の条件は
// 「その項目が DISH_CUTOFF_MIN_VALUE 以上」。価格帯だけ向きがあり、
// 「安く済ませたい」は価格帯2以下、「奮発したい」は価格帯2以上で、
// 向きはランクで寄せる（config.js の
// DISH_PRICE_CUTOFF_CHEAP_CHANCE_BY_RANK【仮置き】）。
// 項目数は評判で段階的に増える
// （config.js の DISH_CUTOFF_COUNT_BY_REPUTATION【仮置き】。
//   評判200未満は0項目＝準備期間、200〜499は1項目、500以上は2項目）。
//
// 足切り項目1件は { param, direction } の形で持つ。
// direction は "min"（条件値以上）か "max"（条件値以下。価格帯の
// 「安く済ませたい」だけ）。文字列だけの項目も受け付け、
// その場合は "min" として扱う（normalizeCutoffEntry）。

// 評判に応じた足切り項目数を返す
function getDishCutoffCount(rep) {
  const value = typeof rep === "number" ? rep : reputation;
  const row = DISH_CUTOFF_COUNT_BY_REPUTATION.find(function (entry) {
    return value >= entry.minReputation;
  });
  return row ? row.count : 0;
}

// 足切り項目1件を { param, direction } の形にそろえる
function normalizeCutoffEntry(entry) {
  if (typeof entry === "string") {
    return { param: entry, direction: "min" };
  }
  return {
    param: entry && entry.param,
    direction: entry && entry.direction === "max" ? "max" : "min",
  };
}

// 価格帯の足切りの向きを、冒険者のランクで寄せて決める
// 低ランクは「安く済ませたい」（価格帯2以下）、
// 高ランクは「奮発したい」（価格帯2以上）が出やすい【仮置き】
function drawPriceCutoffDirection(adventurer) {
  const rank =
    adventurer && typeof getAdventurerRank === "function"
      ? getAdventurerRank(adventurer)
      : adventurer && adventurer.rank;
  const cheapChance = DISH_PRICE_CUTOFF_CHEAP_CHANCE_BY_RANK[rank];
  const chance = typeof cheapChance === "number" ? cheapChance : 0.5;
  return Math.random() < chance ? "max" : "min";
}

// 足切り項目をランダムに選ぶ（重複なし）。count を省略すると
// 今の評判に応じた項目数になる。価格帯が選ばれたら向きも決める。
// 戻り値は { param, direction } の一覧
function drawDishCutoffParams(count, adventurer) {
  const wanted =
    typeof count === "number" ? count : getDishCutoffCount(reputation);
  const pool = DISH_PARAM_KEYS.slice();
  const params = [];

  for (let i = 0; i < wanted && pool.length > 0; i++) {
    const index = Math.floor(Math.random() * pool.length);
    const param = pool.splice(index, 1)[0];
    params.push({
      param: param,
      direction:
        param === "priceBand"
          ? drawPriceCutoffDirection(adventurer)
          : "min",
    });
  }

  return params;
}

// 料理が足切り項目をすべて通るかどうか
function dishPassesCutoff(dish, cutoffParams) {
  if (!dish) return false;
  normalizeDish(dish);
  return (cutoffParams || []).every(function (entry) {
    const cutoff = normalizeCutoffEntry(entry);
    return cutoff.direction === "max"
      ? dish[cutoff.param] <= DISH_CUTOFF_MIN_VALUE
      : dish[cutoff.param] >= DISH_CUTOFF_MIN_VALUE;
  });
}

// 足切り項目の一覧を、記録用の簡潔な表記にする
// 例：「量2以上／価格帯2以下」。項目が無ければ「なし」
function cutoffParamsToText(cutoffParams) {
  if (!cutoffParams || cutoffParams.length === 0) return "なし";
  return cutoffParams
    .map(function (entry) {
      const cutoff = normalizeCutoffEntry(entry);
      return (
        dishParamLabels[cutoff.param] +
        DISH_CUTOFF_MIN_VALUE +
        (cutoff.direction === "max" ? "以下" : "以上")
      );
    })
    .join("／");
}

// 足切りで料理を食べなかったときの理由文（反応文の断片）
// 例：「今日は量の多いものが良かったようで、料理には手をつけなかった」
//     「今日は安く済ませたかったようで、料理には手をつけなかった」
//     「今日は温かいものが良かったし、奮発したかったようで、…」
function buildCutoffMissReason(cutoffParams) {
  const phrases = {
    quantity: "量の多いもの",
    temperature: "温かいもの",
    popularity: "定番らしいもの",
  };
  const wanted = [];
  const clauses = [];

  (cutoffParams || []).forEach(function (entry) {
    const cutoff = normalizeCutoffEntry(entry);
    if (cutoff.param === "priceBand") {
      clauses.push(
        cutoff.direction === "max"
          ? "安く済ませたかった"
          : "奮発したかった",
      );
    } else {
      wanted.push(phrases[cutoff.param] || dishParamLabels[cutoff.param]);
    }
  });

  if (wanted.length > 0) {
    clauses.unshift(wanted.join("や") + "が良かった");
  }

  return (
    "今日は" +
    clauses.join("し、") +
    "ようで、料理には手をつけなかった"
  );
}

// メニュー料理の中から、その冒険者が食べる料理を選ぶ
// 足切りをすべて通った料理だけが候補で、その中で好み評価平均が
// 一番高いものを選ぶ。特殊タグ・レア度の下限は従来どおり
// evaluateMenu で判定するので、注文できる料理がある場合は
// 注文できるもの（好物ならなお優先）を、平均より優先して選ぶ。
// 戻り値：{ dish, evaluation, cutoffParams, passingCount, cutoffBlocked }
//   dish は選ばれた料理（注文されなかった場合も、候補の中で一番
//   評価の高かった料理。足切りを通る料理が無ければ null）
//   evaluation はその料理だけの評価（飲み物なし）
//   cutoffBlocked は、メニューがあるのに足切りで全滅した場合に true
function pickDishForAdventurer(adventurer, menuDishes, cutoffParams) {
  const params = Array.isArray(cutoffParams)
    ? cutoffParams
    : drawDishCutoffParams(undefined, adventurer);
  const dishes = Array.isArray(menuDishes) ? menuDishes : [];
  const passing = dishes.filter(function (dish) {
    return dishPassesCutoff(dish, params);
  });

  let best = null;
  passing.forEach(function (dish) {
    let evaluation = null;
    try {
      evaluation = evaluateMenu(adventurer, { dish: dish, drink: null });
    } catch (error) {
      return;
    }
    if (!evaluation) return;

    const candidate = { dish: dish, evaluation: evaluation };
    if (!best || compareDishCandidates(candidate, best) > 0) {
      best = candidate;
    }
  });

  return {
    dish: best ? best.dish : null,
    evaluation: best ? best.evaluation : null,
    cutoffParams: params,
    passingCount: passing.length,
    cutoffBlocked: dishes.length > 0 && passing.length === 0,
  };
}

// 料理候補の比較（a が b より選ばれやすいなら正の数）
// 注文できるもの＞好物＞好み評価平均、の順で比べる
function compareDishCandidates(a, b) {
  if (!!a.evaluation.dishOrdered !== !!b.evaluation.dishOrdered) {
    return a.evaluation.dishOrdered ? 1 : -1;
  }
  if (!!a.evaluation.dishFavorite !== !!b.evaluation.dishFavorite) {
    return a.evaluation.dishFavorite ? 1 : -1;
  }
  return a.evaluation.dishAverage - b.evaluation.dishAverage;
}

// 評判が足切りのしきい値（200／500）に初めて達したら、
// テロップと記録で知らせる（state.knownDishCutoffCount に
// 通知済みの項目数を記録する。評判が下がっても記録は戻さないので、
// 同じ段階の通知は1回だけ。旧セーブでは記録が無いため、
// すでに評判がしきい値以上なら最初の営業で1回だけ知らせる）
// ===== 飲み物の足切り =====
// 評判で項目数が決まる（料理より1段階遅い）：
// 500未満0項目、500〜899で1項目、900以上で2項目【仮置き：config】
// 項目は度数（向きあり）・温度・レア度・大衆向け度から重複なく抽選する
function getDrinkCutoffCount(rep) {
  const value = typeof rep === "number" ? rep : reputation;
  for (const entry of DRINK_CUTOFF_COUNT_BY_REPUTATION) {
    if (value >= entry.minReputation) return entry.count;
  }
  return 0;
}

// 度数の向き：理想値が低いほど「弱いのがいい」、高いほど「強いのがいい」
function drawDrinkAlcoholCutoff(adventurer) {
  const ideal = getDrinkIdeal(adventurer, "alcohol");
  const weakChance =
    DRINK_ALCOHOL_CUTOFF_WEAK_CHANCE_BY_IDEAL[ideal] !== undefined
      ? DRINK_ALCOHOL_CUTOFF_WEAK_CHANCE_BY_IDEAL[ideal]
      : 0.5;
  if (Math.random() < weakChance) {
    return { param: "alcohol", direction: "max", value: 2 };
  }
  return { param: "alcohol", direction: "min", value: 3 };
}

function drawDrinkCutoffParams(adventurer, count) {
  const n =
    typeof count === "number" ? count : getDrinkCutoffCount(reputation);
  if (n <= 0) return [];
  const keys = shuffledCopy(DRINK_CUTOFF_PARAM_KEYS).slice(0, n);
  return keys.map(function (key) {
    if (key === "alcohol") return drawDrinkAlcoholCutoff(adventurer);
    if (key === "rarity") return { param: key, direction: "min", value: 3 };
    return { param: key, direction: "min", value: 2 };
  });
}

function drinkPassesCutoff(drink, cutoffParams) {
  return (cutoffParams || []).every(function (cutoff) {
    if (cutoff.direction === "max") {
      return drink[cutoff.param] <= cutoff.value;
    }
    return drink[cutoff.param] >= cutoff.value;
  });
}

// 足切り条件の自然な文（例：「弱い飲み物がいい」「温度2以上」）
function drinkCutoffConditionText(cutoff) {
  if (cutoff.param === "alcohol") {
    return cutoff.direction === "max"
      ? "弱い飲み物がいい"
      : "強い飲み物がいい";
  }
  return drinkParamLabels[cutoff.param] + cutoff.value + "以上";
}

function drinkCutoffParamsToText(cutoffParams) {
  return (cutoffParams || []).map(drinkCutoffConditionText).join("、");
}

// 足切りで飲めなかった理由文（反応・ログ用）
function drinkCutoffMissReason(cutoffParams) {
  const texts = (cutoffParams || []).map(function (cutoff) {
    if (cutoff.param === "alcohol") {
      return cutoff.direction === "max"
        ? "強い飲み物ばかりだった"
        : "弱い飲み物ばかりだった";
    }
    if (cutoff.param === "temperature") return "冷たい飲み物ばかりだった";
    if (cutoff.param === "rarity") return "庶民的な飲み物ばかりだった";
    return "大衆向けの飲み物がなかった";
  });
  return texts.join("し、");
}

// 飲み物の足切りが始まる／増える段階に達したら一度だけ知らせる
function checkDrinkCutoffNotice() {
  if (!state) return;
  const count = getDrinkCutoffCount(reputation);
  const known =
    Number.isInteger(state.knownDrinkCutoffCount)
      ? state.knownDrinkCutoffCount
      : 0;
  if (count <= known) return;

  state.knownDrinkCutoffCount = count;
  const message =
    count === 1
      ? "開拓団の評価が上がり、冒険者が飲み物にもこだわるようになった" +
        "（度数・温度・レア度・大衆向け度のどれか1つの条件を満たさない飲み物は選ばれないことがある）。"
      : "開拓団の評価がさらに上がり、冒険者の飲み物へのこだわりが強くなった" +
        "（条件は2つになる）。";
  addLog(day + "日目：" + message);
  if (typeof pushTelop === "function") {
    pushTelop("客が飲み物にもこだわるようになった（飲み物の足切り開始）");
  }
  saveGame();
}

function checkDishCutoffNotice() {
  if (!state) return;

  const current = getDishCutoffCount(reputation);
  const known = Number.isInteger(state.knownDishCutoffCount)
    ? state.knownDishCutoffCount
    : 0;

  if (current <= known) return;

  state.knownDishCutoffCount = current;
  const message =
    current === 1
      ? "開拓団の評価が上がり、冒険者の好みがうるさくなってきた。" +
        "料理の量・温度・大衆向け度・価格帯のうち1項目の条件に" +
        "合わない料理は、冒険者に選ばれなくなることがある。"
      : "開拓団の評価がさらに上がり、冒険者の好みがもっとうるさくなった。" +
        "料理の量・温度・大衆向け度・価格帯のうち2項目の条件に" +
        "合わない料理は、冒険者に選ばれなくなることがある。";
  addLog(day + "日目：" + message);
  if (typeof pushTelop === "function") {
    pushTelop("冒険者の好みがうるさくなってきた（料理の足切り開始）");
  }
  if (typeof saveGame === "function") saveGame();
}

// 冒険者が自分で頼む飲み物を決める
// 今日出ている飲み物を1つずつ評価してみて（evaluateMenu をその飲み物で呼ぶ）、
// 飲み物の平均がいちばん高いものを、その人の「一番の好み」とする
// dish は、その人が選んだ料理（足切りで全滅した場合は null）
// 出ている飲み物が無ければ null。評価でエラーになる飲み物は飛ばす
function pickDrinkForAdventurer(adventurer, dish, cutoffParams) {
  const params = Array.isArray(cutoffParams)
    ? cutoffParams
    : drawDrinkCutoffParams(adventurer);
  const served = getServedDrinks();
  const passing = served.filter(function (drink) {
    return drinkPassesCutoff(drink, params);
  });

  let best = null;
  passing.forEach(function (drink) {
    let evaluation = null;
    try {
      evaluation = evaluateMenu(adventurer, {
        dish: dish,
        drink: drink,
      });
    } catch (error) {
      return;
    }
    if (!evaluation) return;

    if (!best || evaluation.drinkAverage > best.evaluation.drinkAverage) {
      best = { drink: drink, evaluation: evaluation };
    }
  });

  return {
    drink: best ? best.drink : null,
    evaluation: best ? best.evaluation : null,
    cutoffParams: params,
    passingCount: passing.length,
    cutoffBlocked: served.length > 0 && passing.length === 0,
  };
}

// 出ている飲み物が飲めなかったときの、代わりの飲み物
// 利益は0（いつでも出せる）
// 度数の理想値が1（ノンアルコール）の冒険者は、ただの水にする
function getFallbackDrinkName(adventurer) {
  if (getDrinkIdeal(adventurer, "alcohol") === 1) {
    return "ただの水";
  }
  return "ただのビール";
}

// 出ている飲み物が無い日のための、料理だけの評価
// 飲み物なしで評価できない場合は、適当な飲み物で評価してから飲み物の注文だけ無しにする
function evaluateWithoutDrink(adventurer, dish) {
  try {
    return evaluateMenu(adventurer, { dish: dish, drink: null });
  } catch (error) {
    const fallback = evaluateMenu(adventurer, {
      dish: dish,
      drink: { type: "その他", alcohol: 3, smell: 2, mouthfeel: 2 },
    });
    fallback.drinkOrdered = false;
    fallback.canTalk = !!fallback.dishOrdered;
    return fallback;
  }
}

function getMenu() {
  return {
    dishes: getSelectedDishes(),
    drinks: getSelectedDrinks(),
  };
}

function menuToText(menu) {
  const servedDishes = Array.isArray(menu.dishes) ? menu.dishes : [];
  const dishText =
    servedDishes.length > 0
      ? servedDishes
          .map(function (d) {
            return dishToText(d);
          })
          .join("\n\n")
      : "（メニュー料理なし）";

  const servedDrinks = Array.isArray(menu.drinks) ? menu.drinks : [];
  const drinkText =
    servedDrinks.length > 0
      ? servedDrinks
          .map(function (d) {
            return drinkToText(d);
          })
          .join("\n\n")
      : "（飲み物が未選択）";

  return (
    "メニュー料理\n" +
    dishText +
    "\n\n" +
    "出す飲み物\n" + drinkText
  );
}

// 会話画面の「本日のメニュー」要約（1品1行：料理は名前＋主材、
// 飲み物は名前＋原料）。
// 詳細（menuToText）は折りたたみの中に出す。renderActiveMenu 参照
function menuSummaryText(menu) {
  const servedDishes = Array.isArray(menu.dishes) ? menu.dishes : [];
  const servedDrinks = Array.isArray(menu.drinks) ? menu.drinks : [];

  const lines = [];
  lines.push(
    servedDishes.length > 0
      ? "料理：" +
          servedDishes
            .map(function (d) {
              return d.name + "（" + d.main + "）";
            })
            .join("、")
      : "料理：なし",
  );
  lines.push(
    servedDrinks.length > 0
      ? "飲み物：" +
          servedDrinks
            .map(function (d) {
              return d.name + "（" + d.type + "）";
            })
            .join("、")
      : "飲み物：未選択",
  );

  return lines.join("\n");
}

// 会話画面のメニュー欄を描く。要約は常時、詳細は折りたたみの中。
// 折りたたみ（details）の開閉状態は触らないので、来客が替わって
// 描き直されても開いたまま／閉じたままが維持される
function renderActiveMenu(menu) {
  const summary = document.getElementById("activeMenu");
  if (summary) {
    summary.textContent = menuSummaryText(menu);
  }

  const detail = document.getElementById("activeMenuDetail");
  if (detail) {
    detail.textContent = menuToText(menu);
  }
}

// 派遣の準備画面の「本日の料理／本日の飲み物」の表示を作り直す。
// 表示のみで、選択UIは開拓団の情報の「メニュー」タブにある。
// ここに出るのは今の設定で、「この内容で進める」を押した時点で確定する
function renderPreparationMenu() {
  const dishList = document.getElementById("prepDishList");
  if (dishList) {
    const selectedDishes = getSelectedDishes();
    dishList.textContent =
      selectedDishes.length > 0
        ? selectedDishes
            .map(function (dish) {
              return (
                "・" + dish.name +
                "（食材：" + dish.main +
                "／レア度" + getDishRarity(dish) + "）"
              );
            })
            .join("\n")
        : getOwnedDishes().length > 0
          ? "料理を出さない（選択なし）"
          : "手持ちの料理がありません。";
  }

  const drinkList = document.getElementById("prepDrinkList");
  if (drinkList) {
    const selectedDrinks = getSelectedDrinks();
    drinkList.textContent =
      selectedDrinks.length > 0
        ? selectedDrinks
            .map(function (drink) {
              return (
                "・" + drink.name +
                "（原料：" + drink.type +
                "／レア度" + drink.rarity + "）"
              );
            })
            .join("\n")
        : getOwnedDrinks().length > 0
          ? "飲み物を出さない（選択なし）"
          : "持っている飲み物がありません。";
  }

  const infoLine = document.getElementById("prepInfoLine");
  if (infoLine) {
    const requests =
      typeof getShopRequests === "function" ? getShopRequests() : [];
    const requestText =
      requests.length > 0
        ? "開拓団長への依頼 " + requests.length + "件（最短の期限 あと" +
          Math.min.apply(null, requests.map(function (r) {
            return typeof r.deadlineTurns === "number" ? r.deadlineTurns : 99;
          })) + "日）"
        : "開拓団長への依頼なし";
    const destinations =
      typeof getDispatchDestinations === "function"
        ? getDispatchDestinations()
        : [];
    const completedCount = destinations.filter(function (dest) {
      return dest.survey >= 100;
    }).length;
    const dispatchText =
      "調査できる場所 " +
      destinations.length +
      "か所（踏破 " +
      completedCount +
      "か所）";
    infoLine.textContent = requestText + "／" + dispatchText;
    infoLine.hidden = false;
  }
}

// メニュー設定が変わったときに、関係する表示を作り直す
// （開拓団の情報「メニュー」タブの選択中料理の詳細・飲み物の選択UIと、
//   派遣の準備画面の本日のメニュー表示。欄が無い画面では何もしない）
function updateMenuPreview() {
  const selectedDishes = getSelectedDishes();

  const dishDetail = document.getElementById("dishDetail");
  if (dishDetail) {
    dishDetail.textContent =
      selectedDishes.length > 0
        ? selectedDishes
            .map(function (d) {
              return dishToText(d);
            })
            .join("\n\n")
        : getOwnedDishes().length > 0
          ? "料理を出さない（選択なし）"
          : "手持ちの料理がありません。";
  }

  // 飲み物の選択UIと、所持している飲み物の表示を更新する
  renderDrinkSelect();

  renderPreparationMenu();
}

// ===== 派遣・会話する冒険者の選択（開拓指揮者リデザイン第1段階）=====
// 派遣の準備で、加入済み・不在でない冒険者から最大
// KAITAKU_DISPATCH_MEMBER_MAX 人【仮置き】まで選ぶ。
// 選んだ人がその日の会話・派遣の相手になる。
// 選択は state.selectedDispatchAdventurerIds に保存する
// （null は未設定で候補の先頭3人が既定、空配列は「0人」の明示的な選択）

// 選べる冒険者（加入済みで不在でない人）の添字一覧（名簿の並び順）
function getDispatchMemberCandidateIndexes() {
  const indexes = [];
  adventurers.forEach(function (adventurer, index) {
    if (isAdventurerJoined(adventurer) && !isAdventurerAway(adventurer.id)) {
      indexes.push(index);
    }
  });
  return indexes;
}

// 今の選択（冒険者IDの一覧）を、候補に合わせて解決して返す。
// 前回選択のうち候補に残っている人をそのまま使う（不在・未加入になった
// 人は外れる。人数が減っても自動では補充しない）。
// 未設定（null）のときだけ、候補の先頭3人を既定にする
function getSelectedDispatchMemberIds() {
  const candidateIds = getDispatchMemberCandidateIndexes().map(function (index) {
    return adventurers[index].id;
  });

  if (!state || !Array.isArray(state.selectedDispatchAdventurerIds)) {
    return candidateIds.slice(0, KAITAKU_DISPATCH_MEMBER_MAX);
  }

  return state.selectedDispatchAdventurerIds
    .filter(function (id, index, ids) {
      return candidateIds.includes(id) && ids.indexOf(id) === index;
    })
    .slice(0, KAITAKU_DISPATCH_MEMBER_MAX);
}

// 派遣の準備の「派遣・会話する冒険者を選ぶ」チェックリストを描く
function renderDispatchMemberSelect() {
  const container = document.getElementById("dispatchMemberSelect");
  if (!container) return;
  container.replaceChildren();

  const note = document.getElementById("dispatchMemberSelectNote");
  const candidateIndexes = getDispatchMemberCandidateIndexes();
  const selectedIds = getSelectedDispatchMemberIds();

  const updateNote = function (count, message) {
    if (!note) return;
    note.textContent =
      "選択中：" +
      count +
      " / " +
      KAITAKU_DISPATCH_MEMBER_MAX +
      "人" +
      (message ? "（" + message + "）" : "");
  };

  if (candidateIndexes.length === 0) {
    const empty = document.createElement("p");
    empty.textContent =
      "選べる冒険者がいません（加入済みの全員が不在か、まだ誰も加入していません）。";
    container.appendChild(empty);
    updateNote(0, "0人でも進めます");
    return;
  }

  const list = document.createElement("div");
  list.className = "dispatch-member-list";

  candidateIndexes.forEach(function (index) {
    const adventurer = adventurers[index];

    const label = document.createElement("label");
    label.className = "dispatch-member-option";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "dispatch-member-check";
    checkbox.dataset.adventurerId = adventurer.id;
    checkbox.checked = selectedIds.includes(adventurer.id);
    checkbox.setAttribute(
      "aria-label",
      adventurer.name + "を派遣・会話する冒険者に選ぶ",
    );
    checkbox.addEventListener("change", function () {
      const checkedIds = Array.prototype.slice
        .call(container.querySelectorAll(".dispatch-member-check"))
        .filter(function (box) {
          return box.checked;
        })
        .map(function (box) {
          return box.dataset.adventurerId;
        });

      if (checkedIds.length > KAITAKU_DISPATCH_MEMBER_MAX) {
        // 上限を超えたチェックは戻す
        checkbox.checked = false;
        updateNote(
          KAITAKU_DISPATCH_MEMBER_MAX,
          "最大" + KAITAKU_DISPATCH_MEMBER_MAX + "人までです",
        );
        return;
      }

      state.selectedDispatchAdventurerIds = checkedIds;
      saveGame();
      updateNote(checkedIds.length);
    });
    label.appendChild(checkbox);

    const name = document.createElement("span");
    name.textContent = adventurer.name;
    label.appendChild(name);

    const level = document.createElement("span");
    level.className = "dispatch-member-level";
    level.textContent =
      "レベル" +
      (typeof getAdventurerLevel === "function"
        ? getAdventurerLevel(adventurer)
        : 1);
    label.appendChild(level);

    list.appendChild(label);
  });

  container.appendChild(list);
  updateNote(selectedIds.length);
}

// 派遣の準備の画面を開いたときの準備（表示のみ。設定は開拓団の情報で行う）
// 料理が無くても進める（食事は派遣組／全員用に一本化済みで、
// レシピが無ければ食事なしとして処理される）
function updatePreparationState() {
  renderPreparationMenu();
  renderDispatchMemberSelect();

  document.getElementById("openTavernButton").disabled = false;
  document.getElementById("skipDayButton").hidden = true;
  clearPrepMessage();
}

// 旧・手持ちの料理がない日に1日を終える（第4段階で到達しない。互換のため残す）
function skipDay() {
  if (phase !== "preparation") return;
  if (getOwnedDishes().length > 0) return;

  addLog(day + "日目：派遣せずに1日を終えた。");

  // 派遣しなかった日も食事・支援・給料・投資は清算する
  if (typeof processAllMemberMeals === "function") {
    const summary = processAllMemberMeals([]);
    summary.lines.forEach(function (line) {
      addLog(day + "日目：" + line);
    });
  }
  if (typeof settleDailySupportAndFinance === "function") {
    const settlement = settleDailySupportAndFinance();
    if (settlement) {
      settlement.lines.forEach(function (line) {
        addLog(day + "日目：" + line);
      });
    }
  }

  // 1日は過ぎるので、宣伝の効果の残り期間は減らす
  // （morning.js）
  tickAdvertiseEffects();

  day++;
  phase = "morning";
  handledCount = 0;
  currentAdventurerIndex = 0;
  todaysMenu = {};

  // 1ターンぶんのスタミナ回復（不在中も回復する）
  recoverAllExpeditionStamina();

  // 新しい朝は、朝の行動をまだ実行していない状態に戻す（morning.js）
  morningActed = false;

  // 新しい朝はテロップのアナウンスを貯め直す
  resetTelopForNewDay();

  // 加入日（40ターンごと）なら、自動補充で新しい冒険者が加入する
  checkAutoJoinAdventurers();

  clearPrepMessage();

  addLog(day + "日目：新しい朝を迎えました。");

  // 派遣の報告があれば、朝の行動の前に報告ステップを出す
  if (!showDispatchReportStep()) {
    updateStatus();
  }
}

// ===== 冒険者との会話 =====

// 【現在未使用】派遣の準備での派遣・会話する冒険者の選択に置き換えたため、
// 来店抽選は呼ばれていない（広場の宣伝の重み付けも含め、当面残す）。
// 来店候補（冒険中でない冒険者）から、その日に来店する冒険者を抽選する
// 上限は VISITORS_PER_DAY 人。候補が上限以下なら全員が来る。
// 戻り値は adventurers の添字の一覧（マスターの並び順にそろえてある）
// 抽選は重み付き（重複なし）。通常は全員が重み1で均等だが、広場の
// 宣伝の効果中は、コンセプトの主材が好きな冒険者の重みが上がる
function drawVisitorIndexes(availableIndexes) {
  const pool = availableIndexes.slice();
  const picked = [];
  const count = Math.min(VISITORS_PER_DAY, pool.length);

  for (let n = 0; n < count; n++) {
    let totalWeight = 0;
    pool.forEach(function (index) {
      totalWeight += getVisitorDrawWeight(adventurers[index]);
    });

    let roll = Math.random() * totalWeight;
    let chosenPosition = pool.length - 1;

    for (let i = 0; i < pool.length; i++) {
      roll -= getVisitorDrawWeight(adventurers[pool[i]]);
      if (roll < 0) {
        chosenPosition = i;
        break;
      }
    }

    picked.push(pool[chosenPosition]);
    pool.splice(chosenPosition, 1);
  }

  return picked.sort(function (a, b) {
    return a - b;
  });
}

// 来客抽選での、その冒険者の重みを返す
// 広場の宣伝の効果中（state.advertising.plazaDaysLeft が残っている間）は、
// コンセプトの主材への好み評価が PLAZA_ADVERTISE_MIN_RATING 以上の
// 冒険者だけ、重みが PLAZA_ADVERTISE_WEIGHT になる【どちらも仮置き】
// 装飾品の visitorConcept は別枠で、最後に乗算される（両方あれば両方効く）
function getVisitorDrawWeight(adventurer) {
  let plazaWeight = 1;

  if (state && state.advertising) {
    const advertising = state.advertising;

    if (
      advertising.plazaDaysLeft > 0 &&
      advertising.plazaConcept &&
      adventurer.preferences &&
      adventurer.preferences.dish &&
      adventurer.preferences.dish.main
    ) {
      const rating = adventurer.preferences.dish.main[advertising.plazaConcept];

      if (typeof rating === "number" && rating >= PLAZA_ADVERTISE_MIN_RATING) {
        plazaWeight = PLAZA_ADVERTISE_WEIGHT;
      }
    }
  }

  const decorationMultiplier =
    typeof getDecorationVisitorConceptMultiplier === "function"
      ? getDecorationVisitorConceptMultiplier(adventurer)
      : 1;

  return plazaWeight * decorationMultiplier;
}

// 派遣に選んだ冒険者との会話画面を出す（第4段階で簡素化）。
// 料理の注文・反応・売上・機嫌は廃止し、カード表示と
// 会話ボタン（対応4種）の有効化だけを行う。
// 食事は派遣確定時の派遣組食事／全員用食事（meals.js）で処理する
function showAdventurer(index) {
  const adventurer = adventurers[index];
  if (!adventurer) return;

  document.getElementById("adventurerCard" + index).hidden = false;
  const progressEl = document.getElementById("visitorProgress" + index);
  if (progressEl) {
    const visitors = Array.isArray(todaysVisitorIndexes)
      ? todaysVisitorIndexes
      : [];
    const position = visitors.indexOf(index);
    progressEl.textContent =
      position >= 0
        ? "冒険者 " + (position + 1) + " / " + visitors.length + "人"
        : "冒険者";
  }
  const actionNote = document.getElementById("actionNote" + index);
  if (actionNote) actionNote.hidden = false;

  // 旧・注文への反応欄は出さない
  const reaction = document.getElementById("reaction" + index);
  if (reaction) {
    reaction.textContent = "";
    reaction.hidden = true;
  }

  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  const used = hasUsedTodaysAction(adventurer.id);
  ADVENTURER_ACTION_BUTTON_IDS.forEach(function (idPrefix) {
    const actionButton = document.getElementById(idPrefix + index);
    if (actionButton) {
      actionButton.hidden = false;
      actionButton.disabled = used;
    }
  });

  const nextButton = document.getElementById("nextButton" + index);
  if (nextButton) {
    nextButton.textContent =
      handledCount >= getTodaysVisitorCount()
        ? "全員の対応を終える"
        : "次の冒険者へ";
    nextButton.hidden = !used;
  }

  refreshAdventurerActionButtons(index);
}

function openTavern() {
  clearPrepMessage();

  try {
    if (phase !== "preparation") {
      showPrepMessage(
        "派遣の準備の場面ではないため、進めません。現在の場面：" + phase,
      );
      return;
    }

    if (adventurers.length === 0) {
      showPrepMessage("冒険者データが読み込まれていません。");
      return;
    }

    const menu = getMenu();

    // メニュー料理が無くても進める（食事なしとして処理される）。
    // この時点で設定されている料理・飲み物が、その日のメニューとして
    // 確定する（todaysMenu）。会話・派遣中に開拓団の情報で設定を変えても
    // その日には影響せず、次回から反映される
    todaysMenu = menu;
    phase = "tavern";
    handledCount = 0;
    currentAdventurerIndex = 0;
    resetTodaysSales();
    resetTodaysItemSales();
    todaysDrinkOrders = {};
    resetTodaysInfoExchanges();
    resetTodaysActions();
    dispatchResults = null;
    dispatchSelections = null;
    todaysMealLines = [];

    // 今日の会話・派遣の相手を決める（派遣の準備で選んだ最大3人が
    // そのまま相手になる。選択に不在・未加入の人が混ざっていたら
    // 除外する。0人の日も進める）
    const selectedMemberIds = getSelectedDispatchMemberIds();
    todaysVisitorIndexes = [];
    let awayCount = 0;
    adventurers.forEach(function (adventurer, index) {
      if (!isAdventurerJoined(adventurer)) {
        // 未加入プール。静かに候補から外すだけ（記録には出さない）
      } else if (isAdventurerAway(adventurer.id)) {
        // 不在者は名前を列挙せず、人数だけ後で1行にまとめる
        awayCount++;
      } else if (selectedMemberIds.includes(adventurer.id)) {
        todaysVisitorIndexes.push(index);
      }
    });
    todaysVisitorIndexes = todaysVisitorIndexes.slice(
      0,
      KAITAKU_DISPATCH_MEMBER_MAX,
    );

    // 相手が確定したので、対応終了文言の人数を実際の人数に合わせる
    // （初期描画の時点では未確定で、ロスター全員の人数になっている）
    updateAllTalkedMessage();

    if (awayCount > 0) {
      addLog(
        day +
          "日目：本日の派遣・会話は" +
          todaysVisitorIndexes.length +
          "人（選択）。派遣で不在" +
          awayCount +
          "人。",
      );
    }

    // 1日の締めのステップを会話中に戻す（ペアイベントは撤去済み）
    tavernClosingStep = null;
    dayResultSettled = false;
    settledDay = null;
    settledDayTotal = 0;
    setTavernClosingStep(null);

    // 全員のカードを初期状態に戻す
    adventurers.forEach(function (adventurer, index) {
      document.getElementById("adventurerCard" + index).hidden = true;

      const reaction = document.getElementById("reaction" + index);
      reaction.hidden = true;
      reaction.textContent = "";

      ADVENTURER_ACTION_BUTTON_IDS.forEach(function (idPrefix) {
        const actionButton = document.getElementById(idPrefix + index);
        if (actionButton) {
          actionButton.hidden = true;
          actionButton.disabled = false;
        }
      });

      const dialogue = document.getElementById("dialogue" + index);
      dialogue.hidden = true;
      dialogue.textContent = "";

      document.getElementById("nextButton" + index).hidden = true;
    });

    // 前日の結果の表示が残って見えないように消しておく
    // （当日の結果は1日の結果画面で改めて表示する。翌朝の morningSummary も
    //  翌朝へ進むときに描き直すので、ここで消しても翌朝の表示は壊れない）
    const daySummaryEl = document.getElementById("daySummary");
    if (daySummaryEl) {
      daySummaryEl.replaceChildren();
      daySummaryEl.hidden = true;
    }
    const morningSummaryEl = document.getElementById("morningSummary");
    if (morningSummaryEl) {
      morningSummaryEl.replaceChildren();
      morningSummaryEl.hidden = true;
    }

    document.getElementById("tavernResult").textContent =
      todaysVisitorIndexes.length > 0
        ? day + "日目：派遣に選んだ冒険者と会話できます。"
        : day + "日目：今日は会話・派遣の相手がいません。";

    renderActiveMenu(todaysMenu);

    updateHandledCount();

    document.getElementById("allTalkedMessage").hidden = true;
    document.getElementById("endDayButton").disabled = true;
    document.getElementById("endDayButton").textContent =
      "1日の結果を見る（全員の対応後）";

    addLog(
      day +
        "日目：派遣の準備を終えた。会話・派遣の相手は" +
        todaysVisitorIndexes.length +
        "人。メニュー料理は " +
        (todaysMenu.dishes.length > 0
          ? todaysMenu.dishes
              .map(function (d) {
                return "「" + d.name + "」";
              })
              .join("、")
          : "なし") +
        "。",
    );

    // 開拓団長への依頼：メニュー料理が条件に合う依頼があれば、
    // 用意できた時点で達成になる
    todaysMenu.dishes.forEach(function (dish) {
      processShopRequestsForServedDish(dish);
    });

    // 画面を会話中に切り替えてから、最初の冒険者を出す
    updateStatus();

    if (todaysVisitorIndexes.length > 0) {
      currentAdventurerIndex = todaysVisitorIndexes[0];
      showAdventurer(currentAdventurerIndex);
    } else {
      // 相手が0人の日。ボタンで直接1日の結果へ進む
      document.getElementById("allTalkedMessage").hidden = false;
      document.getElementById("endDayButton").disabled = false;
      document.getElementById("endDayButton").textContent = "1日の結果を見る";
      addLog(day + "日目：本日は会話・派遣の相手を選ばなかった。");
    }
  } catch (error) {
    console.error(error);
    showPrepMessage("派遣の準備でエラーが起きました：" + error.message);
  }
}

// 対応のうち、会話系3種（好みの会話／能力の会話／雑談）の処理。
// 情報交換は regions.js の exchangeInfoWithAdventurer が担当する。
// kind："pref"（好みの会話）／"ability"（能力の会話）／"chat"（雑談）
// 注文評価への依存は第4段階で撤去した。
// 好みの会話は通常1項目（config の PREF_TALK_DISCOVER_COUNT_NORMAL）、
// 能力の会話は通常 advances（STAGE_ADVANCE_NORMAL ×2項目。広場と同じ）。
// 装飾品 talkExtra の分だけ上乗せされる。
// 友好度が上がるのは雑談だけ。
function talkTo(index, kind) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;
  if (!["pref", "ability", "chat"].includes(kind)) return;

  const adventurer = adventurers[index];
  if (!adventurer) return;

  // 今日の対応は1つだけ
  if (hasUsedTodaysAction(adventurer.id)) return;

  const dialogue = document.getElementById("dialogue" + index);

  if (kind === "chat") {
    // 雑談：友好度が上がる。判明はしない
    addFriendship(adventurer.id, FRIENDSHIP_GAIN_CHAT);

    const line = buildChatLine(adventurer);
    dialogue.textContent =
      adventurer.name +
      "「" +
      line +
      "」\n（→友好度が+" +
      FRIENDSHIP_GAIN_CHAT +
      "上がった。）";
    dialogue.hidden = false;

    consumeAdventurerAction(index, "chat");

    addLog(
      day +
        "日目：" +
        adventurer.name +
        "と雑談。友好度 +" +
        FRIENDSHIP_GAIN_CHAT +
        "。",
    );
    return;
  }

  // 装飾品の talkExtra：判明が増える【仮置き】
  // （好みの会話では項目数に、能力の会話では advances に上乗せする）
  const talkExtra =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("talkExtra")
      : 0;

  let messages;
  let logLabel;
  if (kind === "pref") {
    // 好みの会話：料理と飲み物の好み（特殊な好み含む）が判明する。
    // 能力・志向は判明しない。項目数は通常1項目＋talkExtra
    const count = PREF_TALK_DISCOVER_COUNT_NORMAL + talkExtra;
    messages = discoverPreferencesByTalk(adventurer, count);
    logLabel = "好みの会話";
  } else {
    // 能力の会話：能力と志向が判明する。好みは判明しない。
    // 判明の進み方は通常 advances（2項目）＋装飾品 talkExtra
    const advances = [STAGE_ADVANCE_NORMAL, STAGE_ADVANCE_NORMAL];
    for (let i = 0; i < talkExtra; i++) {
      advances.push(STAGE_ADVANCE_NORMAL);
    }
    messages = discoverByAdvances(adventurer, advances);
    logLabel = "能力の会話";
  }

  // messages は会話ブロック（{ dialogue, summary }）の一覧。
  // 画面には会話を、ログには要約だけを残す
  // 好みの会話も能力の会話も、最初の一言（雑談風の汎用セリフ）は
  // 出さず、見出しも付けない（2026-12-19）
  dialogue.textContent = messages
    .map(function (message) {
      return message.dialogue;
    })
    .join("\n\n");
  dialogue.hidden = false;

  renderAdventurerInfo(adventurer, document.getElementById("info" + index));

  // 今日の対応を消費し、対応済みにして「次へ」ボタンを出す
  consumeAdventurerAction(index, kind);

  addLog(
    day +
      "日目：" +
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

  // 全員の対応終了後、派遣フェイズへ進む（nextAdventurer）
}

function nextAdventurer(index) {
  if (phase !== "tavern") return;
  if (index !== currentAdventurerIndex) return;

  // 今日の相手の中での位置
  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : adventurers.map(function (a, i) {
        return i;
      });
  const position = visitors.indexOf(index);
  if (position === -1) return;
  if (handledCount <= position) return;

  // 派遣フェイズは、「全員の対応を終える」ボタンを押したときに始める
  // （最後の冒険者の対応を消費した時点では発生させない。
  //   ボタンの文言が「全員の対応を終える」になっているときだけが、
  //   そのボタンにあたる。「次の冒険者へ」のときは発生させない）
  const pressedButton = document.getElementById("nextButton" + index);
  const finishingAll =
    pressedButton && pressedButton.textContent === "全員の対応を終える";

  document.getElementById("adventurerCard" + index).hidden = true;

  if (handledCount >= visitors.length) {
    addLog(day + "日目：全員への対応が終了。");

    // 全員の対応が終わったら、派遣フェイズへ進む
    // （来客が無い日は、その先へ。finishTavernBusiness）
    if (finishingAll) {
      finishTavernBusiness();
    }
    return;
  }

  currentAdventurerIndex = visitors[position + 1];
  showAdventurer(currentAdventurerIndex);

  // 次の冒険者の画面に切り替わったら先頭に戻す
  scrollToTop();
}

// ===== 派遣フェイズ =====
// 全員の対応を終えた後に、選んだ冒険者へ調査派遣を頼む。
// 派遣先は解放済み地域の発見済み場所からプレイヤーが選ぶ。
// 機嫌による拒否は撤去した（スタミナ受諾ライン未満の人だけ選べない）。
// 前回と同じ派遣先は初期選択として繰り返せる。
// 確定した夜は出発までで、結果は翌朝の報告で判明する
// （判定は dispatch.js の planDispatch が確定して保持する）。
// スタミナは消費した分が残り、1日ごとに回復する。派遣後は到達した
// 深さで1〜6ターン不在になる。

// その日の派遣の選択（相手の添字→"地方:場所番号"、"" は派遣しない）と出発記録
var dispatchSelections = null;
var dispatchResults = null;
// その日の食事の記録（派遣組の出発前食事＋全員用食事。派遣画面に出す）
var todaysMealLines = [];

// 派遣先の選択肢の値を作る／読む
function dispatchDestinationValue(area, placeIndex) {
  return area + ":" + placeIndex;
}

function parseDispatchDestinationValue(value) {
  if (!value) return null;
  const separator = value.lastIndexOf(":");
  if (separator < 0) return null;
  return {
    area: value.slice(0, separator),
    placeIndex: Number(value.slice(separator + 1)),
  };
}

// 派遣フェイズの画面を描く（確定前は選択欄、確定後は結果一覧）
function renderDispatchPhase() {
  const list = document.getElementById("dispatchList");
  if (!list) return;
  list.replaceChildren();

  const confirmButton = document.getElementById("confirmDispatchButton");
  const finishButton = document.getElementById("finishDispatchButton");

  // 確定後は出発の記録だけを出す（結果は翌朝の報告で）
  if (Array.isArray(dispatchResults)) {
    if (dispatchResults.length === 0) {
      const note = document.createElement("p");
      note.textContent = "今日は、誰も派遣しなかった。";
      list.appendChild(note);
    }
    dispatchResults.forEach(function (result) {
      const row = document.createElement("div");
      row.className = "brokerage-row";
      const line = document.createElement("p");
      line.textContent = result.accepted
        ? result.adventurerName +
          "は" +
          result.area +
          "「" +
          result.placeName +
          "」の調査へ出発した。報告は明日の朝に届く。"
        : result.lines.join("");
      row.appendChild(line);
      list.appendChild(row);
    });
    // その日の食事の記録（誰が何を食べたか・全員用食事のまとめ）
    (todaysMealLines || []).forEach(function (mealLine) {
      const row = document.createElement("div");
      row.className = "brokerage-row";
      const line = document.createElement("p");
      line.textContent = mealLine;
      row.appendChild(line);
      list.appendChild(row);
    });
    if (confirmButton) confirmButton.hidden = true;
    if (finishButton) finishButton.hidden = false;
    return;
  }

  if (confirmButton) confirmButton.hidden = false;
  if (finishButton) finishButton.hidden = true;

  const destinations = getDispatchDestinations();
  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : [];

  visitors.forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;

    const row = document.createElement("div");
    row.className = "brokerage-row";

    const heading = document.createElement("p");
    heading.className = "dispatch-heading";
    heading.textContent =
      adventurer.name +
      "（レベル" +
      (typeof getAdventurerLevel === "function"
        ? getAdventurerLevel(adventurer)
        : 1) +
      "／スタミナ" +
      getExpeditionStaminaDisplay(adventurer) +
      "）";
    row.appendChild(heading);

    // スタミナが受諾ラインまで回復していない人は派遣先を選べない。
    // 現在割合はスタミナが正確に判明しているときだけ出し、
    // 受諾ラインは判明している志向の軸だけを反映した幅で出す
    // （未判明の志向・スタミナの真の値を漏らさない）
    if (!canAcceptDispatch(adventurer)) {
      if (dispatchSelections) dispatchSelections[index] = "";
      const note = document.createElement("p");
      note.className = "dispatch-note";
      const acceptRange = getDispatchAcceptRateRange(adventurer);
      const braveryLabels = { cautious: "慎重", normal: "普通", brave: "勇敢" };
      const judgmentLabels = {
        deliberation: "熟考",
        normal: "普通",
        intuition: "直感"
      };
      const knownAxisText = [
        acceptRange.braveryKnown
          ? braveryLabels[adventurer.personality.bravery]
          : null,
        acceptRange.judgmentKnown
          ? judgmentLabels[adventurer.personality.judgment]
          : null
      ]
        .filter(Boolean)
        .join("・");
      const acceptRateText =
        acceptRange.min === acceptRange.max
          ? Math.round(acceptRange.min * 100) + "％"
          : Math.round(acceptRange.min * 100) +
            "〜" +
            Math.round(acceptRange.max * 100) +
            "％";
      let staminaText = "";
      if (
        getExpeditionStaminaKnowledgeStage(adventurer) >=
        ABILITY_KNOWLEDGE_MAX_STAGE
      ) {
        const currentStamina = getCurrentExpeditionStamina(adventurer);
        const maxStamina = getMaxExpeditionStamina(adventurer);
        staminaText =
          "スタミナは現在" +
          currentStamina +
          "／" +
          maxStamina +
          "（" +
          Math.floor((currentStamina / maxStamina) * 100) +
          "％）。";
      }
      note.textContent =
        "まだ回復していないので、調査の依頼を受けない。" +
        staminaText +
        (knownAxisText ? knownAxisText + "なので、" : "") +
        "スタミナが上限の" +
        acceptRateText +
        "まで回復すれば受けられる" +
        (acceptRange.min === acceptRange.max
          ? "。"
          : "（未判明の志向による）。");
      row.appendChild(note);
      list.appendChild(row);
      return;
    }

    const select = document.createElement("select");
    select.id = "dispatchSelect" + index;

    const noneOption = document.createElement("option");
    noneOption.value = "";
    noneOption.textContent = "派遣しない";
    select.appendChild(noneOption);

    destinations.forEach(function (dest) {
      const option = document.createElement("option");
      option.value = dispatchDestinationValue(dest.area, dest.placeIndex);
      option.textContent =
        dest.area +
        "・" +
        dest.placeName +
        (dest.hazard
          ? "【" +
            dest.hazardLabel +
            (dest.hazardCountered ? "・対策済み" : "・対策なし") +
            "】"
          : "") +
        "（調査度" +
        dest.survey +
        "％、" +
        formatPlaceAreaSurveys(dest.areas) +
        (dest.projectedSurvey > dest.survey
          ? "、報告待ちで" +
            dest.projectedSurvey +
            "％：" +
            formatPlaceAreaSurveys(dest.projectedAreas)
          : "") +
        (dest.projectedSurvey >= 100 ? "・踏破済み" : "") +
        "）";
      select.appendChild(option);
    });

    select.value =
      dispatchSelections && dispatchSelections[index]
        ? dispatchSelections[index]
        : "";

    const note = document.createElement("p");
    const updateNote = function () {
      const chosen = parseDispatchDestinationValue(select.value);
      if (!chosen) {
        note.textContent = "";
        return;
      }
      const dest = destinations.find(function (d) {
        return d.area === chosen.area && d.placeIndex === chosen.placeIndex;
      });
      if (!dest) {
        note.textContent = "";
        return;
      }
      const last =
        state.lastDispatchByAdventurer &&
        state.lastDispatchByAdventurer[adventurer.id];
      const isRepeat =
        last &&
        last.area === dest.area &&
        last.placeIndex === dest.placeIndex;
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
      // 到達見込みはスタミナが正確に判明しているときだけ出す
      // （未判明・帯のみのときは、残量も見込みも出さない）。
      // 撤退ラインは行動志向×判断志向で決まる。判明している軸だけを
      // 反映し、未判明の軸はあり得る範囲の幅で出す（真の値を漏らさない）
      const staminaStage = getExpeditionStaminaKnowledgeStage(adventurer);
      const braveryLabels = { cautious: "慎重", normal: "普通", brave: "勇敢" };
      const judgmentLabels = {
        deliberation: "熟考",
        normal: "普通",
        intuition: "直感"
      };
      const retreatRange = getDispatchRetreatRateRange(adventurer);
      const knownAxisText = [
        retreatRange.braveryKnown
          ? braveryLabels[adventurer.personality.bravery]
          : null,
        retreatRange.judgmentKnown
          ? judgmentLabels[adventurer.personality.judgment]
          : null
      ]
        .filter(Boolean)
        .join("・");
      const retreatRateText =
        retreatRange.min === retreatRange.max
          ? Math.round(retreatRange.min * 100) + "％"
          : Math.round(retreatRange.min * 100) +
            "〜" +
            Math.round(retreatRange.max * 100) +
            "％";
      const retreatText =
        (knownAxisText ? knownAxisText + "なので" : "") +
        "スタミナ残り" +
        retreatRateText +
        "で撤退" +
        (retreatRange.min === retreatRange.max
          ? ""
          : "（未判明の志向による）");
      let estimateText;
      if (staminaStage >= ABILITY_KNOWLEDGE_MAX_STAGE) {
        const currentStamina = getCurrentExpeditionStamina(adventurer);
        const maxStamina = getMaxExpeditionStamina(adventurer);
        const baseText =
          "残りスタミナ" + currentStamina + "／" + maxStamina + "で、";
        // 温存する側（ラインが高い）ほど進行は小さく、深く行く側ほど大きい。
        // 見込みはエリア調査度と通過コストを反映した、調査度合計の到達目安
        const shallowReach = estimateDispatchReachSurvey(
          currentStamina,
          dest.projectedAreas,
          Math.ceil(maxStamina * retreatRange.max),
          dest.hazardMultiplier,
        );
        const deepReach = estimateDispatchReachSurvey(
          currentStamina,
          dest.projectedAreas,
          Math.ceil(maxStamina * retreatRange.min),
          dest.hazardMultiplier,
        );
        estimateText =
          baseText +
          "調査度が" +
          (shallowReach === deepReach
            ? shallowReach + "％あたり"
            : shallowReach + "〜" + deepReach + "％あたり") +
          "まで進む見込み（" +
          retreatText +
          "。チェックポイントと道中イベントで前後する）。";
      } else {
        estimateText =
          "スタミナが正確に判明すると、到達見込みが分かる。" +
          retreatText +
          "する。";
      }
      const hazardText = dest.hazard
        ? "環境特性：" +
          dest.hazardLabel +
          (dest.hazardCountered
            ? "（対策済み。通常のスタミナ消費）。"
            : "（対策なし。スタミナ消費が" +
              ENVIRONMENT_HAZARD_COST_MULTIPLIER +
              "倍になる。工房で対策を作れる）。")
        : "";
      note.textContent =
        (isRepeat ? "前回と同じ派遣先。" : "") +
        hazardText +
        estimateText +
        "チェックポイント：" +
        checkpointText;
    };
    select.addEventListener("change", function () {
      if (!dispatchSelections) dispatchSelections = {};
      dispatchSelections[index] = select.value;
      updateNote();
    });
    updateNote();

    row.appendChild(select);
    row.appendChild(note);
    list.appendChild(row);
  });
}

// 派遣フェイズへ進む（全員の対応終了後）
// 初期選択は前回と同じ派遣先（まだ派遣できる場所のときだけ）
function startDispatchPhase() {
  if (!dispatchSelections) {
    dispatchSelections = {};
    const destinations = getDispatchDestinations();
    (todaysVisitorIndexes || []).forEach(function (index) {
      const adventurer = adventurers[index];
      if (!adventurer) return;
      const last =
        state.lastDispatchByAdventurer &&
        state.lastDispatchByAdventurer[adventurer.id];
      if (
        last &&
        destinations.some(function (dest) {
          return dest.area === last.area && dest.placeIndex === last.placeIndex;
        })
      ) {
        dispatchSelections[index] = dispatchDestinationValue(
          last.area,
          last.placeIndex,
        );
      }
    });
  }
  renderDispatchPhase();
  setTavernClosingStep("dispatch");
}

// 派遣を確定する（判定は内部で確定して保持し、結果は翌朝の報告で出す）
// 派遣先が決まった人は出発前に食事を取る（meals.js。1人ずつ処理し、
// 食糧不足ならスタミナが減って出発する）。その後、派遣組以外へ
// 全員用食事を一括処理する
function confirmDispatch() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "dispatch") return;
  if (Array.isArray(dispatchResults)) return;

  dispatchResults = [];
  const mealLines = [];

  // 先に全員用食事を処理する（派遣に出発する見込みの人を除く）。
  // 食糧不足の充足率は支援効果にも掛かる（support.js）ため、
  // 派遣判定より前に全員用食事で充足率を確定させる
  if (typeof processAllMemberMeals === "function") {
    const predictedDispatchedIds = (todaysVisitorIndexes || [])
      .filter(function (index) {
        const adventurer = adventurers[index];
        return (
          adventurer &&
          parseDispatchDestinationValue(
            dispatchSelections ? dispatchSelections[index] : "",
          ) &&
          canAcceptDispatch(adventurer)
        );
      })
      .map(function (index) {
        return adventurers[index].id;
      });
    const summary = processAllMemberMeals(predictedDispatchedIds);
    summary.lines.forEach(function (line) { mealLines.push(line); });
  }

  (todaysVisitorIndexes || []).forEach(function (index) {
    const adventurer = adventurers[index];
    if (!adventurer) return;
    const chosen = parseDispatchDestinationValue(
      dispatchSelections ? dispatchSelections[index] : "",
    );
    if (!chosen) return;
    // 受けられない人（スタミナ不足）は派遣組食事の対象にしない。
    // 受けられる人は先に食事を取り、回復・能力一時ボーナスを
    // 派遣判定に反映する（食糧不足のスタミナ減も反映される）
    if (
      canAcceptDispatch(adventurer) &&
      typeof processDispatchMeal === "function"
    ) {
      const mealResult = processDispatchMeal(adventurer);
      mealLines.push(mealResultToText(adventurer, mealResult));
    }
    // 機嫌判定の添字は渡さない（機嫌による拒否は撤去済み）
    dispatchResults.push(
      planDispatch(adventurer, chosen.area, chosen.placeIndex),
    );
  });

  mealLines.forEach(function (line) {
    addLog(day + "日目：" + line);
  });
  todaysMealLines = mealLines;
  if (typeof saveGame === "function") saveGame();

  renderDispatchPhase();
  updateStatus();
}

// 派遣を終えて1日の結果へ進む
function finishDispatchPhase() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "dispatch") return;

  // showDayResult は派遣中（"dispatch"）の呼び出しを弾くので、
  // 派遣を終えた印としてステップを戻してから進む
  tavernClosingStep = null;
  showDayResult();
}


// ===== 施設の拡張 =====
// 拡張は4段階。段階は state.expansionStage に保存する（0が初期状態）。
// 段階ごとの内容（メニュー料理・出せる飲み物の種類数、必要な開拓団の評価と費用）は
// config.js の EXPANSION_STAGES【仮置き】。
// 開拓団の評価がしきい値以上で、費用を払えば拡張できる。

// 今の拡張の段階（番号）を返す。state がまだ無いときは0
function getExpansionStage() {
  if (!state || !Number.isInteger(state.expansionStage)) return 0;
  return Math.min(
    Math.max(state.expansionStage, 0),
    EXPANSION_STAGES.length - 1,
  );
}

// 今の段階の定義を返す
function getExpansionStageDef() {
  return EXPANSION_STAGES[getExpansionStage()];
}

// 次の段階の定義を返す（最終段階では null）
function getNextExpansionStageDef() {
  const next = getExpansionStage() + 1;
  return next < EXPANSION_STAGES.length ? EXPANSION_STAGES[next] : null;
}

// 今の段階で選べるメニュー料理の種類数
function getDishServeSlots() {
  return getExpansionStageDef().dishSlots;
}

// 今の段階で出せる飲み物の種類数
function getDrinkServeSlots() {
  return getExpansionStageDef().drinkSlots;
}

// 次の段階へ拡張できない理由の一覧を返す（拡張できるときは空）
// 最終段階では、その旨を1件返す
function getExpansionBlockers() {
  const next = getNextExpansionStageDef();
  if (!next) return ["最大まで拡張済み"];

  const blockers = [];

  if (reputation < next.requiredReputation) {
    blockers.push(
      "開拓団の評価があと " +
        (next.requiredReputation - reputation) +
        " 必要（現在 " +
        reputation +
        " ／ 必要 " +
        next.requiredReputation +
        "）",
    );
  }

  if (money < next.cost) {
    blockers.push(
      "所持金があと " +
        (next.cost - money) +
        " G 必要（現在 " +
        money +
        " G ／ 必要 " +
        next.cost +
        " G）",
    );
  }

  return blockers;
}

// 次の段階へ拡張できるかどうか
function canExpand() {
  return (
    getNextExpansionStageDef() !== null && getExpansionBlockers().length === 0
  );
}

// 拡張を実行する（費用を引いて段階を1つ上げる）。成功したら true
function doExpansion() {
  const next = getNextExpansionStageDef();
  if (!next || !canExpand()) return false;

  money -= next.cost;
  state.expansionStage = getExpansionStage() + 1;

  addLog(
    day +
      "日目：施設を拡張した（段階" +
      state.expansionStage +
      "）。費用 " +
      next.cost +
      " G。メニュー料理 " +
      next.dishSlots +
      "種類・飲み物 " +
      next.drinkSlots +
      "種類になった。",
  );

  // 選べる種類数が増えたので、選択UIを作り直す
  renderDishSelect();
  renderDrinkSelect();
  renderExpansion();
  updateMenuPreview();
  updateStatus();

  // 「開拓団の情報」の画面を開いたまま拡張したときは、その表示も作り直す
  if (typeof currentView !== "undefined" && currentView === "shop") {
    renderShopInfo();
  }

  return true;
}

// 「開拓団の情報」ビューの「施設・拡張」タブにある拡張欄を作り直す
// （欄が無い画面では何もしない）
// 今の段階の内容と、次の段階の内容（必要な開拓団の評価・費用）を出す。
// 条件を満たせばボタンで拡張でき、満たさなければ不足している条件を出す
function renderExpansion() {
  const box = document.getElementById("expansionBox");
  if (!box) return;
  box.replaceChildren();

  const stage = getExpansionStage();
  const current = getExpansionStageDef();
  const next = getNextExpansionStageDef();

  const currentLine = document.createElement("p");
  currentLine.textContent =
    "現在の施設：段階" +
    stage +
    "（メニュー料理 " +
    current.dishSlots +
    "種類・出せる飲み物 " +
    current.drinkSlots +
    "種類）";
  box.appendChild(currentLine);

  if (!next) {
    const done = document.createElement("p");
    done.textContent = "最大まで拡張済みです。";
    box.appendChild(done);
    return;
  }

  const nextLine = document.createElement("p");
  nextLine.textContent =
    "次の拡張（段階" +
    (stage + 1) +
    "）：メニュー料理 " +
    next.dishSlots +
    "種類・飲み物 " +
    next.drinkSlots +
    "種類　必要：開拓団の評価 " +
    next.requiredReputation +
    " 以上・費用 " +
    next.cost +
    " G";
  box.appendChild(nextLine);

  const blockers = getExpansionBlockers();

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "拡張する（" + next.cost + " G）";
  button.disabled = blockers.length > 0;
  button.addEventListener("click", function () {
    doExpansion();
  });
  box.appendChild(button);

  if (blockers.length > 0) {
    const note = document.createElement("p");
    note.textContent = "まだ拡張できません：" + blockers.join("／");
    box.appendChild(note);
  }
}

// ===== 旧・一般客（第4段階で撤去。互換のため残すが呼ばれない）=====

// 今の店のキャパ（今の増築段階のキャパ）
function getGeneralCustomerCapacity() {
  return getExpansionStageDef().capacity;
}

// 一般客の人数：評判の10%〜15%の範囲でランダム。ただし店のキャパ（収容上限）を超えない
// キャパは増築で上がる（getGeneralCustomerCapacity）
// 係数の目安：評判が平均+4/ターンで伸びると、60ターン目（評判約240）に平均30人＝キャパに届く
// 最低人数：評判が低くても、0〜GENERAL_CUSTOMER_MIN_FLOOR 人の範囲でランダムな下限が毎日ある
// 装飾品の generalBonus は、素の人数に加算してから宣伝倍率をかける【仮置き】
// （＝装飾品は「店の基礎的な集客力」として扱う。適用順：
//   素の人数（評判＋下限）→ 装飾品の加算 → 市場の宣伝倍率 → キャパで切る）
// 市場の宣伝の効果中（state.advertising.marketDaysLeft が残っている間）は、
// 人数が MARKET_ADVERTISE_MULTIPLIER 倍になる【仮置き】。キャパ上限は効果中も効く
function rollGeneralCustomerCount() {
  const base = Math.max(0, reputation);
  const rolled = Math.round(base * (0.1 + Math.random() * 0.05));
  const floor = Math.floor(Math.random() * (GENERAL_CUSTOMER_MIN_FLOOR + 1));

  let count = Math.max(rolled, floor);

  const decorationBonus =
    typeof getDecorationEffectValue === "function"
      ? getDecorationEffectValue("generalBonus")
      : 0;
  count += decorationBonus;

  if (state && state.advertising && state.advertising.marketDaysLeft > 0) {
    count = Math.floor(count * MARKET_ADVERTISE_MULTIPLIER);
  }

  return Math.min(count, getGeneralCustomerCapacity());
}

// 一般客の対応：1人につき、メニュー料理と飲み物を注文するかどうか決める
// （料理・飲み物とも無制限に出せるので、売り切れはない）
// 料理はメニューごとに判定し、注文確率はその料理の大衆向け度で決まる
// （GENERAL_CUSTOMER_DISH_CHANCE_BY_POPULARITY【仮置き】）。
// 複数のメニューが通ったら、売り上げ（利益）の高い1品だけを採用する（2品は食べない）。
// 飲み物は従来どおり、確率 GENERAL_CUSTOMER_ORDER_CHANCE で判定する。
// 冒険者同士の出来事の影響（todaysGeneralOrderEffect）：
//   "down"（険悪な雰囲気）の日は、料理・飲み物とも注文確率が
//     GENERAL_CUSTOMER_ORDER_CHANCE_DOWN を上限に下がる。
//   "double"（良い出来事）の日は料理・飲み物それぞれ2回判定する。
//     飲み物は2回とも当たれば2杯売れる。料理は2回判定しても採用は1品だけ。
// 金額に倍率はかからない（単価は定価のまま）。売上は冒険者と同じく、
// その場で所持金とその日の合計に足す。
// 注文確率の影響を受けた日は、営業結果のまとめにもその旨が出る
// （buildDaySummary / renderDaySummary）。
function processGeneralCustomers() {
  todaysGeneralCustomers = rollGeneralCustomerCount();
  todaysGeneralOrderCount = 0;

  const effect =
    typeof todaysGeneralOrderEffect !== "undefined"
      ? todaysGeneralOrderEffect
      : null;
  const drinkChance =
    effect === "down"
      ? GENERAL_CUSTOMER_ORDER_CHANCE_DOWN
      : GENERAL_CUSTOMER_ORDER_CHANCE;
  const rolls = effect === "double" ? 2 : 1;

  const servedDrinks = getServedDrinks();
  const menuDishes = getServedDishes();

  for (let i = 0; i < todaysGeneralCustomers; i++) {
    // 料理：メニューごとに判定し、通った中で一番利益の高い1品を採用する
    let adoptedDish = null;
    menuDishes.forEach(function (dish) {
      normalizeDish(dish);
      let chance =
        GENERAL_CUSTOMER_DISH_CHANCE_BY_POPULARITY[dish.popularity];
      if (typeof chance !== "number") chance = GENERAL_CUSTOMER_ORDER_CHANCE;
      if (effect === "down") {
        chance = Math.min(chance, GENERAL_CUSTOMER_ORDER_CHANCE_DOWN);
      }
      for (let r = 0; r < rolls; r++) {
        if (Math.random() < chance) {
          if (
            !adoptedDish ||
            getDishProfit(dish) > getDishProfit(adoptedDish)
          ) {
            adoptedDish = dish;
          }
          break;
        }
      }
    });
    if (adoptedDish) {
      const profit = getDishProfit(adoptedDish);
      money += profit;
      todaysSales.dish += profit;
      todaysSales.total += profit;
      todaysSales.dishOrders++;
      todaysGeneralOrderCount++;
      recordItemSale("dish", adoptedDish, profit);
    }

    // 飲み物：従来どおり
    for (let r = 0; r < rolls; r++) {
      if (servedDrinks.length > 0 && Math.random() < drinkChance) {
        const drink = pickRandom(servedDrinks);
        const profit = getDrinkProfit(drink);
        money += profit;
        todaysSales.drink += profit;
        todaysSales.total += profit;
        todaysSales.drinkOrders++;
        todaysGeneralOrderCount++;
        recordItemSale("drink", drink, profit);
        addDrinkServedCount(drink.id, 1);
      }
    }
  }

  if (todaysGeneralCustomers > 0) {
    updateStatus();
    if (typeof saveGame === "function") saveGame();
  }
}

// ===== 旧・日次評判（第4段階で撤去。互換のため残すが呼ばれない）=====
// 旧仕様：営業終了時の精算で、3条件をそれぞれ満たしたら評判+1（1日最大+3）。
// 数値・条件の定義は config.js の「日次評判」の節を見ること。
// 険悪な日でも半減はしない（一般客の注文減として②に反映される）。
// 既存の評判源（クエスト達成・店主依頼・ペアイベント主効果等）とは別枠で、
// ③はペアイベント主効果の評判+1とは別に加算される。

// ① 来店した冒険者の満足度の平均を返す（来店者0人の日は null）
// 冒険者ごとに（料理の評価平均＋飲み物の評価平均）÷2 を求め、来店者全員で平均する。
// 足切りで料理を食べなかった冒険者は料理分0（拒否された場合は選んだ料理の評価平均）、
// 飲み物を出していない場合は飲み物分0（注文しなかった場合も、出した飲み物の評価平均を使う）
function getTodaysSatisfactionAverage() {
  const visitors = Array.isArray(todaysVisitorIndexes)
    ? todaysVisitorIndexes
    : [];
  if (visitors.length === 0) return null;

  let sum = 0;
  visitors.forEach(function (index) {
    const stored = todaysDrinkOrders[index];
    const evaluation = stored ? stored.evaluation : null;
    const dishAverage =
      stored && stored.dish && evaluation ? evaluation.dishAverage : 0;
    const drinkAverage =
      stored && stored.drink && evaluation ? evaluation.drinkAverage : 0;
    sum += (dishAverage + drinkAverage) / 2;
  });

  return sum / visitors.length;
}

// 日次評判の3条件を判定し、結果を返す（評判への加算はしない）
// 戻り値：{ gain, reasons, satisfactionAverage }
function evaluateDailyReputation() {
  const reasons = [];

  // ① 冒険者の満足度平均がしきい値以上（来店者0人は不成立）
  const satisfactionAverage = getTodaysSatisfactionAverage();
  if (
    satisfactionAverage !== null &&
    satisfactionAverage >= DAILY_REPUTATION_SATISFACTION_THRESHOLD - 1e-9
  ) {
    reasons.push(
      "冒険者の満足度が高かった（平均" +
        satisfactionAverage.toFixed(2) +
        "）",
    );
  }

  // ② 一般客の注文件数が来客数の1.5倍を超えた（一般客0人は不成立）
  if (
    todaysGeneralCustomers > 0 &&
    todaysGeneralOrderCount >
      todaysGeneralCustomers * DAILY_REPUTATION_ORDER_RATIO
  ) {
    reasons.push(
      "一般客がよく注文した（" +
        todaysGeneralOrderCount +
        "件／" +
        todaysGeneralCustomers +
        "人）",
    );
  }

  // ③ 冒険者同士イベントが良イベントだった（和らいだ日は不成立）
  if (
    typeof todaysPairEventOutcome !== "undefined" &&
    todaysPairEventOutcome === "good"
  ) {
    reasons.push("冒険者同士が意気投合した");
  }

  return {
    gain: reasons.length,
    reasons: reasons,
    satisfactionAverage: satisfactionAverage,
  };
}

// 日次評判を精算して評判に加算し、結果を todaysDailyReputation に控える
// （営業結果の表示・記録・テロップ用）。精算結果を返す
function settleDailyReputation() {
  const result = evaluateDailyReputation();
  todaysDailyReputation = result;

  if (result.gain > 0) {
    reputation += result.gain;
    addLog(
      day +
        "日目：今日の営業で評判が上がった（評判 +" +
        result.gain +
        "）。内訳：" +
        result.reasons.join("／") +
        "。",
    );
    pushTelop("今日の営業で評判が上がった（評判 +" + result.gain + "）");
    if (typeof saveGame === "function") saveGame();
    // 足切りのしきい値に初めて達したら知らせる
    checkDishCutoffNotice();
    checkDrinkCutoffNotice();
  } else {
    addLog(day + "日目：今日の営業では評判は上がらなかった。");
  }

  return result;
}

// ===== 1日の結果 =====
// 収支・支援効果（support.js の清算行）と食事の記録（todaysMealLines）、
// 派遣の出発記録を出す。売上表・一般客・営業由来の日次評判は出さない
// （第4段階で撤去）。

// 派遣の出発記録を1行ずつ返す
function getDispatchResultSummaryLines() {
  if (!Array.isArray(dispatchResults) || dispatchResults.length === 0) {
    return ["今日は、誰も派遣しなかった。"];
  }
  return dispatchResults.map(function (result) {
    return result.accepted
      ? result.adventurerName +
          "は" +
          result.area +
          "「" +
          result.placeName +
          "」の調査へ出発した。報告は明日の朝に届く。"
      : (result.lines || []).join("");
  });
}

// 1日の結果のまとめ文を作る（記録用。画面表示は renderDaySummary）
function buildDaySummary() {
  const lines = [];

  lines.push("【1日の結果】");
  const visitorNames = getTodaysVisitorNames();
  lines.push(
    "会話・派遣の相手　" +
      (visitorNames.length > 0 ? visitorNames.join("、") : "（なし）"),
  );

  lines.push("");
  lines.push("派遣");
  getDispatchResultSummaryLines().forEach(function (line) {
    lines.push(line);
  });

  if (Array.isArray(todaysMealLines) && todaysMealLines.length > 0) {
    lines.push("");
    lines.push("食事の記録");
    todaysMealLines.forEach(function (line) {
      lines.push(line);
    });
  }

  // 支援効果・収支の内訳（support.js。投資＋資金集め−給料＝差引）
  if (typeof getFinanceSummaryLines === "function") {
    const financeLines = getFinanceSummaryLines();
    if (financeLines.length > 0) {
      lines.push("");
      lines.push("支援・収支");
      financeLines.forEach(function (line) {
        lines.push(line);
      });
    }
  }

  return lines.join("\n");
}

// 旧・日次評判の精算結果（第4段階で撤去。互換のため常に null）
function getDailyReputationSummaryLine() {
  return null;
}

// 旧・一般客の注文への影響の注記（第4段階で撤去。互換のため常に null）
function getGeneralOrderEffectNote() {
  return null;
}

// 1日の結果を表示する（buildDaySummary と同じ内容）
function renderDaySummary(container) {
  if (!container) return;

  container.replaceChildren();
  container.hidden = false;

  const body = document.createElement("p");
  body.textContent = buildDaySummary();
  container.appendChild(body);
}

// ===== 1日の締め（全員の対応終了→派遣→1日の結果→翌朝） =====
// ペアイベントは第4段階で撤去し、画面遷移から外した
// （pair-events.js 自体は残すが、setupTodaysPair／hasPendingPairEvent／
//   tryFirePairEvent は呼ばれない）。

// 会話画面のステップ表示を切り替える
// step：null（会話中）／"dispatch"（派遣）／
//       "pair"（旧・イベント画面。遷移しない）／"result"（1日の結果）
function setTavernClosingStep(step) {
  const changed = tavernClosingStep !== step;
  tavernClosingStep = step;
  document.getElementById("tavernBusinessStep").hidden = step !== null;
  document.getElementById("dispatchStep").hidden = step !== "dispatch";
  document.getElementById("pairEventStep").hidden = step !== "pair";
  document.getElementById("dayResultStep").hidden = step !== "result";

  // 締めのステップ（派遣／結果）へ進んだら先頭に戻す
  // （null へのリセットは翌朝のフェーズ遷移側で戻す）
  if (changed && step !== null) scrollToTop();
}

// 旧・冒険者同士のイベント画面（撤去済み。互換のため残すが遷移しない）
function showPairEventStep(result) {
  document.getElementById("pairEventSituation").textContent = result.situation;

  const dialogue = document.getElementById("pairEventDialogue");
  dialogue.replaceChildren();
  result.dialogueLines.forEach(function (line) {
    const p = document.createElement("p");
    const speaker = document.createElement("span");
    speaker.className = "speaker";
    speaker.textContent = line.name;
    p.appendChild(speaker);
    p.appendChild(document.createTextNode("「" + line.text + "」"));
    dialogue.appendChild(p);
  });

  document.getElementById("pairEventResult").textContent =
    result.resultLines.join("\n");

  document.getElementById("showDayResultButton").textContent =
    getTodaysVisitorCount() > 0 ? "派遣を決める" : "1日の結果を見る";

  setTavernClosingStep("pair");
}

// 全員の対応が終わったときの入り口（「全員の対応を終える」ボタン、
// 相手0人の日の「1日の結果を見る」ボタン）。
// 相手がいる日は派遣フェイズへ、0人の日は直接1日の結果へ進む
function finishTavernBusiness() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== null) return;
  if (handledCount < getTodaysVisitorCount()) return;

  if (getTodaysVisitorCount() > 0) {
    startDispatchPhase();
    return;
  }

  showDayResult();
}

// 旧・イベント画面を終える処理（撤去済み。互換のため残す）
function finishPairEventStep() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "pair") return;

  tavernClosingStep = null;
  if (getTodaysVisitorCount() > 0) {
    startDispatchPhase();
    return;
  }

  showDayResult();
}

// 1日の結果画面へ進む。食事・支援・給料・投資の清算はここで済ませる
// （派遣確定を通った日は、食事は confirmDispatch で処理済み）
function showDayResult() {
  if (phase !== "tavern") return;
  if (tavernClosingStep === "dispatch") return;
  if (handledCount < getTodaysVisitorCount()) return;

  if (!dayResultSettled) {
    dayResultSettled = true;

    // 全員用食事の保険：派遣確定を通らなかった日（相手が0人の日など）
    // でも、その日の食事を処理する（meals.js。
    // 処理済みの日は mealProcessedDay で弾かれる）
    if (
      typeof processAllMemberMeals === "function" &&
      state.mealProcessedDay !== day
    ) {
      const dispatchedIds = (dispatchResults || [])
        .filter(function (result) { return result.accepted; })
        .map(function (result) { return result.adventurerId; });
      const summary = processAllMemberMeals(dispatchedIds);
      summary.lines.forEach(function (line) {
        todaysMealLines.push(line);
        addLog(day + "日目：" + line);
      });
      if (typeof saveGame === "function") saveGame();
    }

    // 支援効果（調査・資金集め・資源集め）と給料・投資の清算（support.js）
    if (typeof settleDailySupportAndFinance === "function") {
      const settlement = settleDailySupportAndFinance();
      if (settlement) {
        settlement.lines.forEach(function (line) {
          addLog(day + "日目：" + line);
        });
      }
    }

    // 一般客の精算と営業由来の日次評判は撤去した
    // （processGeneralCustomers／settleDailyReputation は呼ばない）

    // 宣伝の効果の残り期間を1日ぶん減らす（morning.js）
    tickAdvertiseEffects();

    const summary = buildDaySummary();
    summary.split("\n").forEach(function (line) {
      if (line) addLog(day + "日目：" + line);
    });

    settledDay = day;
    const finance = state && state.lastFinanceSettlement;
    settledDayTotal =
      finance && finance.day === day && typeof finance.net === "number"
        ? finance.net
        : 0;

    renderDaySummary(document.getElementById("daySummary"));
  }

  setTavernClosingStep("result");
  updateStatus();
}

// 1日の結果画面の「次の日へ」。日にちが進むのはこの時点
function goToNextDay() {
  if (phase !== "tavern") return;
  if (tavernClosingStep !== "result" || !dayResultSettled) return;

  const finishedDay = settledDay;
  const finishedNet = settledDayTotal;

  day++;
  phase = "morning";
  handledCount = 0;
  currentAdventurerIndex = 0;

  // 1ターンぶんのスタミナ回復（不在中も回復する）
  recoverAllExpeditionStamina();

  // その日に確定したメニューはここで終わり。
  // 次回は、その時点のメニュー設定で改めて確定する
  todaysMenu = {};
  tavernClosingStep = null;
  dayResultSettled = false;
  settledDay = null;
  settledDayTotal = 0;
  setTavernClosingStep(null);

  // 新しい朝は、朝の行動をまだ実行していない状態に戻す（morning.js）
  morningActed = false;

  // 新しい朝はテロップのアナウンスを貯め直し、昨日の収支を伝える
  resetTelopForNewDay();
  pushTelop(
    finishedDay +
      "日目の収支は、差引 " +
      (finishedNet >= 0 ? "+" : "-") +
      (typeof formatMoney === "function"
        ? formatMoney(Math.abs(finishedNet))
        : Math.abs(finishedNet) + " G") +
      "でした",
  );

  // 加入日（40ターンごと）なら、自動補充で新しい冒険者が加入する
  checkAutoJoinAdventurers();

  // 次の朝の画面にも、結果を残す
  renderDaySummary(document.getElementById("morningSummary"));

  addLog(day + "日目：新しい朝を迎えました。");

  // 派遣の報告があれば、朝の行動の前に報告ステップを出す
  if (!showDispatchReportStep()) {
    updateStatus();
  }
}

// 1日の締めを1ステップ進める（旧 endDay の互換用。
// 画面のボタンは finishTavernBusiness／showDayResult／goToNextDay を直接呼ぶ）
function endDay() {
  if (phase !== "tavern") return;

  if (tavernClosingStep === "result") {
    goToNextDay();
  } else if (tavernClosingStep === "pair") {
    finishPairEventStep();
  } else if (tavernClosingStep === "dispatch") {
    finishDispatchPhase();
  } else {
    finishTavernBusiness();
  }
}
