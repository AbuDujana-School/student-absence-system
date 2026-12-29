import {
  isDelegatedExamWorkspaceSaveAllowed,
  preserveExamRecoveryArchiveWhenOmitted,
  validExamPayload,
  validIndependentFloorMonitorLedger,
} from "./payload-validation.ts";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

type ExamPayloadFixture = {
  schemaVersion: number;
  examSchedule: Array<Record<string, unknown>>;
  examStages: Array<{
    id: string;
    label: string;
    sections: number;
    committeeNumbers: number[];
  }>;
  teachers: { omani: unknown[]; expat: unknown[] };
  assignments: Array<Record<string, unknown>> | null;
};

function basePayload(): ExamPayloadFixture {
  return {
    schemaVersion: 7,
    examSchedule: [],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1] },
      { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [7] },
      { id: "grade11", label: "حادي عشر", sections: 1, committeeNumbers: [15] },
      { id: "grade12", label: "ثاني عشر", sections: 0, committeeNumbers: [] },
    ],
    teachers: { omani: [], expat: [] },
    assignments: null,
  };
}

Deno.test("accepts schema v8 envelopes with an official snapshot and no draft", () => {
  const envelope = {
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: null,
  };
  assert(validExamPayload(envelope), "A v8 envelope must accept a validated v7 official snapshot.");
});

Deno.test("validates the independent reserve roster at the schema-v8 envelope boundary", () => {
  const reserveTeacherAssignments = [
    {
      date: "2026/12/22",
      periodId: "1",
      teacherId: "teacher-1",
      displayName: "معلم احتياط 1",
      manualOnly: false,
    },
    {
      date: "2026/12/22",
      periodId: "2",
      teacherId: "manual-reserve:abc123",
      displayName: "اسم يدوي",
      manualOnly: true,
    },
  ];
  const envelope = {
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: null,
    officialEditWorkspace: null,
    recoveryWorkspaces: [],
    reserveTeacherAssignments,
  };
  assert(validExamPayload(envelope),
    "Independent period-specific reserve records must be accepted without entering the official snapshot.");

  const duplicate = structuredClone(envelope);
  duplicate.reserveTeacherAssignments.push({ ...duplicate.reserveTeacherAssignments[0] });
  assert(!validExamPayload(duplicate),
    "Duplicate independent reserve records must be rejected.");

  const invalidDate = structuredClone(envelope);
  invalidDate.reserveTeacherAssignments[0].date = "2026/02/31";
  assert(!validExamPayload(invalidDate),
    "Independent reserve records must use real calendar dates.");

  const invalidManualId = structuredClone(envelope);
  invalidManualId.reserveTeacherAssignments[1].teacherId = "manual-reserve:";
  assert(!validExamPayload(invalidManualId),
    "Manual reserve records must retain a non-empty stable manual ID.");
});

Deno.test("validates independent floor-monitor assignments and subject labels at the schema-v8 envelope boundary", () => {
  const officialSnapshot = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  officialSnapshot.teachers.omani = [
    { id: "floor-ledger-teacher", name: "مراقب الدور" },
  ];
  officialSnapshot.examSchedule = [
    {
      id: "floor-ledger-first", stageId: "grade11", grade: "حادي عشر",
      subject: "الكيمياء", date: "2026/12/22", periodId: "1",
      start: "08:00", end: "10:30", startMin: 480, endMin: 630,
    },
    {
      id: "floor-ledger-second", stageId: "grade11", grade: "حادي عشر",
      subject: "الجغرافيا الاقتصادية", date: "2026/12/22", periodId: "2",
      start: "11:00", end: "13:00", startMin: 660, endMin: 780,
    },
  ];
  const floorMonitorAssignments: Array<Record<string, unknown>> = [
    {
      date: "2026/12/22", periodId: "2", subjectKey: "الجغرافيا الاقتصاديه",
      teacherId: "floor-ledger-teacher",
    },
    {
      date: "2026/12/22", periodId: "2", subjectKey: "الجغرافيا الاقتصاديه",
      teacherId: "manual-floor:typed-abc123", displayName: "مراقب خارجي", manualOnly: true,
    },
  ];
  const floorMonitorSubjectLabels: Record<string, string> = {
    "2026/12/22|2|الجغرافيا الاقتصاديه": "الجغرافيا الاقتصادية",
  };
  const envelope = {
    schemaVersion: 8,
    officialSnapshot,
    workspace: null,
    officialEditWorkspace: null,
    recoveryWorkspaces: [],
    reserveTeacherAssignments: [],
    floorMonitorAssignments,
    floorMonitorSubjectLabels,
  };
  assert(validIndependentFloorMonitorLedger(
    floorMonitorAssignments, floorMonitorSubjectLabels, officialSnapshot
  ), "The independent floor ledger must accept the Grade 11 second-period subject and a print-only name.");
  assert(validExamPayload(envelope),
    "Schema-v8 must accept floor-monitor records outside the official distribution snapshot.");
  assert(!Object.prototype.hasOwnProperty.call(officialSnapshot, "floorMonitorAssignments"),
    "The independent ledger must not be nested inside the approved distribution.");

  const duplicateTeacher = structuredClone(envelope);
  duplicateTeacher.floorMonitorAssignments.push({
    date: "2026/12/22", periodId: "1", subjectKey: "العلوم",
    teacherId: "floor-ledger-teacher",
  });
  assert(!validExamPayload(duplicateTeacher),
    "A directory teacher must not receive two active floor-monitor periods on one day.");

  const badManualName = structuredClone(envelope);
  badManualName.floorMonitorAssignments[1].displayName = "   ";
  assert(!validExamPayload(badManualName),
    "A print-only floor monitor must retain a non-empty display name.");

  const badLabelDate = structuredClone(envelope);
  badLabelDate.floorMonitorSubjectLabels = {
    "2026/02/31|2|الجغرافيا الاقتصاديه": "الجغرافيا الاقتصادية",
  };
  assert(!validExamPayload(badLabelDate),
    "Independent floor-monitor subject labels must use real dates and period-scoped keys.");
});

Deno.test("stores stale workspaces in a bounded, validated cloud recovery archive", () => {
  const recoveryRecord = {
    archivedAt: "2026-12-19T10:30:00.000Z",
    reason: "official-distribution-advanced",
    supersededByDistributionVersion: 5,
    workspace: {
      mode: "edit",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-19T10:00:00.000Z",
      baseRevision: 493,
      baseDistributionVersion: 27,
      payload: basePayload(),
    },
  };
  const envelope = {
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: null,
    recoveryWorkspaces: [recoveryRecord],
  };
  assert(validExamPayload(envelope),
    "A valid stale workspace must remain available in the cloud recovery archive.");

  const malformed = structuredClone(envelope);
  malformed.recoveryWorkspaces[0].workspace.baseRevision = -1;
  assert(!validExamPayload(malformed),
    "Malformed archived workspace metadata must be rejected.");

  const unknownField = structuredClone(envelope);
  (unknownField.recoveryWorkspaces[0] as Record<string, unknown>).untrusted = true;
  assert(!validExamPayload(unknownField),
    "Archived workspace records must reject unknown fields.");

  const excessive = {
    ...envelope,
    recoveryWorkspaces: Array.from({ length: 11 }, (_, index) => ({
      ...recoveryRecord,
      archivedAt: new Date(Date.UTC(2026, 11, 19, 10, index)).toISOString(),
    })),
  };
  assert(!validExamPayload(excessive),
    "The bounded recovery archive must reject more than ten saved workspaces.");
});

Deno.test("older schema-v8 pages preserve the current cloud recovery archive when omitting its field", () => {
  const archivedWorkspace = {
    mode: "edit",
    createdAt: "2026-12-18T04:00:00.000Z",
    updatedAt: "2026-12-19T10:00:00.000Z",
    baseRevision: 493,
    baseDistributionVersion: 27,
    payload: basePayload(),
  };
  const recovery = [{
    archivedAt: "2026-12-19T10:30:00.000Z",
    reason: "official-distribution-advanced",
    supersededByDistributionVersion: 28,
    workspace: archivedWorkspace,
  }];
  const oldPageEnvelope = {
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: null,
    officialEditWorkspace: null,
  };
  const currentEnvelope = {
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: null,
    officialEditWorkspace: null,
    recoveryWorkspaces: recovery,
  };

  const preserved = preserveExamRecoveryArchiveWhenOmitted(oldPageEnvelope, currentEnvelope);
  assert(validExamPayload(preserved), "The upgraded envelope from an older page must remain valid.");
  assert(
    JSON.stringify((preserved as Record<string, unknown>).recoveryWorkspaces) === JSON.stringify(recovery),
    "A stale page that omits the new field must preserve every server-side recovery record.",
  );

  const explicitArchive = { ...oldPageEnvelope, recoveryWorkspaces: [] };
  const explicit = preserveExamRecoveryArchiveWhenOmitted(explicitArchive, currentEnvelope);
  assert(
    Array.isArray((explicit as Record<string, unknown>).recoveryWorkspaces) &&
      ((explicit as Record<string, unknown>).recoveryWorkspaces as unknown[]).length === 0,
    "An explicitly supplied administrator archive must not be silently overwritten.",
  );
});

Deno.test("validates persisted temporary-hold editor state in workspace envelopes", () => {
  const validEnvelope = () => ({
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: {
      mode: "edit",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-18T04:01:00.000Z",
      baseRevision: 12,
      baseDistributionVersion: 4,
      payload: basePayload(),
      editorState: { temporaryHoldIds: ["teacher-1", "teacher-2"] },
    },
  });
  assert(validExamPayload(validEnvelope()),
    "Unique bounded temporary-hold teacher IDs must be accepted.");

  const duplicate = validEnvelope();
  duplicate.workspace.editorState.temporaryHoldIds = ["teacher-1", "teacher-1"];
  assert(!validExamPayload(duplicate), "Duplicate temporary-hold IDs must be rejected.");

  const invalidId = validEnvelope();
  invalidId.workspace.editorState.temporaryHoldIds = [" "];
  assert(!validExamPayload(invalidId), "Blank temporary-hold IDs must be rejected.");

  const oversized = validEnvelope();
  oversized.workspace.editorState.temporaryHoldIds = Array.from({ length: 501 }, (_, i) => "teacher-" + i);
  assert(!validExamPayload(oversized), "More than 500 temporary-hold IDs must be rejected.");

  const unknown = validEnvelope();
  (unknown.workspace.editorState as Record<string, unknown>).untrusted = true;
  assert(!validExamPayload(unknown), "Unknown editor-state properties must be rejected.");
});

Deno.test("accepts isolated new and edit workspaces without changing the official snapshot", () => {
  const official = basePayload();
  const draft = basePayload();
  const envelope = {
    schemaVersion: 8,
    officialSnapshot: official,
    workspace: {
      mode: "new",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-18T04:01:00.000Z",
      baseRevision: 12,
      baseDistributionVersion: 4,
      payload: draft,
    },
  };
  assert(validExamPayload(envelope), "A valid new-distribution workspace must pass.");
  envelope.workspace.mode = "edit";
  assert(validExamPayload(envelope), "A valid current-distribution edit workspace must pass.");
});

Deno.test("validates independent-duty draft and baseline ledgers without promoting them to the envelope root", () => {
  const official = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  official.teachers.omani = [{ id: "reserve-draft-teacher", name: "معلم الاحتياط" }];
  const reserve = [{
    date: "2026/12/22",
    periodId: "1",
    teacherId: "reserve-draft-teacher",
    displayName: "معلم الاحتياط",
    manualOnly: false,
  }];
  const draftLedgers = {
    reserveTeacherAssignments: reserve,
    floorMonitorAssignments: [],
    floorMonitorSubjectLabels: {},
  };
  const envelope: Record<string, any> = {
    schemaVersion: 8,
    officialSnapshot: official,
    workspace: {
      mode: "edit",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-18T04:01:00.000Z",
      baseRevision: 12,
      baseDistributionVersion: 4,
      payload: basePayload(),
      independentLedgers: structuredClone(draftLedgers),
      independentLedgersBase: structuredClone(draftLedgers),
    },
    officialEditWorkspace: null,
    recoveryWorkspaces: [],
    reserveTeacherAssignments: [],
    floorMonitorAssignments: [],
    floorMonitorSubjectLabels: {},
  };
  assert(validExamPayload(envelope),
    "A workspace may own a validated independent-ledger draft and its official base while the root ledgers remain unchanged.");
  assert(
    (envelope.reserveTeacherAssignments as unknown[]).length === 0,
    "The draft reserve list must not be copied to the official envelope root before approval.",
  );

  const duplicate = structuredClone(envelope);
  duplicate.workspace.independentLedgers.reserveTeacherAssignments.push(
    { ...duplicate.workspace.independentLedgers.reserveTeacherAssignments[0] },
  );
  assert(!validExamPayload(duplicate),
    "Duplicate reserve records inside the draft ledger must be rejected.");

  const malformedFloor = structuredClone(envelope);
  malformedFloor.workspace.independentLedgers.floorMonitorAssignments = [{ date: "2026/02/31" }];
  assert(!validExamPayload(malformedFloor),
    "Malformed floor-monitor records inside a draft ledger must be rejected.");

  const invalidBase = structuredClone(envelope);
  invalidBase.workspace.independentLedgersBase.reserveTeacherAssignments[0].displayName = "";
  assert(!validExamPayload(invalidBase),
    "The independent-ledger base must be validated with the same constraints as the draft ledger.");
});

Deno.test("allows a new-distribution workspace to carry an unchanged independent-ledger baseline", () => {
  const ledgers = {
    reserveTeacherAssignments: [],
    floorMonitorAssignments: [],
    floorMonitorSubjectLabels: {},
  };
  const envelope = {
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: {
      mode: "new",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-18T04:01:00.000Z",
      baseRevision: 12,
      baseDistributionVersion: 4,
      payload: basePayload(),
      independentLedgers: structuredClone(ledgers),
      independentLedgersBase: structuredClone(ledgers),
    },
    officialEditWorkspace: null,
    recoveryWorkspaces: [],
  };
  assert(validExamPayload(envelope),
    "A new distribution may retain an unchanged independent-ledger baseline without acquiring ledger edit rights.");
});

Deno.test("rejects malformed v8 workspace metadata or nested snapshots", () => {
  const validEnvelope = () => ({
    schemaVersion: 8,
    officialSnapshot: basePayload(),
    workspace: {
      mode: "new",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-18T04:01:00.000Z",
      baseRevision: 12,
      baseDistributionVersion: 4,
      payload: basePayload(),
    },
  });
  const invalidMode = validEnvelope();
  invalidMode.workspace.mode = "rebuild-everything";
  assert(!validExamPayload(invalidMode), "Unknown workspace modes must be rejected.");
  const invalidRevision = validEnvelope();
  invalidRevision.workspace.baseRevision = -1;
  assert(!validExamPayload(invalidRevision), "Negative base revisions must be rejected.");
  const invalidDraft = validEnvelope();
  invalidDraft.workspace.payload.schemaVersion = 6;
  assert(!validExamPayload(invalidDraft), "The workspace must contain a validated v7 core snapshot.");
  const { officialSnapshot: _omittedOfficial, ...missingOfficial } = validEnvelope();
  assert(!validExamPayload(missingOfficial), "A workspace must never be accepted without its official baseline.");
});

Deno.test("accepts schema v7 and the intentionally unconfigured Grade 12 stage", () => {
  assert(validExamPayload(basePayload()), "A schema v7 zero-section Grade 12 stage must be accepted before school configuration.");
});

Deno.test("accepts valid per-stage and per-date monitor seat policies", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade10|2026/12/21": 2,
    "grade11|2026/12/22": 1,
  };
  assert(validExamPayload(payload), "Only explicit one-or-two seat decisions for valid dates should be accepted.");
});

Deno.test("accepts and rejects per-date nationality preferences using the actual two school categories", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.monitorNationalityByStageDate = {
    "grade9|2026/12/20": "عماني",
    "grade12|2026/12/21": "وافد",
  };
  assert(validExamPayload(payload), "Confirmed Omani and expatriate preferences must be accepted for valid stage dates.");
  payload.monitorNationalityByStageDate = { "grade9|2026/12/20": "غير محدد" };
  assert(!validExamPayload(payload), "Unknown or invented nationality categories must be rejected.");
  payload.monitorNationalityByStageDate = { "grade9|2026/02/31": "عماني" };
  assert(!validExamPayload(payload), "Nationality preferences must use real calendar dates.");
});

Deno.test("rejects invalid monitor seat counts and malformed dates", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.monitorCountByStageDate = { "grade9|2026/12/20": 3 };
  assert(!validExamPayload(payload), "A committee may require one or two monitors only.");
  payload.monitorCountByStageDate = { "grade9|2026/02/31": 1 };
  assert(!validExamPayload(payload), "Seat policies must use real calendar dates.");
  payload.monitorCountByStageDate = { "grade9|2026/12/20": "1" };
  assert(!validExamPayload(payload), "Seat counts must be numeric values, not numeric strings.");
});

Deno.test("rejects malformed seat policy keys and oversized maps", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.monitorCountByStageDate = { "grade 9|2026/12/20": 1 };
  assert(!validExamPayload(payload), "Stage identifiers must use the stable key format.");
  payload.monitorCountByStageDate = Object.fromEntries(
    Array.from({ length: 2501 }, (_, index) => ["grade9|2026/12/" + String(index + 1).padStart(2, "0"), 1])
  );
  assert(!validExamPayload(payload), "Seat policy maps must remain bounded.");
});

Deno.test("rejects v6 writes while the client retains the v6 read and migration path", () => {
  const payload = basePayload();
  payload.schemaVersion = 6;
  assert(!validExamPayload(payload), "New cloud writes must use schema v7; v6 compatibility is read-only.");
});

Deno.test("rejects zero sections for every stage except Grade 12", () => {
  const payload = basePayload();
  payload.examStages[0] = { id: "grade9", label: "تاسع", sections: 0, committeeNumbers: [] };
  assert(!validExamPayload(payload), "Grade 9 must not inherit the Grade 12 zero-section exception.");
});

Deno.test("accepts the separate Grade 12 exam schedule without core committee allocation", () => {
  const payload = basePayload();
  payload.examSchedule = [{
    id: "g12_separate_exam",
    stageId: "grade12",
    grade: "ثاني عشر",
    subject: "الأحياء",
    date: "2027/01/06",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  assert(validExamPayload(payload), "Grade 12 schedule records are independent from the Grade 9-11 core committee registry.");
});

Deno.test("still rejects an exam attached to an unconfigured core stage", () => {
  const payload = basePayload();
  payload.examStages[0] = { id: "grade9", label: "تاسع", sections: 0, committeeNumbers: [] };
  payload.examSchedule = [{
    id: "g9_unconfigured_exam",
    stageId: "grade9",
    grade: "تاسع",
    subject: "الرياضيات",
    date: "2027/01/06",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  assert(!validExamPayload(payload), "Core stages must retain their committee allocation requirement.");
});

Deno.test("accepts configured Grade 12 committees and an isolated exam record", () => {
  const payload = basePayload();
  payload.examStages[3] = {
    id: "grade12",
    label: "ثاني عشر",
    sections: 2,
    committeeNumbers: [22, 23],
  };
  payload.examSchedule = [{
    id: "manual_30",
    stageId: "grade12",
    grade: "ثاني عشر",
    subject: "الأحياء — اختبار الصف الثاني عشر",
    date: "2027/01/06",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  assert(validExamPayload(payload), "A configured Grade 12 stage must pass the same schedule validation as other stages.");
});

Deno.test("rejects a configured Grade 12 section-count mismatch", () => {
  const payload = basePayload();
  payload.examStages[3] = {
    id: "grade12",
    label: "ثاني عشر",
    sections: 1,
    committeeNumbers: [22, 23],
  };
  assert(!validExamPayload(payload), "The section count must continue to match the committee registry.");
});


Deno.test("accepts independent manual correction-release decisions", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseDecisions = {
    '["grade9","math-exam","الرياضيات","math"]': { status: "release", date: "2026/12/21" },
    '["grade10","science-exam","الأحياء","science"]': { status: "none" },
  };
  assert(validExamPayload(payload), "A valid explicit date and a separate no-release decision must pass.");
});

Deno.test("rejects impossible dates in manual correction-release decisions", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseDecisions = {
    '["grade9","math-exam","الرياضيات","math"]': { status: "release", date: "2026/02/31" },
  };
  assert(!validExamPayload(payload), "Impossible calendar dates must be rejected.");
});

Deno.test("rejects automatic and unknown manual correction-release modes", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseDecisions = {
    '["grade9","math-exam","الرياضيات","math"]': { status: "automatic" },
  };
  assert(!validExamPayload(payload), "Only an administrator-selected date or an explicit no-release decision is valid.");
});

Deno.test("rejects extra fields in explicit no-release decisions", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseDecisions = {
    '["grade9","math-exam","الرياضيات","math"]': { status: "none", date: "2026/12/21" },
  };
  assert(!validExamPayload(payload), "A no-release choice must not carry a hidden date.");
});


Deno.test("accepts independent floor-monitor assignments for registered teachers and scheduled periods", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.omani = [{ id: "floor-teacher-1", name: "مراقب الدور" }];
  payload.examSchedule = [{
    id: "g9-floor-duty-exam",
    stageId: "grade9",
    grade: "تاسع",
    subject: "الرياضيات",
    date: "2026/12/20",
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "1",
    teacherId: "floor-teacher-1",
  }];
  assert(validExamPayload(payload), "A floor-monitor assignment must be stored separately when it references a teacher in the directory.");
});

Deno.test("accepts print-only floor-monitor names without creating teacher-directory entries", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.omani = [];
  payload.teachers.expat = [];
  payload.examSchedule = [{
    id: "g9-print-only-floor-exam",
    stageId: "grade9",
    grade: "تاسع",
    subject: "الرياضيات",
    date: "2026/12/20",
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "1",
    teacherId: "manual-floor:مراقب-خارجي",
    displayName: "مراقب خارجي للطباعة فقط",
    manualOnly: true,
  }];
  assert(validExamPayload(payload), "A print-only floor monitor must persist without adding a teacher-directory record.");
  (payload.floorMonitorAssignments as Array<Record<string, unknown>>)[0].displayName = "   ";
  assert(!validExamPayload(payload), "A print-only floor monitor must have a non-empty bounded display name.");
});

Deno.test("preserves floor-monitor records whose teacher is no longer in the directory", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.omani = [{ id: "current-floor-teacher", name: "مراقب دور حالي" }];
  payload.examSchedule = [{
    id: "g9-floor-dangling-exam",
    stageId: "grade9",
    grade: "تاسع",
    subject: "الرياضيات",
    date: "2026/12/20",
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  payload.floorMonitorAssignments = [
    { date: "2026/12/20", periodId: "1", teacherId: "deleted-directory-teacher" },
    { date: "2026/12/20", periodId: "1", teacherId: "current-floor-teacher" },
  ];
  assert(validExamPayload(payload), "A dangling teacher reference must be retained for review and must not block a current teacher's active floor duty.");
});

Deno.test("accepts floor-monitor assignments for automatically keyed periods derived from exam start time", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.omani = [{ id: "floor-auto-period-teacher", name: "مراقب فترة تلقائية" }];
  payload.examSchedule = [{
    id: "g9-floor-auto-period-exam",
    stageId: "grade9",
    grade: "تاسع",
    subject: "الرياضيات",
    date: "2026/12/20",
    periodId: "",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "start-480",
    teacherId: "floor-auto-period-teacher",
  }];
  assert(validExamPayload(payload), "The payload validator must use the same start-derived period key as the Exam Control scheduler.");
});

Deno.test("rejects invalid floor-monitor teachers, dates, periods and duplicate assignments", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.expat = [{ id: "floor-teacher-1", name: "مراقب الدور" }];
  payload.examSchedule = [{
    id: "g9-floor-duty-exam",
    stageId: "grade9",
    grade: "تاسع",
    subject: "الرياضيات",
    date: "2026/12/20",
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "1",
    teacherId: "unknown-teacher",
  }];
  assert(validExamPayload(payload), "A structurally valid reference to a removed directory teacher must remain available for manager review.");

  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "1",
    teacherId: " ",
  }];
  assert(!validExamPayload(payload), "A floor-monitor assignment must contain a non-empty teacher reference.");

  payload.floorMonitorAssignments = [{
    date: "2026/02/31",
    periodId: "1",
    teacherId: "floor-teacher-1",
  }];
  assert(!validExamPayload(payload), "A floor-monitor assignment must use a real calendar date.");

  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "99",
    teacherId: "floor-teacher-1",
  }];
  assert(validExamPayload(payload), "A structurally valid floor-monitor record for a deleted period must be preserved for manager review.");

  payload.examSchedule.push({
    id: "g10-floor-duty-exam",
    stageId: "grade10",
    grade: "عاشر",
    subject: "اللغة العربية",
    date: "2026/12/20",
    periodId: "2",
    start: "10:30",
    end: "12:00",
    startMin: 630,
    endMin: 720,
  });
  payload.floorMonitorAssignments = [
    { date: "2026/12/20", periodId: "99", teacherId: "floor-teacher-1" },
    { date: "2026/12/20", periodId: "2", teacherId: "floor-teacher-1" },
  ];
  assert(validExamPayload(payload), "An orphaned record must not block one active floor-monitor duty on the same date.");

  payload.floorMonitorAssignments = [
    { date: "2026/12/20", periodId: "1", teacherId: "floor-teacher-1" },
    { date: "2026/12/20", periodId: "2", teacherId: "floor-teacher-1" },
  ];
  assert(!validExamPayload(payload), "A teacher must not receive two active floor-monitor duties on one day, even in different periods.");

  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: " ",
    teacherId: "floor-teacher-1",
  }];
  assert(!validExamPayload(payload), "A floor-monitor assignment must identify a period.");

  payload.floorMonitorAssignments = [
    { date: "2026/12/20", periodId: "1", teacherId: "floor-teacher-1" },
    { date: "2026/12/20", periodId: "1", teacherId: "floor-teacher-1" },
  ];
  assert(!validExamPayload(payload), "The same teacher must not be duplicated for the same floor-monitor period.");
});


Deno.test("accepts subject-scoped floor-monitor records alongside unchanged legacy records", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.omani = [{ id: "floor-subject-teacher", name: "مراقب المادة" }];
  payload.examSchedule = [{
    id: "g9-floor-subject-exam", stageId: "grade9", grade: "تاسع",
    subject: "اللغة الإنجليزية", date: "2026/12/20", periodId: "1",
    start: "08:00", end: "10:00", startMin: 480, endMin: 600,
  }];
  payload.floorMonitorAssignments = [
    { date: "2026/12/20", periodId: "1", teacherId: "floor-subject-teacher", subjectKey: "اللغه الانجليزيه" },
    { date: "2026/12/20", periodId: "99", teacherId: "legacy-teacher" },
  ];
  assert(validExamPayload(payload), "Subject-keyed records and period-only legacy records must both be accepted.");
});

Deno.test("rejects malformed subject keys on floor-monitor assignments", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.floorMonitorAssignments = [{
    date: "2026/12/20", periodId: "1", teacherId: "floor-teacher", subjectKey: " ".repeat(121),
  }];
  assert(!validExamPayload(payload), "A supplied subject key must be non-empty and no longer than 120 characters.");
});


Deno.test("accepts optional shared monitoring groups with teachers from mixed specialties", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.omani = [
    { id: "shared-teacher-1", name: "معلم رياضيات", subject: "الرياضيات" },
    { id: "shared-teacher-2", name: "معلم لغة عربية", subject: "اللغة العربية" },
  ];
  payload.sharedMonitoringGroups = [{
    id: "shared-group-1",
    name: "مجموعة النقل الأولى",
    enabled: true,
    teacherIds: ["shared-teacher-1", "shared-teacher-2"],
  }];
  assert(validExamPayload(payload), "A mixed-specialty group must be accepted as an optional scheduling preference.");
  delete payload.sharedMonitoringGroups;
  assert(validExamPayload(payload), "Legacy schema-v7 payloads without shared groups must remain valid.");
});

Deno.test("accepts disabled and not-yet-filled shared monitoring groups", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.sharedMonitoringGroups = [
    { id: "shared-empty", name: "مجموعة قيد الإعداد", enabled: false, teacherIds: [] },
    { id: "shared-one", name: "مجموعة معلم واحد", teacherIds: ["teacher-not-yet-in-roster"] },
  ];
  assert(validExamPayload(payload), "Administrators may save an empty or one-member group before finishing member selection.");
});

Deno.test("rejects malformed and overlapping shared monitoring groups", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.sharedMonitoringGroups = [{ id: "bad id", name: "مجموعة", teacherIds: [] }];
  assert(!validExamPayload(payload), "Group IDs must use a stable safe identifier format.");

  payload.sharedMonitoringGroups = [{ id: "shared-empty", name: "   ", teacherIds: [] }];
  assert(!validExamPayload(payload), "Group names must be non-empty.");

  payload.sharedMonitoringGroups = [
    { id: "shared-one", name: "الأولى", teacherIds: ["teacher-1", "teacher-1"] },
  ];
  assert(!validExamPayload(payload), "A teacher must not appear twice in one group.");

  payload.sharedMonitoringGroups = [
    { id: "shared-one", name: "الأولى", teacherIds: ["teacher-1"] },
    { id: "shared-two", name: "الثانية", teacherIds: ["teacher-1"] },
  ];
  assert(!validExamPayload(payload), "One teacher cannot be placed in two overlapping preference groups.");

  payload.sharedMonitoringGroups = [
    { id: "shared-same", name: "الأولى", teacherIds: [] },
    { id: "shared-same", name: "الثانية", teacherIds: [] },
  ];
  assert(!validExamPayload(payload), "Group IDs must be unique.");
  payload.sharedMonitoringGroups = [{ id: "shared-one", name: "الأولى", enabled: "yes", teacherIds: [] }];
  assert(!validExamPayload(payload), "The group enabled flag must be boolean.");
});

Deno.test("bounds shared monitoring group and member collections", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.sharedMonitoringGroups = Array.from({ length: 101 }, (_, index) => ({
    id: "shared-" + String(index).padStart(3, "0"),
    name: "مجموعة " + index,
    teacherIds: [],
  }));
  assert(!validExamPayload(payload), "Shared group count must remain bounded.");
  payload.sharedMonitoringGroups = [{
    id: "shared-many",
    name: "مجموعة كبيرة",
    teacherIds: Array.from({ length: 101 }, (_, index) => "teacher-" + index),
  }];
  assert(!validExamPayload(payload), "Member count must remain bounded.");
});


Deno.test("accepts isolated special committee with one or two monitors and selected grades", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.teachers.omani = [{ id: "special-teacher-1", name: "مراقب اللجنة الخاصة" }];
  payload.teachers.expat = [{ id: "special-teacher-2", name: "مراقب اللجنة الخاصة الثاني" }];
  payload.specialCommittee = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade9", "grade10", "grade11"],
    assignments: [{
      uid: "special_20261220_480_570_grade9-grade10",
      date: "2026/12/20",
      start: "08:00",
      end: "09:30",
      startMin: 480,
      endMin: 570,
      actualMinutes: 90,
      hours: 1.5,
      segments: [{ startMin: 480, endMin: 570, start: "08:00", end: "09:30" }],
      periodId: "special-day",
      stageIds: ["grade9", "grade10"],
      inv1Id: "special-teacher-1",
      inv2Id: "",
      inv1Manual: true,
      inv2Manual: false,
    }],
  };
  assert(validExamPayload(payload), "A special committee may link more than one selected grade and use a single monitor.");
  (payload.specialCommittee as Record<string, unknown>).monitorCount = 2;
  ((payload.specialCommittee as Record<string, unknown>).assignments as Array<Record<string, unknown>>)[0].inv2Id = "special-teacher-2";
  assert(validExamPayload(payload), "A special committee may use exactly two monitors when selected.");
});

Deno.test("retains inactive special-committee assignments without counting them as active selected grades", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.specialCommittee = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade10"],
    assignments: [{
      uid: "special_20261220_480_570_grade9",
      date: "2026/12/20",
      start: "08:00",
      end: "09:30",
      startMin: 480,
      endMin: 570,
      actualMinutes: 90,
      hours: 1.5,
      segments: [{ startMin: 480, endMin: 570, start: "08:00", end: "09:30" }],
      periodId: "special-day",
      stageIds: ["grade9"],
      inv1Id: "inactive-special-teacher",
      inv2Id: "historic-second-monitor",
      inv1Manual: true,
      inv2Manual: true,
    }],
  };
  assert(validExamPayload(payload), "Unselected-grade assignments are retained as inactive history instead of being deleted.");
});

Deno.test("accepts one daily committee duty with separated exam sessions and net minutes only", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.specialCommittee = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade9", "grade10"],
    assignments: [{
      uid: "special_20261220_grade9-grade10",
      date: "2026/12/20",
      start: "08:00",
      end: "13:00",
      startMin: 480,
      endMin: 780,
      actualMinutes: 210,
      hours: 3.5,
      segments: [
        { startMin: 480, endMin: 570, start: "08:00", end: "09:30" },
        { startMin: 660, endMin: 780, start: "11:00", end: "13:00" },
      ],
      periodId: "special-day",
      stageIds: ["grade9", "grade10"],
      inv1Id: "daily-special-monitor",
      inv2Id: "",
    }],
  };
  assert(validExamPayload(payload), "One daily special duty must sum actual exam segments without counting the break between periods.");
  const duty = (payload.specialCommittee as Record<string, unknown>).assignments as Array<Record<string, unknown>>;
  duty[0].actualMinutes = 300;
  duty[0].hours = 5;
  assert(!validExamPayload(payload), "The stored duty duration must equal the sum of the actual exam intervals, not the full start/end span.");
});

Deno.test("rejects invalid special committee monitor counts, stages, times and duplicate assignment keys", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  const validSpecial = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade9"],
    assignments: [{
      uid: "special_20261220_480_570_grade9",
      date: "2026/12/20",
      start: "08:00",
      end: "09:30",
      startMin: 480,
      endMin: 570,
      actualMinutes: 90,
      hours: 1.5,
      segments: [{ startMin: 480, endMin: 570, start: "08:00", end: "09:30" }],
      periodId: "special-day",
      stageIds: ["grade9"],
      inv1Id: "teacher-1",
      inv2Id: "",
    }],
  };
  payload.specialCommittee = { ...validSpecial, monitorCount: 3 };
  assert(!validExamPayload(payload), "Special committees must have exactly one or two monitors.");
  payload.specialCommittee = { ...validSpecial, stageIds: ["grade8"] };
  assert(!validExamPayload(payload), "Only the four supported school grades may be selected.");
  payload.specialCommittee = {
    ...validSpecial,
    assignments: [{ ...validSpecial.assignments[0], start: "25:00" }],
  };
  assert(!validExamPayload(payload), "Special assignment times must be valid 24-hour clock values.");
  payload.specialCommittee = {
    ...validSpecial,
    assignments: [validSpecial.assignments[0], validSpecial.assignments[0]],
  };
  assert(!validExamPayload(payload), "Special assignment UIDs must be unique.");
});


Deno.test("delegated managers can edit seats but cannot change administrator-only inputs", () => {
  type MutableExamPayload = Record<string, unknown> & {
    schemaVersion: 7;
    distributionVersion: number;
    teachers: { omani: Array<Record<string, unknown>>; expat: Array<Record<string, unknown>> };
    assignments: Array<Record<string, unknown>> | null;
    auditLog: Array<Record<string, unknown>>;
  };
  const current = basePayload() as unknown as MutableExamPayload;
  current.distributionVersion = 4;
  current.gradingReleaseDecisions = { "grade9|Math": { status: "none" } };
  current.gradingReleasePolicy = { allowGrade12TeachersInCore: false };
  current.specialCommittee = { enabled: false, monitorCount: 1, stageIds: [], assignments: [] };
  current.sharedMonitoringGroups = [{ id: "group-1", name: "فريق", enabled: true, teacherIds: ["a", "b"] }];
  current.floorMonitorAssignments = [{ date: "2026/12/20", periodId: "1", teacherId: "a" }];
  current.floorMonitorSubjectLabels = { "2026/12/20|1": "الرياضيات" };
  current.monitorCountByStageDate = { "grade9|2026/12/20": 2 };
  current.monitorNationalityByStageDate = { "grade9|2026/12/20": "عماني" };
  current.g11Selection = { g11_math: [15, 16] };
  current.g11CommitteeSubjects = { g11_math: { "15": "الرياضيات الأساسية" } };
  current.g11ClassSettings = { g11_math: { "15": { status: "single", subject: "الرياضيات الأساسية" } } };
  current.teacherDirectorySubjectOverrides = { "teacher-a": "الرياضيات" };
  current.enableGradingRelease = true;
  current.isDemoMode = false;
  current.auditLog = [{ time: "2026-12-18 04:00", action: "تهيئة", details: "بداية السجل" }];

  const draft = structuredClone(current);
  draft.teachers = structuredClone(current.teachers);
  draft.assignments = [{ uid: "committee-1", inv1Id: "teacher-1", inv2Id: null }];

  type WorkspaceFixture = {
    mode: string; createdAt: string; updatedAt: string;
    baseRevision: number; baseDistributionVersion: number;
    payload: MutableExamPayload;
    editorState?: { temporaryHoldIds: string[] };
  };
  type EnvelopeFixture = {
    schemaVersion: number;
    officialSnapshot: MutableExamPayload;
    workspace: WorkspaceFixture | null;
  };

  const savedWorkspace: WorkspaceFixture = {
    mode: "new", createdAt: "2026-12-18T04:00:00.000Z",
    updatedAt: "2026-12-18T04:01:00.000Z", baseRevision: 12,
    baseDistributionVersion: 4, payload: structuredClone(draft),
  };
  const envelope: EnvelopeFixture = {
    schemaVersion: 8, officialSnapshot: structuredClone(current),
    workspace: structuredClone(savedWorkspace),
  };
  assert(isDelegatedExamWorkspaceSaveAllowed(current, null, envelope, 12, 12),
    "A new draft must preserve administrator-only settings.");

  const legacyOfficial = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  legacyOfficial.distributionVersion = 0;
  const normalizedDraft = structuredClone(legacyOfficial);
  normalizedDraft.gradingReleaseDecisions = {};
  normalizedDraft.gradingReleasePolicy = { allowGrade12TeachersInCore: false };
  normalizedDraft.specialCommittee = { enabled: false, monitorCount: 1, stageIds: [], assignments: [] };
  normalizedDraft.sharedMonitoringGroups = [];
  normalizedDraft.floorMonitorAssignments = [];
  normalizedDraft.floorMonitorSubjectLabels = {};
  normalizedDraft.monitorCountByStageDate = {};
  normalizedDraft.monitorNationalityByStageDate = {};
  const normalizedEnvelope = {
    schemaVersion: 8,
    officialSnapshot: structuredClone(legacyOfficial),
    workspace: {
      mode: "new", createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-18T04:01:00.000Z", baseRevision: 0,
      baseDistributionVersion: 0, payload: normalizedDraft,
    },
  };
  assert(isDelegatedExamWorkspaceSaveAllowed(legacyOfficial, null, normalizedEnvelope, 0, 0),
    "Schema-v7 records with omitted optional settings must allow normalized browser defaults.");


  const secondDraft = structuredClone(draft);
  if (!secondDraft.assignments || secondDraft.assignments.length === 0) {
    throw new Error("The delegated workspace fixture must contain an editable assignment.");
  }
  secondDraft.assignments[0].inv1Id = "teacher-2";
  secondDraft.auditLog = [
    { time: "2026-12-18 04:02", action: "تعديل مقعد لجنة", details: "تغيير المراقب الأول" },
    ...secondDraft.auditLog,
  ];
  const secondSave: EnvelopeFixture = {
    schemaVersion: 8, officialSnapshot: structuredClone(current),
    workspace: { ...structuredClone(savedWorkspace), updatedAt: "2026-12-18T04:02:00.000Z", payload: secondDraft },
  };
  assert(isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, secondSave, 13, 13),
    "A delegated manager may edit ordinary committee seats while preserving protected inputs.");

  for (const key of [
    "gradingReleaseDecisions", "gradingReleasePolicy", "grade12DedicatedTeacherIds",
    "specialCommittee", "sharedMonitoringGroups", "floorMonitorAssignments", "floorMonitorSubjectLabels",
    "monitorCountByStageDate", "monitorNationalityByStageDate",
    "g11Selection", "g11CommitteeSubjects", "g11ClassSettings",
    "teacherDirectorySubjectOverrides", "enableGradingRelease", "isDemoMode",
  ]) {
    const altered = structuredClone(secondSave);
    altered.workspace!.payload[key] = { forged: true };
    assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, altered, 13, 13),
      "A delegated manager cannot modify general-admin-only field: " + key);
  }

  const delegatedEditBaseline = structuredClone(savedWorkspace);
  delegatedEditBaseline.mode = "edit";
  const forgedAdminOverride = structuredClone(secondSave);
  forgedAdminOverride.workspace!.mode = "edit";
  forgedAdminOverride.workspace!.payload.assignments![0].adminManualDutyOverrideTeacherIds = ["teacher-2"];
  assert(!isDelegatedExamWorkspaceSaveAllowed(current, delegatedEditBaseline, forgedAdminOverride, 13, 13),
    "A delegated manager cannot inject a General Admin duty-override marker into an editable draft.");

  const adminOverrideBaseline = structuredClone(savedWorkspace);
  adminOverrideBaseline.mode = "edit";
  adminOverrideBaseline.payload.assignments![0].adminManualDutyOverrideTeacherIds = ["teacher-1"];
  const preservedAdminOverride = structuredClone(adminOverrideBaseline);
  preservedAdminOverride.updatedAt = "2026-12-18T04:02:30.000Z";
  preservedAdminOverride.payload.assignments![0].inv2Id = "teacher-3";
  const preservedAdminOverrideEnvelope: EnvelopeFixture = {
    schemaVersion: 8, officialSnapshot: structuredClone(current),
    workspace: preservedAdminOverride,
  };
  assert(isDelegatedExamWorkspaceSaveAllowed(
    current, adminOverrideBaseline, preservedAdminOverrideEnvelope, 13, 13
  ), "A delegated manager may edit other seats while preserving an existing General Admin override unchanged.");
  const movedOverrideDate = structuredClone(preservedAdminOverrideEnvelope);
  movedOverrideDate.workspace!.payload.assignments![0].date = "2026/12/20";
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    current, adminOverrideBaseline, movedOverrideDate, 13, 13
  ), "A delegated manager cannot move a General Admin override to another date.");

  const changedOverridePeriod = structuredClone(preservedAdminOverrideEnvelope);
  changedOverridePeriod.workspace!.payload.assignments![0].periodId = "2";
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    current, adminOverrideBaseline, changedOverridePeriod, 13, 13
  ), "A delegated manager cannot move a General Admin override to another period.");

  const removedAdminOverride = structuredClone(preservedAdminOverrideEnvelope);
  delete removedAdminOverride.workspace!.payload.assignments![0].adminManualDutyOverrideTeacherIds;
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    current, adminOverrideBaseline, removedAdminOverride, 13, 13
  ), "A delegated manager cannot silently remove a General Admin duty-override marker.");

  for (const markerField of [
    "manualSameDayAssignmentOverrideTeacherIds",
    "manualCorrectionAfternoonOverrideTeacherIds",
    "adminManualSignatureExceptionTeacherIds",
    "adminManualSignatureSameDayExceptionTeacherIds",
    "adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds",
    "dashboardManualOverride",
  ]) {
    const forged = structuredClone(secondSave);
    if (markerField === "dashboardManualOverride") {
      forged.workspace!.payload.assignments![0].dashboardManualOverride = {
        requiredMonitorCount: 1, nationalityOverride: false,
      };
    } else {
      forged.workspace!.payload.assignments![0][markerField] = ["teacher-2"];
    }
    assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, forged, 13, 13),
      "A delegated manager cannot inject a General Admin-only page exception: " + markerField);
  }

  const externalNameAddition = structuredClone(savedWorkspace);
  externalNameAddition.mode = "edit";
  externalNameAddition.updatedAt = "2026-12-18T04:02:30.000Z";
  const externalNameAdditionAssignment =
    externalNameAddition.payload.assignments![0] as Record<string, unknown>;
  externalNameAdditionAssignment.inv1Id = "external:delegated-test:inv1:abc123";
  externalNameAdditionAssignment.inv1Manual = {
    id:"external:delegated-test:inv1:abc123",
    name:"مراقب يدوي",
    nat:"خارجي",
    subject:"موظف خارجي",
    externalManual:true,
    externalScope:"committee-seat",
  };
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    current, savedWorkspace,
    {schemaVersion:8,officialSnapshot:structuredClone(current),workspace:externalNameAddition},
    13,13
  ), "A delegated manager cannot add a serialized manual external committee-seat name.");

  const externalNameBaseline = structuredClone(externalNameAddition);
  const externalNameEdit = structuredClone(externalNameBaseline);
  externalNameEdit.updatedAt = "2026-12-18T04:02:45.000Z";
  const externalNameEditAssignment =
    externalNameEdit.payload.assignments![0] as Record<string, unknown>;
  const externalNameEditSeat = externalNameEditAssignment.inv1Manual as Record<string, unknown>;
  externalNameEditSeat.name = "اسم خارجي معدّل";
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    current, externalNameBaseline,
    {schemaVersion:8,officialSnapshot:structuredClone(current),workspace:externalNameEdit},
    13,13
  ), "A delegated manager cannot rename a saved external committee-seat monitor.");

  const externalOrdinaryEdit = structuredClone(externalNameBaseline);
  externalOrdinaryEdit.payload.assignments![0].inv2Id = "teacher-3";
  assert(isDelegatedExamWorkspaceSaveAllowed(
    current, externalNameBaseline,
    {schemaVersion:8,officialSnapshot:structuredClone(current),workspace:externalOrdinaryEdit},
    13,13
  ), "A delegated manager may edit an ordinary seat while preserving the external monitor.");

  const externalNameRemoval = structuredClone(externalNameBaseline);
  externalNameRemoval.payload.assignments![0].inv1Id = null;
  delete externalNameRemoval.payload.assignments![0].inv1Manual;
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    current, externalNameBaseline,
    {schemaVersion:8,officialSnapshot:structuredClone(current),workspace:externalNameRemoval},
    13,13
  ), "A delegated manager cannot remove the external monitor.");

  const externalMetadataEdit = structuredClone(externalNameBaseline);
  const externalMetadataSeat = externalMetadataEdit.payload.assignments![0].inv1Manual as Record<string, unknown>;
  externalMetadataSeat.subject = "تخصص معدل";
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    current, externalNameBaseline,
    {schemaVersion:8,officialSnapshot:structuredClone(current),workspace:externalMetadataEdit},
    13,13
  ), "A delegated manager cannot change the external monitor's printed metadata.");

  const pageExceptionBaseline = structuredClone(savedWorkspace);
  pageExceptionBaseline.mode = "edit";
  pageExceptionBaseline.payload.examSchedule = [
    {
      id:"page-exception-first-period",stageId:"grade10",grade:"عاشر",subject:"الرياضيات",
      date:"2026/12/20",periodId:"1",start:"08:00",end:"10:00",startMin:480,endMin:600,
    },
    {
      id:"page-exception-second-period",stageId:"grade10",grade:"عاشر",subject:"العلوم",
      date:"2026/12/20",periodId:"2",start:"11:00",end:"13:00",startMin:660,endMin:780,
    },
  ];
  pageExceptionBaseline.payload.assignments![0].date = "2026/12/20";
  pageExceptionBaseline.payload.assignments![0].startMin = 660;
  pageExceptionBaseline.payload.assignments![0].endMin = 780;
  pageExceptionBaseline.payload.assignments![0].manualCorrectionAfternoonOverrideTeacherIds = ["teacher-1"];
  pageExceptionBaseline.payload.assignments![0].dashboardManualOverride = {
    requiredMonitorCount: 1, nationalityOverride: false,
  };
  const preservedPageException = structuredClone(pageExceptionBaseline);
  preservedPageException.updatedAt = "2026-12-18T04:02:45.000Z";
  preservedPageException.payload.auditLog = [
    { time:"2026-12-18 04:02", action:"حفظ تعديل", details:"تم حفظ تغيير آخر دون تغيير الاستثناء الإداري." },
    ...preservedPageException.payload.auditLog,
  ];
  assert(isDelegatedExamWorkspaceSaveAllowed(
    current, pageExceptionBaseline,
    { schemaVersion: 8, officialSnapshot: structuredClone(current), workspace: preservedPageException },
    13, 13
  ), "A delegated manager may preserve existing General Admin page exceptions unchanged.");


  const alteredAuditHistory = structuredClone(secondSave);
  alteredAuditHistory.workspace!.payload.auditLog[1].details = "تم تغيير حدث سابق";
  assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, alteredAuditHistory, 13, 13),
    "A delegated manager may prepend new audit events but cannot rewrite a previous event.");
  const removedAuditHistory = structuredClone(secondSave);
  removedAuditHistory.workspace!.payload.auditLog = removedAuditHistory.workspace!.payload.auditLog.slice(0, 1);
  assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, removedAuditHistory, 13, 13),
    "A delegated manager cannot delete prior audit history.");

  const adminWorkspace = structuredClone(savedWorkspace);
  adminWorkspace.payload.teachers = {
    omani: [{ id: "admin-draft-teacher", name: "أُضيفت إدارياً داخل المسودة" }],
    expat: [],
  };
  adminWorkspace.payload.gradingReleaseDecisions = {
    "grade9|Math": { status: "release", date: "2026/12/22" },
  };
  adminWorkspace.payload.specialCommittee = {
    enabled: true, monitorCount: 1, stageIds: ["grade9"], assignments: [],
  };
  const delegatedContinuation: EnvelopeFixture = {
    schemaVersion: 8, officialSnapshot: structuredClone(current),
    workspace: {
      ...structuredClone(adminWorkspace),
      updatedAt: "2026-12-18T04:03:00.000Z",
      payload: {
        ...structuredClone(adminWorkspace.payload),
        assignments: [{ uid: "committee-1", inv1Id: "teacher-3", inv2Id: null }],
      },
    },
  };
  assert(isDelegatedExamWorkspaceSaveAllowed(current, adminWorkspace, delegatedContinuation, 13, 13),
    "Delegated saves may preserve protected settings already entered by the general administrator.");

  const changedIdentity = structuredClone(secondSave);
  changedIdentity.workspace!.createdAt = "2026-12-18T04:04:00.000Z";
  assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, changedIdentity, 13, 13),
    "Workspace identity cannot be replaced.");
  const changedMode = structuredClone(secondSave);
  changedMode.workspace!.mode = "edit";
  assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, changedMode, 13, 13),
    "Workspace mode cannot be switched.");
  const staleRevision = structuredClone(secondSave);
  staleRevision.workspace!.baseRevision = 11;
  assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, staleRevision, 13, 13),
    "The immutable base revision cannot be changed.");
  assert(!isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, secondSave, 12, 13),
    "Every save must use the current cloud revision.");
  const clearEnvelope: EnvelopeFixture = {
    schemaVersion: 8, officialSnapshot: structuredClone(current), workspace: null,
  };
  assert(isDelegatedExamWorkspaceSaveAllowed(current, savedWorkspace, clearEnvelope, 13, 13),
    "A delegated manager may discard a draft without changing official data.");
});

Deno.test("delegated workspace saves preserve Grade 12 assignments, locks, schedule, and teacher roster", () => {
  type Grade12Payload = ExamPayloadFixture & Record<string, any>;
  type WorkspaceDraft = {
    mode: string; createdAt: string; updatedAt: string;
    baseRevision: number; baseDistributionVersion: number;
    payload: Grade12Payload;
  };
  type Envelope = {
    schemaVersion: number;
    officialSnapshot: Grade12Payload;
    workspace: WorkspaceDraft | null;
  };
  const grade12Payload = (): Grade12Payload => {
    const payload = basePayload() as Grade12Payload;
    const grade12 = payload.examStages.find(stage => stage.id === "grade12")!;
    grade12.sections = 1;
    grade12.committeeNumbers = [22];
    payload.examSchedule = [{
      id: "g12_exam_1",
      stageId: "grade12",
      grade: "ثاني عشر",
      subject: "الأحياء",
      date: "2026/12/21",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
    }];
    payload.assignments = [
      { uid: "g12_exam_1_c22", inv1Id: "paid-teacher", inv2Id: null,
        inv1Manual: null, inv2Manual: null, dashboardManualOverride: null },
      { uid: "g9_exam_1_c1", inv1Id: "core-teacher", inv2Id: null,
        inv1Manual: null, inv2Manual: null, dashboardManualOverride: null },
    ];
    payload.lockedCommittees = {
      "g12_exam_1_c22": { inv1Id: "paid-teacher", inv2Id: null },
    };
    payload.distributionVersion = 4;
    return payload;
  };

  const official = grade12Payload();
  const savedWorkspace: WorkspaceDraft = {
    mode: "edit",
    createdAt: "2026-12-18T04:00:00.000Z",
    updatedAt: "2026-12-18T04:01:00.000Z",
    baseRevision: 10,
    baseDistributionVersion: 4,
    payload: structuredClone(official),
  };
  const envelope = (): Envelope => ({
    schemaVersion: 8,
    officialSnapshot: structuredClone(official),
    workspace: structuredClone(savedWorkspace),
  });

  const ordinarySeatEdit = envelope();
  ordinarySeatEdit.workspace!.payload.assignments![1].inv1Id = "core-teacher-2";
  assert(isDelegatedExamWorkspaceSaveAllowed(official, savedWorkspace, ordinarySeatEdit, 12, 12),
    "A delegated manager may still edit an ordinary Grade 9–11 committee seat.");

  const grade12SeatEdit = envelope();
  grade12SeatEdit.workspace!.payload.assignments![0].inv1Id = "another-paid-teacher";
  assert(!isDelegatedExamWorkspaceSaveAllowed(official, savedWorkspace, grade12SeatEdit, 12, 12),
    "A delegated manager must not change a Grade 12 assignment.");

  const grade12LockEdit = envelope();
  delete grade12LockEdit.workspace!.payload.lockedCommittees["g12_exam_1_c22"];
  assert(!isDelegatedExamWorkspaceSaveAllowed(official, savedWorkspace, grade12LockEdit, 12, 12),
    "A delegated manager must not remove a Grade 12 assignment lock.");

  const scheduleEdit = envelope();
  scheduleEdit.workspace!.payload.examSchedule[0].date = "2026/12/22";
  assert(!isDelegatedExamWorkspaceSaveAllowed(official, savedWorkspace, scheduleEdit, 12, 12),
    "A delegated manager must not alter the exam schedule.");

  const rosterEdit = envelope();
  rosterEdit.workspace!.payload.teachers.omani.push({ id: "forged-teacher", name: "Teacher" });
  assert(!isDelegatedExamWorkspaceSaveAllowed(official, savedWorkspace, rosterEdit, 12, 12),
    "A delegated manager must not change the school teacher roster.");
});


Deno.test("delegated managers cannot add or remove general-administrator recovery archives", () => {
  const official = basePayload();
  const recoveryRecord = {
    archivedAt: "2026-12-19T10:30:00.000Z",
    reason: "official-distribution-advanced",
    supersededByDistributionVersion: 5,
    workspace: {
      mode: "edit",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-19T10:00:00.000Z",
      baseRevision: 493,
      baseDistributionVersion: 27,
      payload: basePayload(),
    },
  };
  const addArchive = {
    schemaVersion: 8,
    officialSnapshot: structuredClone(official),
    workspace: null,
    recoveryWorkspaces: [recoveryRecord],
  };
  assert(!isDelegatedExamWorkspaceSaveAllowed(official, null, addArchive, 17, 17, null, []),
    "A delegated manager cannot create or mutate administrator recovery history.");
  assert(isDelegatedExamWorkspaceSaveAllowed(
    official, null, addArchive, 17, 17, null, [recoveryRecord]
  ), "A delegated manager may save while preserving the exact existing recovery archive.");
  const removeArchive = {
    ...addArchive,
    recoveryWorkspaces: [],
  };
  assert(!isDelegatedExamWorkspaceSaveAllowed(
    official, null, removeArchive, 17, 17, null, [recoveryRecord]
  ), "A delegated manager cannot remove an archived recovery workspace.");
});

Deno.test("rejects unmarked or overlapping same-day committee assignments", () => {
  const payload = basePayload();
  payload.assignments = [
    { uid:"c1", date:"2026/12/20", periodId:"1", stageId:"grade10", startMin:480, endMin:600, inv1:{ id:"teacher-1" } },
    { uid:"c2", date:"2026/12/20", periodId:"2", stageId:"grade10", startMin:540, endMin:660, inv1:{ id:"teacher-1" } },
  ];
  assert(!validExamPayload(payload), "Unmarked same-day duplicates must be rejected.");
  payload.assignments = [
    { uid:"c1", date:"2026/12/20", startMin:480, endMin:600, inv1:{ id:"teacher-1" }, manualSameDayAssignmentOverrideTeacherIds:["teacher-1"] },
    { uid:"c2", date:"2026/12/20", startMin:540, endMin:660, inv1:{ id:"teacher-1" }, manualSameDayAssignmentOverrideTeacherIds:["teacher-1"] },
  ];
  const envelope = { schemaVersion:8, officialSnapshot:payload, workspace:null };
  assert(!validExamPayload(envelope), "Even explicitly marked assignments must be rejected when their times overlap.");
});

Deno.test("accepts only two marked, non-overlapping assignments in an edit workspace or official snapshot", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.examSchedule = [
    {
      id:"period-one-exam",stageId:"grade10",grade:"عاشر",subject:"الرياضيات",
      date:"2026/12/20",periodId:"1",start:"08:00",end:"10:00",startMin:480,endMin:600,
    },
    {
      id:"period-two-exam",stageId:"grade10",grade:"عاشر",subject:"العلوم",
      date:"2026/12/20",periodId:"2",start:"10:00",end:"11:30",startMin:600,endMin:690,
    },
  ];
  // StorageManager.serialize persists committee assignments without periodId,
  // stageId, or embedded teacher objects: only the slot ID and timing remain.
  payload.assignments = [
    { uid:"c1", date:"2026/12/20", startMin:480, endMin:600, inv1Id:"teacher-1", manualSameDayAssignmentOverrideTeacherIds:["teacher-1"] },
    { uid:"c2", date:"2026/12/20", startMin:600, endMin:690, inv1Id:"teacher-1", manualSameDayAssignmentOverrideTeacherIds:["teacher-1"] },
  ];
  assert(!validExamPayload(payload), "Legacy schema-v7 writes cannot introduce the manual exception.");
  const envelope = {
    schemaVersion:8,
    officialSnapshot:payload,
    workspace:{
      mode:"edit",createdAt:"2026-12-18T04:00:00.000Z",updatedAt:"2026-12-18T04:01:00.000Z",
      baseRevision:12,baseDistributionVersion:4,payload,
    },
  };
  assert(validExamPayload(envelope), "The official snapshot and isolated edit workspace may retain the marked non-overlapping pair.");
  envelope.workspace.mode = "new";
  assert(!validExamPayload(envelope), "The new-distribution workspace must not use the manual same-day exception.");
});

Deno.test("validates General-Admin-only second-period correction and per-committee seat exceptions", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.examSchedule = [
    {
      id:"correction-first-period",stageId:"grade10",grade:"عاشر",subject:"الرياضيات",
      date:"2026/12/20",periodId:"1",start:"08:00",end:"10:00",startMin:480,endMin:600,
    },
    {
      id:"correction-second-period",stageId:"grade10",grade:"عاشر",subject:"العلوم",
      date:"2026/12/20",periodId:"2",start:"11:00",end:"13:00",startMin:660,endMin:780,
    },
  ];
  payload.assignments = [
    {
      uid:"correction-first-seat",date:"2026/12/20",
      startMin:480,endMin:600,inv1Id:"first-period-monitor",
    },
    {
      uid:"correction-afternoon-seat",date:"2026/12/20",
      startMin:660,endMin:780,inv1Id:"correction-teacher",inv2Id:null,
      manualCorrectionAfternoonOverrideTeacherIds:["correction-teacher"],
      dashboardManualOverride:{requiredMonitorCount:1,nationalityOverride:false},
    },
  ];
  const envelope = {
    schemaVersion:8,
    officialSnapshot:structuredClone(payload),
    workspace:{
      mode:"edit",
      createdAt:"2026-12-18T04:00:00.000Z",
      updatedAt:"2026-12-18T04:01:00.000Z",
      baseRevision:12,
      baseDistributionVersion:4,
      payload:structuredClone(payload),
    },
  };
  assert(validExamPayload(envelope),
    "An admin edit may persist a second-period correction exception and one-seat committee override.");

  const wrongTeacher = structuredClone(envelope);
  wrongTeacher.workspace.payload.assignments![1].manualCorrectionAfternoonOverrideTeacherIds = ["not-assigned"];
  assert(!validExamPayload(wrongTeacher),
    "A correction exception may only refer to a teacher actually assigned to that committee.");

  const duplicateMarker = structuredClone(envelope);
  duplicateMarker.workspace.payload.assignments![1].manualCorrectionAfternoonOverrideTeacherIds =
    ["correction-teacher","correction-teacher"];
  assert(!validExamPayload(duplicateMarker), "Correction markers must be unique.");

  const firstPeriodOverride = structuredClone(envelope);
  firstPeriodOverride.officialSnapshot.assignments![0].manualCorrectionAfternoonOverrideTeacherIds = ["first-period-monitor"];
  firstPeriodOverride.workspace.payload.assignments![0].manualCorrectionAfternoonOverrideTeacherIds = ["first-period-monitor"];
  assert(!validExamPayload(firstPeriodOverride),
    "The correction exception must not bypass the first-period restriction.");

  const grade12Override = structuredClone(envelope);
  grade12Override.officialSnapshot.assignments![1].stageId = "grade12";
  grade12Override.officialSnapshot.assignments![1].grade = "ثاني عشر";
  grade12Override.workspace.payload.assignments![1].stageId = "grade12";
  grade12Override.workspace.payload.assignments![1].grade = "ثاني عشر";
  assert(!validExamPayload(grade12Override), "The correction exception must never be used for Grade 12.");

  // The actual StorageManager wire format omits grade, stageId and periodId.
  // A Grade 12 committee at the same time as a core afternoon exam must
  // therefore be recognized from its stable UID and official schedule.
  const compactGrade12 = structuredClone(envelope);
  for (const snapshot of [compactGrade12.officialSnapshot, compactGrade12.workspace.payload]) {
    snapshot.examStages.find(stage => stage.id === "grade12")!.committeeNumbers = [21];
    snapshot.examStages.find(stage => stage.id === "grade12")!.sections = 1;
    snapshot.examSchedule.push({
      id:"paid-afternoon",stageId:"grade12",grade:"ثاني عشر",subject:"العلوم",
      date:"2026/12/20",periodId:"2",start:"11:00",end:"13:00",startMin:660,endMin:780,
    });
    snapshot.assignments![1].uid = "paid-afternoon_c21";
  }
  assert(!validExamPayload(compactGrade12),
    "The compact Grade 12 seat must be rejected even without its stage or period fields.");

  const overlappingPeriods = structuredClone(envelope);
  for (const snapshot of [overlappingPeriods.officialSnapshot, overlappingPeriods.workspace.payload]) {
    snapshot.examSchedule[0].end = "11:30";
    snapshot.examSchedule[0].endMin = 690;
    snapshot.assignments![0].endMin = 690;
  }
  assert(!validExamPayload(overlappingPeriods),
    "Correction exceptions cannot be accepted when the official first and second periods overlap.");

  const invalidDashboardOverride = structuredClone(envelope);
  invalidDashboardOverride.workspace.payload.assignments![1].dashboardManualOverride =
    {requiredMonitorCount:1,nationalityOverride:false,globalOverride:true};
  assert(!validExamPayload(invalidDashboardOverride),
    "A committee override must have the exact scoped fields and cannot introduce global policy.");

  const newWorkspace = structuredClone(envelope);
  newWorkspace.workspace.mode = "new";
  assert(!validExamPayload(newWorkspace),
    "A new-distribution workspace cannot introduce correction exceptions or per-committee overrides.");

  const legacyV7 = structuredClone(payload);
  assert(!validExamPayload(legacyV7),
    "Legacy schema-v7 writes cannot introduce a new correction exception marker.");
  const legacyV7SeatOverride = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  legacyV7SeatOverride.assignments = [{
    uid:"legacy-v7-single-seat",date:"2026/12/20",inv1:{id:"teacher-1"},
    dashboardManualOverride:{requiredMonitorCount:1,nationalityOverride:false},
  }];
  assert(!validExamPayload(legacyV7SeatOverride),
    "Legacy schema-v7 writes cannot introduce a new per-committee seat override.");
});
Deno.test("preserves legacy Grade 12 overrides while rejecting new page-scoped exceptions", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.examStages[3] = {
    id:"grade12",label:"ثاني عشر",sections:2,committeeNumbers:[22,23],
  };
  payload.examSchedule = [{
    id:"paid-exam",stageId:"grade12",grade:"ثاني عشر",subject:"العلوم",
    date:"2026/12/20",start:"08:00",end:"10:00",startMin:480,endMin:600,
  }];
  payload.teachers = {
    omani:[{id:"teacher-1",name:"معلم مدفوع"}],
    expat:[],
  };
  const makeEnvelope = (rows: Array<Record<string, unknown>>) => {
    const snapshot = {...structuredClone(payload),assignments:structuredClone(rows)};
    return {
      schemaVersion:8,
      officialSnapshot:structuredClone(snapshot),
      workspace:{
        mode:"edit",
        createdAt:"2026-12-18T04:00:00.000Z",
        updatedAt:"2026-12-18T04:01:00.000Z",
        baseRevision:12,
        baseDistributionVersion:4,
        payload:snapshot,
      },
    };
  };

  // The persisted committee row intentionally omits stageId, grade and periodId.
  // Its stable UID must still be resolved against the separate Grade 12 schedule.
  const sameDayRows = [
    {
      uid:"paid-exam_c22",date:"2026/12/20",startMin:480,endMin:540,
      inv1Id:"teacher-1",
      manualSameDayAssignmentOverrideTeacherIds:["teacher-1"],
    },
    {
      uid:"paid-exam_c23",date:"2026/12/20",startMin:540,endMin:600,
      inv1Id:"teacher-1",
      manualSameDayAssignmentOverrideTeacherIds:["teacher-1"],
    },
  ];
  assert(validExamPayload(makeEnvelope(sameDayRows)),
    "The pre-existing non-overlapping same-day assignment marker must retain its prior Grade 12 behavior.");

  const dashboardRows = [{
    uid:"paid-exam_c22",date:"2026/12/20",startMin:480,endMin:600,
    inv1Id:"teacher-1",
    dashboardManualOverride:{requiredMonitorCount:1,nationalityOverride:false},
  }];
  assert(validExamPayload(makeEnvelope(dashboardRows)),
    "The pre-existing dashboard committee override must retain its prior Grade 12 behavior.");

  const adminOverrideRows = [{
    uid:"paid-exam_c22",date:"2026/12/20",startMin:480,endMin:600,
    inv1Id:"teacher-1",
    adminManualDutyOverrideTeacherIds:["teacher-1"],
  }];
  assert(validExamPayload(makeEnvelope(adminOverrideRows)),
    "The pre-existing admin duty override marker must retain its prior Grade 12 behavior.");

  const externalId = "external:grade12-paid:inv1:test123";
  const externalRows = [{
    uid:"paid-exam_c22",date:"2026/12/20",startMin:480,endMin:600,
    inv1Id:externalId,
    inv1Manual:{
      id:externalId,name:"مراقب خارجي",nat:"خارجي",subject:"موظف خارجي",
      externalManual:true,externalScope:"committee-seat",
    },
  }];
  assert(!validExamPayload(makeEnvelope(externalRows)),
    "Manual external committee-seat names must remain outside the separate Grade 12 workflow.");
});

Deno.test("preserves three or more marked non-overlapping same-day committee assignments", () => {
  const payload = basePayload();
  payload.assignments = [480,600,720].map((startMin,index)=>({
    uid:"c"+index,date:"2026/12/20",stageId:"grade10",
    startMin,endMin:startMin+60,inv1:{id:"teacher-1"},
    manualSameDayAssignmentOverrideTeacherIds:["teacher-1"],
  }));
  const envelope = { schemaVersion:8, officialSnapshot:payload, workspace:null };
  assert(validExamPayload(envelope),
    "The page-scoped changes must not remove the pre-existing non-overlapping multi-committee edit capability.");

  const missingMarker = structuredClone(envelope);
  missingMarker.officialSnapshot.assignments![2].manualSameDayAssignmentOverrideTeacherIds = [];
  assert(!validExamPayload(missingMarker), "Every row in a same-day exception group must retain its marker.");

  const overlapping = structuredClone(envelope);
  overlapping.officialSnapshot.assignments![2].startMin = 540;
  overlapping.officialSnapshot.assignments![2].endMin = 660;
  assert(!validExamPayload(overlapping), "A same-day exception must continue to reject overlapping intervals.");
});
Deno.test("validates serialized external committee-seat names without teacher-directory IDs", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  const externalId = "external:external-monitor-committee:inv1:test123";
  payload.assignments = [{
    uid:"external-monitor-committee",date:"2026/12/20",stageId:"grade10",periodId:"1",
    startMin:480,endMin:600,
    inv1Id:externalId,
    inv1Manual:{
      id:externalId,
      name:"مراقب خارجي اختباري",
      nat:"خارجي",
      subject:"موظف خارجي",
      externalManual:true,
      externalScope:"committee-seat",
    },
  }];
  const envelope = {schemaVersion:8,officialSnapshot:payload,workspace:null};
  assert(validExamPayload(envelope),
    "A split inv1Id/inv1Manual record must persist without a teacher-directory ID or foreign key.");

  const blankName = structuredClone(envelope);
  const blankAssignment = blankName.officialSnapshot.assignments![0] as Record<string, unknown>;
  const blankSeat = blankAssignment.inv1Manual as Record<string, unknown>;
  blankSeat.name = "   ";
  assert(!validExamPayload(blankName), "An external committee name must not be blank.");

  const invalidScope = structuredClone(envelope);
  const scopeAssignment = invalidScope.officialSnapshot.assignments![0] as Record<string, unknown>;
  const scopeSeat = scopeAssignment.inv1Manual as Record<string, unknown>;
  scopeSeat.externalScope = "teacher-directory";
  assert(!validExamPayload(invalidScope), "External names must remain explicitly scoped to a committee seat.");

  const mismatchedId = structuredClone(envelope);
  const mismatchedAssignment = mismatchedId.officialSnapshot.assignments![0] as Record<string, unknown>;
  const mismatchedSeat = mismatchedAssignment.inv1Manual as Record<string, unknown>;
  mismatchedSeat.id = "external:another-seat:inv1:abc123";
  assert(!validExamPayload(mismatchedId), "The manual seat identity must match its stored assignment ID.");

  const missingNameRecord = structuredClone(envelope);
  const missingNameAssignment = missingNameRecord.officialSnapshot.assignments![0] as Record<string, unknown>;
  delete missingNameAssignment.inv1Manual;
  assert(!validExamPayload(missingNameRecord),
    "An external: assignment ID cannot be saved without its companion manual-name record.");

  const reusedId = structuredClone(envelope);
  const repeatedAssignment = reusedId.officialSnapshot.assignments![0] as Record<string, unknown>;
  const repeatedSeat = repeatedAssignment.inv1Manual as Record<string, unknown>;
  reusedId.officialSnapshot.assignments!.push({
    uid:"external-monitor-committee-two",date:"2026/12/20",stageId:"grade10",periodId:"2",
    startMin:660,endMin:780,
    inv2Id:externalId,
    inv2Manual:{...repeatedSeat},
  });
  assert(!validExamPayload(reusedId), "An external seat identity cannot be reused in another committee.");

  const directoryCollision = structuredClone(envelope);
  directoryCollision.officialSnapshot.teachers.omani = [{id:externalId,name:"معلم في الدليل"}];
  assert(!validExamPayload(directoryCollision),
    "An external manual ID cannot collide with a real teacher-directory ID.");

  const unapprovedCore = structuredClone(payload);
  assert(!validExamPayload(unapprovedCore),
    "Schema-v7 core payloads cannot introduce a General-Admin-only external manual name.");
});
Deno.test("validates persisted committee-seat staging keys in workspaces", () => {
  const envelope = () => ({
    schemaVersion:8,
    officialSnapshot:basePayload(),
    workspace:{
      mode:"edit",
      createdAt:"2026-12-18T04:00:00.000Z",
      updatedAt:"2026-12-18T04:01:00.000Z",
      baseRevision:12,
      baseDistributionVersion:4,
      payload:basePayload(),
      editorState:{
        temporaryHoldIds:["teacher-1"],
        stagedSeatKeys:["committee-9-1|inv1","committee-9-2|inv2"],
      },
    },
  });
  assert(validExamPayload(envelope()),
    "Unique bounded committee seat keys must be accepted with the existing temporary-hold IDs.");
  const duplicate=envelope();
  duplicate.workspace.editorState.stagedSeatKeys=["committee-9-1|inv1","committee-9-1|inv1"];
  assert(!validExamPayload(duplicate),"Duplicate staged committee seats must be rejected.");
  const malformed=envelope();
  malformed.workspace.editorState.stagedSeatKeys=["committee-9-1|inv3"];
  assert(!validExamPayload(malformed),"A staged seat may only reference inv1 or inv2.");
  const invalidId=envelope();
  invalidId.workspace.editorState.stagedSeatKeys=["|inv1"];
  assert(!validExamPayload(invalidId),"Blank committee IDs must be rejected.");
  const oversized=envelope();
  oversized.workspace.editorState.stagedSeatKeys=Array.from({length:1001},(_,i)=>"committee-"+i+"|inv1");
  assert(!validExamPayload(oversized),"More than 1000 staged committee seats must be rejected.");
  const legacy=envelope();
  delete (legacy.workspace.editorState as Record<string,unknown>).stagedSeatKeys;
  assert(validExamPayload(legacy),
    "Previously saved workspaces without a staged-seat list must remain valid.");
});

Deno.test("validates the persisted primary standby count without requiring a schema migration", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  assert(validExamPayload(payload), "Older payloads without a standby count must continue to hydrate.");
  for (const count of [0, 1, 2, 3, 4, 5]) {
    payload.standbyRequiredPerPeriod = count;
    assert(validExamPayload(payload), "A whole primary standby count from zero through five must be accepted.");
  }
  for (const count of [-1, 6, 1.5, "2", true]) {
    payload.standbyRequiredPerPeriod = count;
    assert(!validExamPayload(payload), "Malformed or out-of-range standby counts must be rejected.");
  }
});


Deno.test("validates reserve teacher names independently by exam date and period", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.reserveTeacherAssignments = [
    {
      date:"2026/12/20", periodId:"1", teacherId:"teacher-reserve-1",
      displayName:"أحمد سالم", manualOnly:false,
    },
    {
      date:"2026/12/20", periodId:"2", teacherId:"manual-reserve:abc123",
      displayName:"معلم احتياط خارجي", manualOnly:true,
    },
  ];
  assert(validExamPayload(payload),
    "Directory and manual reserve entries must be accepted in separate periods.");

  const duplicateIdentity = structuredClone(payload);
  (duplicateIdentity.reserveTeacherAssignments as Array<Record<string,unknown>>).push({
    date:"2026/12/20", periodId:"1", teacherId:"teacher-reserve-1",
    displayName:"أحمد سالم", manualOnly:false,
  });
  assert(!validExamPayload(duplicateIdentity),
    "The same reserve teacher cannot be duplicated in one date and period.");

  const duplicateNormalizedName = structuredClone(payload);
  (duplicateNormalizedName.reserveTeacherAssignments as Array<Record<string,unknown>>).push({
    date:"2026/12/20", periodId:"1", teacherId:"teacher-reserve-2",
    displayName:"احمد سالم", manualOnly:false,
  });
  assert(!validExamPayload(duplicateNormalizedName),
    "Equivalent Arabic spellings of the same reserve name must be deduplicated.");

  const invalidManualId = structuredClone(payload);
  (invalidManualId.reserveTeacherAssignments as Array<Record<string,unknown>>)[1].teacherId = "teacher-reserve-manual";
  assert(!validExamPayload(invalidManualId),
    "A manually entered reserve name must use its dedicated manual-reserve identity.");

  const invalidDate = structuredClone(payload);
  (invalidDate.reserveTeacherAssignments as Array<Record<string,unknown>>)[0].date = "2026/02/31";
  assert(!validExamPayload(invalidDate),
    "Reserve assignments must use a real calendar date.");
});

Deno.test("daily signature full administrator exception accepts exact overlapping group only", () => {
  const payload = basePayload();
  payload.assignments = [
    {uid:"c1",date:"2026/12/20",startMin:480,endMin:600,inv1Id:"teacher-1",
      adminManualSignatureExceptionTeacherIds:["teacher-1"],
      adminManualSignatureSameDayExceptionTeacherIds:["teacher-1"]},
    {uid:"c2",date:"2026/12/20",startMin:540,endMin:660,inv1Id:"teacher-1",
      adminManualSignatureSameDayExceptionTeacherIds:["teacher-1"]},
  ];
  const envelope = {schemaVersion:8,officialSnapshot:payload,workspace:null};
  assert(validExamPayload(envelope), "The real serialized official snapshot must accept a complete administrator signature group.");
  assert(!validExamPayload(payload), "A legacy schema-v7 write cannot introduce the full exception.");
  const incomplete = structuredClone(envelope);
  incomplete.officialSnapshot.assignments![1].adminManualSignatureSameDayExceptionTeacherIds = [];
  assert(!validExamPayload(incomplete), "A partial group cannot authorize overlap.");
  const orphan = structuredClone(envelope);
  orphan.officialSnapshot.assignments!.pop();
  assert(!validExamPayload(orphan), "An orphan group marker must not be accepted.");
  const wrongId = structuredClone(envelope);
  wrongId.officialSnapshot.assignments![0].adminManualSignatureExceptionTeacherIds = ["not-assigned"];
  assert(!validExamPayload(wrongId), "A marker cannot waive another teacher's restrictions.");
  const invalidDate = structuredClone(envelope);
  invalidDate.officialSnapshot.assignments![0].date = "invalid";
  assert(!validExamPayload(invalidDate), "The group must have an actual calendar date.");
  const invalidGrade12 = structuredClone(envelope);
  invalidGrade12.officialSnapshot.assignments![0].adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds = ["teacher-1"];
  assert(!validExamPayload(invalidGrade12), "A Grade 12 marker is invalid on an ordinary committee.");
});
