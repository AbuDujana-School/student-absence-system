const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const styleStart = source.indexOf('<style id="attendance-entry-redesign">');
const styleEnd = source.indexOf("</style>", styleStart);
if (styleStart < 0 || styleEnd <= styleStart) throw new Error("Attendance entry CSS block was not found.");
const attendanceCss = source.slice(styleStart, styleEnd + "</style>".length);
const statuses = [
  ["present", "حاضر"], ["absent", "غائب"], ["late", "متأخر"],
  ["escape", "متسرب"], ["outside", "خارج"], ["excused", "مستأذن"]
];
const longName = "طالب تجريبي بن عبدالله بن سالم القويطعي";

function cardMarkup(student, selectedStatus) {
  const buttons = statuses.map(([key, label]) =>
    `<button type="button" class="status-btn att-status-btn ${key === selectedStatus ? "is-active" : "is-inactive"}" data-status="${key}" aria-pressed="${key === selectedStatus}">${label}</button>`
  ).join("");
  return `<div class="student-row att-student-card" data-student="${student}" data-current-status="${selectedStatus}">
    <div class="att-name-capsule"><i class="fa-solid fa-graduation-cap" aria-hidden="true"></i><h2>${student}</h2></div>
    <div class="att-status-row">${buttons}</div>
  </div>`;
}

function fixtureHtml(dark = false) {
  return `<!doctype html><html lang="ar" dir="rtl" class="${dark ? "dark" : ""}">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <style>html,body{margin:0;min-height:100%;font-family:Arial,sans-serif}.fa-solid{display:inline-block}</style>${attendanceCss}</head>
  <body><main id="attendanceView" class="att-entry-screen">
    <select id="sessionPeriodSelect" hidden><option>1</option></select>
    <div class="att-content">
      <div class="att-topbar" dir="rtl">
        <button class="att-no-absence-btn">✓ لا غائب</button>
        <button class="att-period-pill">الحصة الأولى</button>
        <button class="att-back-btn">عودة</button>
      </div>
      <div class="att-class-context"><h2>رصد الصف 9/1</h2><p>التاريخ: 2027-01-01 | الحصة 1</p></div>
      <section class="att-panel">
        <div class="att-panel-heading"><h3>قائمة الطلاب</h3><span class="att-total-count">إجمالي: 6</span></div>
        <div id="liveStatsBar" class="att-stats-grid">
          ${statuses.map(([key,label]) => `<button class="att-stat-btn" data-filter-status="${key}" aria-pressed="false"><span>${label}</span><strong>1</strong></button>`).join("")}
        </div>
        <div class="att-search-row"><div class="att-search-wrap"><input id="attendanceSearch" placeholder="بحث عن طالب"><button id="attendanceSearchClear" hidden>×</button></div><button class="att-all-present-btn">الكل حاضر</button></div>
        <div id="studentsListContainer" class="att-students-list">
          ${statuses.map(([key]) => cardMarkup(longName, key)).join("")}
        </div>
      </section>
    </div>
    <div class="att-save-footer"><div id="attendanceSaveState" class="att-save-state" data-save-state="saved"><span>جميع البيانات محفوظة</span></div><span id="unsavedStatusIndicator" hidden></span>
      <div class="att-save-actions"><button id="undoAttendanceBtn" class="att-undo-btn">تراجع</button><button class="att-save-btn">حفظ الرصد</button></div>
    </div>
  </main></body></html>`;
}

test("attendance cards keep the full name row and six readable one-line status controls at every target viewport", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent(fixtureHtml(false));
  for (const width of [320, 360, 375, 390, 414, 430, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const result = await page.evaluate(() => {
      const screen = document.getElementById("attendanceView");
      const list = document.getElementById("studentsListContainer");
      const rows = [...list.querySelectorAll(".student-row")];
      const cards = rows.map(row => {
        const card = row.getBoundingClientRect();
        const capsule = row.querySelector(".att-name-capsule");
        const name = capsule.querySelector("h2");
        const nameRect = name.getBoundingClientRect();
        const statusRow = row.querySelector(".att-status-row");
        const statusRect = statusRow.getBoundingClientRect();
        const buttons = [...statusRow.querySelectorAll(".att-status-btn")].map(button => {
          const rect = button.getBoundingClientRect();
          const style = getComputedStyle(button);
          return {
            top: rect.top,
            bottom: rect.bottom,
            height: rect.height,
            width: rect.width,
            text: button.textContent.trim(),
            scrollWidth: button.scrollWidth,
            clientWidth: button.clientWidth,
            textFits: button.scrollWidth <= button.clientWidth + 1,
            letterSpacing: style.letterSpacing,
            whiteSpace: style.whiteSpace,
            fontSize: parseFloat(style.fontSize),
            fontWeight: Number(style.fontWeight),
            background: style.backgroundColor,
            color: style.color,
            ariaPressed: button.getAttribute("aria-pressed")
          };
        });
        const style = getComputedStyle(row);
        return {
          top: card.top,
          bottom: card.bottom,
          statusKey: row.dataset.currentStatus,
          height: card.height,
          flexShrink: style.flexShrink,
          minHeight: parseFloat(style.minHeight),
          background: style.backgroundColor,
          accent: getComputedStyle(row).borderRightColor,
          name: {
            width: nameRect.width,
            height: nameRect.height,
            bottom: nameRect.bottom,
            lineHeight: parseFloat(getComputedStyle(name).lineHeight),
            whiteSpace: getComputedStyle(name).whiteSpace,
            fontSize: parseFloat(getComputedStyle(name).fontSize),
            fontWeight: Number(getComputedStyle(name).fontWeight),
            textFits: name.scrollWidth <= name.clientWidth + 1
          },
          status: { top: statusRect.top, bottom: statusRect.bottom, height: statusRect.height },
          buttons
        };
      });
      return {
        viewport: document.documentElement.clientWidth,
        document: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        screen: screen.getBoundingClientRect().width,
        screenOverflowX: getComputedStyle(screen).overflowX,
        list: { clientHeight: list.clientHeight, scrollHeight: list.scrollHeight, overflowY: getComputedStyle(list).overflowY },
        stats: [...document.querySelectorAll("#liveStatsBar .att-stat-btn")].map(button => ({
          status: button.dataset.filterStatus,
          background: getComputedStyle(button).backgroundColor,
          color: getComputedStyle(button).color,
          border: getComputedStyle(button).borderTopColor
        })),
        cards
      };
    });
    expect(result.document, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(result.viewport + 1);
    expect(result.screenOverflowX, "attendance screen must contain horizontal overflow").toBe("hidden");
    expect(result.list.overflowY).toBe("auto");
    expect(result.list.scrollHeight, "the student list must scroll rather than compress its cards").toBeGreaterThan(result.list.clientHeight);
    expect(result.cards.length).toBe(6);
    expect(result.cards.every(card => card.flexShrink === "0" && card.height >= 98), `student cards must not shrink vertically at ${width}px: ${JSON.stringify(result.cards.map(card => ({height:card.height,flexShrink:card.flexShrink}))) }`).toBeTruthy();
    expect(result.cards.every(card =>
      card.name.whiteSpace === "nowrap" &&
      card.name.fontWeight >= 800 &&
      card.name.textFits &&
      card.name.bottom < card.status.top &&
      card.status.bottom <= card.bottom - 4
    ), `every full student name must remain on one visible line above the status row at ${width}px: ${JSON.stringify(result.cards.map(card => ({cardHeight:card.height,flexShrink:card.flexShrink,nameWidth:card.name.width,nameFont:card.name.fontSize,nameFits:card.name.textFits,nameBottom:card.name.bottom,statusTop:card.status.top,statusBottom:card.status.bottom,cardBottom:card.bottom})))}`).toBeTruthy();
    expect(result.cards.every(card => card.status.height >= 36 && card.buttons.length === 6 &&
      card.buttons.every(button =>
        Math.abs(button.top - card.buttons[0].top) <= 1.5 &&
        button.height >= 35 &&
        button.whiteSpace === "nowrap" &&
        button.fontWeight >= 800 &&
        button.fontSize >= 10.5 &&
        button.textFits
      )
    ), `six status controls must remain readable in exactly one row at ${width}px: ${JSON.stringify({statusHeight:result.cards[0]?.status.height,buttons:result.cards[0]?.buttons.map(button => ({text:button.text,top:button.top,height:button.height,width:button.clientWidth,scroll:button.scrollWidth,textFits:button.textFits,font:button.fontSize,weight:button.fontWeight,whiteSpace:button.whiteSpace,letterSpacing:button.letterSpacing}))})}`).toBeTruthy();

    const cardBackgrounds = new Set(result.cards.map(card => card.background));
    const statusAccents = new Set(result.cards.map(card => card.accent));
    const activeButtonBackgrounds = new Set(result.cards.map(card => card.buttons.find(button => button.ariaPressed === "true")?.background));
    expect(cardBackgrounds.size).toBe(6, "each selected status must visibly tint its whole card");
    expect(statusAccents.size).toBe(6, "each selected status must keep its own side accent");
    expect(activeButtonBackgrounds.size).toBe(6, "each active status button must use its own solid status color");
    expect(result.cards.map(card => card.accent)).toEqual([
      "rgb(0, 139, 100)", "rgb(71, 85, 105)", "rgb(217, 119, 6)",
      "rgb(220, 38, 38)", "rgb(147, 51, 234)", "rgb(2, 132, 199)"
    ]);
    expect(result.stats.map(stat => stat.background)).toEqual([
      "rgb(220, 245, 234)", "rgb(226, 232, 240)", "rgb(255, 237, 213)",
      "rgb(254, 226, 226)", "rgb(243, 232, 255)", "rgb(224, 242, 254)"
    ]);
    expect(result.cards.every(card => card.buttons.find(button => button.ariaPressed === "true")?.color === "rgb(255, 255, 255)"),
      "active status labels must stay white and legible").toBeTruthy();
  }

  const previewDir = path.join(__dirname, "..", "test-results", "attendance-entry-gemini-reference");
  fs.mkdirSync(previewDir, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(previewDir, "attendance-entry-390-light.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.screenshot({ path: path.join(previewDir, "attendance-entry-320-light.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: path.join(previewDir, "attendance-entry-390-dark.png"), fullPage: true, animations: "disabled" });
  await page.close();
});

test("selecting a status paints the full student card, right accent and active control", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent(fixtureHtml(false));
  const helperStart = source.indexOf("function attendanceStatusButtonClass(");
  const helperEnd = source.indexOf("let attendanceRenderedSnapshot", helperStart);
  const statusStart = source.indexOf("function setStudentStatus(");
  const statusEnd = source.indexOf("function undoLastAttendanceChange()", statusStart);
  expect(helperStart).toBeGreaterThanOrEqual(0);
  expect(helperEnd).toBeGreaterThan(helperStart);
  expect(statusStart).toBeGreaterThanOrEqual(0);
  expect(statusEnd).toBeGreaterThan(statusStart);
  const helper = source.slice(helperStart, helperEnd);
  const implementation = source.slice(statusStart, statusEnd);

  await page.evaluate(({ helper, implementation, studentName }) => {
    window.selectedClass = "9/1";
    window.currentAttendanceRecord = { [studentName]: "present" };
    window.attendanceUndoStack = [];
    window.attendanceDirty = false;
    window.updateLiveStats = () => {};
    const setStudentStatus = new Function(helper + "\n" + implementation + "\nreturn setStudentStatus;")();
    const row = document.querySelector('#studentsListContainer .student-row[data-student="' + CSS.escape(studentName) + '"]');
    row.querySelectorAll(".att-status-btn").forEach(button => {
      button.addEventListener("click", () => setStudentStatus(studentName, button.dataset.status));
    });
  }, { helper, implementation, studentName: longName });

  const row = page.locator("#studentsListContainer .student-row").first();
  const expected = {
    present: ["rgb(232, 247, 240)", "rgb(0, 139, 100)", "rgb(0, 139, 100)"],
    absent: ["rgb(238, 242, 246)", "rgb(71, 85, 105)", "rgb(47, 67, 86)"],
    late: ["rgb(255, 242, 224)", "rgb(217, 119, 6)", "rgb(217, 119, 6)"],
    escape: ["rgb(253, 236, 236)", "rgb(220, 38, 38)", "rgb(220, 38, 38)"],
    outside: ["rgb(252, 249, 255)", "rgb(147, 51, 234)", "rgb(147, 51, 234)"],
    excused: ["rgb(234, 246, 252)", "rgb(2, 132, 199)", "rgb(2, 132, 199)"]
  };

  for (const status of statuses.map(([key]) => key)) {
    await row.locator('[data-status="' + status + '"]').click();
    await expect(row).toHaveAttribute("data-current-status", status);
    const appearance = await row.evaluate(card => {
      const active = card.querySelector(".att-status-btn.is-active");
      return {
        background: getComputedStyle(card).backgroundColor,
        accent: getComputedStyle(card).borderRightColor,
        activeBackground: getComputedStyle(active).backgroundColor,
        activeColor: getComputedStyle(active).color,
        activePressed: active.getAttribute("aria-pressed")
      };
    });
    await expect.poll(async () => row.evaluate(card => {
      const active = card.querySelector(".att-status-btn.is-active");
      return {
        background: getComputedStyle(card).backgroundColor,
        accent: getComputedStyle(card).borderRightColor,
        activeBackground: getComputedStyle(active).backgroundColor,
        activeColor: getComputedStyle(active).color,
        activePressed: active.getAttribute("aria-pressed")
      };
    }), { timeout: 1500 }).toEqual({
      background: expected[status][0],
      accent: expected[status][1],
      activeBackground: expected[status][2],
      activeColor: "rgb(255, 255, 255)",
      activePressed: "true"
    });
  }

  await page.close();
});

test("sticky save footer remains attached to the viewport while the page scrolls", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 500 } });
  await page.setContent(fixtureHtml(false));
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const geometry = await page.locator(".att-save-footer").evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, height: rect.height, viewport: window.innerHeight, position: getComputedStyle(element).position };
  });
  expect(geometry.position).toBe("sticky");
  expect(Math.abs(geometry.bottom - geometry.viewport)).toBeLessThanOrEqual(3);
  expect(geometry.height).toBeGreaterThan(60);
  await page.close();
});

test("dark mode keeps the name capsule, status controls and sticky save bar high-contrast", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent(fixtureHtml(true));
  const colors = await page.evaluate(() => {
    const name = document.querySelector(".att-name-capsule h2");
    const active = document.querySelector('.att-status-btn[data-status="present"].is-active');
    const inactive = document.querySelector('.att-status-btn[data-status="present"].is-inactive');
    const footer = document.querySelector(".att-save-footer");
    const undo = document.querySelector(".att-undo-btn");
    return {
      name: getComputedStyle(name).color,
      capsule: getComputedStyle(name.parentElement).backgroundImage,
      activeText: getComputedStyle(active).color,
      activeBg: getComputedStyle(active).backgroundColor,
      inactiveText: getComputedStyle(inactive).color,
      footerPosition: getComputedStyle(footer).position,
      footerBg: getComputedStyle(footer).backgroundColor,
      footerBottomPadding: parseFloat(getComputedStyle(footer).paddingBottom),
      undoBg: getComputedStyle(undo).backgroundColor,
      periodBg: getComputedStyle(document.querySelector(".att-period-pill")).backgroundColor,
      periodBorder: getComputedStyle(document.querySelector(".att-period-pill")).borderTopColor,
      backBg: getComputedStyle(document.querySelector(".att-back-btn")).backgroundColor,
      backText: getComputedStyle(document.querySelector(".att-back-btn")).color,
      backBorder: getComputedStyle(document.querySelector(".att-back-btn")).borderTopColor,
      title: getComputedStyle(document.querySelector(".att-panel-heading h3")).color,
      cardBackgrounds: [...document.querySelectorAll("#studentsListContainer .student-row")].map(row => getComputedStyle(row).backgroundColor),
      cardAccents: [...document.querySelectorAll("#studentsListContainer .student-row")].map(row => getComputedStyle(row).borderRightColor),
      transitions: getComputedStyle(document.querySelector(".student-row")).transitionProperty
    };
  });
  expect(colors.name).toBe("rgb(255, 255, 255)");
  expect(colors.capsule).toContain("linear-gradient");
  expect(colors.activeText).toBe("rgb(255, 255, 255)");
  expect(colors.activeBg).toBe("rgb(5, 150, 105)");
  expect(colors.inactiveText).toBe("rgb(167, 243, 208)");
  expect(colors.footerPosition).toBe("sticky");
  expect(colors.footerBg).toBe("rgba(30, 41, 59, 0.98)");
  expect(colors.footerBottomPadding).toBeGreaterThanOrEqual(16);
  expect(colors.undoBg).toBe("rgb(51, 65, 85)");
  expect(colors.periodBg).toBe("rgb(51, 65, 85)");
  expect(colors.periodBorder).toBe("rgb(100, 116, 139)");
  expect(colors.backBg).toBe("rgb(51, 65, 85)");
  expect(colors.backText).toBe("rgb(241, 245, 249)");
  expect(colors.backBorder).toBe("rgb(71, 85, 105)");
  expect(colors.title).toBe("rgb(248, 250, 252)");
  expect(new Set(colors.cardBackgrounds).size).toBe(6);
  expect(new Set(colors.cardAccents).size).toBe(6);
  expect(colors.transitions).toContain("background-color");
  await page.close();
});

test("light mode keeps status text and the green immediate-save control visible", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent(fixtureHtml(false));
  const defaultColors = await page.evaluate(() => ({
    activeBg: getComputedStyle(document.querySelector('.att-status-btn[data-status="present"].is-active')).backgroundColor,
    inactiveText: getComputedStyle(document.querySelector('.att-status-btn[data-status="present"].is-inactive')).color,
    noAbsenceBg: getComputedStyle(document.querySelector(".att-no-absence-btn")).backgroundColor,
    totalText: getComputedStyle(document.querySelector(".att-total-count")).color
  }));
  await page.locator(".att-no-absence-btn").hover();
  const hoverColor = await page.locator(".att-no-absence-btn").evaluate(element => getComputedStyle(element).backgroundColor);
  const colors = { ...defaultColors, noAbsenceHover: hoverColor };
  expect(colors.activeBg).toBe("rgb(0, 139, 100)");
  expect(colors.inactiveText).toBe("rgb(6, 95, 70)");
  expect(colors.noAbsenceBg).toBe("rgb(0, 139, 100)");
  expect(colors.noAbsenceHover).toBe("rgb(0, 112, 80)");
  expect(colors.totalText).toBe("rgb(0, 139, 100)");
  await page.close();
});
