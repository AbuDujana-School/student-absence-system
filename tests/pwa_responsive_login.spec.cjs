const { test, expect } = require("@playwright/test");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const source = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const imageData = readFileSync(path.join(__dirname, "..", "assets", "1796025364571.jpg")).toString("base64");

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
  <style>.hidden{display:none!important}</style>
  ${styleBlock("login-first-paint")}
  ${styleBlock("premium-pin-login-style")}
  ${styleBlock("premium-pin-responsive-layout")}
  ${styleBlock("traditional-native-pin-login")}
  ${styleBlock("school-login-image-overlay").replace("./assets/1796025364571.jpg", `data:image/jpeg;base64,${imageData}`)}
</head>
<body class="login-mode">
  <main>${loginMarkup}</main>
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
        stage: rect("#loginView .sl-stage"),
        main: rect("main"),
        card: rect(".sl-card"),
        input: rect("#schoolLoginPinInput"),
        button: rect("#loginSubmitBtn"),
        inputMode: document.querySelector("#schoolLoginPinInput").getAttribute("inputmode"),
        inputType: document.querySelector("#schoolLoginPinInput").type,
        titleFont: parseFloat(css(".sl-title").fontSize),
        bodyOverflowY: css("body").overflowY,
        mainOverflowY: css("main").overflowY,
        cardDisplay: css(".sl-card").display,
        backgroundImage: css("#loginView .sl-stage").backgroundImage,
        inputReceivesTouch: (() => { const el=document.querySelector("#schoolLoginPinInput"); const r=el.getBoundingClientRect(); const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2); return hit===el||el.contains(hit); })(),
        buttonReceivesTouch: (() => { const el=document.querySelector("#loginSubmitBtn"); const r=el.getBoundingClientRect(); const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2); return hit===el||el.contains(hit); })()
      };
    });

    expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(viewport.width + 1);

    expect(metrics.root.left).toBeGreaterThanOrEqual(-1);
    expect(metrics.root.right).toBeLessThanOrEqual(viewport.width + 1);

    expect(metrics.input.height).toBeGreaterThanOrEqual(50);
    expect(metrics.button.height).toBeGreaterThanOrEqual(50);
    expect(metrics.stage.height).toBeGreaterThan(0);
    expect(metrics.inputReceivesTouch).toBe(true);
    expect(metrics.buttonReceivesTouch).toBe(true);
    expect(metrics.backgroundImage).toContain("data:image/jpeg;base64");
    expect(metrics.inputMode).toBe("numeric");
    expect(metrics.inputType).toBe("password");
    expect(metrics.titleFont).toBeGreaterThanOrEqual(18);
    expect(metrics.bodyOverflowY).not.toBe("hidden");
    expect(metrics.mainOverflowY).not.toBe("hidden");
    expect(metrics.cardDisplay).toBe("block");

    if (viewport.width < 760 || viewport.height < 500) {
      expect(metrics.root.width).toBeGreaterThan(viewport.width * 0.85);
      expect(metrics.input.width).toBeGreaterThan(viewport.width < 760 ? viewport.width * 0.65 : 150);
      expect(metrics.button.width).toBeGreaterThan(viewport.width < 760 ? viewport.width * 0.65 : 150);
      expect(metrics.root.width).toBeLessThanOrEqual(viewport.width + 1);
    } else {
      expect(metrics.root.width).toBeGreaterThan(500);
      expect(metrics.input.width).toBeGreaterThan(280);
      expect(metrics.button.width).toBeGreaterThan(280);
    }
    await page.locator("#schoolLoginPinInput").focus();
    expect(await page.locator("#schoolLoginPinInput").evaluate((el) => document.activeElement === el)).toBe(true);
    await page.screenshot({
      path: path.join(__dirname, "..", "test-results", `traditional-login-${viewport.width}x${viewport.height}.png`),
      fullPage: true
    });
  });
}
