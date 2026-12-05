// Asks a language model, through an Ollama server, to decide every situation of
// runs/model-compare/situations.json as the house would (design/persona-scales.md 8.1).
//   OLLAMA_HOST=http://host:11434 node tools/model_run.js <model> [--think=off|on|low] [--limit=N] [--every=K] [--prompt=sp|nosp]
// --prompt=nosp leaves out how the price is paid (second bid + 5); the default says it.
// --every=K asks only every K-th situation (a spread subset for slow settings).
// Writes runs/model-compare/<model>[_think].jsonl, one line per situation, and resumes:
// a situation already in the file is skipped. Nothing is checked here; tools/model_score.js
// runs the engine's validator over the answers.
// The role prompt is design/measure/house_prompt.md (prose stays out of the source).
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const args = process.argv.slice(2);
const model = args.find(a => !a.startsWith("--"));
if (!model) { console.error("usage: node tools/model_run.js <model> [--think=off|on|low] [--limit=N]"); process.exit(2); }
const opt = k => { const a = args.find(x => x.startsWith("--" + k + "=")); return a ? a.split("=")[1] : null; };
const think = opt("think") || "off";
const limit = +(opt("limit") || 0);
const every = +(opt("every") || 1);
const variant = opt("prompt") || "sp";
if (!/^(sp|nosp)$/.test(variant)) { console.error("--prompt must be sp or nosp"); process.exit(2); }
const host = (process.env.OLLAMA_HOST || "http://localhost:11434").replace(/\/$/, "");
const TIMEOUT_MS = 180000;

const sit = JSON.parse(fs.readFileSync(path.join(root, "runs/model-compare/situations.json"), "utf8")).situations;
const houses = JSON.parse(fs.readFileSync(path.join(root, "design/entities/houses.json"), "utf8")).houses;
const tpl = fs.readFileSync(path.join(root, "design/measure/house_prompt.md"), "utf8");
const body = tpl.split(/^---$/m)[1].split(/^=== parts$/m)[0].trim();
const parts = {};
for (const line of tpl.split(/^=== parts$/m)[1].split("\n")) { const m = line.match(/^(\w+): ?(.*)$/); if (m) parts[m[1]] = m[2]; }
const fill = (s, o) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in o ? String(o[k]) : "{{" + k + "}}"));

function prompt(s) {
  const v = s.view, h = houses.find(x => x.id === v.house), p = h.persons.find(x => x.id === v.person);
  const beliefs = v.beliefs.map(b => fill(parts.belief, { id: b.id, lot: b.lot, est: b.est, conf: b.conf,
    flags: (b.weapon ? parts.weapon : "") + (b.cursed ? parts.cursed : "") })).join("\n");
  return fill(body, {
    house_name: h.name, person_name: p.name, house_d: h.d, charter: h.charter.text,
    commitments: (p.commitments || []).map(c => fill(parts.commitment, c)).join("\n"),
    tensions: (p.tensions || []).map(t => fill(parts.tension, t)).join("\n") + ((p.tensions || []).length ? "\n" : ""),
    competence: p.values.competence, greed: p.values.greed, spite: p.values.spite,
    week: v.week, gold: v.gold, keep_pct: Math.round(v.keep * 100), budget: Math.floor(v.gold * (1 - v.keep)),
    rivalry_line: v.rivalry > 0 ? fill(parts.rivalry, { rivalry: v.rivalry }) : parts.no_rivalry,
    beliefs, wv: v.world_version, price_rule: parts["price_rule_" + variant],
  });
}

async function ask(text) {
  const req = { model, stream: false, format: "json", messages: [{ role: "user", content: text }],
                options: { temperature: 0.3, seed: 1, num_ctx: 4096, num_predict: think === "off" ? 800 : 4000 } };
  if (think === "off") req.think = false; else if (think === "on") req.think = true; else req.think = think;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    let r = await fetch(host + "/api/chat", { method: "POST", body: JSON.stringify(req), signal: ctl.signal });
    let j = await r.json();
    if (j.error && /think/i.test(j.error)) {   // a model without a thinking switch
      delete req.think;
      r = await fetch(host + "/api/chat", { method: "POST", body: JSON.stringify(req), signal: ctl.signal });
      j = await r.json();
    }
    return j;
  } finally { clearTimeout(t); }
}

(async () => {
  const out = path.join(root, "runs/model-compare", model.replace(/[^\w.-]+/g, "_") + (think === "off" ? "" : "_think-" + think) + (variant === "sp" ? "" : "_" + variant) + ".jsonl");
  const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l).id) : []);
  const todo = sit.filter((s, i) => i % every === 0 && !done.has(s.id)).slice(0, limit || undefined);
  console.error(model + " think=" + think + ": " + todo.length + " to ask (" + done.size + " already in " + path.basename(out) + ")");
  for (const s of todo) {
    const t0 = Date.now(); let rec;
    try {
      const j = await ask(prompt(s));
      if (j.error) throw new Error(j.error);
      rec = { id: s.id, model, think, prompt: variant, ms: Date.now() - t0, load_ms: Math.round((j.load_duration || 0) / 1e6),
              out_tokens: j.eval_count, in_tokens: j.prompt_eval_count, raw: j.message && j.message.content,
              thinking_chars: j.message && j.message.thinking ? j.message.thinking.length : 0 };
    } catch (e) {
      rec = { id: s.id, model, think, prompt: variant, ms: Date.now() - t0, error: e.name === "AbortError" ? "timeout" : String(e.message || e) };
    }
    fs.appendFileSync(out, JSON.stringify(rec) + "\n");
    process.stderr.write(s.id + " " + rec.ms + "ms" + (rec.error ? " ERROR " + rec.error : "") + "\n");
  }
})();
