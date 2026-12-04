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
  const hm = html.match(/<script type="application\/json" id="houses-data">([^<]*)<\/script>/);
  return { src: m[1], devils: dm ? dm[1] : "", houses: hm ? hm[1] : "" };
}

function loadEngine(file, overrides) {
  let { src, devils, houses } = engineText(file);
  // only the code part of a line counts (a "// K=1" in a comment is not the constant)
  const lines = src.split("\n");
  for (const [k, v] of Object.entries(overrides || {})) {
    const re = new RegExp("(\\b" + k + "\\s*=\\s*)[-0-9.]+");
    const i = lines.findIndex(l => re.test(l.split("//")[0]));
    if (i < 0) throw new Error("no constant " + k);
    const cut = lines[i].indexOf("//");
    const code = cut < 0 ? lines[i] : lines[i].slice(0, cut);
    lines[i] = code.replace(re, "$1" + v) + (cut < 0 ? "" : lines[i].slice(cut));
  }
  src = lines.join("\n");
  const ctx = vm.createContext({ console, DEVILS_TEXT: devils, HOUSES_TEXT: houses });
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
