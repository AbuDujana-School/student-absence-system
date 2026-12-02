import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const workerSource = await readFile(new URL("../sw.js", import.meta.url), "utf8");

function createWorkerHarness(clients = []) {
  const handlers = new Map();
  const shown = [];
  const opened = [];
  let claimed = false;

  const self = {
    location: { origin: "https://school.example" },
    registration: {
      scope: "https://school.example/",
      showNotification: async (title, options) => {
        shown.push({ title, options });
      },
    },
    clients: {
      matchAll: async () => clients,
      openWindow: async (url) => {
        opened.push(url);
        return {};
      },
      claim: async () => { claimed = true; },
    },
    addEventListener: (name, handler) => handlers.set(name, handler),
    skipWaiting: async () => {},
  };

  vm.runInNewContext(workerSource, {
    self,
    URL,
    Date,
    Number,
    String,
    Promise,
    AbortController,
    Response,
    console,
    setTimeout,
    clearTimeout,
    fetch,
    caches: {
      open: async () => ({ addAll: async () => {}, match: async () => null, put: async () => {} }),
      keys: async () => [],
      delete: async () => true,
      match: async () => null,
    },
  });

  return { handlers, shown, opened, isClaimed: () => claimed };
}

function runWaitUntil(handler, event) {
  let pending;
  handler({ ...event, waitUntil: (promise) => { pending = promise; } });
  assert.ok(pending, "service worker event did not register waitUntil()");
  return pending;
}

test("push event displays the lesson notification through the operating system", async () => {
  const messages = [];
  const client = { postMessage: (message) => messages.push(message) };
  const harness = createWorkerHarness([client]);
  await runWaitUntil(harness.handlers.get("push"), {
    data: { json: () => ({
      title: "بدأت الحصة الرابعة",
      body: "الصف 8/2 • الرياضيات",
      tag: "event-4-start",
      timestamp: 1_797_000_000_000,
      url: "./",
      teacherName: "أحمد",
    }) },
  });

  assert.equal(harness.shown.length, 1);
  assert.equal(harness.shown[0].title, "بدأت الحصة الرابعة");
  assert.equal(harness.shown[0].options.body, "الصف 8/2 • الرياضيات");
  assert.equal(harness.shown[0].options.tag, "event-4-start");
  assert.equal(harness.shown[0].options.timestamp, 1_797_000_000_000);
  // The visible notification is shown by the operating system. A scoped
  // message may be forwarded only for optional in-page sound while open.
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, "TEACHER_LESSON_NOTIFICATION");
  assert.equal(messages[0].teacherName, "أحمد");
});


test("push without a recipient identity is not broadcast into arbitrary app tabs", async () => {
  const messages = [];
  const client = { postMessage: (message) => messages.push(message) };
  const harness = createWorkerHarness([client]);
  await runWaitUntil(harness.handlers.get("push"), {
    data: { json: () => ({
      title: "تنبيه الحصة",
      body: "تفاصيل صف",
      tag: "missing-recipient",
    }) },
  });
  assert.equal(harness.shown.length, 1, "native push should still be displayed to the subscribed endpoint");
  assert.equal(messages.length, 0, "recipient-less content must not be broadcast to open app tabs");
});

test("push event safely handles valid JSON that is not an object", async () => {
  for (const value of [null, [], "plain string", 17]) {
    const harness = createWorkerHarness();
    await runWaitUntil(harness.handlers.get("push"), {
      data: { json: () => value, text: () => String(value) },
    });
    assert.equal(harness.shown.length, 1, "malformed payload shape prevented the notification");
    assert.equal(harness.shown[0].title, "تنبيه الحصة");
    assert.equal(harness.shown[0].options.timestamp > 0, true, "invalid timestamp was not replaced");
  }
});

test("push event falls back to plain text when JSON parsing fails", async () => {
  const harness = createWorkerHarness();
  await runWaitUntil(harness.handlers.get("push"), {
    data: {
      json: () => { throw new SyntaxError("invalid JSON"); },
      text: () => "رسالة احتياطية",
    },
  });
  assert.equal(harness.shown[0].title, "تنبيه الحصة");
  assert.equal(harness.shown[0].options.body, "رسالة احتياطية");
});

test("notification click rejects an external destination and opens the local app", async () => {
  const harness = createWorkerHarness();
  let closed = false;
  await runWaitUntil(harness.handlers.get("notificationclick"), {
    notification: { data: { url: "https://outside.example/phishing" }, close: () => { closed = true; } },
  });
  assert.equal(closed, true);
  assert.deepEqual(harness.opened, ["https://school.example/"]);
});

test("notification click does not mistake a hostile origin prefix for the school origin", async () => {
  let focused = false;
  let navigated = false;
  const hostileClient = {
    url: "https://school.example.attacker.invalid/",
    focus: async () => { focused = true; },
    navigate: async () => { navigated = true; },
  };
  const harness = createWorkerHarness([hostileClient]);
  await runWaitUntil(harness.handlers.get("notificationclick"), {
    notification: { data: { url: "./" }, close: () => {} },
  });
  assert.equal(focused, false);
  assert.equal(navigated, false);
  assert.deepEqual(harness.opened, ["https://school.example/"]);
});

test("notification click focuses an actual same-origin page", async () => {
  let focused = false;
  let navigatedTo = "";
  const localClient = {
    url: "https://school.example/current",
    focus: async () => { focused = true; },
    navigate: async (url) => { navigatedTo = url; },
  };
  const harness = createWorkerHarness([localClient]);
  await runWaitUntil(harness.handlers.get("notificationclick"), {
    notification: { data: { url: "./" }, close: () => {} },
  });
  assert.equal(focused, true);
  assert.equal(navigatedTo, "https://school.example/");
  assert.equal(harness.opened.length, 0);
});
