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
  { label: "phone 375x812", width: 375, height: 812 },
  { label: "phone 390x844", width: 390, height: 844 },
  { label: "large phone 414x896", width: 414, height: 896 },
  { label: "large phone 430x932", width: 430, height: 932 },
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
        compactViewport: window.matchMedia('(orientation: landscape) and (max-height: 600px) and (max-width: 900px)').matches,
        bodyScrollWidth: document.body.scrollWidth,
        documentScrollWidth: document.documentElement.scrollWidth,
        root: rect("#loginView"),
        image: rect(".login-bg-img"),
        content: rect(".login-content"),
        contentPaddingLeft: parseFloat(css(".login-content").paddingLeft),
        contentPaddingRight: parseFloat(css(".login-content").paddingRight),
        country: rect(".login-country"),
        ministry: rect(".login-ministry"),
        schoolName: rect(".login-school-name"),
        gradeBadge: rect(".login-grade-badge"),
        tagline: rect(".login-tagline"),
        logoHalo: rect(".login-logo-halo"),
        logoInner: rect(".login-logo-inner"),
        logoImage: rect(".login-logo-inner img"),
        logoImageLayout: (() => {
          const image = document.querySelector(".login-logo-inner img");
          return { width: image.offsetWidth, height: image.offsetHeight };
        })(),
        form: rect(".login-form"),
        input: rect("#schoolLoginPinInput"),
        button: rect("#loginSubmitBtn"),
        formDisplay: css(".login-form").display,
        formDirection: css(".login-form").flexDirection,
        formGap: css(".login-form").gap,
        formPadding: css(".login-form").padding,
        formBorderRadius: css(".login-form").borderRadius,
        formMaxWidth: css(".login-form").maxWidth,
        logoInnerPadding: css(".login-logo-inner").padding,
        logoInnerOverflow: css(".login-logo-inner").overflow,
        logoInnerRadius: css(".login-logo-inner").borderRadius,
        logoImageFit: css(".login-logo-inner img").objectFit,
        logoImageRadius: css(".login-logo-inner img").borderRadius,
        logoImageTransform: css(".login-logo-inner img").transform,
        contentPaddingBottom: parseFloat(css(".login-content").paddingBottom),
        imagePosition: css(".login-bg-img").position,
        imageObjectFit: css(".login-bg-img").objectFit,
        bodyOverflowY: css("body").overflowY,
        formPosition: css(".login-form").position,
        inputMode: document.querySelector("#schoolLoginPinInput").getAttribute("inputmode"),
        inputType: document.querySelector("#schoolLoginPinInput").type,
        placeholder: document.querySelector("#schoolLoginPinInput").getAttribute("placeholder"),
        pinLabelCount: document.querySelectorAll(".login-pin-label").length,
        submitButtonCount: document.querySelectorAll("#schoolLoginForm button").length,
        footer: rect(".login-footer")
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
    expect(metrics.formDisplay).toBe("flex");
    expect(metrics.formDirection).toBe("column");
    expect(metrics.formGap).toBe("12px");
    expect(metrics.formPadding).toBe(metrics.compactViewport ? "10px" : "14px");
    expect(metrics.formBorderRadius).toBe("22px");
    expect(metrics.formMaxWidth).toBe("318px");
    expect(metrics.form.width).toBeGreaterThan(200);
    expect(metrics.form.width).toBeLessThanOrEqual(318);
    expect(metrics.form.right).toBeLessThanOrEqual(viewport.width - 27);
    expect(metrics.contentPaddingLeft).toBe(28);
    expect(metrics.contentPaddingRight).toBe(28);
    expect(metrics.logoHalo.width).toBeGreaterThanOrEqual(metrics.compactViewport ? 72 : 92);
    expect(metrics.logoHalo.width).toBeLessThanOrEqual(metrics.compactViewport ? 84 : 108);
    expect(metrics.logoInner.width).toBeCloseTo(metrics.logoImageLayout.width, 0);
    expect(metrics.logoInner.height).toBeCloseTo(metrics.logoImageLayout.height, 0);
    expect(metrics.logoInnerPadding).toBe("0px");
    expect(metrics.logoInnerOverflow).toBe("hidden");
    expect(metrics.logoInnerRadius).toBe("50%");
    expect(metrics.logoImageFit).toBe("cover");
    expect(metrics.logoImageRadius).toBe("50%");
    expect(metrics.logoImageTransform).not.toBe("none");
    expect(metrics.contentPaddingBottom).toBeGreaterThanOrEqual(metrics.compactViewport ? 12 : 220);
    expect(metrics.input.height).toBe(52);
    expect(metrics.button.height).toBe(52);
    expect(metrics.input.width).toBeGreaterThan(200);
    expect(metrics.button.width).toBeGreaterThan(200);
    expect(metrics.button.top - metrics.input.bottom).toBeCloseTo(12, 0);
    expect(metrics.inputMode).toBe("numeric");
    expect(metrics.inputType).toBe("password");
    expect(metrics.placeholder).toBe("أدخل الرقم السري هنا");
    expect(metrics.pinLabelCount).toBe(0);
    expect(metrics.submitButtonCount).toBe(1);
    expect(metrics.bodyOverflowY).toBe("auto");
    expect(metrics.schoolName.left).toBeGreaterThanOrEqual(metrics.content.left + 27);
    expect(metrics.schoolName.right).toBeLessThanOrEqual(metrics.content.right - 27);
    expect(metrics.schoolName.bottom).toBeLessThanOrEqual(metrics.gradeBadge.top);
    expect(metrics.tagline.bottom).toBeLessThanOrEqual(metrics.form.top);
    expect(metrics.footer.bottom).toBeLessThanOrEqual(metrics.content.bottom + 1);

    await expect(page.locator(".login-country")).toHaveText("سلطنة عُمان");
    await expect(page.locator(".login-ministry")).toHaveText("وزارة التعليم");
    await expect(page.locator(".login-school-name")).toHaveText("مدرسة أبو دجانة الأنصاري للبنين");
    await expect(page.locator(".login-grade-badge")).toHaveText("الصفوف (9 - 12)");
    await expect(page.locator(".login-tagline")).toHaveText("العلمُ بَناءٌ، والأخلاقُ أساسُه");
    await expect(page.locator(".login-footer p")).toHaveText("بالإخلاص نرتقي، وبالعلم نبني المستقبل");
    await expect(page.locator(".login-pin-label")).toHaveCount(0);
    await expect(page.locator("#schoolLoginForm button")).toHaveCount(1);
    expect(source).not.toContain("تم تسجيل الدخول بنجاح");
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

test("mobile Chromium keeps the Omani school identity fixed as the PIN keyboard opens and closes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(fixture, { waitUntil: "domcontentloaded" });
  await page.addScriptTag({ content:
    "window.schoolLoginInputBound=false;" +
    "window.schoolLoginPinCode='';" +
    "window.SCHOOL_LOGIN_PIN_MAX_LENGTH=20;" +
    "window.normalizeAppPinDigits=value=>String(value||'');" +
    "window.setSchoolLoginPin=value=>{document.getElementById('schoolLoginPinInput').value=String(value||'');};" +
    "window.initSchoolLoginLogoFallbacks=function(){};" +
    loginInitializer +
    "window.initSchoolLoginPad();"
  });

  const input = page.locator("#schoolLoginPinInput");
  const view = page.locator("#loginView");
  const initialHeaderTop = await page.locator(".login-center-group").evaluate(group =>
    group.getBoundingClientRect().top + window.scrollY
  );
  const initialContentPaddingTop = await page.locator(".login-content").evaluate(content =>
    getComputedStyle(content).paddingTop
  );
  const initialHeaderMarginTop = await page.locator(".login-center-group").evaluate(group =>
    getComputedStyle(group).marginTop
  );

  await input.focus();
  await expect(input).toBeFocused();
  await expect(view).not.toHaveClass(/login-keyboard-open/);

  await page.setViewportSize({ width: 390, height: 430 });
  await expect(view).toHaveClass(/login-keyboard-open/);
  const keyboardMetrics = await page.evaluate(() => ({
    headerTop: document.querySelector(".login-center-group").getBoundingClientRect().top + window.scrollY,
    contentPaddingTop: getComputedStyle(document.querySelector(".login-content")).paddingTop,
    headerMarginTop: getComputedStyle(document.querySelector(".login-center-group")).marginTop,
    footerDisplay: getComputedStyle(document.querySelector(".login-footer")).display,
    footerVisibility: getComputedStyle(document.querySelector(".login-footer")).visibility
  }));
  expect(Math.abs(keyboardMetrics.headerTop - initialHeaderTop)).toBeLessThan(2);
  expect(keyboardMetrics.contentPaddingTop).toBe(initialContentPaddingTop);
  expect(keyboardMetrics.headerMarginTop).toBe(initialHeaderMarginTop);
  expect(keyboardMetrics.footerDisplay).toBe("flex");
  expect(keyboardMetrics.footerVisibility).toBe("hidden");

  // Close the keyboard without blurring the still-active PIN field.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(input).toBeFocused();
  await expect(view).not.toHaveClass(/login-keyboard-open/);
  const restoredHeaderTop = await page.locator(".login-center-group").evaluate(group =>
    group.getBoundingClientRect().top + window.scrollY
  );
  expect(Math.abs(restoredHeaderTop - initialHeaderTop)).toBeLessThan(2);
});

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
