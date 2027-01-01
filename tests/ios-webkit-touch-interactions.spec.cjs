const { test, expect } = require("@playwright/test");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const source = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const loginInitializerStart = source.indexOf("function initSchoolLoginPad()");
const loginInitializerEnd = source.indexOf("async function handleUserLogin(e)", loginInitializerStart);
if (loginInitializerStart < 0 || loginInitializerEnd <= loginInitializerStart) {
  throw new Error("The production PIN login initializer is missing.");
}
const loginInitializer = source.slice(loginInitializerStart, loginInitializerEnd);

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

const viewportMeta = source.match(/<meta name="viewport"[^>]*>/i)?.[0];
if (!viewportMeta) throw new Error("The production viewport meta tag is missing.");
const loginMarkup = divElementById("loginView");
const loginArtworkDataUri = "data:image/webp;base64," + readFileSync(path.join(__dirname, "..", "assets", "Code_Generated_Image.webp")).toString("base64");
const loginLogoDataUri = "data:image/png;base64," + readFileSync(path.join(__dirname, "..", "icons", "icon-192.png")).toString("base64");
const loginMarkupWithAssets = loginMarkup
  .replace(/src="\.\/assets\/Code_Generated_Image\.webp(?:\?[^"]*)?"/, 'src="' + loginArtworkDataUri + '"')
  .replace('src="./icons/icon-192.png"', 'src="' + loginLogoDataUri + '"');

const loginFixture = [
  '<!doctype html><html lang="ar" dir="rtl"><head>',
  '<meta charset="UTF-8">' + viewportMeta,
  styleBlock("login-first-paint"),
  styleBlock("oman-heritage-login-v1"),
  '<style>.hidden{display:none!important}*{box-sizing:border-box}</style>',
  '</head><body class="login-mode"><main>' + loginMarkupWithAssets + '</main></body></html>'
].join("");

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

mkdirSync(path.join(__dirname, "..", "test-results"), { recursive: true });

for (const viewport of viewports) {
  test("iOS WebKit Omani PIN login and touch submission — " + viewport.name, async ({ browser }) => {
    const { context, page } = await createMobilePage(browser, viewport);
    try {
      await page.setContent(loginFixture, { waitUntil: "domcontentloaded" });
      await expect.poll(() => page.locator(".login-bg-img").evaluate(img => img.naturalWidth)).toBe(1080);
      await expect.poll(() => page.locator(".login-logo-inner img").evaluate(img => img.naturalWidth)).toBe(192);

      await page.addScriptTag({ content:
        "window.schoolLoginInputBound=false;" +
        "window.schoolLoginPinCode='';" +
        "window.SCHOOL_LOGIN_PIN_MAX_LENGTH=20;" +
        "window.normalizeAppPinDigits=value=>String(value||'');" +
        "window.setSchoolLoginPin=value=>{document.getElementById('schoolLoginPinInput').value=String(value||'');};" +
        "window.initSchoolLoginLogoFallbacks=function(){};" +
        loginInitializer +
        "window.initSchoolLoginPad();" +
        "window.__submittedPin=null;" +
        "window.handleUserLogin=function(event){event.preventDefault();window.__submittedPin=document.getElementById('schoolLoginPinInput').value;};"
      });

      const input = page.locator("#schoolLoginPinInput");
      await expect(input).toHaveAttribute("type", "password");
      await expect(input).toHaveAttribute("inputmode", "numeric");
      await expect(input).toHaveAttribute("pattern", "[0-9]*");
      await expect(input).toHaveAttribute("maxlength", "20");
      await expect(page.locator("#loginSubmitBtn")).toHaveText("تسجيل الدخول");
      await expect(page.locator("#schoolLoginPad")).toHaveCount(0);
      await expect(page.locator("[data-digit]")).toHaveCount(0);

      const layout = await page.evaluate(() => {
        const rect = selector => {
          const r = document.querySelector(selector).getBoundingClientRect();
          return { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom };
        };
        return {
          viewport: { width:window.innerWidth, height:window.innerHeight },
          root: rect("#loginView"),
          image: rect(".login-bg-img"),
          content: rect(".login-content"),
          form: rect("#schoolLoginForm"),
          input: rect("#schoolLoginPinInput"),
          button: rect("#loginSubmitBtn"),
          imageFit: getComputedStyle(document.querySelector(".login-bg-img")).objectFit
        };
      });
      expect(layout.root.x).toBeLessThanOrEqual(1);
      expect(layout.root.width).toBeGreaterThanOrEqual(layout.viewport.width - 1);
      expect(layout.image.x).toBeCloseTo(0, 0);
      expect(layout.image.y).toBeCloseTo(0, 0);
      expect(layout.image.width).toBeCloseTo(layout.viewport.width, 0);
      expect(layout.image.height).toBeCloseTo(layout.viewport.height, 0);
      expect(layout.imageFit).toBe("cover");
      expect(layout.form.width).toBeGreaterThan(200);
      expect(layout.input.height).toBeGreaterThanOrEqual(48);
      expect(layout.button.height).toBeGreaterThanOrEqual(48);
      expect(layout.form.x).toBeGreaterThanOrEqual(-1);
      expect(layout.form.right).toBeLessThanOrEqual(layout.viewport.width + 1);

      const imageSize = await page.locator(".login-bg-img").evaluate(img => ({
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight
      }));
      expect(imageSize).toEqual({ naturalWidth: 1080, naturalHeight: 1920 });

      await page.screenshot({
        path: path.join(__dirname, "..", "test-results", "ios-original-login-" + viewport.width + "x" + viewport.height + ".png"),
        fullPage: true
      });

      const initialHeaderTop = await page.locator(".login-center-group").evaluate(group =>
        group.getBoundingClientRect().top + window.scrollY
      );
      const initialContentPaddingTop = await page.locator(".login-content").evaluate(content =>
        getComputedStyle(content).paddingTop
      );
      const initialHeaderMarginTop = await page.locator(".login-center-group").evaluate(group =>
        getComputedStyle(group).marginTop
      );

      await input.tap();
      await expect(input).toBeFocused();
      const focusedLayout = await page.evaluate(() => ({
        headerTop: document.querySelector(".login-center-group").getBoundingClientRect().top + window.scrollY,
        contentPaddingTop: getComputedStyle(document.querySelector(".login-content")).paddingTop
      }));
      expect(Math.abs(focusedLayout.headerTop - initialHeaderTop)).toBeLessThan(2);
      expect(focusedLayout.contentPaddingTop).toBe(initialContentPaddingTop);

      // Approximate the native keyboard by reducing the available viewport.
      await page.setViewportSize({ width: viewport.width, height: Math.max(170, viewport.height - 220) });
      await expect(page.locator("#loginView")).toHaveClass(/login-keyboard-open/);
      const keyboardLayout = await page.evaluate(() => ({
        footerDisplay: getComputedStyle(document.querySelector(".login-footer")).display,
        footerVisibility: getComputedStyle(document.querySelector(".login-footer")).visibility,
        contentPaddingTop: getComputedStyle(document.querySelector(".login-content")).paddingTop,
        headerMarginTop: getComputedStyle(document.querySelector(".login-center-group")).marginTop,
        headerTop: document.querySelector(".login-center-group").getBoundingClientRect().top + window.scrollY,
        formBottom: document.querySelector("#schoolLoginForm").getBoundingClientRect().bottom,
        documentHeight: document.documentElement.scrollHeight
      }));
      expect(keyboardLayout.footerDisplay).toBe("flex");
      expect(keyboardLayout.footerVisibility).toBe("hidden");
      expect(keyboardLayout.contentPaddingTop).toBe(initialContentPaddingTop);
      expect(keyboardLayout.headerMarginTop).toBe(initialHeaderMarginTop);
      expect(Math.abs(keyboardLayout.headerTop - initialHeaderTop)).toBeLessThan(2);
      expect(keyboardLayout.formBottom).toBeLessThanOrEqual(keyboardLayout.documentHeight + 1);

      // iOS can dismiss the keyboard while the PIN field remains focused.
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await expect(input).toBeFocused();
      await expect(page.locator("#loginView")).not.toHaveClass(/login-keyboard-open/);
      const restoredHeaderTop = await page.locator(".login-center-group").evaluate(group =>
        group.getBoundingClientRect().top + window.scrollY
      );
      expect(Math.abs(restoredHeaderTop - initialHeaderTop)).toBeLessThan(2);
      await input.scrollIntoViewIfNeeded();
      await page.keyboard.type("01234");
      await expect(input).toHaveValue("01234");

      const naturalLayout = await page.locator("#schoolLoginForm").evaluate(form => {
        const button = document.getElementById("loginSubmitBtn");
        const formRect = form.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        return {
          formTop: formRect.top,
          buttonBottom: buttonRect.bottom,
          documentHeight: document.documentElement.scrollHeight
        };
      });
      expect(naturalLayout.formTop).toBeGreaterThanOrEqual(0);
      expect(naturalLayout.buttonBottom).toBeGreaterThan(naturalLayout.formTop);
      expect(naturalLayout.buttonBottom).toBeLessThanOrEqual(naturalLayout.documentHeight + 1);

      const hitTarget = await page.locator("#loginSubmitBtn").evaluate(button => {
        const rect = button.getBoundingClientRect();
        const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          width: rect.width,
          height: rect.height,
          receivesTouch: target === button || button.contains(target)
        };
      });
      expect(hitTarget.width).toBeGreaterThan(0);
      expect(hitTarget.height).toBeGreaterThanOrEqual(viewport.width > viewport.height ? 46 : 48);
      expect(hitTarget.receivesTouch).toBe(true);

      await page.locator("#loginSubmitBtn").tap();
      await expect.poll(() => page.evaluate(() => window.__submittedPin)).toBe("01234");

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
