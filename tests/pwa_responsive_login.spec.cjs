const { test, expect } = require("@playwright/test");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const source = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function styleBlock(id) {
  const start = source.indexOf(`<style id="${id}">`);
  if (start < 0) throw new Error(`Missing style block: ${id}`);
  const end = source.indexOf("</style>", start);
  if (end < 0) throw new Error(`Unclosed style block: ${id}`);
  return source.slice(start, end + "</style>".length);
}

function divElementById(id) {
  const start = source.indexOf(`<div id="${id}"`);
  if (start < 0) throw new Error(`Missing element: ${id}`);
  const tags = /<\/?div\b[^>]*>/gi;
  tags.lastIndex = start;
  let depth = 0;
  let match;
  while ((match = tags.exec(source))) {
    if (match[0].startsWith("</")) depth -= 1;
    else if (!match[0].endsWith("/>")) depth += 1;
    if (depth === 0) return source.slice(start, tags.lastIndex);
  }
  throw new Error(`Unclosed element: ${id}`);
}

const loginMarkup = divElementById("loginView");
const fixture = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  ${styleBlock("login-first-paint")}
  ${styleBlock("premium-pin-login-style")}
  ${styleBlock("premium-pin-responsive-layout")}
  ${styleBlock("traditional-native-pin-login")}
  ${styleBlock("school-login-clean-background-layout")}
  ${styleBlock("school-login-auth-hidden-guard")}
  ${styleBlock("school-login-fullscreen-mobile")}
  <style>.hidden{display:none!important}</style>
</head>
<body class="login-mode">
  <main>
    ${loginMarkup}
    <section id="dashboardSelectionView" class="hidden" style="min-height:160px">لوحة التطبيق الرئيسية</section>
  </main>
</body>
</html>`;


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
  test(`Traditional PIN login layout — ${viewport.label}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.setContent(fixture, { waitUntil: "domcontentloaded" });

    const metrics = await page.evaluate(() => {
      const rect = (selector) => {
        const element = document.querySelector(selector);
        const box = element.getBoundingClientRect();
        return { width: box.width, height: box.height, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      };
      const css = (selector) => getComputedStyle(document.querySelector(selector));
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        bodyScrollWidth: document.body.scrollWidth,
        root: rect("#loginView"),
        main: rect("main"),
        stage: rect(".sl-stage"),
        image: rect(".sl-background-art"),
        card: rect(".sl-card"),
        form: rect(".sl-form"),
        input: rect("#schoolLoginPinInput"),
        button: rect("#loginSubmitBtn"),
        inputMode: document.querySelector("#schoolLoginPinInput").getAttribute("inputmode"),
        inputType: document.querySelector("#schoolLoginPinInput").type,
        titleFont: parseFloat(css(".sl-title").fontSize),
        bodyOverflowY: css("body").overflowY,
        mainOverflowY: css("main").overflowY,
        cardDisplay: css(".sl-card").display,
        imageObjectFit: css(".sl-background-art").objectFit,
        stageBackdrop: getComputedStyle(document.querySelector(".sl-stage"), "::before").backgroundImage
      };
    });

    expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(viewport.width + 1);

    expect(metrics.root.left).toBeGreaterThanOrEqual(-1);
    expect(metrics.root.right).toBeLessThanOrEqual(viewport.width + 1);

    const landscapePhone = viewport.width > viewport.height && viewport.height <= 600 && viewport.width <= 900;
    expect(metrics.input.height).toBeGreaterThanOrEqual(landscapePhone ? 44 : 48);
    expect(metrics.button.height).toBeGreaterThanOrEqual(landscapePhone ? 46 : 48);
    expect(metrics.inputMode).toBe("numeric");
    expect(metrics.inputType).toBe("password");
    expect(metrics.titleFont).toBeGreaterThanOrEqual(18);

    expect(metrics.cardDisplay).toBe("block");

    const fullBleed = viewport.width <= 900 || viewport.height <= 600;
    if (fullBleed) {
      expect(metrics.main.left).toBeCloseTo(0, 0);
      expect(metrics.main.top).toBeCloseTo(0, 0);
      expect(metrics.main.width).toBeCloseTo(viewport.width, 0);
      expect(metrics.root.left).toBeCloseTo(0, 0);
      expect(metrics.root.top).toBeCloseTo(0, 0);
      expect(metrics.root.width).toBeCloseTo(viewport.width, 0);
      expect(metrics.root.height).toBeCloseTo(viewport.height, 0);
      expect(metrics.stage.left).toBeCloseTo(0, 0);
      expect(metrics.stage.top).toBeCloseTo(0, 0);
      expect(metrics.stage.width).toBeCloseTo(viewport.width, 0);
      expect(metrics.stage.height).toBeCloseTo(viewport.height, 0);
      expect(metrics.image.left).toBeCloseTo(0, 0);
      expect(metrics.image.top).toBeCloseTo(0, 0);
      expect(metrics.image.width).toBeCloseTo(viewport.width, 0);
      expect(metrics.image.height).toBeCloseTo(viewport.height, 0);
      expect(metrics.imageObjectFit).toBe("fill");
      expect(metrics.stageBackdrop).not.toContain("1796025364571.jpeg");
      expect(metrics.bodyOverflowY).toBe("hidden");
      expect(metrics.mainOverflowY).toBe("hidden");
      expect(metrics.form.top).toBeGreaterThan(viewport.height * 0.43);
      expect(metrics.form.bottom).toBeLessThan(viewport.height * 0.71);
      // The original image and real login card both cover the complete viewport.
      expect(metrics.image.left).toBeCloseTo(0, 0);
      expect(metrics.image.top).toBeCloseTo(0, 0);
      expect(metrics.image.width).toBeCloseTo(viewport.width, 0);
      expect(metrics.image.height).toBeCloseTo(viewport.height, 0);
      expect(metrics.card.left).toBeCloseTo(0, 0);
      expect(metrics.card.top).toBeCloseTo(0, 0);
      expect(metrics.card.width).toBeCloseTo(viewport.width, 0);
      expect(metrics.card.height).toBeCloseTo(viewport.height, 0);
      expect(metrics.input.width).toBeGreaterThan(viewport.width * 0.4);
      expect(metrics.button.width).toBeGreaterThan(viewport.width * 0.4);
      expect(metrics.input.left).toBeGreaterThanOrEqual(-1);
      expect(metrics.input.right).toBeLessThanOrEqual(viewport.width + 1);
      expect(metrics.button.left).toBeGreaterThanOrEqual(-1);
      expect(metrics.button.right).toBeLessThanOrEqual(viewport.width + 1);
    } else if (viewport.width < 760) {
      expect(metrics.root.width).toBeGreaterThan(viewport.width * 0.85);
      expect(metrics.input.width).toBeGreaterThan(viewport.width * 0.65);
      expect(metrics.button.width).toBeGreaterThan(viewport.width * 0.65);
      expect(metrics.root.width).toBeLessThanOrEqual(viewport.width + 1);
    } else {
      expect(metrics.root.width).toBeGreaterThan(0);
      expect(metrics.root.width).toBeLessThanOrEqual(430);
      expect(metrics.input.width).toBeGreaterThan(330);
      expect(metrics.button.width).toBeGreaterThan(330);
    }
    await page.locator("#schoolLoginPinInput").focus();
    expect(await page.locator("#schoolLoginPinInput").evaluate((el) => document.activeElement === el)).toBe(true);
    await page.screenshot({
      path: path.join(__dirname, "..", "test-results", `traditional-login-${viewport.width}x${viewport.height}.png`),
      fullPage: true
    });
  });
}

test("successful authentication hides the full login artwork before showing the dashboard", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.setContent(fixture, { waitUntil: "domcontentloaded" });

  await expect(page.locator("#loginView")).toBeVisible();
  await expect(page.locator(".sl-background-art")).toBeVisible();
  await expect(page.locator("#dashboardSelectionView")).toBeHidden();

  // Match the state changes performed by the existing successful-login path.
  await page.evaluate(() => {
    document.body.classList.remove("login-mode");
    document.getElementById("loginView").classList.add("hidden");
    document.getElementById("dashboardSelectionView").classList.remove("hidden");
  });

  await expect(page.locator("#loginView")).toBeHidden();
  await expect(page.locator(".sl-background-art")).toBeHidden();
  await expect(page.locator("#dashboardSelectionView")).toBeVisible();

  const dashboardTop = await page.locator("#dashboardSelectionView").evaluate((element) => element.getBoundingClientRect().top);
  expect(dashboardTop).toBeLessThanOrEqual(1);
});
