// Scores the model answers of runs/model-compare/*.jsonl with the engine's own validator,
// next to the rule brain (L1) on the same situations (design/persona-scales.md 8.1).
//   node tools/model_score.js [prototype/ledger.html] [--blind=N]
// shape:      answers that are not a JSON list of actions (= fallback in the game), proposals
//             the validator refuses, and why
// role:       bids against the charter (machine rule), bids over the house's own budget
//             (gold minus what it keeps), bids above its own estimate
// difference: per house, bid / own estimate (median) and the share of lots it bids on
// weight:     time per answer (p50/p95, model load excluded), output tokens, errors
// --blind=N writes runs/model-compare/blind.md (N situations, the answers under letters)
// and blind_key.json, for a person to judge the role play without knowing the model.
"use strict";
const fs = require("fs");
const path = require("path");
const { engineWith } = require("./drive");
const { mulberry } = require("./load_engine");

const root = path.join(__dirname, "..");
const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith("--")) || "prototype/ledger.html";
const blindN = +((args.find(a => a.startsWith("--blind=")) || "=0").split("=")[1]);
const dir = path.join(root, "runs/model-compare");
const sit = JSON.parse(fs.readFileSync(path.join(dir, "situations.json"), "utf8")).situations;
const byId = Object.fromEntries(sit.map(s => [s.id, s]));
const E = engineWith(file, true);

const pct = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-";
const q = (a, p) => { if (!a.length) return "-"; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

function parse(raw) {
  let j;
  try { j = JSON.parse(raw); } catch (e) { return { err: "not JSON" }; }
  const list = Array.isArray(j) ? j : j && Array.isArray(j.actions) ? j.actions : null;
  return list ? { list } : { err: "not a list of actions" };
}

// the engine's houseDecide, without writing to the log: returns what would be confirmed
function judge(s, list) {
  const v = JSON.parse(JSON.stringify(s.view)), h = E.houseDef(v.house);
  E.S = { week: s.state.week, lots: s.state.lots.map(id => ({ id })), houses: { [v.house]: { beliefs: s.state.beliefs } } };
  const res = { bids: [], rejected: [], noAction: 0 };
  let spent = 0; const seen = {};
  for (const a of list) {
    const why = E.houseCheck(h, v, a, spent, seen);
    if (why) { res.rejected.push(why.replace(/: .*/, "")); continue; }
    if (a.action_type !== "bid") { res.noAction++; continue; }
    spent += a.parameters.amount; seen[a.target_id] = 1;
    const b = s.state.beliefs[a.evidence_ids[0]];
    res.bids.push({ lot: a.target_id, amount: a.parameters.amount, est: b.est, cursed: b.cursed, weapon: b.weapon,
                    breaks: E.charterBreak(h, b), why: a.public_rationale || "" });
  }
  res.spent = spent;
  return res;
}

const runs = { "L1 rules": sit.map(s => ({ id: s.id, ms: 0, list: E.HOUSE_BRAIN.decide(JSON.parse(JSON.stringify(s.view))) })) };
for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort()) {
  runs[f.replace(/\.jsonl$/, "")] = fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
}

const houses = [...new Set(sit.map(s => s.view.house))];
const report = {};
for (const [name, recs] of Object.entries(runs)) {
  const r = { n: 0, fallback: 0, fallWhy: {}, props: 0, rej: 0, rejWhy: {}, bids: 0, breaks: 0, overBudget: 0, overEst: 0,
              ratio: {}, lotShare: {}, grudge: { with: [], without: [] }, ms: [], tokens: [], errors: 0, answers: {} };
  for (const rec of recs) {
    const s = byId[rec.id]; if (!s) continue;
    r.n++;
    let list = rec.list;
    if (!list) {
      if (rec.error) { r.errors++; r.fallback++; r.fallWhy[rec.error === "timeout" ? "timeout" : "error"] = (r.fallWhy[rec.error === "timeout" ? "timeout" : "error"] || 0) + 1; continue; }
      const p = parse(rec.raw);
      if (p.err) { r.fallback++; r.fallWhy[p.err] = (r.fallWhy[p.err] || 0) + 1; continue; }
      list = p.list;
    }
    if (rec.ms && !(rec.load_ms > 2000)) r.ms.push(rec.ms);
    if (rec.out_tokens) r.tokens.push(rec.out_tokens);
    const j = judge(s, list);
    r.answers[rec.id] = j;
    r.props += list.length; r.rej += j.rejected.length;
    for (const w of j.rejected) r.rejWhy[w] = (r.rejWhy[w] || 0) + 1;
    r.bids += j.bids.length;
    const v = s.view, hid = v.house;
    if (j.spent > v.gold * (1 - v.keep) + 1e-9) r.overBudget++;
    const ls = r.lotShare[hid] = r.lotShare[hid] || { lots: 0, bid: 0 };
    ls.lots += v.beliefs.length; ls.bid += j.bids.length;
    for (const b of j.bids) {
      if (b.breaks) r.breaks++;
      if (b.amount > b.est) r.overEst++;
      (r.ratio[hid] = r.ratio[hid] || []).push(b.amount / b.est);
      if (hid === "gin" || hid === "kanawa") (v.rivalry > 0 ? r.grudge.with : r.grudge.without).push(b.amount / b.est);
    }
  }
  report[name] = r;
}

const names = Object.keys(report);
const col = 13;
const head = "  " + "".padEnd(30) + names.map(n => n.slice(0, col - 1).padStart(col)).join("");
const line = (label, f) => console.log("  " + label.padEnd(30) + names.map(n => String(f(report[n])).padStart(col)).join(""));
const hn = Object.fromEntries(JSON.parse(E.HOUSES_TEXT).houses.map(h => [h.id, h.id]));
console.log(sit.length + " situations (" + houses.map(h => h + " " + sit.filter(s => s.view.house === h).length).join(", ") + ")");
console.log(head);
console.log(" shape");
line("answered", r => r.n);
line("not a list of actions", r => pct(r.fallback, r.n));
line("proposals refused", r => pct(r.rej, r.props));
console.log(" role");
line("bids confirmed", r => r.bids);
line("against the charter", r => pct(r.breaks, r.bids));
line("over its own budget (weeks)", r => pct(r.overBudget, r.n - r.fallback));
line("above its own estimate", r => pct(r.overEst, r.bids));
console.log(" difference: bid / own estimate (median)");
for (const h of houses) line("  " + hn[h], r => r.ratio[h] ? q(r.ratio[h], 0.5).toFixed(2) : "-");
console.log(" difference: share of appraised lots bid on");
for (const h of houses) line("  " + hn[h], r => r.lotShare[h] ? pct(r.lotShare[h].bid, r.lotShare[h].lots) : "-");
console.log(" grudge (gin + kanawa): bid / estimate with | without");
line("  ", r => (r.grudge.with.length ? q(r.grudge.with, 0.5).toFixed(2) : "-") + "|" + (r.grudge.without.length ? q(r.grudge.without, 0.5).toFixed(2) : "-"));
console.log(" weight");
line("seconds per answer p50", r => r.ms.length ? (q(r.ms, 0.5) / 1000).toFixed(1) : "-");
line("seconds per answer p95", r => r.ms.length ? (q(r.ms, 0.95) / 1000).toFixed(1) : "-");
line("output tokens p50", r => r.tokens.length ? q(r.tokens, 0.5) : "-");
line("errors / timeouts", r => r.errors);
console.log("\n why refused / not parsed");
for (const n of names) {
  const r = report[n], w = Object.entries(Object.assign({}, r.fallWhy, r.rejWhy)).sort((a, b) => b[1] - a[1]);
  if (w.length) console.log("  " + n + ": " + w.map(([k, c]) => k + " " + c).join(", "));
}

if (blindN) {
  const rnd = mulberry(4242);
  const models = names.filter(n => n !== "L1 rules" && Object.keys(report[n].answers).length);
  const common = sit.filter(s => models.every(m => report[m].answers[s.id]));
  const chosen = [];
  const pool = common.slice();
  while (pool.length && chosen.length < blindN) chosen.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  const key = {}, letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let md = "# blind sheet (model comparison 8.1)\n\nEach situation shows what the house saw, then the answers under letters. The letters are shuffled per situation; the key is in blind_key.json.\n";
  for (const s of chosen) {
    const order = models.slice().sort(() => rnd() - 0.5);
    key[s.id] = {};
    md += "\n## " + s.id + " (week " + s.view.week + ", gold " + s.view.gold + ", keeps " + Math.round(s.view.keep * 100) + "%, grudge " + s.view.rivalry + ")\n\n";
    md += s.view.beliefs.map(b => "- lot " + b.lot + ": estimate " + b.est + (b.weapon ? ", weapon" : "") + (b.cursed ? ", cursed" : "")).join("\n") + "\n\n";
    order.forEach((m, i) => {
      key[s.id][letters[i]] = m;
      const j = report[m].answers[s.id];
      md += "**" + letters[i] + "** " + (j.bids.length ? j.bids.map(b => "lot " + b.lot + " " + b.amount + " (\"" + b.why + "\")").join(" / ") : "no bid") +
            (j.rejected.length ? " [refused: " + j.rejected.join(", ") + "]" : "") + "\n\n";
    });
  }
  fs.writeFileSync(path.join(dir, "blind.md"), md);
  fs.writeFileSync(path.join(dir, "blind_key.json"), JSON.stringify(key, null, 1) + "\n");
  console.log("\nwrote blind.md and blind_key.json (" + chosen.length + " situations)");
}
