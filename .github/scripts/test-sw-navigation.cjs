const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const origin = 'https://abudujana-school.github.io';
const scope = origin + '/student-absence-system/';
const cacheName = 'abudujana-app-v102';
const entries = new Map();
const registered = {};
const networkRequests = [];
const failingPaths = new Set();

function toUrl(input) {
  return new URL(typeof input === 'string' ? input : input.url, scope).href;
}

function storageKey(name, input) {
  return name + '|' + toUrl(input);
}

const caches = {
  async open(name) {
    return {
      async match(input) {
        const response = entries.get(storageKey(name, input));
        return response ? response.clone() : undefined;
      },
      async put(input, response) {
        entries.set(storageKey(name, input), response.clone());
      },
      async addAll() {}
    };
  },
  async match(input) {
    const suffix = '|' + toUrl(input);
    for (const [key, response] of entries) {
      if (key.endsWith(suffix)) return response.clone();
    }
    return undefined;
  },
  async keys() { return []; },
  async delete() { return true; }
};

const self = {
  location: { origin },
  registration: { scope },
  addEventListener(name, callback) { registered[name] = callback; },
  async skipWaiting() {},
  clients: { async claim() {}, async matchAll() { return []; } }
};

async function mockFetch(request) {
  const url = new URL(request.url);
  networkRequests.push(url.href);
  if (failingPaths.has(url.pathname)) throw new Error('Simulated offline network');
  return new Response('network:' + url.pathname, { status: 200 });
}

const source = fs.readFileSync('sw.js', 'utf8');
vm.runInNewContext(source, {
  self,
  caches,
  fetch: mockFetch,
  Request,
  Response,
  URL,
  AbortController,
  Promise,
  setTimeout,
  clearTimeout,
  console
}, { filename: 'sw.js' });

assert.equal(typeof registered.fetch, 'function', 'Service Worker fetch handler must be registered');

async function navigate(path) {
  const request = new Request(new URL(path, scope).href, { method: 'GET' });
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  let responsePromise;
  const background = [];
  registered.fetch({
    request,
    respondWith(promise) { responsePromise = promise; },
    waitUntil(promise) { background.push(promise); }
  });
  assert.ok(responsePromise, 'Navigation request must be intercepted');
  const response = await responsePromise;
  const result = { status: response.status, body: await response.text() };
  await Promise.all(background);
  return result;
}

(async () => {
  const homeUrl = scope + 'index.html';
  const examUrl = scope + 'exam-command.html';
  entries.set(storageKey(cacheName, homeUrl), new Response('cached-home'));
  entries.set(storageKey(cacheName, examUrl), new Response('cached-exam'));

  const exam = await navigate('exam-command.html');
  assert.equal(exam.status, 200);
  assert.equal(exam.body, 'cached-exam', 'Exam navigation must return the exam page, not index.html');
  assert.equal((await caches.open(cacheName)).match(examUrl).then(async r => r.text()).then(x => x),
    Promise.resolve('network:/student-absence-system/exam-command.html'),
    'Exam page should revalidate into its own cache entry');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
