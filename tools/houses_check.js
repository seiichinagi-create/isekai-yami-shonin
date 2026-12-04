// Tests for the six-house auction layer (HOUSE_MODE=1). Exit 1 on the first failure.
//   node tools/houses_check.js [prototype/ledger.html] [games=20]
// 1 replay:   folding the confirmed events of S.hlog rebuilds S.houses (same hash)
// 2 decision replay: feeding the recorded bids back as the brain gives the same whole game
// 3 checks:   bad proposals (other house's evidence, future evidence, unknown lot, over the
//             purse, no authority, wrong version, not an array, a throw) never become events
//             that change state, and the game still runs to its end
// 4 sight:    a house's view holds only its own beliefs
// 5 flag off: the save of a game with HOUSE_MODE=0 has no house fields
"use strict";
const crypto = require("crypto");
const { playGame, engineWith } = require("./drive");

const file = process.argv[2] || "prototype/ledger.html";
const games = +(process.argv[3] || 20);
let fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; console.log("FAIL " + msg); } }
const sha = s => crypto.createHash("sha256").update(JSON.stringify(s)).digest("hex").slice(0, 16);

// 1 + 4 --------------------------------------------------------------------------------
const seen = { bid: 0, won: 0, rejected: 0, fallback: 0, lost_to_player: 0 };
for (let i = 0; i < games; i++) {
  const E = engineWith(file, true);
  const real = E.HOUSE_BRAIN.decide;
  E.HOUSE_BRAIN.decide = function (v) {
    ok(v.beliefs.every(b => b.holder === v.house), "seed " + i + ": " + v.house + " sees another house's belief");
    return real(v);
  };
  const S = playGame(E, 5000 + i);
  ok(E.houseHash(E.houseReplay(S.hlog)) === E.houseHash(S.houses), "seed " + i + ": replay hash differs");
  ok(S.hver === S.hlog.filter(e => !E.HOUSE_AUDIT[e.k]).length, "seed " + i + ": version is not the count of confirmed events");
  for (const e of S.hlog) if (e.k in seen) seen[e.k]++;
  const bidKeys = new Set(S.hlog.filter(e => e.k === "bid").map(e => e.house + ":" + e.a.target_id));
  ok(S.hlog.filter(e => e.k === "won").every(e => bidKeys.has(e.house + ":" + e.lot)), "seed " + i + ": a house won a lot it never validly bid on");
}
ok(seen.bid > 0 && seen.won > 0, "houses never bid or never won (bid " + seen.bid + ", won " + seen.won + ")");
ok(seen.rejected === 0 && seen.fallback === 0, "the rule brain produced rejected/fallback events");

// 2 decision replay ---------------------------------------------------------------------
for (let i = 0; i < Math.min(games, 10); i++) {
  const E1 = engineWith(file, true);
  const S1 = playGame(E1, 7000 + i);
  const rec = {};
  for (const e of S1.hlog) if (e.k === "bid") (rec[e.week + ":" + e.house] = rec[e.week + ":" + e.house] || []).push(e.a);
  const E2 = engineWith(file, true);
  E2.HOUSE_BRAIN.decide = function (v) {
    const got = rec[v.week + ":" + v.house];
    return got ? JSON.parse(JSON.stringify(got)) : [{ action_type: "no_action", world_version: v.world_version }];
  };
  const S2 = playGame(E2, 7000 + i);
  ok(sha(S1) === sha(S2), "seed " + (7000 + i) + ": replaying the recorded bids gives a different game");
}

// 3 checks ------------------------------------------------------------------------------
const BAD = [
  ["another house's evidence", v => [{ action_type: "bid", world_version: v.world_version, target_id: v.beliefs[0] && v.beliefs[0].lot, parameters: { amount: 10 }, evidence_ids: [v.beliefs[0] ? v.beliefs[0].id.replace(v.house, v.house === "gin" ? "nez" : "gin") : "x"] }]],
  // edits its own view to look ahead a week: the view is a copy, so the house's state is untouched
  ["future evidence", v => { const b = v.beliefs[0]; if (!b) return []; b.week = v.week + 1; b.id = "b" + (v.week + 1) + "-" + b.lot + "-" + v.house; return [{ action_type: "bid", world_version: v.world_version, target_id: b.lot, parameters: { amount: 10 }, evidence_ids: [b.id] }]; }],
  ["unknown lot", v => [{ action_type: "bid", world_version: v.world_version, target_id: -1, parameters: { amount: 10 }, evidence_ids: v.beliefs.map(b => b.id).slice(0, 1) }]],
  ["over the purse", v => v.beliefs.slice(0, 1).map(b => ({ action_type: "bid", world_version: v.world_version, target_id: b.lot, parameters: { amount: Math.ceil((v.gold + 5) / 5) * 5 }, evidence_ids: [b.id] }))],
  ["no authority", v => [{ action_type: "approve_export", world_version: v.world_version }]],
  ["stale version", v => v.beliefs.slice(0, 1).map(b => ({ action_type: "bid", world_version: v.world_version - 1, target_id: b.lot, parameters: { amount: 10 }, evidence_ids: [b.id] }))],
  ["odd amount", v => v.beliefs.slice(0, 1).map(b => ({ action_type: "bid", world_version: v.world_version, target_id: b.lot, parameters: { amount: 12 }, evidence_ids: [b.id] }))],
  ["not an array", v => ({ action_type: "bid" })],
  ["throws", v => { throw new Error("model timed out"); }],
];
for (const [name, brain] of BAD) {
  const E = engineWith(file, true);
  E.HOUSE_BRAIN.decide = brain;
  let S;
  try { S = playGame(E, 9001); } catch (e) { ok(false, name + ": the game broke (" + e.message + ")"); continue; }
  const bids = S.hlog.filter(e => e.k === "bid").length, wins = S.hlog.filter(e => e.k === "won").length;
  const audit = S.hlog.filter(e => e.k === "rejected" || e.k === "fallback").length;
  ok(bids === 0 && wins === 0, name + ": a bad proposal was confirmed (bids " + bids + ", wins " + wins + ")");
  ok(audit > 0, name + ": nothing was recorded as rejected/fallback");
  ok(!!S.over || S.week > 1, name + ": the game did not run");
  ok(E.houseHash(E.houseReplay(S.hlog)) === E.houseHash(S.houses), name + ": replay hash differs");
}

// 5 flag off ----------------------------------------------------------------------------
{
  const E = engineWith(file, false);
  const S = playGame(E, 42);
  ok(!("houses" in S) && !("hlog" in S) && !("houseMode" in S), "HOUSE_MODE=0 save carries house fields");
}

console.log((fails ? "FAILED " + fails : "all passed") + " (" + checks + " checks; events over " + games + " games: " + JSON.stringify(seen) + ")");
process.exit(fails ? 1 : 0);
