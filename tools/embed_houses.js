// Embeds design/entities/houses.json (the six trading houses) into prototype/ledger.html
// as <script type="application/json" id="houses-data">. The design notes (note, why)
// stay out of the page.
//   node tools/embed_houses.js           write (creates the tag before the engine block if missing)
//   node tools/embed_houses.js --check   exit 1 if the page is out of date
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const src = JSON.parse(fs.readFileSync(path.join(root, "design", "entities", "houses.json"), "utf8"));
const page = path.join(root, "prototype", "ledger.html");

const strip = o => JSON.parse(JSON.stringify(o, (k, v) => (k === "note" || k === "why") ? undefined : v));
const data = strip({ schema: src.schema, houses: src.houses });
const json = JSON.stringify(data).split("</").join("<" + String.fromCharCode(92) + "/");

const open = '<script type="application/json" id="houses-data">';
const close = "</script>";
const html = fs.readFileSync(page, "utf8");
let out;
const a = html.indexOf(open);
if (a >= 0) {
  const b = html.indexOf(close, a + open.length);
  out = html.slice(0, a + open.length) + json + html.slice(b);
} else {
  const e = html.indexOf('<script id="engine">');
  if (e < 0) { console.error("engine block not found in ledger.html"); process.exit(1); }
  out = html.slice(0, e) + open + json + close + "\n" + html.slice(e);
}

if (process.argv.includes("--check")) {
  if (out !== html) { console.error("ledger.html: houses-data is out of date (run node tools/embed_houses.js)"); process.exit(1); }
  console.log("ledger.html: houses-data is up to date");
} else {
  fs.writeFileSync(page, out);
  console.log("embedded " + data.houses.length + " houses (" + json.length + " chars)");
}
