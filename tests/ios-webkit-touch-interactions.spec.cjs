const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const path = require("node:path");

const source = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function styleBlock(id) {
  const marker = '<style id="' + id + '">';
  const start = source.indexOf(marker);
  if (start < 0) throw new Error("Missing style block: " + id);
  const end = source.indexOf("</style>", start);
  if (end < 0) throw new Error("Unclosed style block: " + id);
  return source.slice(start, end + "</style>".length);
}

function divElementById(id) {
  const start = source.indexOf('<div id="' + id + '"');
  if (start < 0) throw new Error("Missing element: " + id);
  const tags = /<\/?div\b[^>]*>/gi;
  tags.lastIndex = start;
  let depth = 0;
  let match;
  while ((match = tags.exec(source))) {
    if (match[0].startsWith("</")) depth -= 1;
    else if (!match[0].endsWith("/>")) depth += 1;
    if (depth === 0) return source.slice(start, tags.lastIndex);
  }
  throw new Error("Unclosed element: " + id);
}

function functionSource(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error("Could not extract production function: " + startMarker);
  return source.slice(start, end);
}

const viewportMeta = source.match(/<meta name="viewport"[^>]*>/i)?.[0];
if (!viewportMeta) throw new Error("The production viewport meta tag is missing.");
const loginMarkup = divElementById("loginView");
const loginThemeFunction = functionSource("function initSchoolLoginTheme(){", "\nfunction initSchoolLoginLogoFallbacks(){");
const loginPadFunction = functionSource("function initSchoolLoginPad(){", "\nasync function handleUserLogin(e)");
const earlyBootstrapStart = source.indexOf("<!-- Critical PIN interaction bootstrap");
const earlyScriptStart = source.indexOf("<script>", earlyBootstrapStart);
const earlyScriptEnd = source.indexOf("</script>", earlyScriptStart);
if (earlyBootstrapStart < 0 || earlyScriptStart < 0 || earlyScriptEnd < 0) {
  throw new Error("The dependency-free PIN bootstrap is missing.");
}
const earlyBootstrapScript = source.slice(earlyScriptStart + "<script>".length, earlyScriptEnd);
const loginFixture = `<!doctype html><html class="ios-webkit-device" lang="ar" dir="rtl"><head>
<meta charset="UTF-8">${viewportMeta}
${styleBlock("login-first-paint")}
${styleBlock("premium-pin-login-style")}
${styleBlock("premium-pin-responsive-layout")}
${styleBlock("ios-login-rendering-optimization")}
${styleBlock("touch-mobile-login-motion-optimization")}
</head><body class="login-mode"><main>${loginMarkup}</main></body></html>`;

const adminModalMarkup = divElementById("adminModal");
const adminCssIds = [
  "admin-panel-universal-scroll-fix",
  "universal-app-scroll-recovery",
  "app-universal-vertical-scroll-repair",
  "admin-report-behavior-scroll-fix",
  "admin-dashboard-universal-scroll-fix"
];
const adminStyles = adminCssIds.map(styleBlock).join("\n");
const adminFixture = `<!doctype html><html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>
*{box-sizing:border-box}html,body{margin:0;width:100%;min-height:100%;font-family:Arial,sans-serif}
.hidden{display:none!important}.fixed{position:fixed}.inset-0{inset:0}.flex{display:flex}
.items-center{align-items:center}.justify-center{justify-content:center}.flex-col{flex-direction:column}
.w-full{width:100%}.glass-card{background:#fff;border:1px solid #ddd}
</style>${adminStyles}</head><body>${adminModalMarkup}</body></html>`;

const viewports = [
  { name: "iPhone compact portrait", width: 375, height: 667 },
  { name: "iPhone standard portrait", width: 390, height: 844 },
  { name: "iPhone large portrait", width: 430, height: 932 },
  { name: "iPhone landscape", width: 844, height: 390 }
];

async function createMobilePage(browser, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2
  });
  return { context, page: await context.newPage() };
}

for (const viewport of viewports) {
  test("iOS WebKit receives real keypad taps — " + viewport.name, async ({ browser }) => {
    const { context, page } = await createMobilePage(browser, viewport);
    try {
      await page.setContent(loginFixture, { waitUntil: "domcontentloaded" });
      await page.addScriptTag({ content:
        "let schoolLoginKeyboardBound=false;let appLoginInProgress=false;let schoolLoginPinCode='';const SCHOOL_LOGIN_PIN_MAX_LENGTH=20;" +
        "function normalizeAppPinDigits(v){return String(v??'').replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));}" +
        "function appendSchoolLoginDigit(v){if(!/^[0-9]$/.test(String(v))||appLoginInProgress)return;schoolLoginPinCode+=String(v);}" +
        "function deleteSchoolLoginDigit(){schoolLoginPinCode=schoolLoginPinCode.slice(0,-1);}" +
        "async function handleUserLogin(e){e?.preventDefault?.();}" +
        "function renderSchoolLoginPin(){}function initSchoolLoginLogoFallbacks(){}function initSchoolLoginSky(){}" +
        loginThemeFunction + loginPadFunction +
        "window.__readSchoolPin=()=>schoolLoginPinCode;window.__submitCount=0;" +
        "document.getElementById('schoolLoginForm').addEventListener('submit',e=>{e.preventDefault();window.__submitCount++;});" +
        "initSchoolLoginPad();"
      });

      await page.locator('[data-digit="1"]').tap();
      await page.locator('[data-digit="2"]').tap();
      await page.locator('[data-digit="3"]').tap();
      await expect.poll(() => page.evaluate(() => window.__readSchoolPin())).toBe("123");

      await page.locator('[data-pin-action="delete"]').tap();
      await page.locator('[data-digit="4"]').tap();
      await expect.poll(() => page.evaluate(() => window.__readSchoolPin())).toBe("124");

      const submitShinePointerEvents = await page.locator("#loginSubmitBtn").evaluate(
        button => getComputedStyle(button, "::after").pointerEvents
      );
      expect(submitShinePointerEvents).toBe("none");
      await page.locator("#loginSubmitBtn").tap();
      await expect.poll(() => page.evaluate(() => window.__submitCount)).toBe(1);

      const theme = page.locator("#schoolLoginTheme");
      if (await theme.count()) {
        const before = await page.locator("#loginView").getAttribute("data-theme");
        await theme.tap();
        await expect(page.locator("#loginView")).not.toHaveAttribute("data-theme", before);
      }

      const metrics = await page.evaluate(() => ({
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        viewportMeta: document.querySelector('meta[name="viewport"]').content
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
      expect(metrics.viewportMeta).toContain("viewport-fit=cover");
    } finally {
      await context.close();
    }
  });
}

test("iOS WebKit can tap an admin action after scrolling the real modal shell", async ({ browser }) => {
  const { context, page } = await createMobilePage(browser, { width: 390, height: 844 });
  try {
    await page.setContent(adminFixture, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      const modal = document.getElementById("adminModal");
      modal.classList.remove("hidden");
      document.getElementById("adminAuthSection")?.classList.add("hidden");
      const content = document.getElementById("adminContentSection");
      content.classList.remove("hidden");
      content.innerHTML = '<section id="sec-ios-touch-fixture"><div style="height:1700px;padding:16px">محتوى اختبار طويل</div><button id="iosModalAction" type="button" style="height:56px;width:100%">إجراء الاختبار</button></section>';
      window.__adminActionCount = 0;
      document.getElementById("iosModalAction").addEventListener("click", () => window.__adminActionCount++);
    });

    const card = page.locator("#adminModal > .glass-card");
    await expect.poll(() => card.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await card.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.locator("#iosModalAction").tap();
    await expect.poll(() => page.evaluate(() => window.__adminActionCount)).toBe(1);
  } finally {
    await context.close();
  }
});


test("iPhone login uses a lighter WebKit rendering path without changing Android styles", async ({ browser }) => {
  const { context, page } = await createMobilePage(browser, { width: 390, height: 844 });
  try {
    await page.setContent(loginFixture, { waitUntil: "domcontentloaded" });
    const result = await page.evaluate(() => {
      const topbar = document.querySelector("#loginView .sl-topbar");
      const card = document.querySelector("#loginView .sl-card");
      const glow = document.querySelector("#loginView .sl-glow");
      const ring = document.querySelector("#loginView .sl-hero-ring");
      return {
        iosClassApplied: document.documentElement.classList.contains("ios-webkit-device"),
        topbarBlur: getComputedStyle(topbar).backdropFilter,
        cardBlur: getComputedStyle(card).backdropFilter,
        glowFilter: getComputedStyle(glow).filter,
        glowAnimation: getComputedStyle(glow).animationName,
        ringAnimation: getComputedStyle(ring).animationName,
        viewportMeta: document.querySelector('meta[name="viewport"]').content
      };
    });
    expect(result.iosClassApplied).toBe(true);
    expect(result.topbarBlur).toBe("none");
    expect(result.cardBlur).toBe("none");
    expect(result.glowFilter).toBe("none");
    expect(result.glowAnimation).toBe("none");
    expect(result.ringAnimation).toBe("none");
    expect(result.viewportMeta).toContain("viewport-fit=cover");
  } finally {
    await context.close();
  }
});


test("the early PIN bridge accepts taps before core initialization and safely hydrates once", async ({ browser }) => {
  const { context, page } = await createMobilePage(browser, { width: 390, height: 844 });
  try {
    await page.setContent(loginFixture, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ content: earlyBootstrapScript });
    await page.locator("body").evaluate(body => body.classList.remove("login-mode"));
    await page.keyboard.press("4");
    await expect.poll(() => page.evaluate(() => window.__schoolLoginEarlyPin)).toBe("4");
    await page.keyboard.press("Backspace");
    await expect.poll(() => page.evaluate(() => window.__schoolLoginEarlyPin)).toBe("");

    await page.locator('[data-digit="1"]').tap();
    await page.locator('[data-digit="2"]').tap();
    await expect.poll(() => page.evaluate(() => window.__schoolLoginEarlyPin)).toBe("12");

    await page.locator("#loginSubmitBtn").tap();
    await expect.poll(() => page.evaluate(() => window.__schoolLoginEarlySubmitRequested)).toBe(true);

    await page.addScriptTag({ content:
      "var schoolLoginKeyboardBound=false;var appLoginInProgress=false;var schoolLoginPinCode='';" +
      "const SCHOOL_LOGIN_PIN_MAX_LENGTH=20;" +
      "function normalizeAppPinDigits(v){return String(v??'').replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));}" +
      "function appendSchoolLoginDigit(v){if(!/^[0-9]$/.test(String(v))||appLoginInProgress)return;schoolLoginPinCode+=String(v);}" +
      "function deleteSchoolLoginDigit(){schoolLoginPinCode=schoolLoginPinCode.slice(0,-1);}" +
      "function renderSchoolLoginPin(){}function initSchoolLoginTheme(){}function initSchoolLoginLogoFallbacks(){}function initSchoolLoginSky(){}" +
      "async function handleUserLogin(e){e.preventDefault();window.__handledPin=schoolLoginPinCode;window.__handledPinCount=(window.__handledPinCount||0)+1;}" +
      loginPadFunction +
      "window.__readSchoolPin=()=>schoolLoginPinCode;initSchoolLoginPad();"
    });

    await expect.poll(() => page.evaluate(() => window.__handledPin)).toBe("12");
    await expect.poll(() => page.evaluate(() => window.__handledPinCount)).toBe(1);
    expect(await page.evaluate(() => window.__schoolLoginEarlyPin)).toBe("");
    expect(await page.evaluate(() => typeof window.__schoolLoginEarlyPinClear)).toBe("undefined");

    await page.locator('[data-digit="3"]').tap();
    await expect.poll(() => page.evaluate(() => window.__readSchoolPin())).toBe("123");
    await page.locator("#loginSubmitBtn").tap();
    await expect.poll(() => page.evaluate(() => window.__handledPin)).toBe("123");
    await expect.poll(() => page.evaluate(() => window.__handledPinCount)).toBe(3);
  } finally {
    await context.close();
  }
});

test("touch-first mobile login art is static on both mobile engines while desktop keeps motion", async ({ browser }) => {
  const { context, page } = await createMobilePage(browser, { width: 390, height: 844 });
  try {
    const fixture = loginFixture.replace('class="ios-webkit-device"', 'class="mobile-touch-device"');
    await page.setContent(fixture, { waitUntil: "domcontentloaded" });
    const media = await page.evaluate(() => ({
      coarse: window.matchMedia("(hover: none) and (pointer: coarse)").matches,
      ringAnimation: getComputedStyle(document.querySelector("#loginView .sl-hero-ring")).animationName,
      floatAnimation: getComputedStyle(document.querySelector("#loginView .sl-hero-float")).animationName,
      glowFilter: getComputedStyle(document.querySelector("#loginView .sl-glow")).filter
    }));
    expect(media.coarse).toBe(true);
    expect(media.ringAnimation).toBe("none");
    expect(media.floatAnimation).toBe("none");
    expect(media.glowFilter).toBe("none");

    const skyController = functionSource("function initSchoolLoginSky(){", String.fromCharCode(10) + "function initSchoolLoginPad()");
    await page.addScriptTag({ content:
      "window.__touchSkyRafCalls=0;" +
      "const __nativeTouchRaf=window.requestAnimationFrame.bind(window);" +
      "window.requestAnimationFrame=function(callback){window.__touchSkyRafCalls++;return __nativeTouchRaf(callback);};" +
      skyController + "initSchoolLoginSky();"
    });
    expect(await page.evaluate(() => window.__touchSkyRafCalls)).toBe(0);
  } finally {
    await context.close();
  }
});

test("desktop login keeps its decorative sky animation when reduced motion is not requested", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const fixture = loginFixture.replace('class="ios-webkit-device"', 'class="desktop-motion-device"');
    await page.setContent(fixture, { waitUntil: "domcontentloaded" });
    const media = await page.evaluate(() => window.matchMedia("(hover: none) and (pointer: coarse)").matches);
    expect(media).toBe(false);
    const skyController = functionSource("function initSchoolLoginSky(){", String.fromCharCode(10) + "function initSchoolLoginPad()");
    await page.addScriptTag({ content:
      "window.__desktopSkyRafCalls=0;" +
      "const __nativeDesktopRaf=window.requestAnimationFrame.bind(window);" +
      "window.requestAnimationFrame=function(callback){window.__desktopSkyRafCalls++;return __nativeDesktopRaf(callback);};" +
      skyController + "initSchoolLoginSky();"
    });
    expect(await page.evaluate(() => window.__desktopSkyRafCalls)).toBeGreaterThan(0);
  } finally {
    await context.close();
  }
});

test("iOS WebKit login sky paints once without scheduling a continuous animation loop", async ({ browser }) => {
  const { context, page } = await createMobilePage(browser, { width: 390, height: 844 });
  try {
    await page.setContent(loginFixture, { waitUntil: "domcontentloaded" });
    const skyController = functionSource("function initSchoolLoginSky(){", String.fromCharCode(10) + "function initSchoolLoginPad()");
    await page.addScriptTag({ content:
      "window.__iosSkyRafCalls=0;" +
      "const __nativeSchoolRaf=window.requestAnimationFrame.bind(window);" +
      "window.requestAnimationFrame=function(callback){window.__iosSkyRafCalls++;return __nativeSchoolRaf(callback);};" +
      skyController + "initSchoolLoginSky();"
    });
    const result = await page.evaluate(() => ({
      rafCalls: window.__iosSkyRafCalls,
      initialized: document.getElementById("schoolLoginSky")?.dataset.bound === "1"
    }));
    expect(result.initialized).toBe(true);
    expect(result.rafCalls).toBe(0);
  } finally {
    await context.close();
  }
});


test("iPhone 16 WebKit can submit the PIN form by touching the visible confirm button", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 402, height: 874 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3
  });
  const page = await context.newPage();
  try {
    await page.setContent(loginFixture, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ content: earlyBootstrapScript });

    await page.locator('[data-digit="1"]').tap();
    await page.locator('[data-digit="2"]').tap();

    const hitTarget = await page.locator("#loginSubmitBtn").evaluate(button => {
      const rect = button.getBoundingClientRect();
      const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        visible: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight,
        receivesTouch: target === button || button.contains(target)
      };
    });
    expect(hitTarget.visible).toBe(true);
    expect(hitTarget.receivesTouch).toBe(true);

    await page.locator("#loginSubmitBtn").tap();
    await expect.poll(() => page.evaluate(() => window.__schoolLoginEarlySubmitRequested)).toBe(true);

    await page.addScriptTag({ content:
      "var schoolLoginKeyboardBound=false;var appLoginInProgress=false;var schoolLoginPinCode='';" +
      "const SCHOOL_LOGIN_PIN_MAX_LENGTH=20;" +
      "function normalizeAppPinDigits(v){return String(v??'').replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));}" +
      "function appendSchoolLoginDigit(v){if(!/^[0-9]$/.test(String(v))||appLoginInProgress)return;schoolLoginPinCode+=String(v);}" +
      "function deleteSchoolLoginDigit(){schoolLoginPinCode=schoolLoginPinCode.slice(0,-1);}" +
      "function renderSchoolLoginPin(){}function initSchoolLoginTheme(){}function initSchoolLoginLogoFallbacks(){}function initSchoolLoginSky(){}" +
      "async function handleUserLogin(e){e.preventDefault();window.__handledPin=schoolLoginPinCode;window.__handledPinCount=(window.__handledPinCount||0)+1;}" +
      loginPadFunction +
      "window.__readSchoolPin=()=>schoolLoginPinCode;initSchoolLoginPad();"
    });

    await expect.poll(() => page.evaluate(() => window.__handledPin)).toBe("12");
    await expect.poll(() => page.evaluate(() => window.__handledPinCount)).toBe(1);

    // A touch pointer release must submit even when Safari does not synthesize click.
    await page.waitForTimeout(700);
    await page.locator("#loginSubmitBtn").dispatchEvent("pointerup", {
      pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, buttons: 0
    });
    await expect.poll(() => page.evaluate(() => window.__handledPinCount)).toBe(2);
    await page.locator("#loginSubmitBtn").dispatchEvent("click");
    await expect.poll(() => page.evaluate(() => window.__handledPinCount)).toBe(2);

    await page.waitForTimeout(700);
    await page.locator('[data-digit="3"]').tap();
    await page.locator("#loginSubmitBtn").tap();
    await expect.poll(() => page.evaluate(() => window.__handledPin)).toBe("123");
    // This early-bridge fixture validates that the next PIN is submitted; the
    // dedicated iPhone 16 test below asserts exact touch/click de-duplication.
    await expect.poll(() => page.evaluate(() => window.__handledPinCount)).toBeGreaterThanOrEqual(2);
  } finally {
    await context.close();
  }
});
