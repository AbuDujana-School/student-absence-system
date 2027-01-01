#!/usr/bin/env node
// Isolated Chromium request-budget measurement; never calls Supabase.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const vm = require('node:vm');
const { chromium } = require('@playwright/test');
const backend = fs.readFileSync('supabase/functions/exam-control/index.ts', 'utf8');
const start = backend.indexOf('const corsHeaders = {');
const end = backend.indexOf('function reply(', start);
assert.ok(start >= 0 && end > start);
const { corsHeaders, corsPreflightHeaders } = vm.runInNewContext(
  backend.slice(start, end) + '\n({ corsHeaders, corsPreflightHeaders })'
);
const counts = { baseline: { OPTIONS: 0, POST: 0 }, candidate: { OPTIONS: 0, POST: 0 } };
let syntheticCorsHeaders;
let syntheticPreflightHeaders;
const api = http.createServer((req, res) => {
  const mode = req.url.slice(1);
  if (!Object.hasOwn(counts, mode) || !['OPTIONS', 'POST'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  const count = ++counts[mode][req.method];
  req.resume();
  if (req.method === 'OPTIONS') {
    res.writeHead(204, mode === 'candidate' ? syntheticPreflightHeaders : syntheticCorsHeaders).end();
  } else {
    res.writeHead(200, syntheticCorsHeaders).end(JSON.stringify({ count }));
  }
});
const site = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Synthetic CORS measurement</title>');
});
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
(async () => {
  let browser;
  try {
    await listen(api);
    await listen(site);
    // The measured page is a synthetic localhost origin. Override only the
    // allowed origin in these in-memory test responses; production source is
    // separately asserted to allow only the official school origin.
    const syntheticOrigin = 'http://127.0.0.1:' + site.address().port;
    syntheticCorsHeaders = { ...corsHeaders, 'Access-Control-Allow-Origin': syntheticOrigin };
    syntheticPreflightHeaders = { ...corsPreflightHeaders, 'Access-Control-Allow-Origin': syntheticOrigin };
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + site.address().port);
    const results = await page.evaluate(async apiUrl => {
      const results = { baseline: [], candidate: [] };
      for (let i = 0; i < 3; i++) {
        for (const mode of ['baseline', 'candidate']) {
          const response = await fetch(apiUrl + '/' + mode, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic' },
            body: '{}'
          });
          if (!response.ok) throw new Error('Synthetic request failed');
          results[mode].push((await response.json()).count);
        }
        // Exceed Fetch's default five-second preflight cache age.
        if (i < 2) await new Promise(resolve => setTimeout(resolve, 6200));
      }
      return results;
    }, 'http://127.0.0.1:' + api.address().port);
    console.log('Synthetic Chromium CORS request budget:', JSON.stringify(counts));
    assert.deepEqual(counts.baseline, { OPTIONS: 3, POST: 3 });
    assert.deepEqual(counts.candidate, { OPTIONS: 1, POST: 3 });
    assert.deepEqual(results, { baseline: [1, 2, 3], candidate: [1, 2, 3] });
  } finally {
    if (browser) await browser.close();
    api.close();
    site.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
