import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const worker = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const feature = readFileSync(new URL("../student-detail-record.js", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const attendanceReader = readFileSync(new URL("../supabase/functions/student-affairs/attendance_report_fetch.ts", import.meta.url), "utf8");
const behaviorReader = readFileSync(new URL("../supabase/functions/student-affairs/behavior_report_fetch.ts", import.meta.url), "utf8");

test("student detail script is loaded after the final inline script, immediately before the real document end", () => {
  const marker = '<script src="./student-detail-record.js?v=20270101-report-range-1" defer></script>';
  const scriptPosition = indexHtml.indexOf(marker);
  const finalBodyPosition = indexHtml.toLowerCase().lastIndexOf("</body>");
  const previousScriptClosePosition = indexHtml.toLowerCase().lastIndexOf("</script>", scriptPosition - 1);

  assert.notEqual(scriptPosition, -1, "the feature script reference is missing");
  assert.ok(previousScriptClosePosition >= 0 && scriptPosition > previousScriptClosePosition, "the feature script was inserted before the previous inline script finished");
  assert.ok(scriptPosition < finalBodyPosition, "the feature script must remain inside the document body");
  assert.equal(indexHtml.slice(scriptPosition + marker.length, finalBodyPosition).trim(), "", "the script must sit directly before the document's final body close");
});

test("Service Worker does not rewrite or inject scripts into HTML responses", () => {
  assert.doesNotMatch(worker, /withStudentDetailScript/i);
  assert.doesNotMatch(worker, /html\.replace\s*\(/i);
  assert.doesNotMatch(worker, /student-detail-record\.js/i);
});

test("notice history batches selected names per class using the deployed server-side scope", () => {
  assert.equal((feature.match(/report_mode:\s*'notice_history'/g) || []).length, 1);
  assert.match(feature, /notice_classes:\s*\[className\],\s*student_names:\s*batchNames/);
  assert.match(feature, /noticeHistoryBatchSize = 1000/);
  assert.match(feature, /offset \+= noticeHistoryBatchSize/);
  assert.match(feature, /noticeClass !== className/);
  assert.match(feature, /noticeHistoryByStudent\.set\(keyOf\(item\)/);
  assert.doesNotMatch(feature, /student_name:\s*item\.name/);
  assert.match(edge, /requestedStudentNames/);
  assert.match(edge, /body\.student_names\.length > 1000/);
  assert.match(edge, /areClassesAllowed\(noticeClasses, allowedNoticeClasses\)/);
  assert.match(edge, /\.in\("student_name",\s*requestedStudentNames\)/);
  assert.match(edge, /filterNoticeHistoryRows\(data\s*\|\|\s*\[\],\s*studentName,\s*requestedStudentNames\)/);
});

test("multi-student search locks mutable selection controls while results are loading", () => {
  assert.match(feature, /function setLoadingState\(isLoading\)/);
  assert.match(feature, /setLoadingState\(true\)/);
  assert.match(feature, /setLoadingState\(false\)/);
});


test("student detail loads the full history in one report request using safe keyset readers", () => {
  const start = feature.indexOf("const today = getOmanLocalDate();");
  const end = feature.indexOf("// The deployed Student Affairs Edge Function supports up to 1,000 names", start);
  assert.ok(start >= 0 && end > start);
  const historyRead = feature.slice(start, end);
  assert.equal((historyRead.match(/action: 'reports', report_mode: 'view'/g) || []).length, 1);
  assert.match(historyRead, /const from = '2000-01-01';\s*const result = await saRequest\(\{\s*action: 'reports', report_mode: 'view',[\s\S]*?from, to: today\s*\}\);/);
  assert.doesNotMatch(historyRead, /for\s*\(let year = 2000;/);
  assert.doesNotMatch(historyRead, /a\.length >= 5000 \|\| b\.length >= 5000/);
  for (const reader of [attendanceReader, behaviorReader]) {
    assert.match(reader, /const PAGE_SIZE = 1000;/);
    assert.match(reader, /const MAX_ROWS = 60000;/);
    assert.match(reader, /count: "exact"/);
    assert.match(reader, /order\("record_key",\s*\{\s*ascending:\s*true\s*\}\)/);
    assert.match(reader, /\.gt\("record_key", cursor\)/);
  }
});;


test("student selections are cleared when Student Affairs logs out or the principal session changes", () => {
  assert.ok(feature.includes("function syncSelectionOwner()"));
  assert.ok(feature.includes("function resetSelectionOnLogout()"));
  assert.ok(feature.includes("window.saLogout = wrappedLogout"));
  assert.ok(feature.includes("selected.clear()"));
  assert.ok(feature.includes("syncSelectionOwner()"));
  assert.ok(feature.includes("const allowedSet = new Set(classes)"));
  assert.ok(feature.includes("if (!allowedSet.has(item.className)) selected.delete(key)"));
});


test("detailed-record search matches the morning-assembly algorithm and ignores the standalone ibn token", () => {
  const extractFunction = (source, name) => {
    const start = source.indexOf("function " + name + "(");
    assert.notEqual(start, -1, "Missing helper: " + name);
    const open = source.indexOf("{", start);
    let depth = 0;
    for (let index = open; index < source.length; index++) {
      if (source[index] === "{") depth++;
      else if (source[index] === "}") {
        depth--;
        if (depth === 0) return source.slice(start, index + 1);
      }
    }
    throw new Error("Unclosed helper: " + name);
  };
  const profileHelpers = new Function(
    extractFunction(feature, "normalizeStudentDetailSearchName") + "\n" +
    extractFunction(feature, "studentDetailMatchScore") +
    "\nreturn { normalizeStudentDetailSearchName, studentDetailMatchScore };"
  )();
  const morningHelpers = new Function(
    extractFunction(indexHtml, "normalizeMorningAssemblyName") + "\n" +
    extractFunction(indexHtml, "morningAssemblyMatchScore") +
    "\nreturn { normalizeMorningAssemblyName, morningAssemblyMatchScore };"
  )();
  const cases = [
    ["الحيثم بن هلال", "الحيثم هلال"],
    ["أحمد بن سالم", "احمد سالم"],
    ["الحيثم محمد بن هلال", "الحيثم هلال"],
    ["الحيثم بن هلال", "الحيثم بن هلال"],
    ["الحيثم محمد", "الحيثم هلال"],
  ];
  for (const [name, query] of cases) {
    assert.deepEqual(
      profileHelpers.normalizeStudentDetailSearchName(name),
      morningHelpers.normalizeMorningAssemblyName(name),
    );
    assert.deepEqual(
      profileHelpers.normalizeStudentDetailSearchName(query),
      morningHelpers.normalizeMorningAssemblyName(query),
    );
    assert.equal(
      profileHelpers.studentDetailMatchScore(name, query),
      morningHelpers.morningAssemblyMatchScore(name, query),
    );
  }
  assert.ok(profileHelpers.studentDetailMatchScore("الحيثم بن هلال", "الحيثم هلال") > 0);
  assert.equal(profileHelpers.studentDetailMatchScore("الحيثم محمد", "الحيثم هلال"), 0);
  const ranked = ["الحيثم محمد بن هلال", "الحيثم بن هلال"]
    .map(name => ({ name, score: profileHelpers.studentDetailMatchScore(name, "الحيثم هلال") }))
    .sort((a, b) => b.score - a.score);
  assert.equal(ranked[0].name, "الحيثم بن هلال");
});

test("detailed-record search results display the class as a prominent high-contrast badge", () => {
  assert.match(feature, /\.sa-sdm-class\{[^}]*font-size:14px/);
  assert.match(feature, /\.sa-sdm-class\{[^}]*background:linear-gradient/);
  assert.match(feature, /\.dark \.sa-sdm-class\{[^}]*color:#fde68a/);
  assert.match(feature, /\.sa-sdm-class\{[^}]*border-radius:999px/);
  assert.match(feature, /<bdi dir="ltr">' \+ escapeHtml\(formatClassName\(item\.className\)\)/);
  assert.match(feature, /font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate/);
});

test("multi-student detailed-record PDF groups selected profiles in the school's numeric class order", () => {
  assert.match(feature, /const uniqueClassNames = Array\.from\(new Set\(items\.map\(item => item\.className\)\)\)/);
  assert.match(feature, /window\.sortClassesList\(uniqueClassNames\)/);
});
