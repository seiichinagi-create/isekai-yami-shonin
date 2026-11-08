// Embeds the playable part of design/devils/devils.json into prototype/ledger.html
// (between the <script type="application/json" id="devils-data"> tags).
// Hidden lore stays out of the page: the text of the rules (facts[].text), the tales
// and the match/temper notes are NOT embedded. Only what the screen may show.
//   node tools/embed_devils.js           write
//   node tools/embed_devils.js --check   exit 1 if the page is out of date
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const src = JSON.parse(fs.readFileSync(path.join(root, "design", "devils", "devils.json"), "utf8"));
const page = path.join(root, "prototype", "ledger.html");

const data = {
  devils: src.devils.map(d => ({ no: d.no, name: d.name, en: d.en, rank: d.rank, legions: d.legions,
    office: d.office, vice: d.vice, chapter: d.chapter, trigger: d.trigger, event: d.event, sign: d.sign, fact: d.fact, leak: d.leak })),
  facts: src.facts.map(f => ({ id: f.id, layer: f.layer, need: f.need, pre: f.pre })),
  vice_timing: src.params.vice_timing,
  tier_rules: Object.fromEntries(Object.entries(src.params.tier_rules).map(([k, v]) => [k, { layer: v.layer, facts: v.facts }]))
};
// keep "</" out of the inline script
const json = JSON.stringify(data).split("</").join("<" + String.fromCharCode(92) + "/");

const open = '<script type="application/json" id="devils-data">';
const close = "</script>";
const html = fs.readFileSync(page, "utf8");
const a = html.indexOf(open);
if (a < 0) { console.error("marker not found in ledger.html"); process.exit(1); }
const b = html.indexOf(close, a + open.length);
const out = html.slice(0, a + open.length) + json + html.slice(b);

if (process.argv.includes("--check")) {
  if (out !== html) { console.error("ledger.html: devils-data is out of date (run node tools/embed_devils.js)"); process.exit(1); }
  console.log("ledger.html: devils-data is up to date");
} else {
  fs.writeFileSync(page, out);
  console.log("embedded " + data.devils.length + " devils, " + data.facts.length + " facts (" + json.length + " chars)");
}
