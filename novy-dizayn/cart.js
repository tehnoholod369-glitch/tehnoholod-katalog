/**
 * Корзина сайта: одно состояние на все страницы.
 *
 * Бэкенда у сайта нет, поэтому заказ уходит в WhatsApp — но уходит СОСТАВОМ,
 * а не пустой строкой: артикул, количество, цена, контакты, доставка и оплата.
 * Хранилище — localStorage, ключ th_cart_v1. При запрете хранилища (приватный
 * режим) корзина живёт в памяти вкладки: заказ всё равно можно отправить.
 *
 * Позиция в корзине — снимок карточки на момент добавления:
 *   { sl, s, n, b, g, p, pt, i, st, q }
 * Цена берётся из данных при добавлении и при каждом заходе на страницу корзины
 * сверяется с актуальной: цена в мастере меняется чаще, чем клиент оформляет заказ.
 */
(function () {
  var KEY = "th_cart_v1";
  // Приёмник заявок: тот же /exec, что у отзывов на /brigady и у карточки модели.
  // Второго адреса не заводим — при смене развёртывания менять в одном месте.
  var EXEC = "https://script.google.com/macros/s/AKfycbzqoF8JVLc-OjrSLJbwZ8oBi0MbC5p89VHmLY9di3rcaK0TrTdEEPAduBqbYPRqWPwdgA/exec";

  var DATA = "https://raw.githubusercontent.com/tehnoholod369-glitch/tehnoholod-katalog/main/novy-dizayn/data/";
  var mem = null;

  function dmy(v) {
    var a = String(v || "").match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    return a ? new Date(+a[3], +a[2] - 1, +a[1], 0, 0, 0, 0) : null;
  }

  function activeSale(sale) {
    if (!sale) return null;
    var now = new Date(); now.setHours(0, 0, 0, 0);
    var from = dmy(sale.from), till = dmy(sale.till);
    if (from && now < from) return null;
    if (till) { till.setHours(23, 59, 59, 999); if (now > till) return null; }
    return sale;
  }

  /** Метки визита и посетителя — те же ключи, что заводит lead.js: один origin,
   *  одно хранилище. До 12.09.2026 заказ не нёс ни одной из них, и колонка
   *  «Сессия» в листе «Заказы» стояла пустой у всех заказов: покупку нельзя было
   *  связать ни с одним просмотром. Читаем ТЕМИ ЖЕ функциями, что и lead.js,
   *  но своими: на /korzina lead.js не подключён.
   *
   *  Пусто — допустимый ответ (приватный режим), а не повод не отправить заказ. */
  function ses() {
    try {
      var s = window.sessionStorage.getItem("th_ses");
      if (!s) {
        s = Math.random().toString(36).slice(2, 10);
        window.sessionStorage.setItem("th_ses", s);
      }
      return s;
    } catch (e) { return ""; }
  }

  function aid() {
    try {
      var a = window.localStorage.getItem("th_aid");
      if (!a) {
        a = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        window.localStorage.setItem("th_aid", a);
      }
      return a;
    } catch (e) { return ""; }
  }

  function entrySource() {
    try { return window.sessionStorage.getItem("th_src") || ""; }
    catch (e) { return ""; }
  }

  function read() {
    if (mem) return mem;
    try {
      var raw = window.localStorage.getItem(KEY);
      mem = raw ? JSON.parse(raw) : [];
    } catch (e) { mem = []; }
    if (!Array.isArray(mem)) mem = [];
    return mem;
  }

  function write(list) {
    mem = list;
    try { window.localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
    try {
      window.dispatchEvent(new CustomEvent("th-cart", { detail: { count: count() } }));
    } catch (e) {
      var ev = document.createEvent("Event");
      ev.initEvent("th-cart", true, true);
      window.dispatchEvent(ev);
    }
  }

  function key(x) { return String(x && (x.sl || x.s || x.n) || ""); }

  function count() {
    return read().reduce(function (n, x) { return n + (x.q || 1); }, 0);
  }

  var newYearBrands = new Set(["ELECTROLUX", "GREE", "HISENSE", "BALLU", "CHERBROOKE", "THAICON", "TCL"]);
  var newYearStart = Date.parse("2026-12-01T00:00:00+05:00");
  var newYearEnd = Date.parse("2027-02-01T00:00:00+05:00");

  // Включатель: скидка действует только на странице корзины (/korzina) либо там, где страница
  // сама выставила window.TH_CART_NEW_YEAR = true до загрузки скрипта. Без этого cart.js
  // на остальных страницах — каталог, КП, шапка — считает цены как раньше.
  function newYearOn() {
    if (window.TH_CART_NEW_YEAR === true) return true;
    try { return /^\/(novy-)?korzina\/?$/.test(window.location.pathname || ""); } catch (e) { return false; }
  }

  function newYearDiscount(item, now) {
    if (!newYearOn()) return 0;
    var brand = String(item.b || "").trim().toUpperCase();
    return now >= newYearStart && now < newYearEnd && item.g === "bytovye" &&
      newYearBrands.has(brand) && item.p > 10000 ? 10000 : 0;
  }

  function pricedList() {
    var now = Date.now();
    return read().map(function (item) {
      var discount = newYearDiscount(item, now);
      if (!discount) return item;
      var price = item.p - discount;
      return Object.assign({}, item, { p: price, pt: fmt(price) + " ₸", newYearDiscount: discount });
    });
  }

  function total() {
    return pricedList().reduce(function (n, x) { return n + (x.p || 0) * (x.q || 1); }, 0);
  }

  // Services follow the equipment, not the checkout page. Unknown equipment is opt-in via comment.
  function servicePlan(list) {
    var standard = [], mount = [], kit = [];
    (list || []).forEach(function (x) {
      var g = x.g || "", n = String(x.n || "").toLowerCase(), t = String(x.t || "").toLowerCase();
      var label = t + " " + n;
      if (x.acc === true || x.acc === 1 || x.acc === "1" ||
          /^(аксессуар|комплектующ|пульт|декоративная панель|блок управления|разветвитель)/i.test(t) ||
          /^(hepa|пульт|декоративная панель|блок управления|разветвитель|кронштейн|соединительный комплект)/i.test(n)) return;
      var completeSplit = (g === "bytovye" || g === "poluprom") &&
          /^(кондиционер|сплит-система)/i.test(n) && !/внутренний блок|наружный блок|мобильный/.test(label);
      var wall = completeSplit && g === "bytovye" && (/настенн/.test(label));
      if (wall) standard.push(x);
      if (completeSplit && !/комплектуется медными трубами|трубы в комплекте|с медными трубами/.test(n)) kit.push(x);
      if (completeSplit ||
          (g === "poluprom" && /канальный|кассетный|консольный|напольно-потолочный|колонный/.test(t)) ||
          (g === "mini-vrf" || g === "multisplit") && /блок|наружный модуль/.test(label) ||
          ["chillery","fankoyly","precizionnye","radiatory","teplovye-nasosy","teplovye-zavesy","vodonagrevateli","vodyanye-teploventilyatory"].indexOf(g) >= 0 ||
          g === "ventilyaciya" && /вентилятор|бризер|установка|рекуператор/.test(n) ||
          g === "vodoochistka" && /обратного осмоса|ультрафильтрации|пурифайер|фильтр магистральный/.test(n) ||
          g === "obogrevateli" && /конвектор/.test(label) ||
          g === "infrakrasnye-obogrevateli" && /электрическ/.test(label) && !/газов/.test(label) ||
          g === "osushiteli" && /для бассейна|промышленный/.test(label) && !/бытовой|полупромышленный/.test(label) ||
          g === "teplovye-pushki" && /подвесной/.test(label)) mount.push(x);
    });
    return { mountItems: mount, kitItems: kit, onlyStandard: !!list.length && standard.length === list.length };
  }

  function serviceScope(items) {
    return items.map(function (x) { return (x.s || x.n) + " × " + (x.q || 1); }).join(", ");
  }

  function serviceLines(form, list) {
    var plan = servicePlan(list);
    return {
      mount: form.mount && plan.mountItems.length
        ? (form.mountLine || (plan.onlyStandard ? "Нужен монтаж под ключ (считается после замера)." : "Уточнить монтаж / подключение.")) + " Позиции: " + serviceScope(plan.mountItems) : "",
      kit: form.kit && plan.kitItems.length
        ? "Нужен соединительный комплект и трасса. Позиции: " + serviceScope(plan.kitItems) : ""
    };
  }

  var CART = {
    servicePlan: servicePlan,
    list: function () { return pricedList(); },
    count: count,
    total: total,
    newYearDiscount: newYearDiscount,

    /** Добавить позицию каталога. item — объект из data/<группа>.json плюс g. */
    add: function (item, qty) {
      var list = read().slice();
      var k = key(item);
      if (!k) return 0;
      var found = null;
      for (var i = 0; i < list.length; i++) if (key(list[i]) === k) found = list[i];
      if (found) {
        found.q = (found.q || 1) + (qty || 1);
      } else {
        list.push({
          sl: item.sl || "", s: item.s || "", n: item.n || "", b: item.b || "",
          g: item.g || item.group || "", p: item.p || 0, pt: item.pt || "",
          i: item.i || "", st: item.st || "", q: qty || 1,
          t: item.t || "", sub: item.sub || "", acc: item.acc || 0
        });
      }
      write(list);
      try {
        if (window.THTrack) {
          var q = qty || 1, pr = item.p || 0;
          window.THTrack("add_to_cart", { currency: "KZT", value: pr * q, items: [{ item_id: item.s || "", item_name: item.n || "", item_brand: item.b || "", item_category: item.g || item.group || "", price: pr, quantity: q }] });
        }
      } catch (e) { /* счётчики не мешают корзине */ }
      return count();
    },

    setQty: function (k, q) {
      var list = read().slice();
      for (var i = 0; i < list.length; i++) {
        if (key(list[i]) === String(k)) list[i].q = Math.max(1, q | 0);
      }
      write(list);
    },

    remove: function (k) {
      write(read().filter(function (x) { return key(x) !== String(k); }));
    },

    clear: function () { write([]); },

    has: function (k) {
      return read().some(function (x) { return key(x) === String(k); });
    },

    /**
     * Сверка снимка с текущими данными группы: цена и наличие меняются,
     * и клиент должен увидеть это до отправки заказа, а не в переписке.
     */
    refresh: function () {
      var list = read();
      var groups = {};
      list.forEach(function (x) { if (x.g) groups[x.g] = 1; });
      var names = Object.keys(groups);
      if (!names.length) return Promise.resolve({ list: list, changed: [] });
      return Promise.all([
        Promise.all(names.map(function (g) {
          return fetch(DATA + g + ".json").then(function (r) {
            return r.ok ? r.json().then(function (items) { return { g: g, items: items, ok: true }; })
                        : { g: g, items: [], ok: false };
          }).catch(function () { return { g: g, items: [], ok: false }; });
        })),
        fetch(DATA + "akcii.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
      ]).then(function (loadedData) {
        var packs = loadedData[0] || [];
        var sales = (loadedData[1] && loadedData[1].items) || {};
        var byGroup = {}, loaded = {};
        packs.forEach(function (p) { byGroup[p.g] = p.items; loaded[p.g] = p.ok; });
        var changed = [], metaChanged = false;
        var next = list.map(function (x) {
          // группа не загрузилась — молчим. Сказать «позиции больше нет в каталоге»
          // из-за оборванной сети значит соврать клиенту про его же заказ.
          if (!loaded[x.g]) return x;
          var items = byGroup[x.g] || [];
          var cur = null;
          for (var i = 0; i < items.length; i++) {
            if ((items[i].sl && items[i].sl === x.sl) || (items[i].s && items[i].s === x.s)) { cur = items[i]; break; }
          }
          if (!cur) { changed.push({ sl: x.sl, n: x.n, what: "позиции больше нет в каталоге" }); return x; }
          var y = Object.assign({}, x);
          var sale = activeSale(sales[cur.s]);
          var curP = sale && +sale.price > 0 ? +sale.price : (cur.p || 0);
          var curPt = curP ? fmt(curP) + " ₸" : "";
          if (curP !== x.p) {
            changed.push({ sl: x.sl, n: x.n, what: "цена изменилась", was: x.pt, now: curPt });
            y.p = curP; y.pt = curPt;
          }
          if (cur.st !== x.st) {
            changed.push({ sl: x.sl, n: x.n, what: "наличие изменилось", was: x.st, now: cur.st });
            y.st = cur.st;
          }
          y.i = cur.i || y.i;
          y.t = cur.t || ""; y.sub = cur.sub || ""; y.acc = cur.acc || 0;
          if (y.t !== x.t || y.sub !== x.sub || y.acc !== x.acc) metaChanged = true;
          return y;
        });
        if (changed.length || metaChanged) write(next);
        return { list: next, changed: changed };
      });
    },

    /** Текст заказа для WhatsApp: состав, суммы и контакты одной строкой на позицию. */
    orderText: function (form, number) {
      form = form || {};
      var list = pricedList();
      var lines = [];
      // Номер первой строкой: по нему заказ находится и у нас, и у клиента.
      // Нет номера (приёмник не ответил) — просто не пишем: заказ уходит как раньше,
      // терять продажу из-за недоступности таблицы нельзя.
      if (number) { lines.push("Заказ " + number); }
      lines.push(form.company ? "Запрос счёта с сайта." : "Заказ с сайта.");
      list.forEach(function (x, n) {
        var q = x.q || 1;
        lines.push(
          (n + 1) + ". " + (x.b ? x.b + " " : "") + x.n
          + (x.s ? " (арт. " + x.s + ")" : "")
          + " — " + q + " шт."
          + (x.p ? " x " + x.pt + " = " + fmt(x.p * q) + " ₸" : " — цена по запросу")
          + (x.newYearDiscount ? " · новогодняя скидка " + fmt(x.newYearDiscount * q) + " ₸" : "")
          + (x.st ? " · " + x.st : "")
        );
      });
      if (list.length) lines.push("Оборудование итого: " + fmt(total()) + " ₸ с НДС.");
      // Монтаж пишем по-разному: там, где своей бригады нет, обещать «после замера»
      // нельзя — замерять некому. Менеджер должен увидеть это в первой же строке.
      var services = serviceLines(form, list);
      if (services.mount) lines.push(services.mount);
      if (services.kit) lines.push(services.kit);
      if (form.delivery) lines.push("Доставка: " + form.delivery + ".");
      // Рассрочка дороже розницы на коэффициент каталога (×1,175). В заказ уходят обе
      // суммы: со сплошной розницей менеджер выставит счёт, где комиссия банка съест маржу.
      if (form.payment) {
        lines.push(form.instTotal
          ? "Оплата: " + form.payment + " — " + form.instTotal + " (12 × " + form.instMonthly
            + "). При оплате сразу: " + fmt(total()) + " ₸."
          : "Оплата: " + form.payment + ".");
      }
      var who = [];
      if (form.name) who.push(form.name);
      if (form.phone) who.push("тел. " + form.phone);
      if (form.city) who.push(form.city);
      if (form.address) who.push(form.address);
      // Точку в конце не удваиваем: название региона из справочника уже кончается
      // на «обл.», и строка получалась «Алматинская обл..».
      if (who.length) {
        var contacts = "Контакты: " + who.join(", ");
        lines.push(/\.$/.test(contacts) ? contacts : contacts + ".");
      }
      if (form.company) lines.push("Организация: " + form.company + (form.bin ? ", ИИН/БИН " + form.bin : "") + ".");
      if (form.comment) lines.push("Комментарий: " + form.comment);
      return lines.join("\n");
    },

    orderHref: function (form, number) {
      return "https://wa.me/77000369369?text=" + encodeURIComponent(CART.orderText(form, number));
    },

    /** Отправляет заказ в приёмник и обещает номер TH369-ГГММ-NNNN.
     *
     *  Зачем: до 30.08.2026 заказ уходил только в WhatsApp. Состав клиент получал,
     *  а у нас не оставалось ничего — ни строки в таблице, ни номера, который
     *  можно назвать при возврате. Брошенная корзина не оставляла следа вовсе.
     *
     *  Content-Type: text/plain — намеренно. Это «простой» запрос, браузер
     *  не делает preflight (Apps Script на OPTIONS не отвечает), а doPost
     *  приёмника уже разбирает JSON из тела.
     *
     *  Ошибка сети или таблицы возвращает пустой номер, а не исключение:
     *  заказ должен уйти в WhatsApp в любом случае. */
    submitOrder: function (form) {
      form = form || {};
      var list = pricedList(), services = serviceLines(form, list);
      var items = list.map(function (x) {
        return {
          art: x.s || "", name: x.n || "", brand: x.b || "",
          group: x.g || "", sub: x.sub || "",
          qty: x.q || 1, price: x.p || 0
        };
      });
      if (!items.length) { return Promise.resolve(""); }
      var payload = {
        kind: "order", channel: form.company ? "сайт (счёт юрлицу)" : "сайт",
        name: form.name || "", phone: form.phone || "", city: form.city || "",
        comment: [form.comment, form.address ? "Адрес: " + form.address : "",
                  form.company ? "Организация: " + form.company : "",
                  form.bin ? "ИИН/БИН: " + form.bin : "",
                  form.delivery ? "Доставка: " + form.delivery : "",
                  form.payment ? "Оплата: " + form.payment : "",
                  form.instTotal ? "В рассрочку: " + form.instTotal : "",
                  services.mount, services.kit]
                 .filter(Boolean).join("; "),
        items: items,
        src: (typeof location !== "undefined" ? location.pathname : ""),
        // `ses` и `aid` — те же метки, что у событий каталога/карточки.
        // Приёмник хранит обе в «Заказах», поэтому заказ сходится и с текущим
        // визитом, и с повторным визитом того же браузера.
        ses: ses(),
        aid: aid(),
        entry_src: entrySource(),
        ua: (typeof navigator !== "undefined" ? navigator.userAgent : "")
      };
      return fetch(EXEC, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      }).then(function (r) { return r.json(); })
        .then(function (d) {
          try {
            if (window.THTrack && d && d.number) {
              var sum = 0; items.forEach(function (x) { sum += (x.price || 0) * (x.qty || 1); });
              window.THTrack("order_submit", { currency: "KZT", value: sum, items_count: items.length });
            }
          } catch (e) { /* то же */ }
          return (d && d.number) ? d.number : "";
        })
        .catch(function () { return ""; });
    }
  };

  function fmt(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  }

  CART.fmt = fmt;
  // Адрес приёмника отдаём наружу: странице корзины он нужен, чтобы спросить реестр
  // бригад (в каком городе есть кому монтировать). Второго адреса не заводим — см. EXEC.
  CART.exec = EXEC;
  window.CART = CART;
})();
