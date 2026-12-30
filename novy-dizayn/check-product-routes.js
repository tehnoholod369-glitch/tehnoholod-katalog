#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const routes = require("./product-routes.generated.js");
const read = n => JSON.parse(fs.readFileSync(path.join(__dirname,"data",n+".json"),"utf8").replace(/^\uFEFF/,""));
const f = read("tproduct-forward"), b = read("tproduct-map"), index = read("index");
let native = 0, unresolved = 0, total = 0;
const seen = new Set();
for (const group of index.groups) {
  const g = group.slug, raw = read(g), rows = Array.isArray(raw) ? raw : raw.items || raw.products;
  for (const p of rows) {
    const k = g+"|"+p.sl, href = routes.href(g,p.sl);
    assert.equal(routes.key(g,p.sl), k);
    assert(routes.known(g,p.sl), k);
    if (href.startsWith("/tproduct/")) {
      const id = href.match(/^\/tproduct\/(\d+)-[a-z0-9-]+$/)?.[1];
      assert(id,k); assert.deepEqual(routes.resolveId(id),[g,p.sl],k);
      assert.equal(routes.native(id),href,k);
      assert(!seen.has(href),"Duplicate canonical URL: "+href); seen.add(href);
      native++;
    } else {
      assert.equal(href,"/tovar?g="+g+"&sl="+p.sl,k);
      unresolved++;
    }
    total++;
  }
}
for (const [id,pair] of Object.entries(b)) {
  const resolved = routes.resolveId(id);
  assert(resolved,"Missing ID: "+id);
  assert.equal(resolved[1],pair[1],id);
  assert(routes.known(...resolved),id);
}
for (const [k, suffix] of Object.entries(f)) {
  const parts = k.split("|");
  assert.equal(parts.length,2,k);
  assert.equal(routes.href(...parts),"/tproduct/"+suffix,k);
}
assert.equal(routes.href("", "abc"),"/katalog");
assert.equal(routes.href("a", ""),"/katalog");
assert.equal(routes.href("a&b","x"),"/katalog");
const bogh = Object.entries(f).find(([k])=>k.endsWith("|ballu-bogh-18"));
assert(bogh, "BOGH-18 regression fixture missing");
assert.equal(routes.href(...bogh[0].split("|")), "/tproduct/824992636274-ballu-bogh-18");
const source = n => fs.readFileSync(path.join(__dirname,n),"utf8");
assert(!/history\.replaceState/.test(source("tproduct-369.js")),"Native product must preserve its browser URL");
assert(!/MutationObserver|setAttribute\(['"]href/.test(source("th-tproduct-links.js")),"No DOM link rewriting");
for (const n of ["blocks/novy-katalog.txt","search.js","blocks/korzina.txt","blocks/tovar.txt","th-izbrannoe-page.js","th-share.js"]) {
  assert(source(n).includes("THProductRoutes.href"),n+" must emit canonical URLs");
}
assert(source("blocks/tovar.txt").includes("location.assign("),"Switch model at its own URL");
console.log(JSON.stringify({total,native,unresolved,reverse:Object.keys(b).length,forward:Object.keys(f).length}));
