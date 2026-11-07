// Abstract simulation of the devils' side (design/devils/devils.json).
// It does NOT play prototype/ledger.html; it models chapters 1-4 as weeks with
// cursed offers, contracts, fragments (hints), facts (hidden rules), tiers,
// suspicion and the people gauge. Every number comes from the JSON params.
//   node tools/devil_sim.js [games=2000] [seed=1] [key=value ...]
// key=value overrides a numeric entry of params (top level only), e.g.
//   node tools/devil_sim.js 2000 1 people_loss_per_transfer=9
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "design", "devils", "devils.json"), "utf8"));
const N = +(process.argv[2] || 2000);
const SEED = +(process.argv[3] || 1);
const P = DATA.params;
process.argv.slice(4).forEach(a => {
  const [k, v] = a.split("=");
  if (!(k in P) || typeof P[k] !== "number") { console.error("no numeric param " + k); process.exit(1); }
  P[k] = +v;
});

function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let R = Math.random;
function poisson(l) { let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= R(); } while (p > L); return k - 1; }
function pick(a) { return a[Math.floor(R() * a.length)]; }

const DEV = DATA.devils;
const FACTS = DATA.facts;
const FACT = {}; FACTS.forEach(f => FACT[f.id] = f);
const VICE = DEV.filter(d => d.vice);
const TRADE = DEV.filter(d => !d.vice);
const CLUES = {}; FACTS.forEach(f => CLUES[f.id] = DEV.filter(d => d.fact === f.id).map(d => d.no));

// sanity checks on the data
(function check() {
  const nos = DEV.map(d => d.no).sort((a, b) => a - b);
  if (DEV.length !== 72 || nos.some((n, i) => n !== i + 1)) throw new Error("devils must be exactly 1..72");
  const vices = VICE.map(d => d.vice);
  if (vices.length !== 37 || new Set(vices).size !== 37) throw new Error("37 distinct vices expected");
  for (const d of DEV) if (!FACT[d.fact]) throw new Error("unknown fact " + d.fact + " on " + d.no);
  for (const f of FACTS) {
    if (CLUES[f.id].length < f.need) throw new Error("fact " + f.id + " cannot be completed");
    for (const p of f.pre) if (!FACT[p]) throw new Error("unknown prereq " + p);
  }
  for (const v of vices) if (!(v in P.vice_timing)) throw new Error("no timing for " + v);
})();

function chapterOf(w) { let c = 1; for (const k of ["2", "3", "4"]) if (w >= P.chapter_start_week[k]) c = +k; return c; }

const KARMA = ["clean", "hold", "push", "balanced"];
const COMP = P.comp_mode | 0;   // 0 off / 1 one-way leak (only we leak) / 2 two-way
// "dodge" = follow leads like cluster, but skip devils the competitor is known to hold (7-6)
const PICK = COMP ? ["big", "low", "cluster", "rand", "dodge"] : ["big", "low", "cluster", "rand"];
const NOXFER = new Set(P.non_transferable_vices || []);
const LOYAL = new Set(P.comp_loyal_devils || []);
const COUNTER = new Set(P.comp_counterintel_devils || []);

function tiersOf(known) {
  const t = {};
  for (const [name, r] of Object.entries(P.tier_rules)) t[name] = FACTS.filter(f => f.layer === r.layer && known.has(f.id)).length >= r.facts;
  return t;
}

function play(karma, pickRule, seed) {
  R = mulberry(seed);
  const s = { gold: 0, people: P.people_start, susp: 0, contracts: [], heard: new Set(), known: new Set(), knownWeek: {}, karma: [], stuck: 0, nextgen: 0, lost: null, transfers: 0, holds: 0, offers: 0,
    hist: [], comp: new Set(), sharedWeeks: 0, compGold: 0, compSusp: 0 };
  let tier = tiersOf(s.known);

  function resolve(week) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of FACTS) {
        if (s.known.has(f.id)) continue;
        const got = CLUES[f.id].filter(n => s.heard.has(n)).length;
        if (got >= f.need && f.pre.every(p => s.known.has(p))) { s.known.add(f.id); s.knownWeek[f.id] = week; changed = true; }
      }
    }
    tier = tiersOf(s.known);
  }

  // leads: a heard fragment names who else knows that rule (and who knows its prerequisites)
  function leads() {
    const L = new Set();
    const add = fid => CLUES[fid].forEach(n => { if (!s.heard.has(n)) L.add(n); });
    const walk = (fid, depth) => {
      if (s.known.has(fid) || depth > 3) return;
      add(fid);
      FACT[fid].pre.forEach(p => walk(p, depth + 1));
    };
    for (const f of FACTS) if (!s.known.has(f.id) && CLUES[f.id].some(n => s.heard.has(n))) walk(f.id, 0);
    return L;
  }
  const follow = pickRule === "cluster" || pickRule === "dodge";

  function score(d) {
    if (s.heard.has(d.no) || s.contracts.some(c => c.d.no === d.no)) return -1;
    if (pickRule === "low" && d.legions > P.low_profile_legion_limit) return -1;
    if (pickRule === "dodge" && P.comp_visible && s.comp.has(d.no)) return -1;
    if (pickRule === "cluster" || pickRule === "dodge") {
      const f = FACT[d.fact];
      if (s.known.has(f.id)) return 0;
      return f.pre.every(p => s.known.has(p)) ? 2 : 1;
    }
    if (pickRule === "rand") return R() < 0.5 ? 1 : -1;
    return 1;
  }

  function offer(d, week) {
    s.offers++;
    const sc = score(d);
    if (sc <= 0) return;
    const cost = d.legions / 10 * P.suspicion_per_summon_per_10_legions;
    if (s.susp + cost > P.suspicion_guard) return;   // a sane player stops summoning near the limit
    const cap = P.contract_cap_by_chapter[String(chapterOf(week))];
    if (s.contracts.length >= cap) {
      // make room: drop a contract whose fragment was already heard
      let idx = -1;
      const done = s.contracts.map((c, i) => [c, i]).filter(([c]) => s.heard.has(c.d.no));
      if (done.length) {
        if (pickRule === "big") { done.sort((a, b) => a[0].d.legions - b[0].d.legions); idx = done[0][1]; }
        else idx = pick(done)[1];
      } else if (pickRule === "big") {
        let lo = 0; s.contracts.forEach((c, i) => { if (c.d.legions < s.contracts[lo].d.legions) lo = i; });
        if (s.contracts[lo].d.legions < d.legions) idx = lo;
      }
      if (idx < 0) return;
      s.contracts.splice(idx, 1);
    }
    s.contracts.push({ d: d, since: week });
    s.susp += cost;
  }

  for (let week = 1; week <= P.weeks && !s.lost; week++) {
    const ch = chapterOf(week);
    s.gold += (P.base_income_per_week + P.base_income_noise * (2 * R() - 1)) * P.base_income_mult_by_chapter[String(ch)];
    if (tier.T4) s.gold += P.appreciation_income_per_contract * s.contracts.length;

    // cursed offers
    const n = poisson(P.cursed_offers_per_week_by_chapter[String(ch)]);
    for (let i = 0; i < n; i++) {
      const vp = VICE.filter(v => v.chapter <= Math.max(ch, 2));
      let d = pick(vp);
      if (follow && R() < P.lead_bias) { const L = leads(); const lv = vp.filter(v => L.has(v.no)); if (lv.length) d = pick(lv); }
      let mode = null;
      if (karma === "hold") mode = "hold";
      else if (karma === "push") mode = "push";
      else if (karma === "balanced") {
        // the people gauge is only readable after T2; before that it is a guess
        const seen = P.people_gauge_visible_tier === 0 || tier["T" + P.people_gauge_visible_tier];
        // the ledger shows the town with a lag and noise; knowing T2 shows the cause directly
        let obs = s.people;
        if (!tier.T2) {
          const h = s.hist[Math.max(0, s.hist.length - 1 - P.people_gauge_lag_weeks)];
          obs = (h === undefined ? s.people : h) + P.people_gauge_noise * (2 * R() - 1);
        }
        if (seen) mode = obs > P.people_floor_for_balanced ? "push" : "hold";
        else mode = R() < P.blind_push_share ? "push" : "hold";
      }
      if (!mode) continue;
      if (mode === "push" && NOXFER.has(d.vice)) mode = "hold";   // this karma has nowhere to go
      s.gold -= P.cursed_buy_price;
      if (mode === "push") {
        s.gold += P.cursed_sell_value;
        s.people -= P.people_loss_per_transfer * (tier.T2 ? P.people_loss_mult_T2 : 1);
        s.susp += P.suspicion_per_transfer;
        s.transfers++;
        if (ch >= 2 && d.chapter <= ch && R() < P.vice_event_chance_on_transfer) offer(d, week);
      } else {
        const tm = P.vice_timing[d.vice];
        const [a, b] = P.hold_delay_weeks[tm];
        s.holds++;
        if (tm === "nextgen") s.nextgen++;
        else if (tm === "never") s.stuck++;
        else s.karma.push({ due: week + a + Math.floor(R() * (b - a + 1)), cost: P.hold_cost_by_timing[tm] });
        if (ch >= 2 && d.chapter <= ch && R() < P.vice_event_chance_on_hold) offer(d, week);
      }
    }

    // competitor house: holds a few devils, weighted toward the big (popular) ones, reshuffled
    if (COMP && ch >= 2 && (week - P.chapter_start_week["2"]) % P.comp_reshuffle_weeks === 0) {
      const k = P.comp_contracts_by_chapter[String(ch)];
      const pool = DEV.filter(d => d.chapter <= ch);
      s.comp = new Set();
      while (s.comp.size < k && s.comp.size < pool.length) {
        const w = pool.map(d => s.comp.has(d.no) ? 0 : Math.pow(d.legions, P.comp_legion_weight_exp));
        let r = R() * w.reduce((a, b) => a + b, 0), i = 0;
        while (r > w[i] || w[i] === 0) { r -= w[i]; i++; }
        s.comp.add(pool[i].no);
      }
    }

    // trade devils
    if (ch >= 2 && R() < P.trade_event_chance_per_week) {
      const tp = TRADE.filter(d => d.chapter <= ch && !s.heard.has(d.no) && !s.contracts.some(c => c.d.no === d.no));
      let tpp = tp;
      if (follow && R() < P.lead_bias) { const L = leads(); const lt = tp.filter(v => L.has(v.no)); if (lt.length) tpp = lt; }
      if (tpp.length) offer(pick(tpp), week);
    }

    // collections on held karma: the item is clean afterwards and sells at value
    s.karma = s.karma.filter(k => {
      if (k.due > week) return true;
      s.gold += P.cursed_sell_value - k.cost * (tier.T1 ? P.hold_cost_mult_T1 : 1);
      return false;
    });

    // contracts leak fragments; upkeep raises suspicion
    for (const c of s.contracts) {
      s.susp += c.d.legions / 100 * P.suspicion_per_week_per_contract_per_100_legions;
      if (!s.heard.has(c.d.no) && week - c.since >= P.hold_weeks_for_fragment) s.heard.add(c.d.no);
    }
    if (pickRule === "low") s.contracts = s.contracts.filter(c => !s.heard.has(c.d.no));

    // 7-6: a devil we share with the competitor answers whoever asks; the loyal one does not
    if (COMP) {
      const shared = s.contracts.filter(c => s.comp.has(c.d.no) && !LOYAL.has(c.d.no)).length;
      if (shared) {
        const guard = s.contracts.some(c => COUNTER.has(c.d.no)) ? P.comp_counterintel_mark_mult : 1;
        const g = -P.comp_leak_gold_per_shared * shared + (COMP === 2 ? P.comp_gain_gold_per_shared * shared : 0);
        const m = P.comp_mark_susp_per_shared * shared * guard;
        s.gold += g; s.compGold += g; s.susp += m; s.compSusp += m; s.sharedWeeks += shared;
      }
    }
    resolve(week);

    s.susp = Math.max(0, s.susp - P.suspicion_decay_per_week * (tier.T3 ? P.suspicion_decay_mult_T3 : 1));
    s.people = Math.min(P.people_start, s.people + P.people_regen_per_week);
    s.hist.push(s.people);
    if (s.people <= 0) s.lost = "world";
    else if (s.susp >= P.suspicion_limit) s.lost = "arrest";
  }
  // karma still owed at the end is charged now (it would be collected later)
  for (const k of s.karma) s.gold -= k.cost;
  const finalGold = s.gold - s.nextgen * P.nextgen_carry_penalty;
  let maxTier = 0; ["T1", "T2", "T3", "T4"].forEach((t, i) => { if (tier[t]) maxTier = i + 1; });
  return { lost: s.lost, gold: finalGold, known: [...s.known].sort(), heard: s.heard.size, tier: maxTier,
    f09: s.knownWeek.F09 !== undefined && s.knownWeek.F09 < P.chapter_start_week["4"],
    f15: s.knownWeek.F15 !== undefined, transfers: s.transfers,
    sharedWeeks: s.sharedWeeks, compGold: s.compGold, compSusp: s.compSusp };
}

function q(a, p) { if (!a.length) return NaN; const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * p))]; }
function pct(x) { return (100 * x).toFixed(1) + "%"; }
function jacc(a, b) { const A = new Set(a), B = new Set(b); let i = 0; A.forEach(x => { if (B.has(x)) i++; }); const u = A.size + B.size - i; return u ? i / u : 1; }

const rows = [];
const allSets = {};
let globalMax = 0; const globalUnion = new Set();
for (const k of KARMA) for (const pr of PICK) {
  const res = [];
  for (let g = 0; g < N; g++) res.push(play(k, pr, SEED * 1000003 + g * 7919 + KARMA.indexOf(k) * 101 + PICK.indexOf(pr)));
  const win = res.filter(r => !r.lost);
  const ev = res.reduce((a, r) => a + (r.lost ? 0 : r.gold), 0) / N;
  const sets = new Set(res.map(r => r.known.join(",")));
  let js = 0, jn = 0;
  for (let i = 0; i < 400; i++) { const a = pick(res), b = pick(res); js += jacc(a.known, b.known); jn++; }
  res.forEach(r => { globalMax = Math.max(globalMax, r.known.length); r.known.forEach(f => globalUnion.add(f)); });
  const tierDist = [0, 0, 0, 0, 0]; res.forEach(r => tierDist[r.tier]++);
  allSets[k + "/" + pr] = res;
  rows.push({ karma: k, pick: pr, win: win.length / N,
    world: res.filter(r => r.lost === "world").length / N, arrest: res.filter(r => r.lost === "arrest").length / N,
    ev: ev, gMed: q(win.map(r => r.gold), 0.5),
    facts: q(res.map(r => r.known.length), 0.5), factsMax: Math.max(...res.map(r => r.known.length)),
    tier: tierDist.map(x => Math.round(100 * x / N)),
    f09: res.filter(r => r.f09).length / N, f15: res.filter(r => r.f15).length / N,
    routes: sets.size, jac: js / jn,
    shared: res.reduce((a, r) => a + r.sharedWeeks, 0) / N, compGold: res.reduce((a, r) => a + r.compGold, 0) / N,
    compSusp: res.reduce((a, r) => a + r.compSusp, 0) / N });
}

console.log("games per cell = " + N + ", seed = " + SEED + ", facts total = " + FACTS.length + ", comp_mode = " + COMP);
console.log("karma/pick        win    world  arrest  EV(lost=0)  gold-med  facts-med/max  tier0..4 %         F09<=ch3  F15    routes  jaccard");
for (const r of rows) {
  console.log((r.karma + "/" + r.pick).padEnd(17) + pct(r.win).padStart(6) + pct(r.world).padStart(8) + pct(r.arrest).padStart(8) +
    r.ev.toFixed(0).padStart(11) + String(Math.round(r.gMed)).padStart(10) + (r.facts + "/" + r.factsMax).padStart(14) +
    ("  " + r.tier.join("/")).padEnd(20) + pct(r.f09).padStart(9) + pct(r.f15).padStart(7) + String(r.routes).padStart(8) + r.jac.toFixed(2).padStart(9));
}
if (COMP) {
  console.log("\ncompetitor (7-6): mean shared devil-weeks / mean gold from leakage / mean suspicion from marks");
  for (const r of rows) console.log((r.karma + "/" + r.pick).padEnd(17) + r.shared.toFixed(1).padStart(8) + r.compGold.toFixed(0).padStart(9) + r.compSusp.toFixed(1).padStart(8));
}
const best = rows.slice().sort((a, b) => b.ev - a.ev);
console.log("\nbest by EV: " + best.slice(0, 3).map(r => r.karma + "/" + r.pick + " " + r.ev.toFixed(0)).join(" | "));
const clean = rows.filter(r => r.karma === "clean").sort((a, b) => b.ev - a.ev)[0];
console.log("best clean (carry no karma): " + clean.karma + "/" + clean.pick + " " + clean.ev.toFixed(0));
console.log("max facts seen in any single run: " + globalMax + " / " + FACTS.length + "; union over all runs: " + globalUnion.size);

// which facts each pick rule tends to reach (balanced karma), to show routes differ
console.log("\nfact reach rate by pick rule (karma=balanced):");
console.log("fact " + PICK.map(p => p.padStart(8)).join(""));
for (const f of FACTS) {
  console.log(f.id + "  " + PICK.map(p => pct(allSets["balanced/" + p].filter(r => r.known.includes(f.id)).length / N).padStart(8)).join(""));
}
