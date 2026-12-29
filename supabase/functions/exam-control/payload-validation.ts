function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}\/\d{2}\/\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("/").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
}

function validClockTime(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const parts = value.split(":");
  if (parts.length !== 2 || !/^[0-9]{2}$/.test(parts[0]) || !/^[0-9]{2}$/.test(parts[1])) return false;
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function clockMinutes(value: unknown): number {
  if (!validClockTime(value) || typeof value !== "string") return Number.NaN;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function validMonitorCountByStageDate(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isPlainObject(value) || Object.keys(value).length > 2500) return false;
  return Object.entries(value).every(([key, count]) => {
    if (!/^[-A-Za-z0-9_]{1,128}\|\d{4}\/\d{2}\/\d{2}$/.test(key) ||
        (count !== 1 && count !== 2) || !validCalendarDate(key.split("|")[1])) return false;
    return true;
  });
}

function validMonitorNationalityByStageDate(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isPlainObject(value) || Object.keys(value).length > 2500) return false;
  return Object.entries(value).every(([key, nationality]) =>
    /^[-A-Za-z0-9_]{1,128}\|\d{4}\/\d{2}\/\d{2}$/.test(key) &&
    (nationality === "عماني" || nationality === "وافد") &&
    validCalendarDate(key.split("|")[1])
  );
}

function validSharedMonitoringGroups(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (!Array.isArray(value) || value.length > 100) return false;
  const groupIds = new Set<string>();
  const allMemberIds = new Set<string>();
  return value.every((rawGroup) => {
    if (!isPlainObject(rawGroup) || typeof rawGroup.id !== "string" ||
        !/^[A-Za-z0-9_-]{4,80}$/.test(rawGroup.id) ||
        groupIds.has(rawGroup.id) ||
        typeof rawGroup.name !== "string" || !rawGroup.name.trim() || rawGroup.name.trim().length > 80 ||
        (rawGroup.enabled !== undefined && typeof rawGroup.enabled !== "boolean") ||
        !Array.isArray(rawGroup.teacherIds) || rawGroup.teacherIds.length > 100) return false;
    groupIds.add(rawGroup.id);
    const localMemberIds = new Set<string>();
    for (const rawId of rawGroup.teacherIds) {
      if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 ||
          localMemberIds.has(rawId) || allMemberIds.has(rawId)) return false;
      localMemberIds.add(rawId);
      allMemberIds.add(rawId);
    }
    return true;
  });
}

function validSpecialSegments(
  value: unknown,
  startMin: number,
  endMin: number,
  actualMinutes: number,
): boolean {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) return false;
  let total = 0;
  let previousEnd = -1;
  for (const rawSegment of value) {
    if (!isPlainObject(rawSegment) || !validClockTime(rawSegment.start) ||
        !validClockTime(rawSegment.end) ||
        typeof rawSegment.startMin !== "number" || !Number.isSafeInteger(rawSegment.startMin) ||
        typeof rawSegment.endMin !== "number" || !Number.isSafeInteger(rawSegment.endMin) ||
        rawSegment.startMin !== clockMinutes(rawSegment.start) ||
        rawSegment.endMin !== clockMinutes(rawSegment.end) ||
        rawSegment.endMin <= rawSegment.startMin || rawSegment.startMin <= previousEnd) return false;
    total += rawSegment.endMin - rawSegment.startMin;
    previousEnd = rawSegment.endMin;
  }
  const first = value[0] as Record<string, unknown>;
  const last = value[value.length - 1] as Record<string, unknown>;
  return first.startMin === startMin && last.endMin === endMin && total === actualMinutes;
}

function validSpecialCommittee(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (!isPlainObject(value) || typeof value.enabled !== "boolean" ||
      (value.monitorCount !== 1 && value.monitorCount !== 2) ||
      !Array.isArray(value.stageIds) || value.stageIds.length > 4) return false;
  const allowedStages = new Set(["grade9", "grade10", "grade11", "grade12"]);
  const selected = new Set<string>();
  for (const rawStageId of value.stageIds) {
    if (typeof rawStageId !== "string" || !allowedStages.has(rawStageId) ||
        selected.has(rawStageId)) return false;
    selected.add(rawStageId);
  }
  if (value.enabled && selected.size === 0) return false;
  if (!Array.isArray(value.assignments) || value.assignments.length > 2000) return false;
  const seenUids = new Set<string>();
  return value.assignments.every((rawItem) => {
    if (!isPlainObject(rawItem) || typeof rawItem.uid !== "string" ||
        !/^[A-Za-z0-9_-]{1,180}$/.test(rawItem.uid) || seenUids.has(rawItem.uid) ||
        !validCalendarDate(rawItem.date) ||
        !validClockTime(rawItem.start) || !validClockTime(rawItem.end) ||
        typeof rawItem.startMin !== "number" || !Number.isSafeInteger(rawItem.startMin) ||
        typeof rawItem.endMin !== "number" || !Number.isSafeInteger(rawItem.endMin) ||
        rawItem.startMin < 0 || rawItem.endMin > 1440 || rawItem.endMin <= rawItem.startMin ||
        rawItem.startMin !== clockMinutes(rawItem.start) || rawItem.endMin !== clockMinutes(rawItem.end) ||
        typeof rawItem.actualMinutes !== "number" || !Number.isSafeInteger(rawItem.actualMinutes) ||
        rawItem.actualMinutes <= 0 || rawItem.actualMinutes > 720 ||
        typeof rawItem.hours !== "number" || !Number.isFinite(rawItem.hours) ||
        rawItem.hours <= 0 || rawItem.hours > 12 ||
        Math.abs(rawItem.hours - (rawItem.actualMinutes / 60)) >= 0.0001 ||
        !validSpecialSegments(rawItem.segments, rawItem.startMin, rawItem.endMin, rawItem.actualMinutes) ||
        typeof rawItem.periodId !== "string" || rawItem.periodId.length > 64 ||
        !Array.isArray(rawItem.stageIds) || rawItem.stageIds.length < 1 ||
        rawItem.stageIds.length > 4 ||
        rawItem.stageIds.some((id) => typeof id !== "string" || !allowedStages.has(id)) ||
        new Set(rawItem.stageIds).size !== rawItem.stageIds.length ||
        (rawItem.inv1Id !== undefined && rawItem.inv1Id !== null &&
          (typeof rawItem.inv1Id !== "string" || rawItem.inv1Id.length > 256)) ||
        (rawItem.inv2Id !== undefined && rawItem.inv2Id !== null &&
          (typeof rawItem.inv2Id !== "string" || rawItem.inv2Id.length > 256)) ||
        (rawItem.inv1Manual !== undefined && typeof rawItem.inv1Manual !== "boolean") ||
        (rawItem.inv2Manual !== undefined && typeof rawItem.inv2Manual !== "boolean") ||
        (rawItem.inv1ExternalName !== undefined &&
          (typeof rawItem.inv1ExternalName !== "string" ||
            !rawItem.inv1ExternalName.trim() || rawItem.inv1ExternalName.trim().length > 160 ||
            rawItem.inv1Id !== undefined && rawItem.inv1Id !== null && rawItem.inv1Id !== "")) ||
        (rawItem.inv2ExternalName !== undefined &&
          (typeof rawItem.inv2ExternalName !== "string" ||
            !rawItem.inv2ExternalName.trim() || rawItem.inv2ExternalName.trim().length > 160 ||
            rawItem.inv2Id !== undefined && rawItem.inv2Id !== null && rawItem.inv2Id !== ""))) {
      return false;
    }
    seenUids.add(rawItem.uid);
    return true;
  });
}

function validGradingReleaseDecisions(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isPlainObject(value)) return false;
  const entries = Object.entries(value);
  if (entries.length > 2500) return false;
  return entries.every(([key, decision]) => {
    if (!key.trim() || key.length > 512 || !isPlainObject(decision)) return false;
    const fields = Object.keys(decision);
    if (decision.status === "none") {
      return fields.length === 1 && fields[0] === "status";
    }
    return decision.status === "release" &&
      fields.length === 2 &&
      fields.includes("status") &&
      fields.includes("date") &&
      validCalendarDate(decision.date);
  });
}

function validFloorMonitorAssignments(
  value: unknown,
  teachers: Record<string, unknown>,
  examSchedule: unknown[],
): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > 2000) return false;
  const rosterIds = new Set<string>();
  for (const list of [teachers.omani, teachers.expat]) {
    if (!Array.isArray(list)) return false;
    for (const teacher of list) {
      if (isPlainObject(teacher) && typeof teacher.id === "string" && teacher.id.trim()) {
        rosterIds.add(teacher.id);
      }
    }
  }
  const scheduledPeriods = new Set<string>();
  for (const exam of examSchedule) {
    if (!isPlainObject(exam) || !validCalendarDate(exam.date)) continue;
    const explicitPeriod = String(exam.periodId || exam.periodNumber || exam.period || "").trim();
    const startMin = Number(exam.startMin);
    const periodValue = explicitPeriod ||
      (Number.isFinite(startMin) ? "start-" + startMin : "start-" + String(exam.start || "unknown"));
    if (periodValue) scheduledPeriods.add(String(exam.date) + "|" + periodValue);
  }
  const seen = new Set<string>();
  const seenActiveTeacherDays = new Set<string>();
  return value.every(item => {
    if (!isPlainObject(item) || !validCalendarDate(item.date) ||
        typeof item.periodId !== "string" || !item.periodId.trim() || item.periodId.length > 64 ||
        typeof item.teacherId !== "string" || !item.teacherId.trim() || item.teacherId.length > 256 ||
        (item.subjectKey !== undefined && (typeof item.subjectKey !== "string" || !item.subjectKey.trim() || item.subjectKey.length > 120)) ||
        (item.manualOnly === true && (typeof item.displayName !== "string" ||
          !item.displayName.trim() || item.displayName.trim().length > 160 ||
          !item.teacherId.startsWith("manual-floor:"))) ||
        (item.manualOnly !== true && item.displayName !== undefined)) return false;
    const key = item.date + "|" + item.periodId + "|" + item.teacherId;
    const teacherDay = item.date + "|" + item.teacherId;
    const isActivePeriod = scheduledPeriods.has(item.date + "|" + item.periodId);
    const isActiveRosterDuty = isActivePeriod && rosterIds.has(item.teacherId);
    // Removed-period and removed-teacher references remain for manager review.
    // Only a scheduled duty belonging to a current roster member consumes the
    // one-active-duty-per-day allowance.
    if (seen.has(key) || (isActiveRosterDuty && seenActiveTeacherDays.has(teacherDay))) return false;
    seen.add(key);
    if (isActiveRosterDuty) seenActiveTeacherDays.add(teacherDay);
    return true;
  });
}

export function validReserveTeacherAssignments(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (!Array.isArray(value) || value.length > 2000) return false;
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  return value.every((item) => {
    if (!isPlainObject(item) || !validCalendarDate(item.date) ||
        typeof item.periodId !== "string" || !item.periodId.trim() || item.periodId.length > 64 ||
        typeof item.teacherId !== "string" || !item.teacherId.trim() || item.teacherId.length > 256 ||
        typeof item.displayName !== "string" || !item.displayName.trim() || item.displayName.trim().length > 160 ||
        (item.manualOnly !== undefined && typeof item.manualOnly !== "boolean") ||
        (item.manualOnly === true && !/^manual-reserve:[A-Za-z0-9_-]{1,80}$/.test(item.teacherId)) ||
        (item.manualOnly !== true && item.teacherId.startsWith("manual-reserve:"))) return false;
    const identity = item.date + "|" + item.periodId + "|" + item.teacherId;
    const normalizedName = item.displayName.normalize("NFKC")
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
      .replace(/\s+/g, " ").trim().toLocaleLowerCase("ar");
    const nameKey = item.date + "|" + item.periodId + "|" + normalizedName;
    if (seenIds.has(identity) || seenNames.has(nameKey)) return false;
    seenIds.add(identity);
    seenNames.add(nameKey);
    return true;
  });
}

function validManualSameDayCommitteeAssignments(
  value: unknown,
  allowManualSameDay: boolean,
  examSchedule: unknown[] = [],
  teacherDirectory: unknown = null,
): boolean {
  if (value === undefined || value === null) return true;
  if (!Array.isArray(value) || value.length > 5000) return false;
  const byTeacherDate = new Map<string, Array<Record<string, unknown>>>();
  const externalSeatIds = new Set<string>();
  const directoryIds = new Set<string>();
  if (isPlainObject(teacherDirectory)) {
    for (const group of ["omani", "expat"] as const) {
      if (!Array.isArray(teacherDirectory[group])) continue;
      for (const teacher of teacherDirectory[group] as unknown[]) {
        if (isPlainObject(teacher) && typeof teacher.id === "string" && teacher.id.trim()) {
          directoryIds.add(teacher.id);
        }
      }
    }
  }
  const rows = value.filter(isPlainObject);
  const hasGrade12Stage = (row: Record<string, unknown>) => {
    const stageId = String(row.stageId || "").trim().toLowerCase();
    const grade = String(row.grade || "").trim();
    return stageId === "grade12" || stageId === "grade_12" ||
      /^12$/.test(grade) || /ثاني\s*عشر|الصف\s*الثاني\s*عشر/.test(grade);
  };
  // Serialized seats omit stageId and grade. Resolve their stable committee
  // UID against the exam schedule, including split and linked emergency rooms.
  const grade12ExamIds = (Array.isArray(examSchedule) ? examSchedule : [])
    .filter(isPlainObject).filter(hasGrade12Stage)
    .map(exam => String(exam.id || "")).filter(Boolean);
  const isGrade12 = (row: Record<string, unknown>) => {
    if (hasGrade12Stage(row)) return true;
    const uid = String(row.uid || "");
    return grade12ExamIds.some(id => uid.startsWith(id + "_c") &&
      /^\d+(?:_room_|:emergency:|$)/.test(uid.slice(id.length + 2)));
  };
  const periodsByDate = new Map<string, Map<string, { startMin: number; endMin: number }>>();
  const explicitPeriodKey = (row: Record<string, unknown>) =>
    String(row.periodId || row.periodNumber || row.period || "").trim();
  const periodKey = (row: Record<string, unknown>) => {
    const explicit = explicitPeriodKey(row);
    if (explicit) return explicit;
    const date = String(row.date || "");
    const start = Number(row.startMin), end = Number(row.endMin);
    const datePeriods = periodsByDate.get(date);
    if (datePeriods && Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start) {
      const matches = [...datePeriods.entries()].filter(([, period]) =>
        start >= period.startMin && end <= period.endMin
      );
      if (matches.length === 1) return matches[0][0];
    }
    return Number.isSafeInteger(start) ? "start-" + start : "";
  };
  const addPeriod = (candidate: unknown) => {
    if (!isPlainObject(candidate) || !validCalendarDate(candidate.date) || isGrade12(candidate)) return;
    const start = Number(candidate.startMin), end = Number(candidate.endMin);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return;
    const date = String(candidate.date);
    if (!periodsByDate.has(date)) periodsByDate.set(date, new Map());
    const datePeriods = periodsByDate.get(date)!;
    let id = explicitPeriodKey(candidate);
    if (!id) {
      const matches = [...datePeriods.entries()].filter(([, period]) =>
        start >= period.startMin && end <= period.endMin
      );
      // Assignment snapshots omit periodId. Resolve them against the authoritative
      // exam schedule instead of creating synthetic start-* periods.
      if (matches.length === 1) return;
      id = "start-" + start;
    }
    const current = datePeriods.get(id);
    datePeriods.set(id, current
      ? { startMin: Math.min(current.startMin, start), endMin: Math.max(current.endMin, end) }
      : { startMin: start, endMin: end });
  };
  (Array.isArray(examSchedule) ? examSchedule : []).forEach(addPeriod);
  rows.forEach(addPeriod);

  for (const row of rows) {
    const date = typeof row.date === "string" ? row.date : "";
    const rawMarker = row.manualSameDayAssignmentOverrideTeacherIds;
    if (rawMarker !== undefined) {
      if (!Array.isArray(rawMarker) || rawMarker.length > 2 ||
          (rawMarker.length > 0 && !allowManualSameDay)) return false;
      const markerIds = new Set<string>();
      for (const rawId of rawMarker) {
        if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 || markerIds.has(rawId)) return false;
        markerIds.add(rawId);
      }
    }
    const assignedCommitteeIds = new Set<string>();
    for (const slot of ["inv1", "inv2"] as const) {
      const legacyPerson = row[slot];
      const manualPerson = row[slot + "Manual"];
      const person = isPlainObject(manualPerson) && manualPerson.externalManual === true
        ? manualPerson
        : isPlainObject(legacyPerson) && legacyPerson.externalManual === true
          ? legacyPerson
          : null;
      const storedId = typeof row[slot + "Id"] === "string"
        ? String(row[slot + "Id"])
        : isPlainObject(legacyPerson) && typeof legacyPerson.id === "string"
          ? legacyPerson.id : "";
      if (person) {
        const id = typeof person.id === "string" ? person.id : "";
        const rawName = typeof person.name === "string" ? person.name : "";
        const name = rawName.trim();
        const allowedManualFields = new Set([
          "id", "name", "nat", "subject", "externalManual", "externalScope",
        ]);
        if (isGrade12(row) || !allowManualSameDay ||
            Object.keys(person).some(key => !allowedManualFields.has(key)) ||
            !/^external:[A-Za-z0-9:_-]{1,180}$/.test(id) ||
            id !== storedId || !name || rawName.length > 160 || name.length > 160 ||
            person.externalManual !== true || person.externalScope !== "committee-seat" ||
            (person.nat !== undefined && person.nat !== "خارجي") ||
            (person.subject !== undefined &&
              (typeof person.subject !== "string" || person.subject.length > 120)) ||
            directoryIds.has(id) || externalSeatIds.has(id)) return false;
        externalSeatIds.add(id);
        continue;
      }
      if ((manualPerson !== undefined && manualPerson !== null) ||
          storedId.startsWith("external:")) return false;
      const rawId = isPlainObject(legacyPerson) ? legacyPerson.id : storedId || row[slot + "Id"];
      if (typeof rawId === "string" && rawId.trim()) assignedCommitteeIds.add(rawId);
    }

    const rawCorrectionAfternoonOverride = row.manualCorrectionAfternoonOverrideTeacherIds;
    if (rawCorrectionAfternoonOverride !== undefined) {
      if (!Array.isArray(rawCorrectionAfternoonOverride) ||
          rawCorrectionAfternoonOverride.length > 2 ||
          (rawCorrectionAfternoonOverride.length > 0 && !allowManualSameDay)) return false;
      const correctionIds = new Set<string>();
      for (const rawId of rawCorrectionAfternoonOverride) {
        if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 ||
            rawId.startsWith("external:") ||
            correctionIds.has(rawId) || !assignedCommitteeIds.has(rawId)) return false;
        correctionIds.add(rawId);
      }
      if (correctionIds.size) {
        const datePeriods = periodsByDate.get(date);
        const orderedPeriods = [...(datePeriods?.entries() || [])]
          .sort((a, b) => a[1].startMin - b[1].startMin || a[1].endMin - b[1].endMin);
        if (isGrade12(row) || orderedPeriods.length < 2 ||
            orderedPeriods[0][1].endMin > orderedPeriods[1][1].startMin ||
            periodKey(row) !== orderedPeriods[1][0]) return false;
      }
    }

    const rawDashboardOverride = row.dashboardManualOverride;
    if (rawDashboardOverride !== undefined && rawDashboardOverride !== null) {
      if (!allowManualSameDay || !isPlainObject(rawDashboardOverride) ||
          Object.keys(rawDashboardOverride).some(key =>
            key !== "requiredMonitorCount" && key !== "nationalityOverride") ||
          (rawDashboardOverride.requiredMonitorCount !== 1 && rawDashboardOverride.requiredMonitorCount !== 2) ||
          typeof rawDashboardOverride.nationalityOverride !== "boolean") return false;
    }
    const rawAdminOverride = row.adminManualDutyOverrideTeacherIds;
    if (rawAdminOverride !== undefined) {
      if (!Array.isArray(rawAdminOverride) || rawAdminOverride.length > 2 ||
          (rawAdminOverride.length > 0 && !allowManualSameDay)) return false;
      const adminIds = new Set<string>();
      for (const rawId of rawAdminOverride) {
        if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 ||
            adminIds.has(rawId) || !assignedCommitteeIds.has(rawId)) return false;
        adminIds.add(rawId);
      }
    }
    const rawSignatureException = row.adminManualSignatureExceptionTeacherIds;
    if (rawSignatureException !== undefined) {
      if (!Array.isArray(rawSignatureException) || rawSignatureException.length > 2 ||
          (rawSignatureException.length > 0 && !allowManualSameDay)) return false;
      const signatureExceptionIds = new Set<string>();
      for (const rawId of rawSignatureException) {
        if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 ||
            signatureExceptionIds.has(rawId) || !assignedCommitteeIds.has(rawId)) return false;
        signatureExceptionIds.add(rawId);
      }
    }
    const rawSignatureSameDayException = row.adminManualSignatureSameDayExceptionTeacherIds;
    if (rawSignatureSameDayException !== undefined) {
      if (!Array.isArray(rawSignatureSameDayException) || rawSignatureSameDayException.length > 2 ||
          (rawSignatureSameDayException.length > 0 && (!allowManualSameDay || !validCalendarDate(date)))) return false;
      const sameDayExceptionIds = new Set<string>();
      for (const rawId of rawSignatureSameDayException) {
        if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 ||
            sameDayExceptionIds.has(rawId) || !assignedCommitteeIds.has(rawId)) return false;
        sameDayExceptionIds.add(rawId);
      }
    }
    const rawSignatureGrade12Exception = row.adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds;
    if (rawSignatureGrade12Exception !== undefined) {
      if (!Array.isArray(rawSignatureGrade12Exception) || rawSignatureGrade12Exception.length > 2 ||
          (rawSignatureGrade12Exception.length > 0 && (!allowManualSameDay || !isGrade12(row)))) return false;
      const grade12ExceptionIds = new Set<string>();
      for (const rawId of rawSignatureGrade12Exception) {
        if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 ||
            grade12ExceptionIds.has(rawId) || !assignedCommitteeIds.has(rawId)) return false;
        grade12ExceptionIds.add(rawId);
      }
    }

    if (!validCalendarDate(date)) continue;
    for (const slot of ["inv1", "inv2"] as const) {
      const legacyPerson = row[slot];
      const manualPerson = row[slot + "Manual"];
      const rawId = typeof row[slot + "Id"] === "string"
        ? row[slot + "Id"]
        : isPlainObject(legacyPerson) ? legacyPerson.id : "";
      const external = (isPlainObject(manualPerson) && manualPerson.externalManual === true) ||
        (isPlainObject(legacyPerson) && legacyPerson.externalManual === true) ||
        (typeof rawId === "string" && rawId.startsWith("external:"));
      if (external || typeof rawId !== "string" || !rawId.trim()) continue;
      const key = rawId + "|" + date;
      if (!byTeacherDate.has(key)) byTeacherDate.set(key, []);
      byTeacherDate.get(key)!.push(row);
    }
  }

  for (const [key, assignedRows] of byTeacherDate) {
    if (assignedRows.length === 1) continue;
    const teacherId = key.slice(0, key.lastIndexOf("|"));
    const date = key.slice(key.lastIndexOf("|") + 1);
    const distinctCommitteeUids = new Set(assignedRows.map(row => String(row.uid || "")));
    // Full daily-signature exceptions are a separate, administrator-protected
    // marker family. Every actual committee in the group must carry the marker.
    const fullSignatureException = assignedRows.every(row =>
      Array.isArray(row.adminManualSignatureSameDayExceptionTeacherIds) &&
      row.adminManualSignatureSameDayExceptionTeacherIds.includes(teacherId));
    const legacyException = assignedRows.every(row =>
      Array.isArray(row.manualSameDayAssignmentOverrideTeacherIds) &&
      row.manualSameDayAssignmentOverrideTeacherIds.includes(teacherId));
    if (!allowManualSameDay || assignedRows.length < 2 ||
        distinctCommitteeUids.size !== assignedRows.length || distinctCommitteeUids.has("") ||
        (!fullSignatureException && !legacyException)) return false;

    const intervals = assignedRows.map(row => ({
      start: row.startMin,
      end: row.endMin,
    })).sort((a, b) => Number(a.start) - Number(b.start));
    if (!intervals.every(item =>
      typeof item.start === "number" && Number.isSafeInteger(item.start) &&
      typeof item.end === "number" && Number.isSafeInteger(item.end) &&
      item.start >= 0 && item.end <= 1440 && item.end > item.start
    )) return false;
    let furthestEnd = -1;
    for (const item of intervals) {
      const start = item.start as number;
      const end = item.end as number;
      if (start < furthestEnd && !fullSignatureException) return false;
      furthestEnd = Math.max(furthestEnd, end);
    }
  }

  for (const row of rows) {
    for (const field of ["manualSameDayAssignmentOverrideTeacherIds", "adminManualSignatureSameDayExceptionTeacherIds"]) {
      const marker = row[field];
      if (!Array.isArray(marker) || marker.length === 0) continue;
      const date = String(row.date || "");
      for (const teacherId of marker) {
        const group = byTeacherDate.get(String(teacherId) + "|" + date);
        if (!group || group.length < 2 || !group.includes(row)) return false;
        if (field === "adminManualSignatureSameDayExceptionTeacherIds" && !group.every(member =>
          Array.isArray(member[field]) && member[field].includes(teacherId))) return false;
      }
    }
  }
  return true;
}

function validExamCorePayload(value: unknown, allowManualSameDayAssignments = false): value is Record<string, unknown> {
  if (!isPlainObject(value) || value.schemaVersion !== 7) return false;
  if (value.standbyRequiredPerPeriod !== undefined && value.standbyRequiredPerPeriod !== null &&
      (!Number.isSafeInteger(value.standbyRequiredPerPeriod) ||
        (value.standbyRequiredPerPeriod as number) < 0 ||
        (value.standbyRequiredPerPeriod as number) > 5)) return false;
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
        !Array.isArray(stage.committeeNumbers) ||
        // Grade 12 has a separate exam schedule and printing workflow. It
        // intentionally has no core committee allocation, so its exam records
        // remain valid even while committeeNumbers is empty.
        (stage.committeeNumbers.length === 0 && rawExam.stageId !== "grade12")) return false;
    examIds.add(rawExam.id);
  }

  const teachers = value.teachers;
  if (!isPlainObject(teachers) || !Array.isArray(teachers.omani) || !Array.isArray(teachers.expat)) return false;
  if (teachers.omani.length + teachers.expat.length > 3000) return false;
  if (value.assignments !== null && value.assignments !== undefined && !Array.isArray(value.assignments)) return false;
  if (Array.isArray(value.assignments) && value.assignments.length > 5000) return false;
  if (!validManualSameDayCommitteeAssignments(value.assignments, allowManualSameDayAssignments, value.examSchedule, teachers)) return false;
  if (value.pendingDistributionProposal !== undefined && value.pendingDistributionProposal !== null) {
    if (!isPlainObject(value.pendingDistributionProposal)) return false;
    const proposal = value.pendingDistributionProposal;
    const proposalRows = [
      ...(Array.isArray(proposal.committees) ? proposal.committees : []),
      ...(Array.isArray(proposal.grade12Committees) ? proposal.grade12Committees : []),
    ];
    if (!Array.isArray(proposal.committees) || !Array.isArray(proposal.grade12Committees) ||
        !validManualSameDayCommitteeAssignments(proposalRows, false)) return false;
  }
  if (!validGradingReleaseDecisions(value.gradingReleaseDecisions)) return false;
  if (!validMonitorCountByStageDate(value.monitorCountByStageDate)) return false;
  if (!validMonitorNationalityByStageDate(value.monitorNationalityByStageDate)) return false;
  if (!validFloorMonitorAssignments(value.floorMonitorAssignments, teachers, value.examSchedule)) return false;
  if (!validReserveTeacherAssignments(value.reserveTeacherAssignments)) return false;
  if (!validSharedMonitoringGroups(value.sharedMonitoringGroups)) return false;
  if (!validSpecialCommittee(value.specialCommittee)) return false;
  return true;
}

export function validIndependentFloorMonitorLedger(
  assignments: unknown,
  subjectLabels: unknown,
  officialSnapshot: unknown,
): boolean {
  const snapshot = isPlainObject(officialSnapshot) ? officialSnapshot : {};
  const teachers = isPlainObject(snapshot.teachers) ? snapshot.teachers : {};
  const schedule = Array.isArray(snapshot.examSchedule) ? snapshot.examSchedule : [];
  if (!validFloorMonitorAssignments(assignments ?? [], teachers, schedule)) return false;
  if (subjectLabels === undefined || subjectLabels === null) return true;
  if (!isPlainObject(subjectLabels) || Object.keys(subjectLabels).length > 3000) return false;
  return Object.entries(subjectLabels).every(([key, label]) =>
    key.length <= 220 &&
    /^\d{4}\/\d{2}\/\d{2}\|[^|]{1,64}\|[^|]{1,120}$/.test(key) &&
    validCalendarDate(key.split("|")[0]) &&
    typeof label === "string" && label.trim().length > 0 && label.trim().length <= 160
  );
}

function validWorkspaceEditorState(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isPlainObject(value)) return false;
  const allowedFields = new Set(["temporaryHoldIds", "stagedSeatKeys"]);
  if (Object.keys(value).some(key => !allowedFields.has(key)) ||
      !Array.isArray(value.temporaryHoldIds) || value.temporaryHoldIds.length > 500) return false;
  const seen = new Set<string>();
  for (const rawId of value.temporaryHoldIds) {
    if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 256 || seen.has(rawId)) return false;
    seen.add(rawId);
  }
  if (value.stagedSeatKeys !== undefined) {
    if (!Array.isArray(value.stagedSeatKeys) || value.stagedSeatKeys.length > 1000) return false;
    const stagedSeen = new Set<string>();
    for (const rawKey of value.stagedSeatKeys) {
      if (typeof rawKey !== "string" || rawKey.length > 264 ||
          !/^[^|\r\n]{1,256}\|(inv1|inv2)$/.test(rawKey) || stagedSeen.has(rawKey)) return false;
      stagedSeen.add(rawKey);
    }
  }
  return true;
}

function validWorkspaceIndependentLedgers(value: unknown, snapshot: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const allowed = new Set([
    "reserveTeacherAssignments", "floorMonitorAssignments", "floorMonitorSubjectLabels",
  ]);
  if (Object.keys(value).some(key => !allowed.has(key)) ||
      !Array.isArray(value.reserveTeacherAssignments) ||
      !Array.isArray(value.floorMonitorAssignments) ||
      !isPlainObject(value.floorMonitorSubjectLabels)) return false;
  const core = isPlainObject(snapshot) ? snapshot : {};
  return validReserveTeacherAssignments(value.reserveTeacherAssignments) &&
    validIndependentFloorMonitorLedger(
      value.floorMonitorAssignments,
      value.floorMonitorSubjectLabels,
      core,
    );
}

function validExamWorkspaceRecord(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value)) return false;
  const workspace = value;
  const workspaceFields = new Set([
    "mode", "createdAt", "updatedAt", "baseRevision",
    "baseDistributionVersion", "payload", "editorState",
    "independentLedgers", "independentLedgersBase",
  ]);
  return !Object.keys(workspace).some(key => !workspaceFields.has(key)) &&
    (workspace.mode === "new" || workspace.mode === "edit") &&
    typeof workspace.createdAt === "string" && workspace.createdAt.length <= 64 &&
    Number.isFinite(Date.parse(workspace.createdAt)) &&
    typeof workspace.updatedAt === "string" && workspace.updatedAt.length <= 64 &&
    Number.isFinite(Date.parse(workspace.updatedAt)) &&
    typeof workspace.baseRevision === "number" &&
    Number.isSafeInteger(workspace.baseRevision) && workspace.baseRevision >= 0 &&
    typeof workspace.baseDistributionVersion === "number" &&
    Number.isSafeInteger(workspace.baseDistributionVersion) &&
    workspace.baseDistributionVersion >= 0 &&
    validExamCorePayload(workspace.payload, workspace.mode === "edit") &&
    (workspace.independentLedgers === undefined ||
      validWorkspaceIndependentLedgers(workspace.independentLedgers, workspace.payload)) &&
    (workspace.independentLedgersBase === undefined ||
      validWorkspaceIndependentLedgers(workspace.independentLedgersBase, workspace.payload)) &&
    validWorkspaceEditorState(workspace.editorState);
}

function validExamRecoveryWorkspaceRecord(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const recovery = value;
  const allowedFields = new Set([
    "archivedAt", "reason", "supersededByDistributionVersion", "workspace",
  ]);
  return !Object.keys(recovery).some(key => !allowedFields.has(key)) &&
    typeof recovery.archivedAt === "string" && recovery.archivedAt.length <= 64 &&
    Number.isFinite(Date.parse(recovery.archivedAt)) &&
    typeof recovery.reason === "string" && recovery.reason.length > 0 && recovery.reason.length <= 120 &&
    typeof recovery.supersededByDistributionVersion === "number" &&
    Number.isSafeInteger(recovery.supersededByDistributionVersion) &&
    recovery.supersededByDistributionVersion >= 0 &&
    validExamWorkspaceRecord(recovery.workspace);
}

export function preserveExamRecoveryArchiveWhenOmitted(
  requested: unknown,
  current: unknown,
): unknown {
  if (!isPlainObject(requested) || requested.schemaVersion !== 8 ||
      Object.prototype.hasOwnProperty.call(requested, "recoveryWorkspaces")) {
    return requested;
  }
  const currentEnvelope = isPlainObject(current) ? current : {};
  const recoveryWorkspaces = currentEnvelope.schemaVersion === 8 &&
      Array.isArray(currentEnvelope.recoveryWorkspaces)
    ? currentEnvelope.recoveryWorkspaces
    : [];
  // Older installed pages do not know this envelope field. Preserve the
  // server-side recovery archive instead of treating an omitted field as a
  // request to erase the archived drafts.
  return { ...requested, recoveryWorkspaces };
}

export function validExamPayload(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value)) return false;
  if (value.schemaVersion === 7) return validExamCorePayload(value);
  if (value.schemaVersion !== 8) return false;

  const envelopeFields = new Set([
    "schemaVersion", "officialSnapshot", "workspace", "officialEditWorkspace", "recoveryWorkspaces",
    "reserveTeacherAssignments", "floorMonitorAssignments", "floorMonitorSubjectLabels",
  ]);
  if (Object.keys(value).some(key => !envelopeFields.has(key)) ||
      !validExamCorePayload(value.officialSnapshot, true) ||
      !validReserveTeacherAssignments(value.reserveTeacherAssignments) ||
      !validIndependentFloorMonitorLedger(
        value.floorMonitorAssignments,
        value.floorMonitorSubjectLabels,
        value.officialSnapshot,
      )) return false;

  const workspace = value.workspace ?? null;
  const officialEditWorkspace = value.officialEditWorkspace ?? null;
  const recoveryWorkspaces = value.recoveryWorkspaces ?? [];
  if (!Array.isArray(recoveryWorkspaces) || recoveryWorkspaces.length > 10 ||
      !recoveryWorkspaces.every(validExamRecoveryWorkspaceRecord)) return false;
  if (workspace !== null && !validExamWorkspaceRecord(workspace)) return false;
  if (officialEditWorkspace !== null &&
      (!validExamWorkspaceRecord(officialEditWorkspace) ||
        officialEditWorkspace.mode !== "edit")) return false;
  // Old v8 payloads used workspace.mode="edit". Continue accepting them, but
  // never accept two simultaneous official-edit workspaces.
  if (workspace?.mode === "edit" && officialEditWorkspace !== null) return false;
  return true;
}


function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (isPlainObject(value)) {
    return "{" + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ":" + stableJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function releaseDecisionSignature(value: unknown): string {
  const decisions = isPlainObject(value) ? value : {};
  return JSON.stringify(Object.keys(decisions).sort().map((key) => {
    const decision = decisions[key];
    if (!isPlainObject(decision)) return [key, null, null];
    return [key, decision.status, decision.status === "release" ? decision.date : null];
  }));
}

const DELEGATED_PROTECTED_SETTINGS = [
  // Delegated users edit committee seats, not the official inputs that define
  // the schedule, grade structure, or teacher pool.
  "examSchedule",
  "examStages",
  "teachers",
  "gradingReleaseDecisions",
  "gradingReleasePolicy",
  "grade12DedicatedTeacherIds",
  "specialCommittee",
  "sharedMonitoringGroups",
  "floorMonitorAssignments",
  "floorMonitorSubjectLabels",
  "reserveTeacherAssignments",
  "monitorCountByStageDate",
  "monitorNationalityByStageDate",
  // Grade 11 subject/class configuration and teacher classification overrides
  // define allocation eligibility and are not committee-seat edits.
  "g11Selection",
  "g11CommitteeSubjects",
  "g11ClassSettings",
  "teacherDirectorySubjectOverrides",
  "enableGradingRelease",
  "isDemoMode",
] as const;

function delegatedProtectedSettingsSignature(value: unknown): string {
  const payload = isPlainObject(value) ? value : {};
  const defaults: Record<string, unknown> = {
    examSchedule: [],
    examStages: [],
    teachers: { omani: [], expat: [] },
    gradingReleaseDecisions: {},
    gradingReleasePolicy: { allowGrade12TeachersInCore: false },
    grade12DedicatedTeacherIds: [],
    specialCommittee: { enabled: false, monitorCount: 1, stageIds: [], assignments: [] },
    sharedMonitoringGroups: [],
    floorMonitorAssignments: [],
    floorMonitorSubjectLabels: {},
    reserveTeacherAssignments: [],
    monitorCountByStageDate: {},
    monitorNationalityByStageDate: {},
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
    teacherDirectorySubjectOverrides: {},
    enableGradingRelease: true,
    isDemoMode: false,
  };
  return stableJson(Object.fromEntries(DELEGATED_PROTECTED_SETTINGS.map((key) => {
    const current = payload[key];
    let normalized = current === undefined || current === null ? defaults[key] : current;
    if (key === "examStages" && Array.isArray(normalized)) {
      // Older v7 snapshots may gain the empty Grade 12 stage during hydration.
      // Ignore only that empty placeholder; configured Grade 12 stages remain protected.
      normalized = normalized.filter((stage) => {
        if (!isPlainObject(stage)) return true;
        const stageId = String(stage.id || "").trim().toLowerCase();
        const grade = String(stage.label || "").trim().toLocaleLowerCase("ar");
        const isGrade12 = stageId === "grade12" || stageId === "grade_12" ||
          ["12", "ثاني عشر", "الثاني عشر", "الصف الثاني عشر"].includes(grade);
        return !(isGrade12 && Array.isArray(stage.committeeNumbers) && stage.committeeNumbers.length === 0);
      });
    }
    if (key === "teachers" && isPlainObject(normalized)) {
      const normalizeTeachers = (records: unknown) => Array.isArray(records)
        ? records.map((teacher) => isPlainObject(teacher)
          ? { ...teacher, excludedDates: Array.isArray(teacher.excludedDates) ? teacher.excludedDates : [] }
          : teacher)
        : [];
      normalized = {
        omani: normalizeTeachers(normalized.omani),
        expat: normalizeTeachers(normalized.expat),
      };
    }
    return [key, normalized];
  })));
}

function adminManualDutyOverrideSignature(value: unknown): string {
  const payload = isPlainObject(value) ? value : {};
  const assignments = Array.isArray(payload.assignments) ? payload.assignments : [];
  const signature = assignments.filter(isPlainObject).map((row) => ({
    uid: String(row.uid || ""),
    date: String(row.date || ""),
    stageId: String(row.stageId || ""),
    grade: String(row.grade || ""),
    subject: String(row.subject || ""),
    periodId: String(row.periodId || ""),
    startMin: Number.isSafeInteger(row.startMin) ? row.startMin : null,
    endMin: Number.isSafeInteger(row.endMin) ? row.endMin : null,
    teacherIds: Array.isArray(row.adminManualDutyOverrideTeacherIds)
      ? row.adminManualDutyOverrideTeacherIds.map(String).sort()
      : [],
    signatureExceptionTeacherIds: Array.isArray(row.adminManualSignatureExceptionTeacherIds)
      ? row.adminManualSignatureExceptionTeacherIds.map(String).sort()
      : [],
    signatureSameDayExceptionTeacherIds: Array.isArray(row.adminManualSignatureSameDayExceptionTeacherIds)
      ? row.adminManualSignatureSameDayExceptionTeacherIds.map(String).sort()
      : [],
    signatureGrade12ExceptionTeacherIds: Array.isArray(row.adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds)
      ? row.adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds.map(String).sort()
      : [],
    sameDayExceptionTeacherIds: Array.isArray(row.manualSameDayAssignmentOverrideTeacherIds)
      ? row.manualSameDayAssignmentOverrideTeacherIds.map(String).sort()
      : [],
    correctionAfternoonTeacherIds: Array.isArray(row.manualCorrectionAfternoonOverrideTeacherIds)
      ? row.manualCorrectionAfternoonOverrideTeacherIds.map(String).sort()
      : [],
    dashboardManualOverride: isPlainObject(row.dashboardManualOverride)
      ? {
          requiredMonitorCount: row.dashboardManualOverride.requiredMonitorCount,
          nationalityOverride: row.dashboardManualOverride.nationalityOverride,
        }
      : null,
    externalMonitorSeats: (["inv1", "inv2"] as const).flatMap((slot) => {
      const legacyPerson = row[slot];
      const manualPerson = row[slot + "Manual"];
      const person = isPlainObject(manualPerson) && manualPerson.externalManual === true
        ? manualPerson
        : isPlainObject(legacyPerson) && legacyPerson.externalManual === true
          ? legacyPerson : null;
      const storedId = String(row[slot + "Id"] || (isPlainObject(legacyPerson) ? legacyPerson.id || "" : ""));
      if (person) {
        return [{
          slot,
          id: String(person.id || storedId),
          name: String(person.name || ""),
          scope: String(person.externalScope || ""),
          nationality: String(person.nat || ""),
          subject: String(person.subject || ""),
        }];
      }
      return storedId.startsWith("external:")
        ? [{ slot, id: storedId, name: "__missing_external_name__", scope: "__missing_external_scope__" }]
        : [];
    }),
  })).filter((row) => row.teacherIds.length > 0 ||
    row.signatureExceptionTeacherIds.length > 0 ||
    row.signatureSameDayExceptionTeacherIds.length > 0 ||
    row.signatureGrade12ExceptionTeacherIds.length > 0 ||
    row.sameDayExceptionTeacherIds.length > 0 ||
    row.correctionAfternoonTeacherIds.length > 0 ||
    row.dashboardManualOverride !== null ||
    row.externalMonitorSeats.length > 0)
    .sort((a, b) => a.uid.localeCompare(b.uid));
  return stableJson(signature);
}

function delegatedAuditHistoryPreserved(previous: unknown, requested: unknown): boolean {
  const previousPayload = isPlainObject(previous) ? previous : {};
  const requestedPayload = isPlainObject(requested) ? requested : {};
  const before = Array.isArray(previousPayload.auditLog) ? previousPayload.auditLog : [];
  const after = Array.isArray(requestedPayload.auditLog) ? requestedPayload.auditLog : [];
  if (before.length > 100 || after.length > 100) return false;

  // logAudit prepends new events and StorageManager retains the newest 100.
  // Accept up to 20 newly recorded events while requiring the older retained
  // history to remain byte-for-byte identical and in its original order.
  const maximumInserted = Math.min(20, after.length);
  for (let inserted = 0; inserted <= maximumInserted; inserted++) {
    const retained = Math.min(before.length, 100 - inserted);
    const expectedLength = Math.min(100, before.length + inserted);
    if (after.length !== expectedLength) continue;
    if (stableJson(after.slice(inserted, inserted + retained)) ===
        stableJson(before.slice(0, retained))) return true;
  }
  return false;
}

function grade12AssignmentSignature(value: unknown): string {
  const payload = isPlainObject(value) ? value : {};
  const stages = Array.isArray(payload.examStages) ? payload.examStages : [];
  const stageById = new Map<string, Record<string, unknown>>();
  for (const rawStage of stages) {
    if (isPlainObject(rawStage) && typeof rawStage.id === "string") {
      stageById.set(rawStage.id, rawStage);
    }
  }

  const prefixes = new Set<string>();
  const schedule = Array.isArray(payload.examSchedule) ? payload.examSchedule : [];
  for (const rawExam of schedule) {
    if (!isPlainObject(rawExam) || typeof rawExam.id !== "string" ||
        typeof rawExam.stageId !== "string") continue;
    const stage = stageById.get(rawExam.stageId);
    if (!stage) continue;
    const stageId = String(stage.id || "").trim().toLowerCase();
    const grade = String(stage.label || rawExam.grade || "").trim().toLocaleLowerCase("ar");
    const isGrade12 = stageId === "grade12" || stageId === "grade_12" ||
      ["12", "ثاني عشر", "الثاني عشر", "الصف الثاني عشر"].includes(grade);
    if (!isGrade12 || !Array.isArray(stage.committeeNumbers)) continue;
    for (const number of stage.committeeNumbers) {
      if (typeof number === "number" && Number.isSafeInteger(number) && number > 0) {
        prefixes.add(rawExam.id + "_c" + number);
      }
    }
  }

  const isGrade12Uid = (uid: unknown) => typeof uid === "string" &&
    [...prefixes].some(prefix => uid === prefix || uid.startsWith(prefix + "_room_"));
  const assignments = Array.isArray(payload.assignments)
    ? payload.assignments.filter(item => isPlainObject(item) && isGrade12Uid(item.uid))
    : [];
  const locks = isPlainObject(payload.lockedCommittees)
    ? Object.fromEntries(Object.entries(payload.lockedCommittees)
        .filter(([uid]) => isGrade12Uid(uid)))
    : {};
  return stableJson({
    assignments: assignments.slice().sort((a, b) => String(a.uid).localeCompare(String(b.uid))),
    locks,
  });
}

/**
 * Delegated managers may edit ordinary distribution seats only. The official
 * snapshot is immutable, and general-administrator-only inputs must remain
 * equal to the latest saved workspace (or the official baseline if none).
 * The original draft origin is immutable while the cloud revision advances.
 */
export function isDelegatedExamWorkspaceSaveAllowed(
  currentOfficial: unknown,
  currentWorkspace: unknown,
  requestedEnvelope: unknown,
  expectedRevision: unknown,
  currentRevision: number,
  currentOfficialEditWorkspace: unknown = null,
  currentRecoveryWorkspaces: unknown = [],
): boolean {
  // The official snapshot may already contain General-Admin-approved override
  // markers. They are valid persisted data, but delegated editors may only
  // preserve them; the signature comparison below prevents changing them.
  if (!validExamCorePayload(currentOfficial, true) || !isPlainObject(requestedEnvelope) ||
      requestedEnvelope.schemaVersion !== 8 ||
      !validExamCorePayload(requestedEnvelope.officialSnapshot, true) ||
      stableJson(requestedEnvelope.officialSnapshot) !== stableJson(currentOfficial) ||
      typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) ||
      expectedRevision !== currentRevision) {
    return false;
  }

  // Delegated managers may not create, edit, or erase the separately protected
  // general-administrator official-edit draft.
  const requestedOfficialEditWorkspace = requestedEnvelope.officialEditWorkspace ?? null;
  const currentOfficialEdit = currentOfficialEditWorkspace ?? null;
  if (stableJson(requestedOfficialEditWorkspace) !== stableJson(currentOfficialEdit)) return false;
  // Delegated managers may update the active committee workspace only; archived
  // general-administrator recovery drafts remain immutable and cannot be removed.
  if (stableJson(requestedEnvelope.recoveryWorkspaces ?? []) !==
      stableJson(currentRecoveryWorkspaces ?? [])) return false;

  const savedWorkspace = isPlainObject(currentWorkspace) ? currentWorkspace : null;
  const requestedWorkspace = requestedEnvelope.workspace ?? null;
  if (requestedWorkspace === null) return true;
  if (!isPlainObject(requestedWorkspace) ||
      !validExamCorePayload(requestedWorkspace.payload, requestedWorkspace.mode === "edit")) return false;

  const protectedBaseline = savedWorkspace && isPlainObject(savedWorkspace.payload)
    ? savedWorkspace.payload
    : currentOfficial;
  if (delegatedProtectedSettingsSignature(requestedWorkspace.payload) !==
      delegatedProtectedSettingsSignature(protectedBaseline) ||
      adminManualDutyOverrideSignature(requestedWorkspace.payload) !==
      adminManualDutyOverrideSignature(protectedBaseline) ||
      !delegatedAuditHistoryPreserved(protectedBaseline, requestedWorkspace.payload) ||
      grade12AssignmentSignature(requestedWorkspace.payload) !==
      grade12AssignmentSignature(protectedBaseline)) return false;

  if (savedWorkspace) {
    if (typeof savedWorkspace.baseRevision !== "number" ||
        !Number.isSafeInteger(savedWorkspace.baseRevision) ||
        savedWorkspace.baseRevision > currentRevision ||
        typeof savedWorkspace.baseDistributionVersion !== "number" ||
        !Number.isSafeInteger(savedWorkspace.baseDistributionVersion) ||
        savedWorkspace.baseDistributionVersion !== Number(currentOfficial.distributionVersion || 0) ||
        requestedWorkspace.mode !== savedWorkspace.mode ||
        requestedWorkspace.createdAt !== savedWorkspace.createdAt ||
        requestedWorkspace.baseRevision !== savedWorkspace.baseRevision ||
        requestedWorkspace.baseDistributionVersion !== savedWorkspace.baseDistributionVersion) {
      return false;
    }
  } else if (requestedWorkspace.baseRevision !== currentRevision ||
      requestedWorkspace.baseDistributionVersion !== Number(currentOfficial.distributionVersion || 0)) {
    return false;
  }
  return true;
}