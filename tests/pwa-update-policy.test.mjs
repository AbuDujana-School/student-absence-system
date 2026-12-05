import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const serviceWorker = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const appHtml = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("security release changes the app-shell cache so installed clients activate the new shell", () => {
  assert.match(serviceWorker, /const CACHE_NAME = 'abudujana-app-v91';/);
  assert.match(serviceWorker, /const RUNTIME_CACHE = 'abudujana-static-v84';/);
  assert.match(serviceWorker, /cache\.addAll\(APP_SHELL\)/);
  assert.match(serviceWorker, /await self\.skipWaiting\(\)/);
  assert.match(serviceWorker, /await self\.clients\.claim\(\)/);
});

test("a failed required app-shell precache prevents activation and preserves the previous worker", () => {
  const installStart = serviceWorker.indexOf("self.addEventListener('install'");
  const installEnd = serviceWorker.indexOf("self.addEventListener('activate'", installStart);
  const installHandler = serviceWorker.slice(installStart, installEnd);
  assert.match(installHandler, /await Promise\.race\(\[\s*appShellPrecache,/);
  assert.match(installHandler, /reject\(new Error\('Required app shell precache timed out'\)\)/);
  assert.doesNotMatch(installHandler, /appShellPrecache\.catch/);
  assert.ok(
    installHandler.indexOf("await Promise.race([") < installHandler.indexOf("await self.skipWaiting()"),
    "skipWaiting must happen only after the required shell cache completes"
  );
  assert.match(installHandler, /const startupAssetPrecache =\\s*\\(async \\(\\) =>[\\s\\S]*?\\}\\)\\(\\)\\.catch/);
});

test("activation removes only retired school app-shell caches and keeps the current static runtime cache", () => {
  assert.match(serviceWorker, /key\.startsWith\('abudujana-app-'\) \|\| key\.startsWith\('abudujana-static-'\)/);
  assert.match(serviceWorker, /!\[CACHE_NAME, RUNTIME_CACHE\]\.includes\(key\)/);
  assert.match(serviceWorker, /const isSchoolAppCache = key =>/);
});

test("the app bypasses HTTP cache for service-worker update checks", () => {
  assert.match(appHtml, /register\("\.\/sw\.js\?v=[^"]+", \{ updateViaCache: "none" \}\)/);
  assert.match(appHtml, /registration\.update\(\)/);
});

test("signed-in clients are prompted instead of being force-reloaded during school work", () => {
  const controllerHandlerStart = appHtml.indexOf('navigator.serviceWorker.addEventListener("controllerchange"');
  const controllerHandlerEnd = appHtml.indexOf("\n  // Register immediately", controllerHandlerStart);
  assert.ok(controllerHandlerStart >= 0 && controllerHandlerEnd > controllerHandlerStart);
  const handler = appHtml.slice(controllerHandlerStart, controllerHandlerEnd);
  assert.match(handler, /if \(loginIsVisible\)[\s\S]*window\.location\.reload\(\)/);
  assert.match(handler, /showPwaUpdateNotice\(\)/);
});
