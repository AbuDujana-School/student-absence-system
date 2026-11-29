import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

function exactlyOne(text, label) {
  assert.equal(html.split(text).length - 1, 1, label + " must appear exactly once");
}

test("the PIN keypad has an early, dependency-free interaction bridge before blocking libraries", () => {
  const loginMarkup = html.indexOf('<div id="loginView"');
  const early = html.indexOf("Critical PIN interaction bootstrap");
  const tailwind = html.indexOf('<script defer src="https://cdn.tailwindcss.com">');
  const supabase = html.indexOf('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2">');
  assert.ok(loginMarkup >= 0 && early > loginMarkup && tailwind > early && supabase > tailwind);
  const bootstrap = html.slice(early, tailwind);
  assert.match(bootstrap, /__schoolLoginEarlyPin/);
  assert.match(bootstrap, /pad\.addEventListener\("click"/);
  assert.match(bootstrap, /__schoolLoginEarlySubmitRequested/);
  assert.match(bootstrap, /themeButton\.addEventListener/);
  assert.doesNotMatch(bootstrap, /supabase|app_login|fetch\(/i);
});

test("the production PIN state hydrates the early digits without changing the authentication handler", () => {
  assert.ok(html.includes('let schoolLoginPinCode=typeof window!=="undefined"?String(window.__schoolLoginEarlyPin||""):"";'));
  assert.ok(html.includes("window.__schoolLoginPinApi={append:appendSchoolLoginDigit,remove:deleteSchoolLoginDigit,submit:handleUserLogin};"));
  assert.ok(html.includes("if(window.__schoolLoginEarlySubmitRequested){window.__schoolLoginEarlySubmitRequested=false;window.setTimeout(()=>form.requestSubmit(),0);}"));
  assert.ok(html.includes("form.onsubmit = function (event)"));
  assert.ok(html.includes("return api.submit(event);"));
  exactlyOne("async function handleUserLogin(e)", "the existing PIN authentication handler");
  assert.ok(html.includes("const SCHOOL_LOGIN_PIN_MIN_LENGTH=4;"));
  assert.ok(html.includes("const SCHOOL_LOGIN_PIN_MAX_LENGTH=20;"));
  assert.ok(html.includes("action: \"app_login\", pin"));
});

test("optional libraries are deferred while authentication-critical libraries retain their original order", () => {
  for (const tag of [
    '<script defer src="https://cdn.tailwindcss.com"></script>',
    '<script defer src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"></script>',
    '<script defer src="./timetable-pdf-import.js"></script>',
    '<script defer src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>',
    '<script defer src="./reserve-workflow.js?v=20261125-reserve-saved-review-edit-1"></script>',
    '<script defer src="./teacher-attendance-compliance-data.js?v=20261129-server-attendance-1"></script>',
    '<script defer src="./teacher-attendance-compliance.js?v=20261129-independent-admin-1"></script>',
    '<script defer src="./admin-report-center-adapters.js?v=20261129-independent-2"></script>',
    '<script defer src="./admin-comprehensive-absence-report-data.js?v=20261129-range-reader-1"></script>'
  ]) assert.ok(html.includes(tag), "missing deferred script: " + tag);
  assert.ok(html.includes('<script defer src="https://cdn.tailwindcss.com"></script>'));
  assert.ok(html.includes("window.tailwind = window.tailwind || {}; window.tailwind.config = { darkMode: 'class' };"));
  assert.ok(html.includes('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>'));
  assert.ok(html.indexOf('<script defer src="https://cdn.tailwindcss.com"></script>') < html.indexOf('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>'));
});

test("iOS-only glass optimization is scoped to WebKit touch browsers and Android animation cadence is unchanged", () => {
  const start = html.indexOf("/* iOS Safari/WebView only: preserve the glass identity");
  const end = html.indexOf("@media (prefers-reduced-motion: reduce)", start);
  assert.ok(start >= 0 && end > start);
  const ios = html.slice(start, end);
  assert.match(ios, /@supports \(-webkit-touch-callout: none\)/);
  assert.match(ios, /backdrop-filter: blur\(11px\)/);
  assert.match(ios, /animation: none/);
  assert.match(ios, /-webkit-fill-available/);
  assert.ok(html.includes("const frameInterval=isIOS?50:0;"));
  assert.match(html, /if\(document\.hidden\|\|document\.getElementById\("loginView"\)\?\.classList\.contains\("hidden"\)\)return/);
});

test("CDN connection hints are present without changing school or authentication endpoints", () => {
  assert.ok(html.includes('<link rel="preconnect" href="https://cdn.tailwindcss.com" crossorigin>'));
  assert.ok(html.includes('<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>'));
  assert.ok(html.includes("https://ylsocrvwqibptuwfzbke.supabase.co"));
  assert.ok(html.includes("https://wawplttrpiinoukpjqqx.supabase.co"));
});
