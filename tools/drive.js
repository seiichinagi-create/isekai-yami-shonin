// A plain shopkeeper that plays the engine through chapters 1-2, for the house tools.
// Weekly: buy known goods under 60% of value and unknowns whose estimate beats the ask,
// appraise when the rent is covered, shelve at 80%, bid 60% of value on every lot it can pay.
"use strict";
const { loadEngine, mulberry } = require("./load_engine");

function playGame(E, seed, opts) {
  opts = opts || {};
  E.RNG.next = mulberry(seed);
  E.S = E.fresh(opts.diff || "normal"); E.newWeek();
  let guard = 0;
  while (!E.S.over && guard++ < 60) {
    const S = E.S;
    if (S.interlude) S.interlude = null;
    // with STEWARD_MODE the steward runs the counter from chapter 2 (offers, appraisal, shelf);
    // the shopkeeper keeps the auction and whatever opts.everyWeek does
    const counter = !(S.stewardMode && S.chapter >= 2);
    if (counter) for (const o of S.offers.slice()) {
      const price = Math.round(o.ask * 0.9 / 5) * 5;
      if (price > S.gold) continue;
      if (o.unknown ? !(o.est > o.ask) : o.item.v * 0.6 < price) continue;
      E.buy(o.id, price);
    }
    if (counter) for (const st of E.S.stock.slice()) {
      if (st.revealed) continue;
      const c = E.apprCost(st);
      if (E.S.gold - c >= E.RENT + E.WAGE) E.appraise(st.id); else E.toMarket(st.id);
    }
    if (counter) for (const st of E.S.stock.slice()) {
      if (!st.revealed || st.shelf != null) continue;
      if (E.isCursed(st)) { E.toMarket(st.id); continue; }
      E.toShelf(st.id, Math.round(st.item.v * 0.8));
    }
    let left = E.S.gold - E.RENT - E.WAGE;
    for (const l of E.S.lots) {
      if (l.item.x && !opts.bidCursed) continue;
      const b = Math.round(l.val * 0.6 / 5) * 5;
      if (b >= 5 && b <= left) { E.setBid(l.id, b); left -= b; }
    }
    if (opts.everyWeek) opts.everyWeek(E);
    E.endWeek();
  }
  return E.S;
}

function engineWith(file, houses, extra) {  // extra: more constants, e.g. { STEWARD_MODE: 1 }
  return loadEngine(file, Object.assign({ HOUSE_MODE: houses ? 1 : 0 }, extra || {}));
}

module.exports = { playGame, engineWith };
