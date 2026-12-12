function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function validExamPayload(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value) || value.schemaVersion !== 6) return false;
  if (!Array.isArray(value.examSchedule) || value.examSchedule.length > 1000) return false;
  if (!Array.isArray(value.examStages) || value.examStages.length < 1 || value.examStages.length > 100) return false;

  const stageIds = new Set<string>();
  const committeeIds = new Set<number>();
  const stageById = new Map<string, Record<string, unknown>>();
  for (const rawStage of value.examStages) {
    if (!isPlainObject(rawStage) || typeof rawStage.id !== "string" || !rawStage.id.trim() ||
        typeof rawStage.label !== "string" || !rawStage.label.trim() ||
        !Array.isArray(rawStage.committeeNumbers) ||
        (rawStage.committeeNumbers.length < 1 && rawStage.id !== "grade12") ||
        rawStage.committeeNumbers.length > 100) return false;
    if (stageIds.has(rawStage.id)) return false;
    stageIds.add(rawStage.id);
    stageById.set(rawStage.id, rawStage);
    const local = new Set<number>();
    for (const number of rawStage.committeeNumbers) {
      if (!Number.isSafeInteger(number) || number < 1 || number > 10000 ||
          local.has(number) || committeeIds.has(number)) return false;
      local.add(number);
      committeeIds.add(number);
    }
    if (rawStage.sections !== undefined && rawStage.sections !== rawStage.committeeNumbers.length) return false;
  }

  const examIds = new Set<string>();
  for (const rawExam of value.examSchedule) {
    if (!isPlainObject(rawExam) || typeof rawExam.id !== "string" || !rawExam.id.trim() ||
        examIds.has(rawExam.id) || typeof rawExam.stageId !== "string" ||
        typeof rawExam.grade !== "string" || typeof rawExam.subject !== "string" || !rawExam.subject.trim() ||
        !/^\d{4}\/\d{2}\/\d{2}$/.test(String(rawExam.date || "")) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(rawExam.start || "")) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(rawExam.end || "")) ||
        typeof rawExam.startMin !== "number" || typeof rawExam.endMin !== "number" ||
        !Number.isSafeInteger(rawExam.startMin) || !Number.isSafeInteger(rawExam.endMin) ||
        rawExam.endMin <= rawExam.startMin) return false;
    const stage = stageById.get(rawExam.stageId);
    if (!stage || stage.label !== rawExam.grade ||
        !Array.isArray(stage.committeeNumbers) || stage.committeeNumbers.length === 0) return false;
    examIds.add(rawExam.id);
  }

  const teachers = value.teachers;
  if (!isPlainObject(teachers) || !Array.isArray(teachers.omani) || !Array.isArray(teachers.expat)) return false;
  if (teachers.omani.length + teachers.expat.length > 3000) return false;
  if (value.assignments !== null && value.assignments !== undefined && !Array.isArray(value.assignments)) return false;
  if (Array.isArray(value.assignments) && value.assignments.length > 5000) return false;
  return true;
}
