/**
 * Сквозной поиск по всему каталогу.
 *
 * Поиск внутри группы уже есть в выдаче, но клиент, который знает модель или
 * артикул, ищет по всему каталогу сразу. Индекс — data/search-index.json,
 * колоночный: поля перечислены один раз, дальше только значения.
 * Грузится лениво, при первом открытии окна, и переиспользуется всеми страницами.
 *
 * Разметка страниц не трогается: любой элемент с атрибутом data-th-search
 * открывает окно поиска — обработчик висит на документе и переживает
 * перерисовку компонентов DC.
 */
(function () {
  // Адрес данных абсолютный и намеренно: сборщик блоков переписывает
  // fetch("data/…") только в теле страницы, внутрь .js он не заглядывает.
  // Относительный путь на Tilda вёл в tehnoholod369.kz/data/ — там 404.
  // Тот же урок, что с cart.js 25.08.2026. Менять — вместе с RAW в сборщике.
  var DATA = "https://raw.githubusercontent.com/tehnoholod369-glitch/tehnoholod-katalog/main/novy-dizayn/data/";
  var ID = "th-search-layer";
  var IDX = null;      // {f, rows, keys, updated}
  var LOADING = null;
  var TITLES = null;
  var FAILED = false;

  /* ── Нормализация ─────────────────────────────────────────────────────────
     Два ключа на каждую строку. «Текст» — слова через пробел, для названий.
     «Код» — без единого разделителя и с заменой русских букв-двойников на
     латинские, для артикулов: «ТСС-24НН», «tcc 24 hh» и «TCC-24HH» — один код. */
  var KZ = { "ә": "а", "ғ": "г", "қ": "к", "ң": "н", "ө": "о", "ұ": "у", "ү": "у", "һ": "х", "і": "и" };
  var TWIN = { "а": "a", "в": "b", "е": "e", "к": "k", "м": "m", "н": "h", "о": "o",
               "р": "p", "с": "c", "т": "t", "у": "y", "х": "x" };

  function norm(s) {
    return String(s || "").toLowerCase().replace(/ё/g, "е")
      .replace(/[әғқңөұүһі]/g, function (c) { return KZ[c]; })
      .replace(/[^a-zа-я0-9]+/g, " ").trim();
  }

  function code(s) {
    return norm(s).replace(/ /g, "").replace(/[авекмнорстух]/g, function (c) { return TWIN[c]; });
  }

  /* Как марку набирают по-русски. Только марки, которые есть в каталоге. */
  var BRAND_RU = {
    "балу": "ballu", "баллу": "ballu", "тсл": "tcl", "электролюкс": "electrolux",
    "хайсенс": "hisense", "хайер": "haier", "мидеа": "midea", "гри": "gree",
    "самсунг": "samsung", "панасоник": "panasonic", "элджи": "lg", "шафт": "shuft",
    "зилон": "zilon", "тимберк": "timberk", "аукс": "aux"
  };
  /* Казахские названия разделов (после замены букв KZ) → русская основа слова. */
  var WORD_KZ = {
    "желдеткиш": "вентилятор", "жылыткыш": "обогреват", "ылгалдандыргыш": "увлажнит",
    "ылгалсыздандыргыш": "осушит", "тазарткыш": "очистит", "желдету": "вентиляц",
    "жылыту": "отоплен", "салкындаткыш": "кондиционер"
  };
  /* Окончания, из-за которых «кондиционеры» не находили «кондиционер». */
  var ENDING = /(иями|ями|ами|ого|ему|ыми|ими|ый|ий|ой|ая|яя|ые|ие|ов|ев|ей|ах|ях|ы|и|а|я|у|ю|ь)$/;

  function word(t) {
    if (BRAND_RU.hasOwnProperty(t)) return BRAND_RU[t];
    if (WORD_KZ.hasOwnProperty(t)) return WORD_KZ[t];
    if (t.length >= 5 && /^[а-я]+$/.test(t)) {
      var stem = t.replace(ENDING, "");
      if (stem.length >= 4) return stem;
    }
    return t;
  }

  /* Набрано в русской раскладке вместо латинской и наоборот. */
  var RU_KEYS = "йцукенгшщзхъфывапролджэячсмитьбю";
  var EN_KEYS = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
  function swapLayout(s, from, to) {
    return String(s).toLowerCase().split("").map(function (c) {
      var i = from.indexOf(c);
      return i < 0 ? c : to.charAt(i);
    }).join("");
  }

  /* Ревизию в скобках «(05)» клиент и КП часто опускают. Только с ведущим нулём:
     «GWHD(14)NK6NO» — это типоразмер, его выбрасывать нельзя. */
  function noRevision(s) {
    return String(s).replace(/\(0\d\)/g, "");
  }

  /* Комплект записан как «внутренний + наружный + панель» или «вн / нар». */
  function components(sku) {
    var out = [];
    String(sku || "").split(/\+|\s\/\s|,\s/).forEach(function (part) {
      var p = part.replace(/^\s*панель\s+/i, "");
      var whole = code(p);
      if (!whole) return;
      out.push(whole);
      var bare = code(noRevision(p));
      if (bare && bare !== whole) out.push(bare);
      // половины через слэш без пробелов
      if (p.indexOf("/") >= 0) {
        p.split("/").forEach(function (half) {
          var h = code(half);
          if (h.length >= 6 && /\d/.test(h) && /[a-zа-я]/.test(h)) out.push(h);
        });
      }
    });
    return out;
  }

  function keysOf(sku, name, extra) {
    sku = String(sku || "");
    var text = norm(name + " " + (extra || ""));
    var full = code(sku);
    var bare = code(noRevision(sku));
    return {
      raw: norm(sku),
      full: full,
      bare: bare,
      parts: /[+\/]/.test(sku) ? components(sku) : [],
      text: text,
      hay: norm(sku) + " " + text,
      tight: code(name)
    };
  }

  /* Похоже ли на артикул: есть цифра и хотя бы четыре знака, либо длинная латиница. */
  function codeLike(c) {
    return (c.length >= 4 && /\d/.test(c)) || (c.length >= 5 && /^[a-z0-9]+$/.test(c));
  }

  function parseQuery(q) {
    var raw = norm(q);
    // «A + B» — клиент перечислил блоки комплекта: каждый ищем по отдельности
    var blocks = String(q || "").split("+").map(function (p) {
      return code(p.replace(/панель/i, ""));
    }).filter(Boolean);
    return {
      raw: raw,
      code: code(q),
      tokens: raw.split(" ").filter(Boolean).map(word),
      blocks: blocks.length > 1 ? blocks : null
    };
  }

  /* Ступени ранга разнесены так, что наличие и цена не перебивают модель:
     точный артикул > тот же код без разделителей > блок комплекта >
     часть артикула > слова в названии. −1 — не подходит. */
  function rank(k, q) {
    var i, p;
    if (!q.raw) return -1;
    if (k.full) {
      if (k.raw === q.raw) return 7000;
      if (k.full === q.code) return 6000;
      if (k.bare === q.code) return 5500;
      for (i = 0; i < k.parts.length; i++) if (k.parts[i] === q.code) return 5000;
      if (q.blocks) {
        var all = true;
        for (i = 0; i < q.blocks.length; i++) {
          p = q.blocks[i];
          if (k.full.indexOf(p) < 0 && k.parts.indexOf(p) < 0) { all = false; break; }
        }
        if (all) return 4500;
      }
      if (codeLike(q.code)) {
        for (i = 0; i < k.parts.length; i++) if (k.parts[i].indexOf(q.code) === 0) return 4000;
        if (k.full.indexOf(q.code) === 0) return 3800;
        if (k.full.indexOf(q.code) >= 0 || k.bare.indexOf(q.code) >= 0) return 3000;
      }
    }
    // модель набрана слитно, а артикула у позиции нет — сверяем с названием без пробелов
    var whole = codeLike(q.code) && /\d/.test(q.code) && k.tight.indexOf(q.code) >= 0;
    for (i = 0; !whole && i < q.tokens.length; i++) {
      var t = q.tokens[i];
      if (k.hay.indexOf(t) >= 0) continue;
      var c = code(t);
      if (codeLike(c) && (k.full.indexOf(c) >= 0 || k.tight.indexOf(c) >= 0)) continue;
      return -1;
    }
    var s = 1000;
    var phrase = q.tokens.join(" ");
    if (k.text.indexOf(phrase) === 0) s += 120;
    else if (k.text.indexOf(phrase) >= 0) s += 60;
    return s;
  }

  /* Название раздела, которого нет ни в названии, ни в артикуле товара: без этих
     слов «mini-VRF» не находил ни одной из позиций группы (24.12.2026). */
  var GROUP_WORDS = { "mini-vrf": "mini vrf мини врф minivrf минивrf" };

  function prepare(d) {
    var f = {};
    d.fields.forEach(function (name, i) { f[name] = i; });
    var keys = d.rows.map(function (r) {
      return keysOf(r[f.s], r[f.n], (r[f.b] || "") + " " + (r[f.sub] || "") + " " + (GROUP_WORDS[r[f.g]] || ""));
    });
    IDX = { f: f, rows: d.rows, keys: keys, updated: d.updated };
    return IDX;
  }

  function run(query) {
    var q = parseQuery(query);
    var f = IDX.f;
    var hits = [];
    for (var i = 0; i < IDX.rows.length; i++) {
      var s = rank(IDX.keys[i], q);
      if (s < 0) continue;
      var row = IDX.rows[i];
      if (row[f["in"]]) s += 25;          // в наличии — выше: его можно купить сегодня
      if (row[f.p]) s += 5;               // с ценой — выше, чем «по запросу»
      hits.push([s, row]);
    }
    hits.sort(function (a, b) { return b[0] - a[0]; });
    return hits;
  }

  /** Поиск по индексу; при пустой выдаче — вторая попытка в другой раскладке. */
  function find(query) {
    var hits = run(query);
    if (hits.length) return hits;
    var low = String(query || "").toLowerCase();
    var alt = [swapLayout(low, RU_KEYS, EN_KEYS), swapLayout(low, EN_KEYS, RU_KEYS)];
    for (var i = 0; i < alt.length; i++) {
      if (alt[i] === low) continue;
      hits = run(alt[i]);
      if (hits.length) return hits;
    }
    return [];
  }

  /* То же правило для фильтров внутри страниц (выдача группы, сравнение). */
  var cache = {};
  function matches(query, sku, text) {
    var key = sku + "|" + text;
    var k = cache[key] || (cache[key] = keysOf(sku, text, ""));
    return rank(k, parseQuery(query)) >= 0;
  }

  var RETRY_MS = [600, 1800];

  function fetchJson(name, attempt) {
    return fetch(DATA + name, { cache: "no-cache" })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .catch(function (e) {
        if (attempt >= RETRY_MS.length) throw e;
        return new Promise(function (done) { setTimeout(done, RETRY_MS[attempt]); })
          .then(function () { return fetchJson(name, attempt + 1); });
      });
  }

  function loadTitles() {
    if (TITLES) return;
    fetchJson("index.json", 0)
      .then(function (d) {
        TITLES = {};
        ((d && d.groups) || []).forEach(function (g) { TITLES[g.slug] = g.title; });
      })
      .catch(function () { TITLES = null; });
  }

  function loadIndex() {
    if (IDX) return Promise.resolve(IDX);
    if (LOADING) return LOADING;
    FAILED = false;
    loadTitles();
    LOADING = fetchJson("search-index.json", 0)
      .then(function (d) {
        if (!d || !d.rows || !d.rows.length) throw new Error("пустой индекс");
        return prepare(d);
      })
      .catch(function () {
        // не запоминаем неудачу: следующее открытие окна попробует снова
        LOADING = null;
        FAILED = true;
        return null;
      });
    return LOADING;
  }

  function href(row, f) {
    var g = row[f.g];
    return (window.THProductRoutes ? window.THProductRoutes.href(g, row[f.sl]) : ("/tovar?g=" + encodeURIComponent(g || "") + "&sl=" + encodeURIComponent(row[f.sl] || "")));
  }

  function money(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₸";
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function build() {
    var layer = document.createElement("div");
    layer.id = ID;
    layer.setAttribute("role", "dialog");
    layer.setAttribute("aria-label", "Поиск по каталогу");
    layer.style.cssText = "position:fixed;inset:0;z-index:60;background:rgba(7,28,59,0.55);"
      + "display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px 16px 16px;font-family:inherit";
    layer.innerHTML =
      '<div style="background:#fff;border-radius:16px;width:100%;max-width:720px;max-height:86vh;display:flex;'
      + 'flex-direction:column;overflow:hidden;box-shadow:0 24px 60px rgba(7,28,59,0.32)">'
      + '<div style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #E9EFF7">'
      + '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#0872D3" stroke-width="1.8" stroke-linecap="round" style="display:block;flex:none"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>'
      + '<input id="th-search-input" type="search" autocomplete="off" placeholder="Модель, артикул или бренд — например TAC-FR09 или Ballu"'
      + ' style="flex:1;border:0;outline:none;font-family:inherit;font-size:16px;color:#18212F;min-width:0" />'
      + '<button type="button" data-th-search-close aria-label="Закрыть поиск"'
      + ' style="border:0;background:#F3F7FB;color:#5A6675;border-radius:8px;padding:7px 11px;font-size:13px;font-weight:600;cursor:pointer">Esc</button>'
      + '</div>'
      + '<div id="th-search-results" style="overflow:auto;padding:6px 8px 12px 8px"></div>'
      + '<div id="th-search-foot" style="border-top:1px solid #E9EFF7;padding:9px 16px;font-size:12px;color:#8593A6"></div>'
      + '</div>';
    layer.addEventListener("click", function (e) {
      if (e.target.closest("[data-th-search-retry]")) {
        retry();
        return;
      }
      if (e.target === layer || e.target.closest("[data-th-search-close]")) close();
    });
    return layer;
  }

  /* Сначала loadIndex (он снимает пометку прошлой неудачи), потом отрисовка. */
  function retry() {
    var inp = document.getElementById("th-search-input");
    var loading = loadIndex();
    render(inp.value);
    loading.then(function () { render(inp.value); });
  }

  function render(q) {
    var box = document.getElementById("th-search-results");
    var foot = document.getElementById("th-search-foot");
    if (!box) return;
    if (!IDX) {
      box.innerHTML = FAILED
        ? '<div style="padding:22px;color:#5A6675;font-size:14px;line-height:1.6">Каталог не загрузился — проверьте интернет и повторите.<br>'
          + '<button type="button" data-th-search-retry style="margin-top:12px;border:0;background:#0872D3;color:#fff;border-radius:8px;padding:10px 16px;font-family:inherit;font-size:14px;font-weight:600;cursor:pointer">Повторить</button></div>'
        : '<div style="padding:22px;color:#5A6675;font-size:14px">Загружаем каталог…</div>';
      foot.textContent = "";
      return;
    }
    var f = IDX.f;
    if (norm(q).length < 2) {
      box.innerHTML = '<div style="padding:22px;color:#5A6675;font-size:14px;line-height:1.6">'
        + 'Введите модель, артикул или бренд. Поиск идёт по всем группам каталога сразу — '
        + 'позиций в индексе: ' + IDX.rows.length + '.</div>';
      foot.textContent = "Данные каталога от " + (IDX.updated || "—");
      return;
    }
    var hits = find(q);
    var shown = hits.slice(0, 30);
    if (!shown.length) {
      box.innerHTML = '<div style="padding:22px;color:#5A6675;font-size:14px;line-height:1.6">'
        + 'Ничего не нашли. Проверьте артикул или напишите площадь помещения в WhatsApp — подберём вручную.</div>';
      foot.textContent = "";
      return;
    }
    box.innerHTML = shown.map(function (h) {
      var r = h[1];
      var inStock = r[f["in"]];
      return '<a href="' + esc(href(r, f)) + '" style="display:flex;gap:12px;align-items:flex-start;'
        + 'padding:11px 12px;border-radius:10px;color:#18212F;text-decoration:none">'
        + '<span style="flex:1;min-width:0">'
        + '<span style="display:block;font-size:14px;font-weight:600;line-height:1.35">' + esc(r[f.n]) + '</span>'
        + '<span style="display:block;font-size:12px;color:#8593A6;margin-top:3px">'
        + (r[f.s] ? "арт. " + esc(r[f.s]) + " · " : "")
        + esc((TITLES && TITLES[r[f.g]]) || r[f.g]) + (r[f.sub] ? " · " + esc(r[f.sub]) : "")
        + '</span></span>'
        + '<span style="text-align:right;flex:none">'
        + '<span style="display:block;font-size:14px;font-weight:700;font-variant-numeric:tabular-nums">'
        + (r[f.p] ? money(r[f.p]) : "по запросу") + '</span>'
        + '<span style="display:block;font-size:12px;font-weight:600;margin-top:3px;color:'
        + (inStock ? "#0E9F6E" : "#B25200") + '">' + (inStock ? "в наличии" : "под заказ") + '</span>'
        + '</span></a>';
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("a"), function (a) {
      a.addEventListener("mouseenter", function () { a.style.background = "#F3F7FB"; });
      a.addEventListener("mouseleave", function () { a.style.background = ""; });
    });
    foot.textContent = "Показано " + shown.length + " из " + hits.length
      + " · данные каталога от " + (IDX.updated || "—");
  }

  function open(initial) {
    var layer = document.getElementById(ID);
    if (!layer) {
      layer = build();
      document.body.appendChild(layer);
      var input = document.getElementById("th-search-input");
      var t = null;
      input.addEventListener("input", function () {
        clearTimeout(t);
        var v = input.value;
        t = setTimeout(function () { render(v); }, 90);
      });
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          clearTimeout(t);
          render(input.value);   // Enter раньше задержки открывал прошлую выдачу
          var first = document.querySelector("#th-search-results a");
          if (first) location.href = first.getAttribute("href");
        }
      });
    }
    layer.style.display = "flex";
    document.body.style.overflow = "hidden";
    var inp = document.getElementById("th-search-input");
    if (initial) inp.value = initial;
    inp.focus();
    inp.select();
    retry();
  }

  function close() {
    var layer = document.getElementById(ID);
    if (layer) layer.style.display = "none";
    document.body.style.overflow = "";
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target.closest("[data-th-search]") : null;
    if (t) { e.preventDefault(); open(""); }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") close();
    if ((e.key === "k" || e.key === "л") && (e.ctrlKey || e.metaKey)) { e.preventDefault(); open(""); }
  });

  window.THSearch = { open: open, close: close, load: loadIndex, prepare: prepare, find: find, matches: matches };
})();
