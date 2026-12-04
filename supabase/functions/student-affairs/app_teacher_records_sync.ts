type TeacherSyncPrincipal = {
  type: string;
  name: string;
  adminScope?: string;
  permissions?: Record<string, unknown> | null;
};

type TeacherSyncSession = { principal: TeacherSyncPrincipal } | null;

type TeacherSyncDependencies = {
  headers: HeadersInit;
  db: {
    from(table: string): any;
    rpc(name: string, args: Record<string, unknown>): any;
  };
  readSession(authorization: string | null): Promise<TeacherSyncSession>;
};

type TeacherRecordInput = {
  name: string;
  role: "teacher" | "custom";
  pin_hash: string;
  pin_salt: string;
  permissions: Record<string, unknown>;
};

const SECRET_FIELD = /(pin|hash|salt|token|secret|password|credential|api.?key|private.?key)/i;
const STUDENT_AFFAIRS_OWNED_KEYS = [
  "studentAffairs", "can_view_competition", "competition_participant",
  "competition_team_name", "competition_team_classes", "student_affairs_role",
  "student_affairs_team_name", "supervisor_team_leader_name",
];

function teacherSyncReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hasSensitivePermissionField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasSensitivePermissionField);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, nested]) =>
    (!/^must_?change_?pin$/i.test(key) && !/^mustChangePin$/i.test(key) && SECRET_FIELD.test(key)) ||
    hasSensitivePermissionField(nested)
  );
}

function hasStudentAffairsOwnedValue(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return isRecord(value) && Object.keys(value).length > 0;
}

function hasStudentAffairsOwnedPermissions(permissions: Record<string, unknown>): boolean {
  return STUDENT_AFFAIRS_OWNED_KEYS.some(key => hasStudentAffairsOwnedValue(permissions[key]));
}

function hasElevatedAccountPermissions(permissions: Record<string, unknown>): boolean {
  return permissions.admin === true || permissions.additionalAdmin === true ||
    hasStudentAffairsOwnedPermissions(permissions);
}

function normalizeRecord(value: unknown): TeacherRecordInput | null {
  if (!isRecord(value)) return null;
  const allowed = new Set(["name", "role", "pin_hash", "pin_salt", "permissions"]);
  if (Object.keys(value).some(key => !allowed.has(key))) return null;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const role = value.role;
  const hash = typeof value.pin_hash === "string" ? value.pin_hash.toLowerCase() : "";
  const salt = typeof value.pin_salt === "string" ? value.pin_salt.toLowerCase() : "";
  if (!name || name.length > 200 || value.name !== name ||
      (role !== "teacher" && role !== "custom") ||
      !/^[a-f0-9]{64,128}$/.test(hash) ||
      !/^[a-f0-9]{16,128}$/.test(salt) ||
      !isRecord(value.permissions) ||
      hasSensitivePermissionField(value.permissions)) return null;
  return { name, role, pin_hash: hash, pin_salt: salt, permissions: value.permissions };
}

function canonicalize(value: unknown, omitMustChangePin = false): unknown {
  if (Array.isArray(value)) return value.map(item => canonicalize(item, omitMustChangePin));
  if (!isRecord(value)) return value;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (omitMustChangePin && (/^must_?change_?pin$/i.test(key) || key === "mustChangePin")) continue;
    result[key] = canonicalize(value[key], omitMustChangePin);
  }
  return result;
}

function sameValue(a: unknown, b: unknown, omitMustChangePin = false): boolean {
  return JSON.stringify(canonicalize(a, omitMustChangePin)) ===
    JSON.stringify(canonicalize(b, omitMustChangePin));
}

function canCreateBeneficiaries(principal: TeacherSyncPrincipal): boolean {
  const generalAdmin = principal.type === "admin" &&
    (principal.adminScope === "general" || principal.name === "مدير النظام العام");
  const delegatedFullAdmin = principal.type === "teacher" &&
    principal.permissions?.admin === true &&
    principal.permissions?.additionalAdmin !== true;
  const additionalAdminWithTeacherGrant = principal.type === "admin" &&
    principal.adminScope === "additional" &&
    principal.permissions?.teachers === true;
  return generalAdmin || delegatedFullAdmin || additionalAdminWithTeacherGrant;
}

function effectiveStoredPermissions(row: Record<string, unknown>): Record<string, unknown> {
  const permissions = isRecord(row.permissions) ? { ...row.permissions } : {};
  if (row.must_change_pin === true) permissions.mustChangePin = true;
  return permissions;
}

function preserveStudentAffairsPermissions(
  incoming: Record<string, unknown>,
  current: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...incoming };
  for (const key of STUDENT_AFFAIRS_OWNED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(current, key)) merged[key] = current[key];
    else delete merged[key];
  }
  return merged;
}

async function readTeacher(deps: TeacherSyncDependencies, name: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await deps.db.from("teachers")
    .select("name,role,pin_hash,pin_salt,permissions,must_change_pin")
    .eq("name", name).maybeSingle();
  if (error) throw new Error("تعذر التحقق من حساب المعلم قبل المزامنة.");
  return isRecord(data) ? data : null;
}

/**
 * Dedicated teacher-account sync boundary.
 *
 * New teacher/custom accounts are inserted only via the existing service-role RPC.
 * Existing accounts are immutable through this batch route except the signed-in
 * teacher's own PIN update, which changes only credential fields and the
 * mustChangePin marker while preserving all canonical server permissions.
 */
export async function handleAppTeacherRecordsSync(
  req: Request,
  body: unknown,
  deps: TeacherSyncDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return teacherSyncReply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  const principal = session.principal;

  if (!isRecord(body) || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 500) {
    return teacherSyncReply(400, { error: "دفعة حسابات المعلمين غير صالحة." }, deps.headers);
  }
  const rows = body.rows.map(normalizeRecord);
  if (rows.some(row => row === null)) {
    return teacherSyncReply(400, { error: "بيانات حساب المعلم غير صالحة أو تحتوي حقولاً سرية ممنوعة." }, deps.headers);
  }
  const records = rows as TeacherRecordInput[];
  const names = records.map(row => row.name);
  if (new Set(names).size !== names.length) {
    return teacherSyncReply(400, { error: "تحتوي دفعة المزامنة على اسم حساب مكرر." }, deps.headers);
  }

  const mayCreate = canCreateBeneficiaries(principal);
  let createdCount = 0;
  let selfCredentialUpdates = 0;
  let unchangedCount = 0;

  for (const row of records) {
    let existing: Record<string, unknown> | null;
    try {
      existing = await readTeacher(deps, row.name);
    } catch (error) {
      return teacherSyncReply(500, { error: error instanceof Error ? error.message : "تعذر قراءة حساب المعلم." }, deps.headers);
    }

    if (!existing) {
      if (!mayCreate) {
        return teacherSyncReply(403, { error: "لا تملك صلاحية إنشاء حسابات المعلمين أو المستخدمين." }, deps.headers);
      }
      if (hasElevatedAccountPermissions(row.permissions)) {
        return teacherSyncReply(403, { error: "إنشاء حساب إداري مفوض أو منح صلاحيات شؤون الطلاب يحتاج إلى مسار مستقل." }, deps.headers);
      }
      const permissions = { ...row.permissions };
      if (row.role === "teacher") permissions.mustChangePin = true;
      else delete permissions.mustChangePin;
      const { data, error } = await deps.db.rpc("admin_create_beneficiary", {
        p_principal_name: row.name,
        p_principal_role: row.role,
        p_permissions: permissions,
        p_pin_hash: row.pin_hash,
        p_pin_salt: row.pin_salt,
      });
      if (error) {
        if (error.code === "23505") {
          const retryExisting = await readTeacher(deps, row.name);
          if (retryExisting && (retryExisting.role == null ? "teacher" : retryExisting.role) === row.role &&
              retryExisting.pin_hash === row.pin_hash && retryExisting.pin_salt === row.pin_salt &&
              sameValue(effectiveStoredPermissions(retryExisting), permissions)) {
            unchangedCount++;
            continue;
          }
          return teacherSyncReply(409, { error: "اسم الحساب أُنشئ من جلسة أخرى؛ حدّث بيانات المدرسة ثم أعد المحاولة." }, deps.headers);
        }
        if (error.code === "42501") {
          return teacherSyncReply(403, { error: "إنشاء الحساب الإداري يحتاج إلى مسار إداري مستقل." }, deps.headers);
        }
        if (error.code === "22023") {
          return teacherSyncReply(400, { error: "بيانات الحساب الجديد غير صالحة." }, deps.headers);
        }
        console.error("Teacher account creation failed", { code: error.code || null });
        return teacherSyncReply(500, { error: "تعذر إنشاء حساب المعلم؛ بقيت المزامنة المحلية محفوظة." }, deps.headers);
      }
      if (!isRecord(data) || data.ok !== true) {
        return teacherSyncReply(500, { error: "لم يؤكد الخادم إنشاء حساب المعلم." }, deps.headers);
      }
      createdCount++;
      continue;
    }

    const storedRole = existing.role == null ? "teacher" : existing.role;
    if (storedRole !== row.role) {
      return teacherSyncReply(409, { error: "نوع الحساب المحفوظ مختلف؛ لم يتم استبدال حساب قائم." }, deps.headers);
    }

    const sameCredentials = existing.pin_hash === row.pin_hash && existing.pin_salt === row.pin_salt;
    const storedPermissions = effectiveStoredPermissions(existing);
    const incomingPermissions = preserveStudentAffairsPermissions(row.permissions, storedPermissions);
    const samePermissions = sameValue(storedPermissions, incomingPermissions);
    if (sameCredentials && samePermissions) {
      unchangedCount++;
      continue;
    }

    const existingPermissions = isRecord(existing.permissions) ? existing.permissions : {};
    const isSelfTeacherPinChange = principal.type === "teacher" &&
      principal.name === row.name &&
      row.role === "teacher" &&
      existingPermissions.additionalAdmin !== true;

    if (isSelfTeacherPinChange && existing.pin_hash !== row.pin_hash && existing.pin_salt !== row.pin_salt &&
        sameValue(storedPermissions, incomingPermissions, true) &&
        incomingPermissions.mustChangePin === false) {
      const nextPermissions = { ...storedPermissions, mustChangePin: false };
      const { error } = await deps.db.from("teachers")
        .update({ pin_hash: row.pin_hash, pin_salt: row.pin_salt, permissions: nextPermissions, must_change_pin: false })
        .eq("name", row.name);
      if (error) {
        console.error("Self PIN update failed", { code: error.code || null });
        return teacherSyncReply(500, { error: "تعذر حفظ رمز الدخول الجديد؛ بقي الحساب دون تغيير مؤكد." }, deps.headers);
      }
      selfCredentialUpdates++;
      continue;
    }

    return teacherSyncReply(409, {
      error: "توجد تغييرات على حساب محفوظ لا يسمح مسار المزامنة العام بتعديلها. استخدم إجراء إدارة الحساب المخصص.",
    }, deps.headers);
  }

  return teacherSyncReply(200, {
    ok: true,
    saved_count: records.length,
    created_count: createdCount,
    self_credential_updates: selfCredentialUpdates,
    unchanged_count: unchangedCount,
  }, deps.headers);
}
