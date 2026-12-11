#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('exam-command.html', 'utf8');
const css = fs.readFileSync('exam-command.css', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

const stylesheetHref = './exam-command.css?v=20261212-external-styles-1';
assert.equal((html.match(/<link[^>]+exam-command\.css[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one external stylesheet');
assert.ok(html.includes('href="' + stylesheetHref + '"'),
  'Exam Control must use the versioned same-origin stylesheet URL');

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
assert.match(sw, /const examControlAssetPrecache = \(async \(\) => \{[\s\S]*?caches\.open\(RUNTIME_CACHE\)[\s\S]*?cache\.addAll\(EXAM_CONTROL_ASSETS\)/,
  'Exam Control CSS must be stored in the runtime cache used by the offline fallback');

console.log('Exam Control external asset and offline stylesheet tests passed.');
