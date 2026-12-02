import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const uiSource = await readFile(new URL("../teacher-lesson-notifications.js", import.meta.url), "utf8");

function makeNode(id = "") {
  const listeners = new Map();
  return {
    id,
    style: {},
    dataset: {},
    attributes: {},
    textContent: "",
    innerHTML: "",
    className: "",
    classList: { contains: () => false },
    addEventListener: (name, handler) => listeners.set(name, handler),
    setAttribute: (name, value) => { this?.attributes && (this.attributes[name] = value); },
    append: (...children) => { this.children = [...(this.children || []), ...children]; },
    replaceChildren: () => {},
    getListener: (name) => listeners.get(name),
  };
}

function loadNoticeUi(activeUser) {
  const nodes = new Map();
  const messages = new Map();
  const window = {
    activeUser,
    __teacherLessonNotificationsLoaded: false,
    PushManager: function PushManager() {},
    addEventListener: () => {},
  };
  const document = {
    head: { appendChild: () => {} },
    body: {
      classList: { contains: () => false },
      append: (...elements) => elements.forEach((element) => { if (element.id) nodes.set(element.id, element); }),
    },
    createElement: (tag) => makeNode(tag),
    getElementById: (id) => {
      if (!nodes.has(id)) nodes.set(id, makeNode(id));
      return nodes.get(id);
    },
    addEventListener: () => {},
  };
  const navigator = {
    serviceWorker: {
      ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }),
      addEventListener: (name, handler) => messages.set(name, handler),
    },
  };
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe() {}
  }

  vm.runInNewContext(uiSource, {
    window,
    document,
    navigator,
    MutationObserver,
    hasUnexpiredAppAuthSession: () => true,
    IS_UI_REVIEW_PREVIEW: false,
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => 1,
    console,
  });

  return { window, document, nodes, messages };
}

function dispatchLessonMessage(harness, teacherName = "أحمد") {
  const handler = harness.messages.get("message");
  assert.equal(typeof handler, "function", "UI did not subscribe to Service Worker messages");
  handler({
    data: {
      type: "TEACHER_LESSON_NOTIFICATION",
      teacherName,
      title: "بدأت الحصة الرابعة",
      body: "الصف 8/2 • الرياضيات",
    },
  });
  return harness.nodes.get("teacherLessonNoticeToast");
}

test("the intended teacher tab displays its own lesson notification", () => {
  const harness = loadNoticeUi({ type: "teacher", name: "أحمد" });
  const toast = dispatchLessonMessage(harness);
  assert.equal(toast.style.display, "block");
  assert.match(toast.textContent, /الصف 8\/2/);
});

test("a different teacher tab never displays another teacher's class details", () => {
  const harness = loadNoticeUi({ type: "teacher", name: "سالم" });
  const toast = dispatchLessonMessage(harness, "أحمد");
  assert.notEqual(toast.style.display, "block");
  assert.equal(toast.textContent, "");
});

test("a logged-out page never displays a teacher lesson notification", () => {
  const harness = loadNoticeUi(null);
  const toast = dispatchLessonMessage(harness, "أحمد");
  assert.notEqual(toast.style.display, "block");
  assert.equal(toast.textContent, "");
});

test("the general administrator page is excluded from teacher lesson notifications", () => {
  const harness = loadNoticeUi({ type: "admin", name: "مدير النظام العام" });
  const toast = dispatchLessonMessage(harness, "أحمد");
  assert.notEqual(toast.style.display, "block");
  assert.equal(toast.textContent, "");
});

test("messages without a recipient identity are ignored by the page", () => {
  const harness = loadNoticeUi({ type: "teacher", name: "أحمد" });
  const handler = harness.messages.get("message");
  handler({ data: { type: "TEACHER_LESSON_NOTIFICATION", title: "تنبيه", body: "تفاصيل" } });
  const toast = harness.nodes.get("teacherLessonNoticeToast");
  assert.notEqual(toast.style.display, "block");
  assert.equal(toast.textContent, "");
});


test("subscribe and unsubscribe paths use the same exclusive device lock", () => {
  assert.match(uiSource, /navigator\.locks\.request\(PUSH_SUBSCRIPTION_LOCK, \{ mode: "exclusive" \}/);
  const enableAt = uiSource.indexOf('document.getElementById("tlnEnable")');
  const disableAt = uiSource.indexOf('document.getElementById("tlnDisable")');
  assert.ok(enableAt >= 0 && disableAt > enableAt);
  assert.ok(uiSource.indexOf("withDeviceSubscriptionLock(expectedTeacherName", enableAt) < disableAt,
    "enable must run under the shared device lock");
  assert.ok(uiSource.indexOf("withDeviceSubscriptionLock(expectedTeacherName", disableAt) > disableAt,
    "disable must run under the same shared device lock");
  assert.match(uiSource, /هذا المتصفح لا يوفّر قفلاً آمناً/,
    "unsupported browsers must fail closed instead of risking a stale-tab unsubscribe");
});


test("VAPID key is preloaded before the permission click so the OS prompt keeps user activation", () => {
  const enableAt = uiSource.indexOf('document.getElementById("tlnEnable")');
  const disableAt = uiSource.indexOf('document.getElementById("tlnDisable")');
  const enableHandler = uiSource.slice(enableAt, disableAt);
  const executableHandler = enableHandler.replace(/\/\/.*$/gm, "");
  const permissionCall = executableHandler.indexOf("Notification.requestPermission()");
  const firstAwait = executableHandler.indexOf("await ");
  assert.ok(permissionCall >= 0);
  assert.ok(firstAwait > permissionCall,
    "the permission API must be called before any awaited operation in the click handler");
  assert.match(uiSource, /preloadVapidPublicKey\(\)\.catch\(\(\) => \{\}\)/,
    "the public VAPID key should be fetched ahead of the user's click");
});
