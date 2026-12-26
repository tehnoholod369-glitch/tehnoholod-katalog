// Regression tests for cart service routing. No network or actual orders.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = __dirname;
const storage = new Map();
const window = {
  localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
  sessionStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
  location: { pathname: "/korzina" }, dispatchEvent() {}
};
let sent;
const ctx = vm.createContext({window, CustomEvent: class {}, console,
  fetch: async (url,opts) => {
    if (opts && opts.method === "POST") { sent = JSON.parse(opts.body); return { json: async () => ({number:"TEST"}) }; }
    const group = url.split("/").pop();
    return {ok:true, json:async () => group === "mini-vrf.json" ? [control] : {items:{}}};
  },
  DCLogic: class { setState(v) { Object.assign(this.state,v); } }
});
vm.runInContext(fs.readFileSync(path.join(root,"cart.js"),"utf8"), ctx);
const C = window.CART;
const html = fs.readFileSync(path.join(root,"blocks","korzina.txt"),"utf8");
const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
const Component = vm.runInContext(script + "\nComponent;",ctx);
// Stable representative fixtures rather than depending on the continued sale of specific SKUs.
const fixture=(g,s,n,t,acc=0)=>({g,s,sl:s.toLowerCase(),n,t,acc,b:"TEST",p:100000,st:"В наличии"});
const gas=fixture("infrakrasnye-obogrevateli","BOGH-18","Обогреватель инфракрасный газовый Ballu BOGH-18, 13 кВт","Обогреватель инфракрасный газовый");
const split=fixture("bytovye","SPLIT-09","Кондиционер настенный, 9000 BTU","настенный");
const bundled=fixture("bytovye","BUNDLE-09","Кондиционер настенный (комплектуется медными трубами)","настенный");
const accessory=fixture("bytovye","FILTER","HEPA-фильтр приточного воздуха","Аксессуар",1);
const vrf=fixture("mini-vrf","VRF-01","Наружный блок VRF","Наружный блок VRF");
const control=fixture("mini-vrf","CTRL-01","Пульт управления VRF","Пульт управления");
const curtain=fixture("teplovye-zavesy","CURTAIN","Завеса тепловая","Завеса тепловая электрическая");
const mobile=fixture("mobilnye","MOBILE","Кондиционер мобильный","Мобильный кондиционер");
const check=(items,m,k,std)=>{
  const p=C.servicePlan(items);
  assert.equal(p.mountItems.length,m);assert.equal(p.kitItems.length,k);assert.equal(p.onlyStandard,std);
};
check([],0,0,false);check([gas],0,0,false);check([split],1,1,true);
check([bundled],1,0,true);check([accessory],0,0,false);check([vrf],1,0,false);
check([control],0,0,false);check([curtain],1,0,false);check([mobile],0,0,false);
check([gas,split],1,1,false);check([gas,vrf,split],2,1,false);
const set = (...items) => { C.clear();items.forEach(x=>C.add(x)); };
const render = (...items) => {
  set(...items);
  const cmp=new Component();
  cmp.state.items=C.list();cmp.state.region="02";
  return [cmp,cmp.renderVals()];
};
async function main(){
  let [cmp,v] = render(gas);
  assert.equal(v.showServices,false);assert.equal(v.services.length,0);
  assert.doesNotMatch(v.preview,/Нужен монтаж|Нужен соединительный комплект/);
  let order=C.orderText({mount:true,kit:true});
  assert.doesNotMatch(order,/Нужен монтаж|Нужен соединительный комплект/);
  await C.submitOrder({mount:true,kit:true});
  assert.doesNotMatch(sent.comment,/монтаж|комплект/i);
  [cmp,v]=render(split);assert.equal(v.services.length,2);assert.ok(v.services.every(x=>x.on));
  [cmp,v]=render(bundled);assert.equal(v.showKitService,false);assert.equal(v.services.length,1);
  [cmp,v]=render(gas,split);assert.equal(v.services.length,2);assert.ok(v.services.every(x=>!x.on));
  v.services.forEach(x=>x.toggle());v=cmp.renderVals();
  assert.ok(v.services.every(x=>x.on));assert.match(v.preview,/Нужен соединительный комплект/);
  const serviceRows=v.preview.split("\n").filter(x=>/монтаж \/ подключение|Нужен соединительный комплект/.test(x)); 
  assert.equal(serviceRows.length,2);assert.ok(serviceRows.every(x=>x.includes(split.s)&&!x.includes(gas.s)));
  await C.submitOrder({mount:true,kit:true});
  assert.ok(sent.comment.includes(split.s));assert.ok(!sent.comment.includes(gas.s));
  [cmp,v]=render(vrf);assert.equal(v.services.length,1);assert.equal(v.services[0].on,false);
  [cmp,v]=render(accessory);assert.equal(v.showServices,false);
  // An old cart lacking product metadata is enriched upon refresh without price changes.
  C.clear();C.add({sl:control.sl,s:control.s,n:control.n,g:control.g,b:control.b,p:control.p,st:control.st});
  await C.refresh();assert.equal(C.list()[0].t,control.t);check(C.list(),0,0,false);
  console.log("Cart service checks passed (representative fixtures, UI state, WhatsApp text, mocked order payload, old cart refresh).");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
