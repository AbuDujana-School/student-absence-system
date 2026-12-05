import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync("reserve-workflow.js", "utf8");
const match = source.match(/function reserveHtmlEscape\(value\) \{[\s\S]*?\n  \}/);
assert.ok(match, "Reserve workflow must define its own HTML escaping function");

// Execute only the isolated pure helper, not the browser workflow module.
const escapeHtml = vm.runInNewContext(`${match[0]}; reserveHtmlEscape`);
assert.equal(
  escapeHtml("<img src=x onerror=\"alert(1)\">&'"),
  "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;",
  "All HTML-sensitive characters must be encoded before reserve data reaches innerHTML",
);
assert.equal(escapeHtml(null), "", "Null values must render as an empty string");
assert.equal(escapeHtml(42), "42", "Numeric labels must remain readable");
assert.equal(
  source.includes('typeof timetableEsc === "function" ? timetableEsc(value) : String(value ?? "")'),
  false,
  "Reserve HTML escaping must never fall back to raw unescaped input",
);

console.log("Reserve workflow HTML escaping checks passed.");
