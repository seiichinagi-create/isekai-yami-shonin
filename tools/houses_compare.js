// Compares the auction rivals as fixed rules (A, HOUSE_MODE=0) with the six houses as
// legal persons (C, HOUSE_MODE=1), the same plain shopkeeper (tools/drive.js) on the same seeds.
//   node tools/houses_compare.js [prototype/ledger.html] [games=300] [diff=normal]
"use strict";
const { playGame, engineWith } = require("./drive");
const file = process.argv[2] || "prototype/ledger.html";
const N = +(process.argv[3] || 300);
const diff = process.argv[4] || "normal";

const pct = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-";
// the spite rationale the rule brain writes (kept as escapes: the source must be ASCII)
const SPITE = "\u3042\u306e\u5e97\u306b\u3060\u3051\u306f\u53d6\u3089\u305b\u306a\u3044";
const med = a => { if (!a.length) return "-"; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

function run(houses) {
  const out = { ch2: 0, win: 0, broke: 0, world: 0, myBids: 0, myWins: 0, paid: [], beat: {}, lots: 0,
                house: {}, spite: 0, breaks: 0, rejected: 0, fallback: 0, purseOut: 0, after: {}, grudge: {} };
  for (let i = 0; i < N; i++) {
    const E = engineWith(file, houses);
    let bidsBefore = 0;
    const S = playGame(E, 20000 + i, { diff, everyWeek: E2 => { bidsBefore += E2.S.lots.filter(l => l.bid !== null).length; out.lots += E2.S.lots.length; } });
    if ((S.chapter || 1) >= 2) out.ch2++;
    if (S.over && S.over.win) out.win++;
    else if (S.over && S.gold < 0) out.broke++;
    else if (S.over && S.folk <= 0) out.world++;
    out.myBids += bidsBefore;
    for (const [k, r] of Object.entries(S.rivals || {})) {
      out.beat[k] = (out.beat[k] || 0) + r.beatYou;
      out.myWins += r.lostToYou;
    }
    for (const st of S.stock) if (st.cost && st.revealed && !st.unknown && st.item && st.item.v) { /* shelf stock is mixed; price ratio comes from the log below */ }
    if (houses) {
      for (const e of S.hlog) {
        if (e.k === "bid") {
          const h = out.house[e.house] = out.house[e.house] || { bids: 0, wins: 0, cursed: 0, weapon: 0, spend: 0, weeks: new Set() };
          h.bids++; h.weeks.add(i + ":" + e.week);
          if (e.a.public_rationale === SPITE) out.spite++;
          if (e.charter_break) out.breaks++;
        }
        if (e.k === "belief") {
          const h = out.house[e.house] = out.house[e.house] || { bids: 0, wins: 0, cursed: 0, weapon: 0, spend: 0, weeks: new Set() };
          h.seen = (h.seen || 0) + 1;
        }
        if (e.k === "won") { const h = out.house[e.house]; h.wins++; h.spend += e.price; if (e.x) h.cursed++; }
        if (e.k === "rejected") out.rejected++;
        if (e.k === "fallback") out.fallback++;
      }
      // situation -> decision: (a) the week after a big spend, (b) with a grudge against the player
      const spentBy = {}, purse = {}, est = {};
      for (const e of S.hlog) {
        if (e.k === "belief") est[e.b.id] = e.b.est;
        if (e.k === "won") spentBy[e.house + ":" + e.week] = (spentBy[e.house + ":" + e.week] || 0) + e.price;
      }
      // replay purse and grudge per week from the log itself
      const st = E.houseReplay([]), weekly = {};
      for (const e of S.hlog) {
        if (e.k === "belief" && !weekly[e.house + ":" + e.week]) weekly[e.house + ":" + e.week] = { gold: st[e.house].gold, rivalry: st[e.house].rivalry, seen: 0, bids: 0 };
        if (e.k === "belief") weekly[e.house + ":" + e.week].seen++;
        if (e.k === "bid") {
          const w = weekly[e.house + ":" + e.week]; w.bids++;
          const r = e.a.parameters.amount / est[e.a.evidence_ids[0]];
          const g = out.grudge[e.house] = out.grudge[e.house] || { with: [], without: [] };
          (w.rivalry > 0 ? g.with : g.without).push(r);
        }
        if (!E.HOUSE_AUDIT[e.k]) E.houseApply(st, e);
      }
      for (const [key, w] of Object.entries(weekly)) {
        const [id, wk] = key.split(":");
        const prev = weekly[id + ":" + (wk - 1)], spent = spentBy[id + ":" + (wk - 1)] || 0;
        if (!prev) continue;
        const big = spent >= 0.4 * prev.gold;
        const a = out.after[id] = out.after[id] || { bigSeen: 0, bigBids: 0, seen: 0, bids: 0 };
        if (big) { a.bigSeen += w.seen; a.bigBids += w.bids; } else { a.seen += w.seen; a.bids += w.bids; }
      }
      for (const [id, hs] of Object.entries(S.houses)) {
        const def = E.houseDef(id);
        if (hs.gold < def.assets.gold * 0.2) out.purseOut++;
      }
    }
  }
  return out;
}

const A = run(false), C = run(true);
console.log("games " + N + " (" + diff + "), the same shopkeeper and seeds");
console.log("                         A fixed rules    C six houses");
const row = (k, a, c) => console.log("  " + k.padEnd(22) + String(a).padStart(14) + String(c).padStart(16));
row("reach chapter 2", pct(A.ch2, N), pct(C.ch2, N));
row("win", pct(A.win, N), pct(C.win, N));
row("broke", pct(A.broke, N), pct(C.broke, N));
row("my bids won", pct(A.myWins, A.myBids), pct(C.myWins, C.myBids));
// house names come from the embedded data, so this file stays ASCII
const HD = JSON.parse(engineWith(file, true).HOUSES_TEXT);
const names = {};
for (const h of HD.houses) if (h.ai) names[h.id] = h.name;
console.log("  who beat my bid (share of my lost bids)");
const lostA = Object.values(A.beat).reduce((a, b) => a + b, 0), lostC = Object.values(C.beat).reduce((a, b) => a + b, 0);
for (const k of Object.keys(names)) row("    " + names[k], pct(A.beat[k] || 0, lostA), pct(C.beat[k] || 0, lostC));
console.log("\nC only: what each house did (lots it appraised -> bid on -> won; spend per win)");
for (const [id, h] of Object.entries(C.house)) {
  console.log("  " + (names[id] || id).padEnd(12) + " appraised " + String(h.seen || 0).padStart(6) + "  bid " + pct(h.bids, h.seen).padStart(6) +
    "  won " + pct(h.wins, h.bids).padStart(6) + "  avg price " + (h.wins ? Math.round(h.spend / h.wins) : "-") + " G  cursed share of wins " + pct(h.cursed, h.wins));
}
console.log("\nC only: does the situation change the decision?");
console.log("  share of appraised lots bid on: the week after spending >=40% of the purse | other weeks");
for (const [id, a] of Object.entries(C.after)) console.log("    " + (names[id] || id).padEnd(12) + pct(a.bigBids, a.bigSeen).padStart(7) + "  (" + a.bigSeen + " lots) | " + pct(a.bids, a.seen).padStart(6));
console.log("  bid / own estimate: with a grudge against the player | without (median)");
for (const [id, g] of Object.entries(C.grudge)) console.log("    " + (names[id] || id).padEnd(12) + String(med(g.with.map(x => +x.toFixed(3)))).padStart(7) + "  (" + g.with.length + " bids) | " + med(g.without.map(x => +x.toFixed(3))) + "  (" + g.without.length + ")");
console.log("  spite bids (after losing to the player): " + C.spite + "  | charter breaks: " + C.breaks +
  "  | rejected: " + C.rejected + "  fallback: " + C.fallback + "  | houses under 20% of their starting purse at the end: " + C.purseOut);
