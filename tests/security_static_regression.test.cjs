const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const repoRoot = path.resolve(__dirname, "..");

function listFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(fullPath) : [fullPath];
  });
}

test("every external GitHub Actions dependency is pinned to an immutable commit or image digest", () => {
  const workflowRoot = path.join(repoRoot, ".github", "workflows");
  const workflowFiles = listFiles(workflowRoot).filter((file) => /\.ya?ml$/i.test(file));
  assert.ok(workflowFiles.length > 0, "workflow YAML files must exist");

  const references = [];
  for (const file of workflowFiles) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      const match = line.match(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/);
      if (match) references.push({ file: path.relative(repoRoot, file), line: index + 1, value: match[1] });
    });
  }

  assert.ok(references.length > 0, "at least one GitHub Action reference must be checked");
  const violations = [];
  for (const reference of references) {
    const value = reference.value;
    if (value.startsWith("./")) continue; // Local action/workflow is pinned by the checked-out repository commit.
    if (value.startsWith("docker://")) {
      if (!/@sha256:[a-f0-9]{64}$/i.test(value)) violations.push(reference);
      continue;
    }
    const at = value.lastIndexOf("@");
    const immutableRef = at >= 0 ? value.slice(at + 1) : "";
    if (!/^[a-f0-9]{40}$/i.test(immutableRef)) violations.push(reference);
  }
  assert.deepEqual(
    violations,
    [],
    "External workflow actions must use a full 40-character commit SHA (and Docker actions a SHA-256 digest).",
  );
});

test("the editor HTML escape helper neutralizes HTML and attribute-breaking characters", () => {
  const editor = fs.readFileSync(path.join(repoRoot, "exam-command-interactive-editor.js"), "utf8");
  const start = editor.indexOf("  const esc = value =>");
  const end = editor.indexOf("  const dateKey", start);
  assert.notEqual(start, -1, "editor escape helper must exist");
  assert.ok(end > start, "editor escape helper boundary must exist");

  const helper = editor.slice(start, end);
  const escapeHtml = vm.runInNewContext(helper + "\nesc", {});
  const hostile = `"><img id="xss-probe" src=x onerror="globalThis.__xss=true"><svg onload="globalThis.__xss=true"></svg>'`;
  const escaped = escapeHtml(hostile);

  assert.doesNotMatch(escaped, /[<>"']/);
  assert.match(escaped, /&lt;img/);
  assert.match(escaped, /&lt;svg/);
  assert.match(escaped, /&quot;/);
  assert.match(escaped, /&#39;/);
});

test("cross-duty and cross-day dialog templates escape all dynamic text and data attributes before HTML insertion", () => {
  const editor = fs.readFileSync(path.join(repoRoot, "exam-command-interactive-editor.js"), "utf8");
  const crossDutyStart = editor.indexOf("function previewCrossDutyMovement(");
  const crossDutyEnd = editor.indexOf("function captureCrossDutyUndoEntry(", crossDutyStart);
  assert.ok(crossDutyStart >= 0 && crossDutyEnd > crossDutyStart);
  const crossDuty = editor.slice(crossDutyStart, crossDutyEnd);
  for (const fragment of [
    "esc(sourceName||source.teacherId)",
    "esc(dutyKindLabel(source.kind))",
    "esc(target.kind===",
    "esc(displaced)",
  ]) assert.ok(crossDuty.includes(fragment), "missing escaped cross-duty value: " + fragment);

  const crossDayStart = editor.indexOf("function showCrossDayTargetPicker(");
  const crossDayEnd = editor.indexOf("function matrixCardDropIssue(", crossDayStart);
  assert.ok(crossDayStart >= 0 && crossDayEnd > crossDayStart);
  const crossDay = editor.slice(crossDayStart, crossDayEnd);
  for (const fragment of [
    "esc(choice.uid)",
    "esc(choice.slot)",
    "esc(committee)",
    "esc(stage)",
    "esc(row.subject||'المادة غير محددة')",
    "esc(row.start||'وقت غير محدد')",
    "esc(teacherName(occupant))",
    "esc(choice.warning)",
    "esc(teacherName(teacher))",
    "esc(targetDate)",
    "esc(dateKey(rowsCache.find",
  ]) assert.ok(crossDay.includes(fragment), "missing escaped cross-day value: " + fragment);
});
