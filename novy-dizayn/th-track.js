/**
 * События конверсий для GA4 и Яндекс.Метрики (TASK-07, 18.10.2026).
 *
 * Зачем. Клики по телефону и WhatsApp, добавление в корзину, отправка заказа и заявки
 * уже пишутся в таблицу «События»/«Заявки» приёмника, но не доходили до GA4 и Метрики:
 * в аналитике не было ни одной цели. Этот файл зеркалит те же действия в счётчики.
 *
 * Правила.
 *  - Персональных данных нет: ни имени, ни телефона, ни адреса, ни текста сообщения, ни номера заказа.
 *  - Ничего не ждём и ничего не ломаем: любая ошибка счётчика глотается, звонок, переход
 *    в WhatsApp и отправка заказа идут как раньше.
 *  - Вызов: window.THTrack(имя, параметры). Если файл ещё не загрузился, вызывающий
 *    код проверяет наличие функции и просто пропускает событие.
 *
 * События (имя GA4 = имя цели Метрики):
 *  phone_click      клик по ссылке tel:                  place = панель / шапка / страница
 *  whatsapp_click   клик по ссылке wa.me                 place = панель / шапка / страница
 *  add_to_cart      товар добавлен в корзину             value, currency, items[]
 *  lead_submit      заявка из формы записана в приёмник  channel
 *  order_submit     заказ из корзины отправлен           value, currency, items_count
 */
(function () {
  if (window.THTrack) return;

  // Счётчик Яндекс.Метрики: берём номер у самой страницы. Tilda кладёт его в window.mainMetrikaId
  // (поле «Настройки сайта → Аналитика → Яндекс.Метрика»), поэтому цель уходит в тот счётчик,
  // который на этой странице реально запущен. Если номера нет — запасной 114662925 (замена 109494414, 25.11.2026).
  // Читаем в момент события, а не при загрузке файла: файл подключается async, раньше inline-кода Tilda.
  var YM_ID_DEFAULT = 114662925;
  function ymId() {
    var v = window.mainMetrikaId;
    return (v !== undefined && v !== null && /^\d+$/.test(String(v))) ? Number(v) : YM_ID_DEFAULT;
  }
  // Карточки магазина /tproduct/… (T-018, шаг 5, 01.12.2026). Tilda не выводит на них секцию
  // счётчиков из «Настроек сайта → Аналитика», поэтому window.ym там нет: просмотры карточек не
  // считаются, а цели phone_click/whatsapp_click отсюда никуда не уходят. Запускаем счётчик сами,
  // но только на /tproduct/ и только если на странице нет никакого счётчика Метрики. Решение
  // принимаем после разбора всего HTML (DOMContentLoaded): код Tilda стоит в конце страницы и
  // запускает счётчик с задержкой, его надо успеть увидеть, чтобы не запустить второй.
  // Вебвизор не включаем: в счётчике 114662925 он выключен.
  function hasMetrika() {
    if (typeof window.ym === "function") return true;
    var ss = document.getElementsByTagName("script");
    for (var i = 0; i < ss.length; i++) {
      var src = ss[i].getAttribute("src") || "";
      if (/mc\.yandex\.ru\/metrika\//.test(src)) return true;
      if (!src) {
        var t = ss[i].text || ss[i].textContent || "";
        if (t.indexOf("mc.yandex.ru/metrika") !== -1 || t.indexOf("mainMetrikaId") !== -1) return true;
      }
    }
    return false;
  }
  function bootMetrikaOnProductCard() {
    try {
      if (window.__thYmBoot) return;
      if (String(location.pathname || "").indexOf("/tproduct/") !== 0) return;
      if (hasMetrika()) return;
      window.__thYmBoot = YM_ID_DEFAULT;
      window.ym = function () { (window.ym.a = window.ym.a || []).push(arguments); };
      window.ym.l = 1 * new Date();
      var s = document.createElement("script");
      s.async = true;
      s.src = "https://mc.yandex.ru/metrika/tag.js";
      (document.head || document.documentElement).appendChild(s);
      // Цели этого файла (ymId) пойдут в запущенный здесь счётчик, даже если в поле был мусор.
      window.mainMetrikaId = String(YM_ID_DEFAULT);
      window.ym(YM_ID_DEFAULT, "init", {
        clickmap: true, trackLinks: true, accurateTrackBounce: true, ecommerce: "dataLayer"
      });
    } catch (e) { /* счётчик не должен мешать странице */ }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootMetrikaOnProductCard);
  } else {
    bootMetrikaOnProductCard();
  }

  var GA4_ID = "G-Q8G1ECPC0W";    // потоковый идентификатор GA4
  // Tilda подключает GA старой библиотекой analytics.js (ga('create','G-…')): для GA4 она не годится.
  // Поэтому загружаем штатный gtag.js. Просмотры страниц здесь НЕ шлём (send_page_view: false),
  // чтобы не задвоить их, если у владельца в GA4 они уже приходят; включается решением владельца.
  var LOAD_GTAG = true;
  var SEND_PAGEVIEW = false;

  var gtagReady = false;
  function ensureGtag() {
    if (typeof window.gtag === "function") { gtagReady = true; return true; }
    if (!LOAD_GTAG) return false;
    try {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      var s = document.createElement("script");
      s.async = true;
      s.src = "https://www.googletagmanager.com/gtag/js?id=" + GA4_ID;
      document.head.appendChild(s);
      window.gtag("js", new Date());
      window.gtag("config", GA4_ID, { send_page_view: SEND_PAGEVIEW });
      gtagReady = true;
      return true;
    } catch (e) { return false; }
  }

  function ym(name, p) {
    try {
      if (typeof window.ym === "function") { window.ym(ymId(), "reachGoal", name, p || {}); }
    } catch (e) { /* счётчик не должен мешать действию */ }
  }

  function ga4(name, p) {
    try {
      if (ensureGtag()) { window.gtag("event", name, p || {}); }
    } catch (e) { /* то же */ }
  }

  // Одно и то же событие от двух обработчиков (нижняя панель и этот файл) считаем один раз:
  // одинаковые имя и place в течение 600 мс пропускаем.
  var last = {};
  window.THTrack = function (name, p) {
    if (!name) return;
    p = p || {};
    var key = name + "|" + (p.place || "");
    var now = Date.now();
    if (last[key] && now - last[key] < 600) return;
    last[key] = now;
    ga4(name, p);
    // В Метрику уходят только простые параметры (без массива items).
    var simple = {};
    for (var k in p) {
      if (Object.prototype.hasOwnProperty.call(p, k) && k !== "items") simple[k] = p[k];
    }
    ym(name, simple);
  };

  // Свой обработчик кликов по tel: и wa.me. Нужен там, где у посетителя в кеше браузера старая версия
  // нижней панели (jsDelivr держит файлы до 7 дней), а th-track.js подключён прямо в блоке страницы.
  // Классификация place та же, что в mobile-bar-369.js.
  document.addEventListener("click", function (e) {
    try {
      var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if (!a) return;
      var h = a.getAttribute("href") || "";
      var ev = h.indexOf("tel:") === 0 ? "phone_click" : (/^https?:\/\/(wa\.me|api\.whatsapp\.com)\//.test(h) ? "whatsapp_click" : "");
      if (!ev) return;
      var где = a.closest("#th-mobile-bar") ? "панель" : (a.closest("header,.th-hd") ? "шапка" : "страница");
      window.THTrack(ev, { place: где });
    } catch (x) { /* счётчики не мешают звонку и переходу */ }
  }, true);
})();
