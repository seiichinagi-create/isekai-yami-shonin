// Plays the REAL prototype (prototype/ledger.html) through chapters 1-2 with simple
// policies for cursed items, devils and the notebook, and prints outcome rates.
// Companion of tools/sim.js (which stops at the end of chapter 1).
//   node tools/play_ch2.js prototype/ledger.html <seed> <clean|push|hold|mix> [outSave.json] [games]
//   games > 0: batch statistics. games omitted: one verbose game (outSave = its final state).
// Env: OVR="PUSH_FOLK=8,CAP_CH2=3" rewrites constants; STOP_WEEK=n stops a single game early;
//      READ=1 (clean/hold) reads the tells from its own ledger and refuses offers that look cursed;
//      NOBID=1 never bids at the auction; NOCURSEBID=1 bids on normal lots only; GREEDY=1 bids on every cursed lot;
//      NOTOWN=1 never joins a town event.
"use strict";
const fs = require("fs");
const [file, seedArg, mode, out, gamesArg] = process.argv.slice(2);
const html = fs.readFileSync(file, "utf8");
let src = html.split("<script>")[1].split("</script>")[0];
const dm = html.match(/<script type="application\/json" id="devils-data">([^<]*)<\/script>/);
(process.env.OVR || "").split(",").filter(Boolean).forEach(kv => {
  const [k, v] = kv.split("=");
  const re = new RegExp("(" + k + " = )[-0-9.]+");
  if (!re.test(src)) throw new Error("no constant " + k);
  src = src.replace(re, "$1" + v);
});
src = src.replace("function render(){", "function render(){ if(globalThis.__NORENDER) return;");
src = src.replace("  start(null);\n})();", "  globalThis.__G = {get S(){return S;}, set S(v){S=v;}, get uid(){return uid;}, fresh:fresh, newWeek:newWeek, buy:buy, appraise:appraise, toShelf:toShelf, toMarket:toMarket, endWeek:endWeek, apprCost:apprCost, holdItem:holdItem, contract:contract, cut:cut, goTown:goTown, discard:discard, tier:tier, tierLv:tierLv, isCursed:isCursed, cap:cap, devil:devil, leads:leads, callable:callable, setBid:setBid, itemOfVice:itemOfVice, refuse:refuse};\n})();");
if (!src.includes("__G")) throw new Error("hook");
function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const dummy = () => ({ style: {}, dataset: {}, textContent: "", innerHTML: "", className: "", hidden: false, addEventListener() {}, remove() {}, appendChild() {}, focus() {}, closest() { return null; } });
globalThis.document = { getElementById: id => id === "devils-data" ? Object.assign(dummy(), { textContent: dm[1] }) : dummy(), querySelector: () => null, createElement: dummy, addEventListener() {}, body: { appendChild() {} } };
globalThis.window = { scrollTo() {} };
globalThis.localStorage = { setItem() {}, getItem() { return null; } };
globalThis.__NORENDER = true;
(0, eval)(src);
const G = globalThis.__G;

const BID = process.env.NOBID ? 0 : 1;
// naive Bayes over the shop's own record of unknown offers whose nature became known
function looksCursed(S, o) {
  if (o.look.seal) return true;
  const L = S.seenLog || [], X = L.filter(e => e.x), C = L.filter(e => !e.x);
  if (L.length < 6) return false;
  let odds = (X.length + 1) / (C.length + 1);
  const feat = [["who", o.who, 4], ["wrap", o.look.wrap, 3], ["manner", o.look.manner, 3]];
  for (const [k, v, n] of feat) {
    const px = (X.filter(e => e[k] === v).length + 1) / (X.length + n);
    const pc = (C.filter(e => e[k] === v).length + 1) / (C.length + n);
    odds *= px / pc;
  }
  return odds > +(process.env.READ_ODDS || 1);
}
function play(seed, verbose) {
  Math.random = mulberry(seed);
  G.S = G.fresh("normal"); G.newWeek();
  let guard = 0;
  const stopW = +(process.env.STOP_WEEK || 0);
  while (!G.S.over && guard++ < 60 && !(stopW && G.S.week >= stopW)) {
    const S = G.S;
    if (S.interlude) S.interlude = null;
    if (process.env.READ && (mode === "clean" || mode === "hold")) {
      for (const o of S.offers.slice()) if (o.unknown && o.look && looksCursed(S, o)) G.refuse(o.id);
    }
    for (const o of S.offers.slice()) {
      const price = Math.round(o.ask * 0.9 / 5) * 5;
      if (price > S.gold - 100) continue;
      if (o.unknown && !(o.est > o.ask)) continue;
      if (!o.unknown && (o.item.t === 0 || o.item.v * 0.6 < price)) continue;
      G.buy(o.id, price);
    }
    // auction: normal lots at 0.75 of value; cursed lots (not for clean) at 0.45, or 0.65 when a named devil follows it
    if (BID) {
      const ld = S.chapter >= 2 ? G.leads() : {};
      const wanted = new Set(Object.keys(ld).map(Number).map(no => G.devil(no)).filter(d => d.vice && G.itemOfVice(d.vice)).map(d => G.itemOfVice(d.vice).n));
      let cursedBids = 0;
      const seen = S.hist.length ? S.hist[S.hist.length - 1].obs : 100;
      for (const l of S.lots) {
        if (!l.item.x) { if (S.gold > 600) G.setBid(l.id, l.val * 0.75); continue; }
        if (mode === "clean" || process.env.NOCURSEBID || cursedBids >= 1) continue;
        // greedy: every cursed lot. careful (default): only a named devil's item, or when the town news looks fine
        if (process.env.GREEDY || wanted.has(l.item.n) || seen > 70) { G.setBid(l.id, l.val * (wanted.has(l.item.n) ? 0.65 : 0.45)); if (!process.env.GREEDY) cursedBids++; }
      }
    }
    for (const st of S.stock.slice()) if (!st.revealed) { if (S.gold - G.apprCost(st) >= 75) G.appraise(st.id); else G.toMarket(st.id); }
    for (const st of S.stock.slice()) {
      if (!st.revealed || st.shelf != null) continue;
      if (G.isCursed(st)) {
        if (st.hold) continue;
        let m = mode;
        if (mode === "mix") m = (G.tier("T2") ? S.folk > 45 : Math.random() < 0.5) ? "push" : "hold";
        if (m === "push") G.toShelf(st.id, Math.round(st.item.look * 0.8));
        else if (m === "hold") G.holdItem(st.id);
        else G.discard(st.id);
      } else G.toShelf(st.id, Math.round((st.item.x ? st.item.look : st.item.v) * 0.8 * (S.wide ? 1.2 : 1)));
    }
    if (S.chapter >= 2) {
      // town: each event has its own price. NOTOWN=1 never goes; otherwise a plain policy per event
      if (S.rumor && !S.acts[S.rumor] && !process.env.NOTOWN && (!process.env.TOWN_ONLY || process.env.TOWN_ONLY === S.rumor)) {
        const r = S.rumor, gold = S.gold;
        if (r === "export") {
          const ok = S.stock.filter(st => st.revealed && !G.isCursed(st) && !st.hold).sort((x, y) => (y.item.v || 0) - (x.item.v || 0));
          if (ok.length) G.goTown(ok[0].id);
        } else if ((r === "info" && gold > 300) || (r === "frontline" && gold > 700) || (r === "permit" && gold > 900) ||
                   r === "intrigue" || (r === "play" && gold > 200) || (r === "craft" && gold > 1300)) G.goTown();
      }
      const ld = G.leads();
      for (const v of S.visitors.slice().sort((a, b) => (ld[b.no] ? 1 : 0) - (ld[a.no] ? 1 : 0))) {
        if (S.contracts.length >= G.cap()) { const done = S.contracts.find(c => S.heard[c.no] !== undefined); if (done) G.cut(done.no); }
        if (S.contracts.length < G.cap() && S.susp + G.devil(v.no).legions / 10 < 75) G.contract(v.no);
      }
      // call a met devil the notebook names, if a slot is free (or frees one already heard)
      const want = G.callable().filter(no => ld[no]);
      for (const no of want) {
        if (S.contracts.length >= G.cap()) { const done = S.contracts.find(c => S.heard[c.no] !== undefined); if (done) G.cut(done.no); }
        if (S.contracts.length < G.cap() && S.susp + G.devil(no).legions / 10 < 75) G.contract(no);
      }
    }
    G.endWeek();
    if (verbose) console.log("wk", S.week - 1, "ch", S.chapter, "gold", Math.round(S.gold), "folk", S.folk.toFixed(1), "susp", S.susp.toFixed(1), "contracts", S.contracts.map(c => c.no).join(","), "heard", Object.keys(S.heard).length, "known", Object.keys(S.known).join(","), "visitors", S.visitors.length);
  }
  return G.S;
}

const games = +(gamesArg || 0);
if (games) {
  const agg = { ch2: 0, win: 0, world: 0, arrest: 0, broke: 0, timeout: 0, known: [], kf: {}, heard: [], tier: [0, 0, 0, 0, 0], gold: [], pushes: [], minFolk: [] };
  for (let i = 0; i < games; i++) {
    const S = play(+seedArg * 100003 + i, false);
    if (S.chapter >= 2) agg.ch2++;
    agg.pushes.push(S.hist.reduce((a, h) => a + h.pushes, 0)); agg.minFolk.push(Math.min(100, ...S.hist.map(h => h.folk)));
    if (S.over && S.over.win) { agg.win++; agg.gold.push(S.gold); }
    else if (S.over && S.gold < 0) agg.broke++;
    else if (S.over && S.folk <= 0) agg.world++;
    else if (S.over && S.susp >= 100) agg.arrest++;
    else agg.timeout++;
    if (S.chapter >= 2) { Object.keys(S.known).forEach(f => agg.kf[f] = (agg.kf[f] || 0) + 1); agg.known.push(Object.keys(S.known).length); agg.heard.push(Object.keys(S.heard).length); agg.tier[G.tierLv()]++; }
  }
  const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : "-"; };
  const p = x => (100 * x / games).toFixed(1) + "%";
  console.log(mode.padEnd(6), "reach ch2", p(agg.ch2), "| win", p(agg.win), "world", p(agg.world), "arrest", p(agg.arrest), "broke", p(agg.broke), "timeout", p(agg.timeout),
    "| (ch2 games) heard med", med(agg.heard), "known med/max", med(agg.known) + "/" + Math.max(0, ...agg.known), "tier0..4", agg.tier.join("/"), "| win gold med", Math.round(med(agg.gold)), "| pushes med", med(agg.pushes), "minFolk med", Math.round(med(agg.minFolk)), "| facts", JSON.stringify(agg.kf));
} else {
  const S = play(+seedArg, true);
  console.log("over:", JSON.stringify(S.over), "tierLv", G.tierLv());
  console.log("curseLog", JSON.stringify(S.curseLog));
  if (out) fs.writeFileSync(out, JSON.stringify({ s: S, u: G.uid }));
}
