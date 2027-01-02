const { test, expect } = require("@playwright/test");

const previewUrl =
  process.env.PREVIEW_URL ||
  "https://refactor-reserve-ui-phase2.student-absence-system.pages.dev/";

test("PR branch preview serves the actual school app without touching production", async ({ page, request }) => {
  test.setTimeout(180_000);
  let ready = false;
  let lastStatus = "no response";
  for (let attempt = 0; attempt < 24; attempt += 1) {
    try {
      const response = await request.get(previewUrl, { timeout: 10_000 });
      lastStatus = String(response.status());
      if (response.status() === 200) { ready = true; break; }
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  expect(ready, `PR preview did not become ready. Last result: ${lastStatus}`).toBe(true);

  const errors = [];
  const productionRequests = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", req => {
    if (/^https:\/\/ylsocrvwqibptuwfzbke\.supabase\.co(?:\/|$)/i.test(req.url())) {
      productionRequests.push({ method: req.method(), url: req.url() });
    }
  });
  const response = await page.goto(previewUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  expect(response?.status()).toBe(200);
  await expect(page.locator("body")).toBeVisible();
  await page.waitForTimeout(4_000);
  await expect(page.getByRole("region", { name: "بوابة تسجيل الدخول" }), "The school login gate must render").toBeVisible();
  await expect(page.getByRole("textbox", { name: "أدخل الرقم السري" }), "The real PIN input must be available").toBeVisible();
  await expect(page.getByRole("button", { name: "تسجيل الدخول" }), "The real login button must be available").toBeVisible();
  expect(await page.title(), "The preview must return an HTML document title").not.toBe("");
  await page.screenshot({ path: "test-results/reserve-pr-preview.png", fullPage: true, animations: "disabled" });
  expect(productionRequests, "The PR preview must not call the production Supabase project").toEqual([]);
  expect(errors, "The PR preview must not throw uncaught page errors on initial load").toEqual([]);

  const previewDataRequestsBeforeEntry = productionRequests.length;
  await expect(page.getByRole("button", { name: "دخول تجريبي إلى لوحة توزيع الاحتياط" })).toBeVisible();
  await page.getByRole("button", { name: "دخول تجريبي إلى لوحة توزيع الاحتياط" }).click();
  await expect(page.locator("#substitutionView")).toBeVisible();
  await expect(page.locator(".reserve-preview-banner")).toContainText("وضع المعاينة التجريبي");
  await expect(page.locator("[data-reserve-preview-teacher]")).toHaveCount(3);
  await page.locator("[data-reserve-preview-teacher]").first().check();
  await expect(page.locator("#substitutionSelectedCount")).toHaveText("1 محدد");
  await expect(page.locator("#substitutionGenerateButton")).toBeDisabled();
  await expect(page.locator("#substitutionSaveButton")).toBeDisabled();
  await expect(page.locator("#substitutionWhatsappButton")).toBeDisabled();
  await expect(page.locator("#substitutionPdfButton")).toBeDisabled();
  await page.waitForTimeout(750);
  expect(productionRequests.slice(previewDataRequestsBeforeEntry), "Demo entry must not call production Supabase").toEqual([]);
  await page.screenshot({ path: "test-results/reserve-preview-demo-entry.png", fullPage: true, animations: "disabled" });
  expect(errors, "The preview demo entry must not throw uncaught page errors").toEqual([]);
  console.log(`Preview: ${previewUrl}; demo entry opened, three local-only teacher fixtures rendered, save actions disabled; page errors: ${JSON.stringify(errors)}`);
});
