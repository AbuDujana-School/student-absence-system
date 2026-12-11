#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('exam-command.html', 'utf8');
const css = fs.readFileSync('exam-command.css', 'utf8');
const core = fs.readFileSync('exam-command-core.js', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

const stylesheetHref = './exam-command.css?v=20261212-external-styles-1';
const coreScriptHref = './exam-command-core.js?v=20261212-core-1';
assert.equal((html.match(/<link[^>]+exam-command\.css[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one external stylesheet');
assert.ok(html.includes('href="' + stylesheetHref + '"'),
  'Exam Control must use the versioned same-origin stylesheet URL');
assert.equal((html.match(/<script[^>]+exam-command-core\.js[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one standalone core script');
assert.ok(html.includes('src="' + coreScriptHref + '"'),
  'Exam Control must load the versioned same-origin core script');
assert.ok(html.indexOf(coreScriptHref) < html.lastIndexOf('<script>'),
  'Core utility/config declarations must execute before the main inline application');

for (const declaration of ['EXAM_COMMITTEES_VIEWER_MODE', 'SecurityUtils', 'ExamConfig']) {
  assert.ok(core.includes('const ' + declaration),
    'External core script must retain ' + declaration);
}
for (const declaration of ['EXAM_COMMITTEES_VIEWER_MODE', 'SecurityUtils', 'ExamConfig']) {
  assert.doesNotMatch(html, new RegExp('const\\s+' + declaration + '\\b'),
    'Main HTML must not duplicate the extracted ' + declaration + ' declaration');
}
assert.match(core, /function getClassLabel\(/,
  'Core configuration must retain class-label mapping');
assert.match(core, /function replaceSchedule\(/,
  'Core configuration must retain canonical schedule replacement');

const inlineStyles = [...html.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)];
assert.equal(inlineStyles.length, 1,
  'Only the dynamic print stylesheet may remain inline');
assert.match(inlineStyles[0][1], /id=["']print-page-style["']/,
  'The dynamic print stylesheet ID must remain available');
assert.match(html, /getElementById\(['"]print-page-style['"]\)/,
  'Print orientation and margin logic must retain the dynamic print stylesheet reference');
assert.match(html, /pageStyle\.textContent\s*=/,
  'Print orientation and margin changes must continue to update the dynamic print stylesheet');

for (const selector of [
  '.exam-command-header',
  '.exam-viewer-card[data-grade-tone="grade9"]',
  '#allocation-policy-overview',
  'body.theme-light #exam-viewer-root',
  '#tab-teachers #teacher-group-overview'
]) {
  assert.ok(css.includes(selector), 'Extracted stylesheet is missing ' + selector);
}
assert.ok(css.length > 100000, 'The extracted CSS payload is unexpectedly small');
assert.doesNotMatch(css, /<\/style/i, 'Extracted CSS must not contain an HTML closing style tag');

assert.match(sw, /const CACHE_NAME = ['"]abudujana-app-v109['"]/,
  'Service Worker shell cache must be versioned for the extracted stylesheet release');
const assetsMatch = sw.match(/const EXAM_CONTROL_ASSETS = \[([\s\S]*?)\];/);
assert.ok(assetsMatch, 'Service Worker must declare dedicated Exam Control precache assets');
assert.ok(assetsMatch[1].includes(stylesheetHref),
  'Service Worker must precache the exact versioned stylesheet URL');
assert.ok(assetsMatch[1].includes(coreScriptHref),
  'Service Worker must precache the exact versioned core script URL');
assert.match(sw, /const examControlAssetPrecache = \(async \(\) => \{[\s\S]*?caches\.open\(RUNTIME_CACHE\)[\s\S]*?cache\.addAll\(EXAM_CONTROL_ASSETS\)/,
  'Exam Control CSS must be stored in the runtime cache used by the offline fallback');

console.log('Exam Control external asset and offline stylesheet tests passed.');
