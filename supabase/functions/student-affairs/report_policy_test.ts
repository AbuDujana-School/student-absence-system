Deno.test("Reports entry permission enables preview, analytics, and all print modes for school classes", () => {
  const original = { allowed_classes: ["9/1"], can_read_attendance: false, can_read_behavior: false, can_view_analytics: false, can_print_attendance: false, can_print_behavior: false, can_print_combined: false };
  const granted = applyReportsEntryPermissions(original, ["9/1", "9/2", "9/2", ""], true);
  if (granted.can_read_attendance !== true || granted.can_read_behavior !== true || granted.can_view_analytics !== true) throw new Error("Reports access did not enable report preview and analytics");
  if (granted.can_print_attendance !== true || granted.can_print_behavior !== true || granted.can_print_combined !== true) throw new Error("Reports access did not enable all print modes");
  if ((granted.allowed_classes as string[]).join(",") !== "9/1,9/2") throw new Error("Reports access class scope is incorrect");
  if (authorizeReportMode(granted, "print_combined") !== null) throw new Error("Reports access did not authorize combined print");
  const unchanged = applyReportsEntryPermissions(original, ["9/1", "9/2"], false);
  if (unchanged.can_print_combined !== false || unchanged.can_read_attendance !== false) throw new Error("Users without Reports access gained permissions");
});
import { authorizeReportMode, isValidIsoDate, filterAttendanceRecordMap, filterBehaviorRecordMap, behaviorTypesFromRecord, areClassesAllowed, applyReportsEntryPermissions, filterNoticeHistoryRows } from "./report_policy.ts";
Deno.test("attendance print requires both read and print permission", () => {
  if (authorizeReportMode({ can_print_attendance: true }, "print_attendance")?.status !== 403) throw new Error("print bypass");
  if (authorizeReportMode({ can_read_attendance: true, can_print_attendance: true }, "print_attendance") !== null) throw new Error("valid attendance print denied");
});
Deno.test("behavior print is independent from attendance", () => {
  if (authorizeReportMode({ can_read_behavior: true, can_print_behavior: true }, "print_behavior") !== null) throw new Error("valid behavior print denied");
  if (authorizeReportMode({ can_read_attendance: true, can_print_attendance: true }, "print_behavior")?.status !== 403) throw new Error("attendance permission leaked into behavior");
});
Deno.test("combined print requires both report read and print permissions", () => {
  const p = { can_read_attendance: true, can_read_behavior: true, can_print_attendance: true, can_print_behavior: true, can_print_combined: true };
  if (authorizeReportMode(p, "print_combined") !== null) throw new Error("valid combined print denied");
  if (authorizeReportMode({ ...p, can_print_combined: false }, "print_combined")?.status !== 403) throw new Error("combined print bypass");
  if (authorizeReportMode({ ...p, can_read_behavior: false }, "print_combined")?.status !== 403) throw new Error("combined read bypass");
});
Deno.test("analytics and view permissions remain separate", () => {
  if (authorizeReportMode({ can_view_analytics: true }, "analytics") !== null) throw new Error("analytics denied");
  if (authorizeReportMode({ can_view_analytics: true }, "view")?.status !== 403) throw new Error("analytics granted report reads");
  if (authorizeReportMode({ can_read_behavior: true }, "view") !== null) throw new Error("behavior view denied");
});
Deno.test("unknown report mode is rejected", () => {
  if (authorizeReportMode({}, "admin_dump")?.status !== 400) throw new Error("unknown mode accepted");
});

Deno.test("ISO date validation rejects impossible calendar dates", () => {
  if (!isValidIsoDate("2024-02-29")) throw new Error("valid leap day rejected");
  if (isValidIsoDate("2025-02-29")) throw new Error("invalid leap day accepted");
  if (isValidIsoDate("2026-02-31")) throw new Error("overflow date accepted");
  if (isValidIsoDate("2026/11/09")) throw new Error("wrong date format accepted");
});

Deno.test("attendance report filtering excludes present and disallowed statuses", () => {
  const records = { A: "present", B: "absent", C: "late", D: "escape", E: "outside" };
  const filtered = filterAttendanceRecordMap(records, ["absent", "late"]);
  if (Object.keys(filtered).join(",") !== "B,C") throw new Error("attendance status permissions leaked");
});
Deno.test("attendance report can be narrowed to one permitted status", () => {
  const records = { A: "absent", B: "late", C: "escape" };
  const filtered = filterAttendanceRecordMap(records, ["absent", "late"], "late");
  if (Object.keys(filtered).join(",") !== "B") throw new Error("single status filter failed");
  if (Object.keys(filterAttendanceRecordMap(records, ["absent"], "late")).length) throw new Error("unpermitted selected status leaked");
});
Deno.test("behavior report excludes normal students and keeps violation details", () => {
  const records = { A: { type: "normal", note: "" }, B: { type: "eating", note: "داخل الفصل" }, C: { type: "homework", note: "لم يحضر الواجب" } };
  const filtered = filterBehaviorRecordMap(records);
  if (Object.keys(filtered).join(",") !== "B,C") throw new Error("normal behavior record was not excluded");
});
Deno.test("record filters reject malformed record payloads", () => {
  if (Object.keys(filterAttendanceRecordMap(null, ["absent"])).length) throw new Error("null attendance accepted");
  if (Object.keys(filterBehaviorRecordMap(["normal"])).length) throw new Error("array behavior payload accepted");
});

Deno.test("class scope rejects any requested class outside the assignment", () => {
  if (!areClassesAllowed(["9/1", "9/2"], ["9/1", "9/2", "9/3"])) throw new Error("valid assigned classes rejected");
  if (areClassesAllowed(["9/1", "10/1"], ["9/1", "9/2"])) throw new Error("unassigned class accepted");
  if (!areClassesAllowed([], ["9/1"])) throw new Error("empty selection should be allowed");
});

Deno.test("attendance report filtering supports multiple selected permitted statuses", () => {
  const records = { A: "absent", B: "late", C: "escape", D: "outside", E: "present" };
  const filtered = filterAttendanceRecordMap(records, ["absent", "late", "escape"], ["absent", "escape"]);
  if (Object.keys(filtered).join(",") !== "A,C") throw new Error("multi-status filter failed");
  if (Object.keys(filterAttendanceRecordMap(records, ["absent"], ["late"])).length) throw new Error("unpermitted multi-status filter leaked");
  if (Object.keys(filterAttendanceRecordMap(records, ["absent", "late"], [])).length) throw new Error("empty status selection should return no records");
});

Deno.test("behavior reports preserve and expand multiple violation types while supporting legacy records", () => {
  const records = {
    A: { types: ["eating", "talking"], type: "eating", note: "" },
    B: { type: "sleeping", note: "" },
    C: { types: [], type: "normal", note: "" }
  };
  const filtered = filterBehaviorRecordMap(records);
  if (Object.keys(filtered).join(",") !== "A,B") throw new Error("multi behavior filtering failed");
  if (behaviorTypesFromRecord(filtered.A).join(",") !== "eating,talking") throw new Error("multiple types were not preserved");
  if (behaviorTypesFromRecord(filtered.B).join(",") !== "sleeping") throw new Error("legacy behavior record was not preserved");
});

Deno.test("notice history requires at least one source read permission", () => {
  if (authorizeReportMode({}, "notice_history")?.status !== 403) throw new Error("notice history allowed without source permission");
  if (authorizeReportMode({ can_read_attendance: true }, "notice_history") !== null) throw new Error("attendance-only notice history access denied");
});
Deno.test("official notice issue requires at least one source print permission; selected source is checked by handler", () => {
  if (authorizeReportMode({ can_read_attendance: true }, "notice_issue_commit")?.status !== 403) throw new Error("official notice issue allowed without print permission");
  if (authorizeReportMode({ can_read_attendance: true, can_print_attendance: true }, "notice_issue_commit") !== null) throw new Error("attendance-only official notice issue denied");
});

Deno.test("notice scan allows only a source with both read and print permission", () => {
  if (authorizeReportMode({ can_read_attendance: true }, "notice_scan")?.status !== 403) throw new Error("notice scan allowed without print permission");
  if (authorizeReportMode({ can_read_attendance: true, can_print_attendance: true }, "notice_scan") !== null) throw new Error("attendance-only notice scan denied");
});

Deno.test("supervisor Reports entry keeps attendance and behavior within personal assignments", () => {
  const granted = applyReportsEntryPermissions({
    role: "supervisor",
    own_allowed_attendance_classes: ["9/1"],
    own_allowed_behavior_classes: ["9/2"],
    team_allowed_attendance_classes: ["9/3"],
    team_allowed_behavior_classes: ["9/4"],
  }, ["9/1", "9/2", "9/3", "9/4", "10/1"], true);
  if (granted.allowed_attendance_classes?.join(",") !== "9/1") throw new Error("supervisor attendance scope expanded beyond own classes");
  if (granted.allowed_behavior_classes?.join(",") !== "9/2") throw new Error("supervisor behavior scope expanded beyond own classes");
  if (granted.allowed_classes?.join(",") !== "9/1,9/2") throw new Error("supervisor combined scope is incorrect");
  if (authorizeReportMode(granted, "print_combined") !== null) throw new Error("supervisor combined print was not enabled within personal scope");
});

Deno.test("team leader Reports entry includes own and directly assigned team classes only", () => {
  const granted = applyReportsEntryPermissions({
    role: "team_leader",
    own_allowed_attendance_classes: ["9/1"],
    own_allowed_behavior_classes: ["9/2"],
    team_allowed_attendance_classes: ["9/3", "9/3"],
    team_allowed_behavior_classes: ["9/4"],
  }, ["9/1", "9/2", "9/3", "9/4", "10/1"], true);
  if (granted.allowed_attendance_classes?.join(",") !== "9/1,9/3") throw new Error("team leader attendance scope is incorrect");
  if (granted.allowed_behavior_classes?.join(",") !== "9/2,9/4") throw new Error("team leader behavior scope is incorrect");
  if (granted.allowed_classes?.join(",") !== "9/1,9/3,9/2,9/4") throw new Error("team leader combined scope is incorrect");
  if (areClassesAllowed(["10/1"], granted.allowed_classes || [])) throw new Error("team leader gained access to an unrelated class");
});

Deno.test("visitor Reports entry retains school-wide scope", () => {
  const granted = applyReportsEntryPermissions({ role: "visitor" }, ["9/1", "9/2", "9/2"], true);
  if (granted.allowed_classes?.join(",") !== "9/1,9/2") throw new Error("visitor did not receive all school classes");
});

Deno.test("unassigned legacy report grants retain their existing school-wide behavior", () => {
  const granted = applyReportsEntryPermissions({}, ["9/1", "9/2"], true);
  if (granted.allowed_classes?.join(",") !== "9/1,9/2") throw new Error("legacy report access behavior changed");
});


Deno.test("notice history filtering supports one or many selected students without exposing other students", () => {
  const rows = [
    { student_name: "أحمد سالم", issue_number: 1 },
    { student_name: "مريم علي", issue_number: 2 },
    { student_name: "خالد سعيد", issue_number: 3 },
  ];
  const multiple = filterNoticeHistoryRows(rows, "", ["أحمد سالم", "خالد سعيد"]);
  if (multiple.map(row => row.student_name).join("|") !== "أحمد سالم|خالد سعيد") {
    throw new Error("multi-student notice filter returned an unexpected student");
  }
  const single = filterNoticeHistoryRows(rows, "مريم علي", undefined);
  if (single.length !== 1 || single[0].issue_number !== 2) {
    throw new Error("legacy single-student notice filter changed");
  }
  const empty = filterNoticeHistoryRows(rows, "", []);
  if (empty.length !== 0) throw new Error("an empty multi-student filter must not return all notices");
  const legacy = filterNoticeHistoryRows(rows, "", undefined);
  if (legacy.length !== 3) throw new Error("legacy unfiltered history behavior changed");
});

Deno.test("excused attendance is separately filterable without widening explicit permissions", () => {
  const records = { A: "excused", B: "absent", C: {status:"excused"}, D: "present" };
  const granted = filterAttendanceRecordMap(records, ["excused","absent"], ["excused"]);
  if (Object.keys(granted).sort().join(",") !== "A,C") throw new Error("excused report did not return exactly its own records");
  const restricted = filterAttendanceRecordMap(records, ["absent"]);
  if (Object.keys(restricted).join(",") !== "B") throw new Error("restricted report leaked excused records");
  if (Object.keys(filterAttendanceRecordMap(records, ["absent"], ["excused"])).length) throw new Error("unauthorized excused filter was accepted");
});
