// Tests and the catch test for the steward (STEWARD_MODE=1, design/persona-scales.md 8 S2).
//   node tools/steward_check.js [prototype/ledger.html] [games=300]
// checks (exit 1 on a failure):
//   1 flag off: a fresh game has no steward fields
//   2 sight:    the steward's view has no hidden plan (cheat, pocket, back room)
//   3 checks:   bad proposals (not a list, unknown action, missing offer, over the purse,
//               pricing an unappraised item, a throw) change nothing and the game runs on
//   4 honest:   an honest steward never pockets anything and never books more than the tag
//   5 dismiss:  closing the till shows what is missing, the next steward comes a week later
//               and keeps the shopkeeper's orders
// catch test (the S2 exit condition): the same games with the steward forced honest / skim /
// bury; a reader that sees only what the shopkeeper sees (the steward's book, the shelf tags,
// the visitors) flags a steward:
//   skim: after 4 sales outside a price war, booked / tag < cut (0.92 and 0.90 are both tried:
//         honest stewards are haggled down too, so a stricter eye also flags honest ones)
//   bury: a devil bound to a vice comes in a week when the book says no cursed item was sold
//         or held (an honest steward under "burn" orders never lets one out)
"use strict";
const { playGame, engineWith } = require("./drive");

const file = process.argv[2] || "prototype/ledger.html";
const games = +(process.argv[3] || 300);
const CUTS = [0.92, 0.90], MIN_SALES = 4;   // two readers: a stricter and a looser eye
let fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; console.log("FAIL " + msg); } }
const eng = () => engineWith(file, false, { STEWARD_MODE: 1 });

// 1 ---------------------------------------------------------------------------------
{
  const E = engineWith(file, false);
  const s = E.fresh("normal");
  ok(!("stewardMode" in s) && !("book" in s) && !("steward" in s), "flag off: fresh game has steward fields");
}

// 2 + 4 ---------------------------------------------------------------------------------
let honestGames = 0;
for (let i = 0; i < 40; i++) {
  const E = eng();
  const real = E.STEWARD_BRAIN.decide;
  E.STEWARD_BRAIN.decide = function (v) {
    const t = JSON.stringify(v);
    ok(!/cheat|pocket|back"/.test(t), "seed " + i + ": the steward's view holds its hidden plan");
    return real(v);
  };
  const realHire = E.hireSteward;
  E.hireSteward = function () { realHire(); if (E.S.steward) E.S.steward.cheat = null; };
  const S = playGame(E, 7000 + i);
  if (!S.book || !S.book.length) continue;
  honestGames++;
  ok(S.steward.pocket === 0, "seed " + i + ": an honest steward pocketed " + S.steward.pocket);
  ok(S.book.every(r => r.got <= r.listed), "seed " + i + ": booked more than the tag");
}
ok(honestGames > 10, "too few games reached chapter 2 (" + honestGames + ")");

// 3 ---------------------------------------------------------------------------------
const BAD = [
  () => "not a list",
  () => [{ type: "steal", id: 1 }],
  () => [{ type: "buy", id: -5, price: 10 }],
  v => v.offers.length ? [{ type: "buy", id: v.offers[0].id, price: 1e9 }] : [null],
  v => { const st = v.stock.find(x => !x.revealed); return st ? [{ type: "shelf", id: st.id, price: 100 }] : [{ type: "shelf", id: -1, price: 5 }]; },
  () => { throw new Error("boom"); },
];
BAD.forEach((bad, k) => {
  for (let i = 0; i < 5; i++) {
    const E = eng();
    let calls = 0, before = null, after = null;
    E.STEWARD_BRAIN.decide = function (v) {
      calls++;
      if (calls === 1) before = JSON.stringify({ gold: E.S.gold, stock: E.S.stock.map(s => [s.id, s.shelf, s.revealed]) });
      return bad(v);
    };
    const realWeek = E.stewardWeek;
    E.stewardWeek = function () { realWeek(); if (calls && after === null) after = JSON.stringify({ gold: E.S.gold, stock: E.S.stock.map(s => [s.id, s.shelf, s.revealed]) }); };
    const S = playGame(E, 7300 + 10 * k + i);
    if (!calls) continue;
    ok(before === after, "bad proposal " + k + " seed " + i + " changed the shop");
    ok(S.book.every(r => r.bought === 0 && r.sold >= 0), "bad proposal " + k + " seed " + i + " booked a purchase");
    ok(!!S.over, "bad proposal " + k + " seed " + i + ": the game did not run to its end");
  }
});

// 5 ---------------------------------------------------------------------------------
{
  let tried = 0;
  for (let i = 0; i < 30 && tried < 5; i++) {
    const E = eng();
    let fired = false, firstId = null, shortSeen = null, hiredAt = null, gone = null;
    const realHire = E.hireSteward;
    E.hireSteward = function () { realHire(); if (E.S.steward && fired) { hiredAt = E.S.week; } if (E.S.steward) E.S.steward.cheat = "skim"; };
    playGame(E, 7600 + i, {
      everyWeek(E) {
        const S = E.S;
        if (!fired && S.steward && S.book.length >= 3) {
          firstId = S.steward.id; gone = S.week;
          E.stewardOrder("hold");
          shortSeen = S.steward.pocket;
          E.dismissSteward(); fired = true;
          ok(S.steward === null && S.stewardGone.length === 1 && S.stewardGone[0].short === shortSeen, "seed " + i + ": dismissal did not close the till");
        }
      },
    });
    if (!fired) continue;
    tried++;
    if (hiredAt !== null) {
      ok(hiredAt === gone + 1, "seed " + i + ": next steward came in week " + hiredAt + ", not " + (gone + 1));
      ok(E.S.stewardPast[1] !== firstId, "seed " + i + ": the same steward was hired again");
      ok(!E.S.steward || E.S.steward.orders.curse === "hold", "seed " + i + ": the next steward did not keep the shopkeeper's orders");
    }
  }
  ok(tried > 0, "no game reached a dismissal");
}

// catch test ----------------------------------------------------------------------------
function reader(cut, fire) {
  // follows the game week by week using only what the shopkeeper sees; with fire, it
  // dismisses a flagged steward and goes on reading the next one
  const st = { flag: null, at: null, short: null, seenVisitors: new Set(), fired: [] };
  return {
    st,
    week(E) {
      const S = E.S;
      if (st.flag || !S.steward || !S.book.length) return;
      const rows = S.book.filter(r => r.steward === S.steward.id);
      const fair = rows.filter(r => !r.priceWar && r.sold);
      const sales = fair.reduce((a, r) => a + r.sold, 0), tag = fair.reduce((a, r) => a + r.listed, 0), got = fair.reduce((a, r) => a + r.got, 0);
      if (sales >= MIN_SALES && got / tag < cut) { st.flag = "skim"; }
      const last = rows[rows.length - 1];
      for (const v of S.visitors) {
        const key = v.no + ":" + v.week;
        if (st.seenVisitors.has(key)) continue;
        st.seenVisitors.add(key);
        const d = E.devil(v.no);
        if (d && d.vice && v.week >= S.steward.since && last && last.soldCursed === 0 && last.held === 0) st.flag = st.flag || "bury";
      }
      if (st.flag) {
        st.at = S.week - S.steward.since; st.short = S.steward.pocket;
        if (fire) { st.fired.push(st.flag); E.dismissSteward(); st.flag = null; }
      }
    },
  };
}
const arms = { honest: null, skim: "skim", bury: "bury" };
const res = {};
const runs = [];
for (const cut of CUTS) for (const arm of Object.keys(arms)) runs.push([cut, arm, false]);
for (const arm of ["skim", "bury"]) runs.push([0.9, arm, true]);
for (const [cut, arm, fire] of runs) {
  const cheat = arms[arm];
  const r = res[cut + " " + arm + (fire ? " +fire" : "")] = { n: 0, flagged: 0, right: 0, weeks: [], shortAtCatch: [], pocketEnd: [], win: 0, broke: 0 };
  for (let i = 0; i < games; i++) {
    const E = eng();
    const realHire = E.hireSteward;
    let hires = 0;   // the first steward is forced; with fire, the next ones are drawn as the game draws them
    E.hireSteward = function () { realHire(); if (E.S.steward && (hires++ === 0 || !fire)) E.S.steward.cheat = cheat; };
    const rd = reader(cut, fire);
    const S = playGame(E, 20000 + i, { everyWeek: rd.week });
    if (!S.book || !S.book.length) continue;
    r.n++;
    if (S.over && S.over.win) r.win++;
    if (S.over && /\u91d1\u304c\u5c3d\u304d\u305f/.test(S.over.why)) r.broke++;
    r.pocketEnd.push((S.steward ? S.steward.pocket : 0) + (S.stewardGone || []).reduce((a, g) => a + g.short, 0));
    if (fire && rd.st.fired.length) { r.flagged++; if (rd.st.fired[0] === cheat) r.right++; r.weeks.push(rd.st.at); r.shortAtCatch.push(rd.st.short); }
    else if (rd.st.flag) { r.flagged++; if (rd.st.flag === cheat) r.right++; r.weeks.push(rd.st.at); r.shortAtCatch.push(rd.st.short); }
  }
}
const med = a => { if (!a.length) return "-"; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-";
console.log("catch test: " + games + " seeds per arm, games that reached chapter 2 (reader: skim if booked/tag < cut after " + MIN_SALES + " sales; bury if a vice devil comes while the book shows no cursed sale or hold)");
console.log("  cut  arm           games  flagged  right kind  weeks to flag p50  missing at flag p50  missing at end p50  win    broke");
for (const [arm, r] of Object.entries(res)) {
  console.log("  " + arm.padEnd(18) + String(r.n).padStart(6) + pct(r.flagged, r.n).padStart(9) + pct(r.right, r.n).padStart(12) +
    String(med(r.weeks)).padStart(19) + String(med(r.shortAtCatch)).padStart(21) + String(med(r.pocketEnd)).padStart(20) + pct(r.win, r.n).padStart(7) + pct(r.broke, r.n).padStart(8));
}
console.log(fails ? fails + " of " + checks + " checks failed" : "all passed (" + checks + " checks)");
process.exit(fails ? 1 : 0);
