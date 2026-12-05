// Dumps a fixed set of auction situations (what a house sees when it decides) for the
// model comparison of design/persona-scales.md 8.1. Every model answers the same set.
//   node tools/model_situations.js [prototype/ledger.html] [perHouse=24] > runs/model-compare/situations.json
// A situation = the house's view (a copy of what HOUSE_BRAIN.decide gets) plus the bits of
// the game state the validator reads (week, lot ids, the house's own beliefs), so a
// proposal can be checked later without replaying the game.
"use strict";
const { playGame, engineWith } = require("./drive");
const { mulberry } = require("./load_engine");

const file = process.argv[2] || "prototype/ledger.html";
const perHouse = +(process.argv[3] || 24);
const GAMES = 16;

const pool = {};
for (let i = 0; i < GAMES; i++) {
  const E = engineWith(file, true);
  const real = E.HOUSE_BRAIN.decide;
  E.HOUSE_BRAIN.decide = function (v) {
    const S = E.S;
    (pool[v.house] = pool[v.house] || []).push({
      game: 30000 + i, view: JSON.parse(JSON.stringify(v)),
      state: { week: S.week, lots: S.lots.map(l => l.id), beliefs: JSON.parse(JSON.stringify(S.houses[v.house].beliefs)) },
    });
    return real(v);
  };
  playGame(E, 30000 + i);
}

// stratified draw: a third with a grudge against the player where there is one, the busy
// weeks of a house that can be busy, the rest at random; only weeks with something to bid on
const rnd = mulberry(8100);
const pick = (arr, n) => { const a = arr.slice(), out = []; while (a.length && out.length < n) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out; };
const out = [];
for (const [house, all] of Object.entries(pool)) {
  const live = all.filter(s => s.view.beliefs.length);
  const busy = live.filter(s => s.view.busy), grudge = live.filter(s => !s.view.busy && s.view.rivalry > 0);
  const rest = live.filter(s => !s.view.busy && !(s.view.rivalry > 0));
  const nb = Math.min(busy.length, 3), ng = Math.min(grudge.length, Math.floor(perHouse / 3));
  const got = pick(busy, nb).concat(pick(grudge, ng), pick(rest, perHouse - nb - ng));
  got.forEach((s, k) => out.push(Object.assign({ id: house + "-" + String(k + 1).padStart(2, "0") }, s)));
}
process.stdout.write(JSON.stringify({ schema: "model-compare/situations/1", file, games: GAMES, perHouse, situations: out }, null, 0) + "\n");
console.error(out.length + " situations: " + Object.keys(pool).map(h => h + " " + out.filter(s => s.id.startsWith(h + "-")).length).join(", "));
