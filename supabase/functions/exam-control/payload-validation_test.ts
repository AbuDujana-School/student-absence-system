import { validExamPayload } from "./payload-validation.ts";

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
  assignments: null;
};

function basePayload(): ExamPayloadFixture {
  return {
    schemaVersion: 6,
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

Deno.test("accepts the intentionally unconfigured Grade 12 stage", () => {
  assert(validExamPayload(basePayload()), "A zero-section Grade 12 stage must be accepted before school configuration.");
});

Deno.test("rejects zero sections for every stage except Grade 12", () => {
  const payload = basePayload();
  payload.examStages[0] = { id: "grade9", label: "تاسع", sections: 0, committeeNumbers: [] };
  assert(!validExamPayload(payload), "Grade 9 must not inherit the Grade 12 zero-section exception.");
});

Deno.test("rejects an exam attached to Grade 12 while it has no committees", () => {
  const payload = basePayload();
  payload.examSchedule = [{
    id: "g12_unconfigured_exam",
    stageId: "grade12",
    grade: "ثاني عشر",
    subject: "الأحياء",
    date: "2027/01/06",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
  }];
  assert(!validExamPayload(payload), "An unconfigured stage cannot own an exam record.");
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

Deno.test("accepts optional manual correction-release dates and no-release choices", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseSelections = {
    "math|grade9": { mode: "date", releaseDate: "2026/12/22" },
    "science|grade10": { mode: "none" },
  };
  assert(validExamPayload(payload), "Valid manual dates and no-release choices must pass payload validation.");
});

Deno.test("keeps older v6 payloads valid when correction-release selections are absent", () => {
  assert(validExamPayload(basePayload()), "The new optional field must not invalidate existing v6 backups.");
});

Deno.test("rejects malformed correction-release selection values", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseSelections = {
    "math|grade9": { mode: "date", releaseDate: "2026/02/31" },
  };
  assert(!validExamPayload(payload), "Impossible calendar dates must be rejected.");
});

Deno.test("rejects unknown correction-release selection modes", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseSelections = {
    "math|grade9": { mode: "automatic" },
  };
  assert(!validExamPayload(payload), "Only explicit date and no-release choices are valid.");
});

Deno.test("rejects malformed correction-release selection keys", () => {
  const payload = basePayload() as ExamPayloadFixture & Record<string, unknown>;
  payload.gradingReleaseSelections = {
    "": { mode: "none" },
  };
  assert(!validExamPayload(payload), "Every selection must identify a material group and stage.");
});
