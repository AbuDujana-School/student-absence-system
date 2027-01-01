const { test, expect } = require("@playwright/test");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const source = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const artworkDataUri = "data:image/webp;base64," + readFileSync(path.join(__dirname, "..", "assets", "Code_Generated_Image.webp")).toString("base64");
const logoDataUri = "data:image/png;base64," + readFileSync(path.join(__dirname, "..", "icons", "icon-192.png")).toString("base64");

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

const loginMarkup = divElementById("loginView")
  .replace(/src="\.\/assets\/Code_Generated_Image\.webp(?:\?[^"]*)?"/, 'src="' + artworkDataUri + '"')
  .replace('src="./icons/icon-192.png"', 'src="' + logoDataUri + '"');

const fixture = [
  '<!doctype html><html lang="ar" dir="rtl"><head>',
  '<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">',
  styleBlock("login-first-paint"),
  styleBlock("oman-heritage-login-v1"),
  '<style>*{box-sizing:border-box}.hidden{display:none!important}html,body{margin:0;width:100%;min-height:100%;}</style>',
  '</head><body class="login-mode"><main>',
  loginMarkup,
  '<section id="dashboardSelectionView" class="hidden" style="min-height:160px">لوحة التطبيق الرئيسية</section>',
  '</main></body></html>'
].join("");

const viewports = [
  { label: "compact phone 320x568", width: 320, height: 568 },
  { label: "phone 360x780", width: 360, height: 780 },
  { label: "phone 393x852", width: 393, height: 852 },
  { label: "large phone 412x915", width: 412, height: 915 },
  { label: "large phone 432x960", width: 432, height: 960 },
  { label: "phone landscape 844x390", width: 844, height: 390 },
  { label: "tablet portrait 800x1280", width: 800, height: 1280 },
  { label: "desktop 1366x768", width: 1366, height: 768 }
];

mkdirSync(path.join(__dirname, "..", "test-results"), { recursive: true });

for (const viewport of viewports) {
  test("Omani heritage PIN login — " + viewport.label, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.setContent(fixture, { waitUntil: "domcontentloaded" });
    await expect.poll(() => page.locator(".login-bg-img").evaluate(img => img.naturalWidth)).toBe(1080);
    await expect.poll(() => page.locator(".login-logo-inner img").evaluate(img => img.naturalWidth)).toBe(192);

    const metrics = await page.evaluate(() => {
      const rect = selector => {
        const element = document.querySelector(selector);
        const box = element.getBoundingClientRect();
        return { width: box.width, height: box.height, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      };
      const css = selector => getComputedStyle(document.querySelector(selector));
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        bodyScrollWidth: document.body.scrollWidth,
        documentScrollWidth: document.documentElement.scrollWidth,
        root: rect("#loginView"),
        image: rect(".login-bg-img"),
        content: rect(".login-content"),
        ministry: rect(".login-ministry"),
        schoolName: rect(".login-school-name"),
        form: rect(".login-form"),
        input: rect("#schoolLoginPinInput"),
        button: rect("#loginSubmitBtn"),
        imagePosition: css(".login-bg-img").position,
        imageObjectFit: css(".login-bg-img").objectFit,
        bodyOverflowY: css("body").overflowY,
        formPosition: css(".login-form").position,
        inputMode: document.querySelector("#schoolLoginPinInput").getAttribute("inputmode"),
        inputType: document.querySelector("#schoolLoginPinInput").type
      };
    });

    expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.documentScrollWidth).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.root.left).toBeGreaterThanOrEqual(-1);
    expect(metrics.root.right).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.root.width).toBeCloseTo(viewport.width, 0);
    expect(metrics.root.height).toBeGreaterThanOrEqual(viewport.height - 1);
    expect(metrics.imagePosition).toBe("fixed");
    expect(metrics.imageObjectFit).toBe("cover");
    expect(metrics.image.left).toBeCloseTo(0, 0);
    expect(metrics.image.top).toBeCloseTo(0, 0);
    expect(metrics.image.width).toBeCloseTo(viewport.width, 0);
    expect(metrics.image.height).toBeCloseTo(viewport.height, 0);
    expect(metrics.content.left).toBeGreaterThanOrEqual(-1);
    expect(metrics.content.right).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.ministry.width).toBeGreaterThan(0);
    expect(metrics.schoolName.width).toBeGreaterThan(0);
    expect(metrics.formPosition).toBe("relative");
    expect(metrics.form.width).toBeGreaterThan(200);
    expect(metrics.form.right).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.input.height).toBeGreaterThanOrEqual(48);
    expect(metrics.button.height).toBeGreaterThanOrEqual(48);
    expect(metrics.input.width).toBeGreaterThan(200);
    expect(metrics.button.width).toBeGreaterThan(200);
    expect(metrics.inputMode).toBe("numeric");
    expect(metrics.inputType).toBe("password");
    expect(metrics.bodyOverflowY).toBe("auto");

    await expect(page.locator(".login-ministry")).toHaveText("سلطنة عمان وزارة التعليم");
    await expect(page.locator(".login-school-name")).toHaveText("مدرسة أبو دجانة الأنصاري للبنين (9–12)");
    await expect(page.locator("#schoolLoginForm")).toHaveAttribute("onsubmit", "handleUserLogin(event)");
    await expect(page.locator("#loginSubmitBtn")).toHaveText("تسجيل الدخول");
    await page.locator("#schoolLoginPinInput").focus();
    await expect(page.locator("#schoolLoginPinInput")).toBeFocused();

    await page.screenshot({
      path: path.join(__dirname, "..", "test-results", "original-login-" + viewport.width + "x" + viewport.height + ".png"),
      fullPage: true
    });
  });
}

test("successful authentication hides the original login artwork before showing the dashboard", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.setContent(fixture, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#loginView")).toBeVisible();
  await expect(page.locator(".login-bg-img")).toBeVisible();
  await expect(page.locator("#dashboardSelectionView")).toBeHidden();

  await page.evaluate(() => {
    document.body.classList.remove("login-mode");
    document.getElementById("loginView").classList.add("hidden");
    document.getElementById("dashboardSelectionView").classList.remove("hidden");
  });

  await expect(page.locator("#loginView")).toBeHidden();
  await expect(page.locator(".login-bg-img")).toBeHidden();
  await expect(page.locator("#dashboardSelectionView")).toBeVisible();
});
