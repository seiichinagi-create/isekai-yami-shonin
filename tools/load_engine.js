// Loads the game logic of prototype/ledger.html (the <script id="engine"> block) into
// its own Node context, without any DOM. Used by tools/sim.js and tools/play_ch2.js.
//   const E = loadEngine("prototype/ledger.html", { START_GOLD: 1200 });
//   E.RNG.next = mulberry(seed); E.S = E.fresh("normal"); E.newWeek(); ...
// overrides rewrite numeric constants in the engine text before it runs, so a tuning
// can be tried without editing the file. Every top-level name of the engine (S, uid,
// buy, endWeek, ITEMS, ...) is a property of the returned context.
"use strict";
const fs = require("fs");
const vm = require("vm");

function engineText(file) {
  const html = fs.readFileSync(file, "utf8");
  const m = html.match(/<script id="engine">([\s\S]*?)<\/script>/);
  if (!m) throw new Error("no <script id=\"engine\"> block in " + file);
  const dm = html.match(/<script type="application\/json" id="devils-data">([^<]*)<\/script>/);
  return { src: m[1], devils: dm ? dm[1] : "" };
}

function loadEngine(file, overrides) {
  let { src, devils } = engineText(file);
  for (const [k, v] of Object.entries(overrides || {})) {
    const re = new RegExp("(\\b" + k + "\\s*=\\s*)[-0-9.]+");
    if (!re.test(src)) throw new Error("no constant " + k);
    src = src.replace(re, "$1" + v);
  }
  const ctx = vm.createContext({ console, DEVILS_TEXT: devils });
  vm.runInContext(src, ctx, { filename: file + "#engine" });
  return ctx;
}

function mulberry(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

module.exports = { loadEngine, engineText, mulberry };
