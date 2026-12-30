/* Compatibility only for old inbound /tovar URLs. Internal links are emitted directly
 * by the shared registry. Remove this fallback when server/edge 301 rules are verified. */
(function () {
  if (window.__thTpLinks) return;
  window.__thTpLinks = 1;
  if (location.pathname.replace(/\/$/, "") !== "/tovar") return;
  var q = new URLSearchParams(location.search);
  var g = q.get("g"), sl = q.get("sl");
  if (!g || !sl || q.get("nr") === "1") return;

  // Route registry is a build artifact derived from the same catalog and URL mappings.
  // Global Tilda head may preload it; page loader waits before rendering links.
  function loadProductRoutes() {
    if (window.THProductRoutes) return Promise.resolve();
    if (window.THProductRoutesReady) return window.THProductRoutesReady;
    window.THProductRoutesReady = new Promise(function (done) {
      var script = document.querySelector('script[src*="product-routes.generated.js"]');
      var create = !script;
      if (create) {
        script = document.createElement("script");
        script.src = window.TH_PRODUCT_ROUTES_SRC || "https://cdn.jsdelivr.net/gh/tehnoholod369-glitch/tehnoholod-katalog@main/novy-dizayn/product-routes.generated.js";
        script.async = false;
      }
      var timer = setTimeout(done, 8000);
      function finish() { clearTimeout(timer); done(); }
      script.addEventListener("load", finish, { once: true });
      script.addEventListener("error", finish, { once: true });
      if (create) document.head.appendChild(script);
    });
    return window.THProductRoutesReady;
  }

  loadProductRoutes().then(function () {
    if (!window.THProductRoutes || !window.THProductRoutes.known(g, sl)) return;
    var path = window.THProductRoutes.href(g, sl);
    if (path.indexOf("/tproduct/") !== 0) return;
    var target = location.origin + path;
    // Preserve incoming campaign attribution; discard obsolete product selection params.
    var tracking = new URLSearchParams();
    q.forEach(function (value, key) {
      if (/^(utm_[a-z0-9_]+|gclid|gbraid|wbraid|yclid|msclkid|fbclid)$/i.test(key)) tracking.append(key,value);
    });
    var query = tracking.toString();
    // Legacy browser fallback, not a 301. Never redirect unless the destination responds.
    return fetch(target, {method:"HEAD",cache:"no-store"}).then(function (r) {
      if (r.ok) location.replace(target+(query?"?"+query:"")+location.hash);
    });
  }).catch(function () { /* legacy renderer remains available */ });
})();
