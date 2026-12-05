import { assertEquals } from "jsr:@std/assert@1";
import {
  hasStudentAffairsOwnedPermissions,
  preserveStudentAffairsOwnedPermissions,
  STUDENT_AFFAIRS_OWNED_PERMISSION_KEYS,
} from "./beneficiary_permissions_policy.ts";

Deno.test("generic beneficiary creation rejects every non-empty Student Affairs-owned permission", () => {
  for (const key of STUDENT_AFFAIRS_OWNED_PERMISSION_KEYS) {
    const value = key.endsWith("_classes") ? ["9/1"] :
      key.endsWith("_name") || key.endsWith("_role") ? "قائد فريق" : true;
    assertEquals(
      hasStudentAffairsOwnedPermissions({ [key]: value }),
      true,
      `Expected non-empty server-managed field ${key} to be rejected`,
    );
  }
});

Deno.test("empty and disabled Student Affairs-owned values do not grant membership", () => {
  assertEquals(hasStudentAffairsOwnedPermissions({
    studentAffairs: false,
    can_view_competition: false,
    competition_participant: false,
    competition_team_name: "",
    competition_team_classes: [],
    student_affairs_role: "",
    student_affairs_team_name: "",
    supervisor_team_leader_name: "",
    attendance: true,
  }), false);
});

Deno.test("generic updates preserve canonical Student Affairs fields and discard client replacements", () => {
  const requested = {
    attendance: false,
    studentAffairs: false,
    can_view_competition: false,
    competition_participant: false,
    competition_team_name: "client-team",
    competition_team_classes: ["client-class"],
    student_affairs_role: "visitor",
    student_affairs_team_name: "client-team",
    supervisor_team_leader_name: "client-leader",
  };
  const existing = {
    studentAffairs: true,
    can_view_competition: true,
    competition_participant: true,
    competition_team_name: "الفريق المحفوظ",
    competition_team_classes: ["9/1", "9/2"],
    student_affairs_role: "team_leader",
    student_affairs_team_name: "الفريق المحفوظ",
    supervisor_team_leader_name: "",
  };
  const saved = preserveStudentAffairsOwnedPermissions(requested, existing);
  assertEquals(saved, {
    attendance: false,
    studentAffairs: true,
    can_view_competition: true,
    competition_participant: true,
    competition_team_name: "الفريق المحفوظ",
    competition_team_classes: ["9/1", "9/2"],
    student_affairs_role: "team_leader",
    student_affairs_team_name: "الفريق المحفوظ",
    supervisor_team_leader_name: "",
  });
  assertEquals(requested.studentAffairs, false, "The caller's object must not be mutated");
});

Deno.test("stale client-only Student Affairs fields are removed when the canonical account has none", () => {
  const saved = preserveStudentAffairsOwnedPermissions(
    { studentAffairs: true, student_affairs_role: "visitor", attendance: true },
    { attendance: false },
  );
  assertEquals(saved, { attendance: true });
});


Deno.test("partial beneficiary updates preserve reserve, duty, timetable, admin-records and report grants", () => {
  const existing = {
    category: "علوم",
    duty: true,
    dutyToday: false,
    dutyManagement: true,
    reserve: true,
    schoolwideReserveArchive: true,
    morningAssemblyLateness: true,
    adminRecords: true,
    reportMorningAssemblyLateness: true,
    reportStudentAffairs: true,
    reportComprehensiveAbsence: true,
    reportClassLatenessFollowup: true,
    reportSubstitutionDistribution: true,
    reportDutyTeacherLateness: true,
    additionalAdminOverrides: {
      reports: true,
      adminRecords: true,
      schoolwideReserveArchive: true,
      customFutureGrant: true,
    },
    studentAffairs: true,
    student_affairs_role: "team_leader",
    student_affairs_team_name: "فريق العلوم",
    supervisor_team_leader_name: "",
    can_view_competition: true,
    competition_participant: true,
    competition_team_name: "فريق أ",
    competition_team_classes: ["8/1", "8/2"],
  };

  const actual = preserveStudentAffairsOwnedPermissions(
    { category: "علوم عامة" },
    existing,
  );

  assertEquals(actual, { ...existing, category: "علوم عامة" });
});

Deno.test("explicit false values revoke only the permissions explicitly switched off", () => {
  const existing = {
    dutyToday: true,
    reserve: true,
    adminRecords: true,
    reportComprehensiveAbsence: true,
    reportDutyTeacherLateness: true,
    additionalAdminOverrides: {
      adminRecords: true,
      reportComprehensiveAbsence: true,
      reportDutyTeacherLateness: true,
      retainedFutureGrant: true,
    },
    studentAffairs: true,
    student_affairs_role: "supervisor",
  };

  const actual = preserveStudentAffairsOwnedPermissions({
    dutyToday: false,
    reserve: false,
    adminRecords: false,
    reportComprehensiveAbsence: false,
    reportDutyTeacherLateness: false,
    additionalAdminOverrides: {
      adminRecords: false,
      reportComprehensiveAbsence: false,
    },
    studentAffairs: false,
    student_affairs_role: "",
  }, existing);

  assertEquals(actual.dutyToday, false);
  assertEquals(actual.reserve, false);
  assertEquals(actual.adminRecords, false);
  assertEquals(actual.reportComprehensiveAbsence, false);
  assertEquals(actual.reportDutyTeacherLateness, false);
  assertEquals(actual.additionalAdminOverrides, {
    adminRecords: false,
    reportComprehensiveAbsence: false,
    reportDutyTeacherLateness: true,
    retainedFutureGrant: true,
  });
  assertEquals(actual.studentAffairs, true);
  assertEquals(actual.student_affairs_role, "supervisor");
});

Deno.test("new accounts retain exactly the permissions explicitly requested", () => {
  const requested = {
    reserve: true,
    dutyToday: false,
    reportComprehensiveAbsence: true,
  };
  assertEquals(
    preserveStudentAffairsOwnedPermissions(requested, {}),
    requested,
  );
});

Deno.test("a missing override object does not erase existing Additional Admin overrides", () => {
  const existing = {
    additionalAdminOverrides: {
      adminRecords: true,
      reserve: true,
      reportClassLatenessFollowup: true,
    },
  };
  assertEquals(
    preserveStudentAffairsOwnedPermissions({ category: "رياضيات" }, existing),
    { category: "رياضيات", additionalAdminOverrides: existing.additionalAdminOverrides },
  );
});
