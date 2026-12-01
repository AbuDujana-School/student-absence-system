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
const loginArtworkDataUri = "data:image/jpeg;base64," + readFileSync(path.join(__dirname, "..", "assets", "1796025364571.jpeg")).toString("base64");
const loginMarkupWithArtwork = loginMarkup.replace('src="./assets/1796025364571.jpeg"', 'src="' + loginArtworkDataUri + '"');
const loginFullscreenStyle = styleBlock("school-login-fullscreen-mobile").replaceAll('url("./assets/1796025364571.jpeg")', 'url("' + loginArtworkDataUri + '")');
const loginFixture = `<!doctype html><html lang="ar" dir="rtl"><head>
<meta charset="UTF-8">${viewportMeta}
${styleBlock("login-first-paint")}
${styleBlock("premium-pin-login-style")}
${styleBlock("premium-pin-responsive-layout")}
${styleBlock("traditional-native-pin-login")}
${styleBlock("school-login-clean-background-layout")}
${loginFullscreenStyle}
${styleBlock("school-login-auth-hidden-guard")}
<style>.hidden{display:none!important}</style>
</head><body class="login-mode"><main>${loginMarkupWithArtwork}</main></body></html>`;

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
  test("iOS WebKit native numeric PIN entry and submit — " + viewport.name, async ({ browser }) => {
    const { context, page } = await createMobilePage(browser, viewport);
    try {
      await page.setContent(loginFixture, { waitUntil: "domcontentloaded" });
      await expect.poll(() => page.locator(".sl-background-art").evaluate(img => img.naturalWidth)).toBe(768);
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

      const artworkLayout = await page.evaluate(() => {
        const rect = selector => {
          const r = document.querySelector(selector).getBoundingClientRect();
          return { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom };
        };
        return {
          viewport: { width: window.innerWidth, height: window.innerHeight },
          stage: rect("#loginView .sl-stage"),
          artwork: rect("#loginView .sl-background-art"),
          card: rect("#loginView .sl-card"),
          form: rect("#schoolLoginForm"),
          input: rect("#schoolLoginPinInput"),
          button: rect("#loginSubmitBtn")
        };
      });
      expect(artworkLayout.stage.x).toBeLessThanOrEqual(1);
      expect(artworkLayout.stage.width).toBeGreaterThanOrEqual(artworkLayout.viewport.width - 1);
      expect(artworkLayout.artwork.width).toBeGreaterThan(0);
      expect(artworkLayout.artwork.height).toBeGreaterThan(0);
      expect(artworkLayout.stage.y).toBeLessThanOrEqual(1);
      expect(artworkLayout.stage.height).toBeGreaterThanOrEqual(artworkLayout.viewport.height - 1);
      expect(artworkLayout.artwork.x).toBeCloseTo(0, 0);
      expect(artworkLayout.artwork.y).toBeCloseTo(0, 0);
      expect(artworkLayout.artwork.width).toBeCloseTo(artworkLayout.viewport.width, 0);
      expect(artworkLayout.artwork.height).toBeCloseTo(artworkLayout.viewport.height, 0);
      expect(artworkLayout.card.x).toBeCloseTo(0, 0);
      expect(artworkLayout.card.y).toBeCloseTo(0, 0);
      expect(artworkLayout.card.width).toBeCloseTo(artworkLayout.viewport.width, 0);
      expect(artworkLayout.card.height).toBeCloseTo(artworkLayout.viewport.height, 0);
      expect(artworkLayout.form.y).toBeGreaterThan(artworkLayout.viewport.height * 0.43);
      expect(artworkLayout.form.bottom).toBeLessThan(artworkLayout.viewport.height * 0.71);
      const imageFit = await page.locator(".sl-background-art").evaluate(img => getComputedStyle(img).objectFit);
      expect(imageFit).toBe("fill");
      const backdropContent = await page.locator(".sl-stage").evaluate(el => getComputedStyle(el, "::before").content);
      expect(backdropContent).toBe("none");
      const loadedArtwork = await page.locator(".sl-background-art").evaluate(img => ({
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight
      }));
      expect(loadedArtwork).toEqual({ naturalWidth: 768, naturalHeight: 1376 });
      mkdirSync(path.join(__dirname, "..", "test-results"), { recursive: true });
      await page.screenshot({
        path: path.join(__dirname, "..", "test-results", "ios-login-" + viewport.width + "x" + viewport.height + ".png"),
        fullPage: true
      });
      expect(Math.abs((artworkLayout.card.x + artworkLayout.card.width / 2) - artworkLayout.viewport.width / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs((artworkLayout.card.y + artworkLayout.card.height / 2) - artworkLayout.viewport.height / 2)).toBeLessThanOrEqual(1);
      for (const control of [artworkLayout.form, artworkLayout.input, artworkLayout.button]) {
        expect(control.x).toBeGreaterThanOrEqual(artworkLayout.card.x - 1);
        expect(control.right).toBeLessThanOrEqual(artworkLayout.card.right + 1);
        expect(control.y).toBeGreaterThanOrEqual(artworkLayout.card.y - 1);
        expect(control.bottom).toBeLessThanOrEqual(artworkLayout.card.bottom + 1);
      }

      await input.tap();
      await expect(input).toBeFocused();
      await expect(page.locator("#loginView")).toHaveClass(/login-keyboard-open/);
      await page.keyboard.type("01234");
      await expect(input).toHaveValue("01234");

      const raisedLayout = await page.locator("#schoolLoginForm").evaluate(form => {
        const button = document.getElementById("loginSubmitBtn");
        const formRect = form.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        return {
          formTop: formRect.top,
          buttonBottom: buttonRect.bottom,
          viewportHeight: window.innerHeight
        };
      });
      expect(raisedLayout.formTop).toBeLessThan(raisedLayout.viewportHeight * 0.44);
      expect(raisedLayout.buttonBottom).toBeLessThan(raisedLayout.viewportHeight * 0.62);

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
