import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");

function contrastStyles() {
  const match = html.match(/<style id="morning-assembly-calm-theme-contrast-fix-20261208">([\\s\\S]*?)<\\/style>/);
  assert.ok(match, "the scoped calm-theme contrast layer must exist");
  return match[1];
}

test("morning theme keeps the top school identity and status readable", () => {
  const css = contrastStyles();
  assert.match(css, /#morningAssemblyLatenessView:not\\(\\.ma-dusk\\) \\.ma-hero[\\s\\S]*?background:linear-gradient/);
  assert.match(css, /#morningAssemblyLatenessView \\.ma-hero h2[\\s\\S]*?color:#fff!important/);
  assert.match(css, /#morningAssemblyLatenessView \\.ma-hero \\.ma-header-chip[\\s\\S]*?background:rgba/);
  assert.match(css, /#morningAssemblyLatenessView \\.ma-hero \\.ma-back[\\s\\S]*?color:#fff!important/);
});

test("morning search uses a white field with legible dark text and placeholder", () => {
  const css = contrastStyles();
  assert.match(css, /#morningAssemblyLatenessView #morningAssemblySearch\\{[\\s\\S]*?background:#fff!important;[\\s\\S]*?color:#24384c!important/);
  assert.match(css, /#morningAssemblyLatenessView #morningAssemblySearch::placeholder[\\s\\S]*?color:#647789!important/);
});

test("dusk search and student names use white text on dark glass surfaces", () => {
  const css = contrastStyles();
  assert.match(css, /#morningAssemblyLatenessView\\.ma-dusk #morningAssemblySearch\\{[\\s\\S]*?background:linear-gradient\\([\\s\\S]*?color:#fff!important/);
  assert.match(css, /#morningAssemblyLatenessView\\.ma-dusk #morningAssemblySearch::placeholder[\\s\\S]*?color:#d5e0ee!important/);
  assert.match(css, /#morningAssemblyLatenessView\\.ma-dusk #morningAssemblyStudentsList button[\\s\\S]*?color:#fff!important/);
  assert.match(css, /#morningAssemblyLatenessView\\.ma-dusk #morningAssemblySearchResults button[\\s\\S]*?color:#fff!important/);
});

test("contrast fixes remain scoped to the morning assembly and rotate the PWA cache", () => {
  const css = contrastStyles();
  assert.ok(!/(^|\\n)\\s*(body|html|input|button)\\s*\\{/m.test(css), "no global form or page styles may be introduced");
  assert.match(html, /<meta name="app-build" content="2026-12-08-morning-assembly-theme-contrast-1">/);
  assert.match(html, /workerContainer\\.register\\("\.\\/sw\\.js\\?v=20261208-morning-assembly-theme-contrast-1"/);
  assert.match(sw, /const CACHE_NAME = 'abudujana-app-v97';/);
  assert.match(sw, /const RUNTIME_CACHE = 'abudujana-static-v91';/);
});
