import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");

function contrastStyles() {
  const start = html.indexOf('<style id="morning-assembly-calm-theme-contrast-fix-20261208">');
  const end = html.indexOf("</style>", start);
  assert.ok(start >= 0 && end > start, "the scoped calm-theme contrast layer must exist");
  return html.slice(start, end);
}

test("morning theme keeps the top school identity and status readable", () => {
  const css = contrastStyles();
  assert.ok(css.includes("#morningAssemblyLatenessView:not(.ma-dusk) .ma-hero"));
  assert.ok(css.includes("background:linear-gradient(118deg,#24384c"));
  assert.ok(css.includes("#morningAssemblyLatenessView .ma-hero h2"));
  assert.ok(css.includes("#morningAssemblyLatenessView .ma-hero p"));
  assert.ok(css.includes("#morningAssemblyLatenessView .ma-hero .ma-header-chip"));
  assert.ok(css.includes("#morningAssemblyLatenessView .ma-hero .ma-back"));
});

test("morning search uses a white field with legible dark text and placeholder", () => {
  const css = contrastStyles();
  const lightSearch = css.slice(css.indexOf("#morningAssemblyLatenessView #morningAssemblySearch{"));
  assert.ok(lightSearch.includes("background:#fff!important;"));
  assert.ok(lightSearch.includes("color:#24384c!important;"));
  assert.ok(css.includes("#morningAssemblyLatenessView #morningAssemblySearch::placeholder"));
  assert.ok(css.includes("color:#647789!important;"));
});

test("dusk search and student names use white text on dark glass surfaces", () => {
  const css = contrastStyles();
  assert.ok(css.includes("#morningAssemblyLatenessView.ma-dusk #morningAssemblySearch{"));
  assert.ok(css.includes("background:linear-gradient(135deg,#1d2e43 0%,#263e55 100%)!important;"));
  assert.ok(css.includes("#morningAssemblyLatenessView.ma-dusk #morningAssemblySearch::placeholder"));
  assert.ok(css.includes("#morningAssemblyLatenessView.ma-dusk #morningAssemblyStudentsList button"));
  assert.ok(css.includes("#morningAssemblyLatenessView.ma-dusk #morningAssemblySearchResults button"));
  assert.ok(css.includes("-webkit-text-fill-color:#fff!important;"));
});

test("contrast fixes remain scoped to the morning assembly and rotate the PWA cache", () => {
  const css = contrastStyles();
  assert.ok(!css.includes("\nbody{") && !css.includes("\ninput{") && !css.includes("\nbutton{"),
    "no global form or page styles may be introduced");
  assert.ok(html.includes('<meta name="app-build" content="2026-12-08-morning-assembly-theme-contrast-1">'));
  assert.ok(html.includes('./sw.js?v=20261208-morning-assembly-theme-contrast-1'));
  assert.ok(sw.includes("const CACHE_NAME = 'abudujana-app-v97';"));
  assert.ok(sw.includes("const RUNTIME_CACHE = 'abudujana-static-v91';"));
});
