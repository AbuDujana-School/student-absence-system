import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  isDelegatedExamWorkspaceSaveAllowed,
  preserveExamRecoveryArchiveWhenOmitted,
  validExamPayload,
  validIndependentFloorMonitorLedger,
  validReserveTeacherAssignments,
} from "./payload-validation.ts";

function safeErrorCode(error: unknown): string {
  const candidate = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : null;
  if (typeof candidate === "string" && /^[A-Z0-9_]{1,40}$/.test(candidate)) return candidate;
  if (typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= 0 && candidate <= 999999) return String(candidate);
  const name = error instanceof Error ? error.name : "unknown_error";
  return /^[A-Za-z0-9_]{1,40}$/.test(name) ? name : "unknown_error";
}
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const GENERAL_ADMIN_NAME = "مدير النظام العام";
const corsHeaders = {
  "Access-Control-Allow-Origin": "https://abudujana-school.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

// Cache only the browser's CORS permission check. This does not cache POST
// responses, app sessions, principals, freeze state, or authorization decisions.
const corsPreflightHeaders = {
  ...corsHeaders,
  "Access-Control-Max-Age": "600",
};

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function canonicalExamEnvelope(value: unknown): string {
  const normalize = (item: any): any => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object") {
      const output: Record<string, unknown> = {};
      for (const key of Object.keys(item).sort()) output[key] = normalize(item[key]);
      return output;
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function bearerToken(header: string | null): string | null {
  const match = /^Bearer ([a-f0-9]{64})$/i.exec((header || "").trim());
  return match ? match[1].toLowerCase() : null;
}

function gradingReleaseDecisionSignature(value: unknown): string {
  const decisions = isPlainObject(value) ? value : {};
  const signature = Object.keys(decisions).sort().map((key) => {
    const decision = decisions[key];
    if (!isPlainObject(decision)) return [key, null, null];
    return [
      key,
      decision.status,
      decision.status === "release" ? decision.date : null,
    ];
  });
  return JSON.stringify(signature);
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Principal = {
  type: "admin" | "teacher" | "custom";
  name: string;
  isGeneralAdmin: boolean;
  permissions: Record<string, unknown>;
};

async function readPrincipal(req: Request): Promise<Principal | null> {
  const token = bearerToken(req.headers.get("authorization"));
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const { data: session, error: sessionError } = await db
    .from("app_sessions")
    .select("principal_type,principal_name,expires_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (sessionError || !session || new Date(session.expires_at).getTime() <= Date.now()) return null;

  const type = session.principal_type;
  const name = String(session.principal_name || "").trim();
  if (!name || !["admin", "teacher", "custom"].includes(type)) return null;

  if (type === "admin" && name === GENERAL_ADMIN_NAME) {
    const { data: adminSetting, error } = await db.from("school_settings")
      .select("value").eq("key", "admin_pin").maybeSingle();
    if (error || !adminSetting?.value?.hash || !adminSetting?.value?.salt) return null;
    return { type: "admin", name, isGeneralAdmin: true, permissions: {} };
  }

  const { data: user, error: userError } = await db.from("teachers")
    .select("name,role,permissions")
    .eq("name", name)
    .maybeSingle();
  if (userError || !user) return null;
  const permissions = isPlainObject(user.permissions) ? user.permissions : {};

  if (type === "teacher" && user.role !== "teacher") return null;
  if (type === "custom" && user.role !== "custom") return null;
  if (type === "admin" && !(user.role === "teacher" && permissions.additionalAdmin === true)) return null;

  return { type, name, isGeneralAdmin: false, permissions };
}

async function readTeacherAccess(principalName: string) {
  const { data, error } = await db.rpc("exam_control_get_teacher_access", { p_principal_name: principalName });
  if (error) throw new Error("Unable to read exam-control access record");
  return data || { can_view: false, can_manage: false, updated_at: null, updated_by: null };
}

function readExamPermission(principal: Principal, key: string): boolean | null {
  if (principal.permissions.additionalAdmin === true) {
    const overrides = isPlainObject(principal.permissions.additionalAdminOverrides)
      ? principal.permissions.additionalAdminOverrides
      : {};
    if (Object.prototype.hasOwnProperty.call(overrides, key)) return overrides[key] === true;
  }
  if (Object.prototype.hasOwnProperty.call(principal.permissions, key)) return principal.permissions[key] === true;
  return null;
}

async function readExamControlSettings() {
  const { data, error } = await db.rpc("exam_control_get_control_settings");
  if (error) throw new Error("Unable to read exam-control settings");
  return {
    is_frozen: data?.is_frozen === true,
    updated_by: data?.updated_by ?? null,
    updated_at: data?.updated_at ?? null,
  };
}

async function getAccess(principal: Principal) {
  if (principal.isGeneralAdmin) {
    return { can_view: true, can_manage: true, is_general_admin: true };
  }
  const teacherBackedPrincipal = principal.type === "teacher" || principal.type === "admin";
  if (!teacherBackedPrincipal) {
    return { can_view: false, can_manage: false, is_general_admin: false };
  }
  const controlGrant = readExamPermission(principal, "examFinalControl");
  const viewGrant = readExamPermission(principal, "examFinalView");
  // Explicit live grants override the legacy ledger. Only read that ledger
  // when at least one effective decision still depends on it. This skips a
  // redundant RPC without caching grants or weakening the session/freeze gates.
  const requiresLegacyAccess = controlGrant === null ||
    (controlGrant === false && viewGrant === null);
  const legacy = requiresLegacyAccess
    ? await readTeacherAccess(principal.name)
    : { can_manage: false, can_view: false };
  const canManage = controlGrant === null ? legacy.can_manage === true : controlGrant;
  const canView = canManage || (viewGrant === null ? legacy.can_view === true : viewGrant);
  return {
    can_view: canView,
    can_manage: canManage,
    is_general_admin: false,
  };
}

function storedReserveAssignments(payload: unknown): unknown[] {
  if (!isPlainObject(payload)) return [];
  if (payload.schemaVersion === 8) {
    if (Array.isArray(payload.reserveTeacherAssignments)) return payload.reserveTeacherAssignments;
    // Older clients persisted reserve rows inside whichever workspace was active.
    // Promote the most recently editable envelope copy before falling back to
    // the approved baseline, so an independent save never drops existing names.
    const candidates: Array<{ rows: unknown[]; updatedAt: number; priority: number }> = [];
    const workspace = isPlainObject(payload.workspace) ? payload.workspace : {};
    const workspacePayload = isPlainObject(workspace.payload) ? workspace.payload : {};
    if (Array.isArray(workspacePayload.reserveTeacherAssignments)) {
      candidates.push({
        rows: workspacePayload.reserveTeacherAssignments,
        updatedAt: Date.parse(String(workspace.updatedAt || "")),
        priority: 1,
      });
    }
    const officialEditWorkspace = isPlainObject(payload.officialEditWorkspace)
      ? payload.officialEditWorkspace : {};
    const officialEditPayload = isPlainObject(officialEditWorkspace.payload)
      ? officialEditWorkspace.payload : {};
    if (Array.isArray(officialEditPayload.reserveTeacherAssignments)) {
      candidates.push({
        rows: officialEditPayload.reserveTeacherAssignments,
        updatedAt: Date.parse(String(officialEditWorkspace.updatedAt || "")),
        priority: 0,
      });
    }
    const officialSnapshot = isPlainObject(payload.officialSnapshot) ? payload.officialSnapshot : {};
    if (Array.isArray(officialSnapshot.reserveTeacherAssignments)) {
      candidates.push({
        rows: officialSnapshot.reserveTeacherAssignments,
        updatedAt: Number.NaN,
        priority: 2,
      });
    }
    candidates.sort((left, right) => {
      const leftTime = Number.isFinite(left.updatedAt) ? left.updatedAt : -Infinity;
      const rightTime = Number.isFinite(right.updatedAt) ? right.updatedAt : -Infinity;
      return rightTime - leftTime || left.priority - right.priority;
    });
    return candidates[0]?.rows || [];
  }
  return Array.isArray(payload.reserveTeacherAssignments) ? payload.reserveTeacherAssignments : [];
}

function stripReserveFromCore(payload: unknown): Record<string, unknown> {
  const core = isPlainObject(payload) ? { ...payload } : {};
  delete core.reserveTeacherAssignments;
  return core;
}

function storedFloorMonitorLedger(payload: unknown): {
  assignments: unknown[];
  subjectLabels: Record<string, unknown>;
} {
  if (!isPlainObject(payload)) return { assignments: [], subjectLabels: {} };
  if (Array.isArray(payload.floorMonitorAssignments) ||
      isPlainObject(payload.floorMonitorSubjectLabels)) {
    return {
      assignments: Array.isArray(payload.floorMonitorAssignments) ? payload.floorMonitorAssignments : [],
      subjectLabels: isPlainObject(payload.floorMonitorSubjectLabels) ? payload.floorMonitorSubjectLabels : {},
    };
  }
  const candidates: Array<{
    assignments: unknown[];
    subjectLabels: Record<string, unknown>;
    updatedAt: number;
    priority: number;
  }> = [];
  const add = (workspace: unknown, priority: number) => {
    const record = isPlainObject(workspace) ? workspace : {};
    const core = isPlainObject(record.payload) ? record.payload : record;
    if (!Array.isArray(core.floorMonitorAssignments) &&
        !isPlainObject(core.floorMonitorSubjectLabels)) return;
    candidates.push({
      assignments: Array.isArray(core.floorMonitorAssignments) ? core.floorMonitorAssignments : [],
      subjectLabels: isPlainObject(core.floorMonitorSubjectLabels) ? core.floorMonitorSubjectLabels : {},
      updatedAt: Date.parse(String(record.updatedAt || "")),
      priority,
    });
  };
  add(payload.workspace, 1);
  add(payload.officialEditWorkspace, 0);
  add(payload.officialSnapshot, 2);
  (Array.isArray(payload.recoveryWorkspaces) ? payload.recoveryWorkspaces : []).forEach(record => {
    if (isPlainObject(record)) add(record.workspace, 3);
  });
  if (payload.schemaVersion !== 8) add(payload, 2);
  candidates.sort((left, right) => {
    const leftTime = Number.isFinite(left.updatedAt) ? left.updatedAt : -Infinity;
    const rightTime = Number.isFinite(right.updatedAt) ? right.updatedAt : -Infinity;
    return rightTime - leftTime || left.priority - right.priority;
  });
  return candidates[0]
    ? { assignments: candidates[0].assignments, subjectLabels: candidates[0].subjectLabels }
    : { assignments: [], subjectLabels: {} };
}

function rebaseUnchangedWorkspaceIndependentLedgers(
  workspace: unknown,
  officialLedgers: {
    reserveTeacherAssignments: unknown[];
    floorMonitorAssignments: unknown[];
    floorMonitorSubjectLabels: Record<string, unknown>;
  },
  previousOfficialLedgers: {
    reserveTeacherAssignments: unknown[];
    floorMonitorAssignments: unknown[];
    floorMonitorSubjectLabels: Record<string, unknown>;
  },
): unknown {
  if (!isPlainObject(workspace) || !["new", "edit"].includes(String(workspace.mode || ""))) return workspace;
  const draft = workspace.independentLedgers;
  const base = workspace.independentLedgersBase;
  const hasDraft = isPlainObject(draft);
  const hasBase = isPlainObject(base);
  const comparisonBase = hasBase ? base : previousOfficialLedgers;
  const unchanged = (!hasDraft && !hasBase) ||
    (hasDraft && canonicalExamEnvelope(draft) === canonicalExamEnvelope(comparisonBase));
  if (!unchanged) return workspace;
  const cloneLedgers = () => JSON.parse(JSON.stringify(officialLedgers));
  return { ...workspace, independentLedgers: cloneLedgers(), independentLedgersBase: cloneLedgers() };
}

function rebaseUnchangedIndependentLedgersInEnvelope(
  envelope: Record<string, unknown>,
  officialLedgers: {
    reserveTeacherAssignments: unknown[];
    floorMonitorAssignments: unknown[];
    floorMonitorSubjectLabels: Record<string, unknown>;
  },
  previousOfficialLedgers: {
    reserveTeacherAssignments: unknown[];
    floorMonitorAssignments: unknown[];
    floorMonitorSubjectLabels: Record<string, unknown>;
  },
): Record<string, unknown> {
  const next = { ...envelope };
  for (const key of ["workspace", "officialEditWorkspace"] as const) {
    if (isPlainObject(next[key])) {
      next[key] = rebaseUnchangedWorkspaceIndependentLedgers(next[key], officialLedgers, previousOfficialLedgers);
    }
  }
  return next;
}
function stripFloorMonitorFromCore(payload: unknown): Record<string, unknown> {
  const core = isPlainObject(payload) ? { ...payload } : {};
  delete core.floorMonitorAssignments;
  delete core.floorMonitorSubjectLabels;
  return core;
}

function attachIndependentFloorMonitorLedger(
  envelope: Record<string, unknown>,
  ledger: { assignments: unknown[]; subjectLabels: Record<string, unknown> },
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...envelope,
    floorMonitorAssignments: ledger.assignments,
    floorMonitorSubjectLabels: ledger.subjectLabels,
  };
  if (isPlainObject(envelope.officialSnapshot)) {
    next.officialSnapshot = stripFloorMonitorFromCore(envelope.officialSnapshot);
  }
  for (const key of ["workspace", "officialEditWorkspace"] as const) {
    const workspace = envelope[key];
    if (isPlainObject(workspace) && isPlainObject(workspace.payload)) {
      next[key] = { ...workspace, payload: stripFloorMonitorFromCore(workspace.payload) };
    }
  }
  if (Array.isArray(envelope.recoveryWorkspaces)) {
    next.recoveryWorkspaces = envelope.recoveryWorkspaces.map(record => {
      if (!isPlainObject(record) || !isPlainObject(record.workspace) ||
          !isPlainObject(record.workspace.payload)) return record;
      return {
        ...record,
        workspace: {
          ...record.workspace,
          payload: stripFloorMonitorFromCore(record.workspace.payload),
        },
      };
    });
  }
  return next;
}


function attachIndependentReserveAssignments(
  envelope: Record<string, unknown>,
  reserveAssignments: unknown[],
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...envelope,
    reserveTeacherAssignments: reserveAssignments,
  };
  if (isPlainObject(envelope.officialSnapshot)) {
    next.officialSnapshot = stripReserveFromCore(envelope.officialSnapshot);
  }
  for (const key of ["workspace", "officialEditWorkspace"] as const) {
    const workspace = envelope[key];
    if (isPlainObject(workspace) && isPlainObject(workspace.payload)) {
      next[key] = { ...workspace, payload: stripReserveFromCore(workspace.payload) };
    }
  }
  if (Array.isArray(envelope.recoveryWorkspaces)) {
    next.recoveryWorkspaces = envelope.recoveryWorkspaces.map(record => {
      if (!isPlainObject(record) || !isPlainObject(record.workspace) ||
          !isPlainObject(record.workspace.payload)) return record;
      return {
        ...record,
        workspace: {
          ...record.workspace,
          payload: stripReserveFromCore(record.workspace.payload),
        },
      };
    });
  }
  return next;
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsPreflightHeaders });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: "Invalid JSON request" }); }
  if (!isPlainObject(body) || typeof body.action !== "string") return reply(400, { error: "Invalid request" });

  const principal = await readPrincipal(req);
  if (!principal) return reply(401, { error: "انتهت جلسة الدخول أو تعذر التحقق منها. سجّل الدخول من تطبيق المدرسة مرة أخرى." });

  try {
    // These administration actions remain available to the general administrator
    // while the module is frozen, so the freeze can be lifted only from the
    // school Alerts area. They never expose exam data.
    if (body.action === "get_control_settings") {
      if (!principal.isGeneralAdmin) return reply(403, { error: "إدارة حالة قسم الاختبارات متاحة لمدير النظام العام فقط." });
      const settings = await readExamControlSettings();
      return reply(200, { ...settings, can_admin: true });
    }

    if (body.action === "set_control_frozen") {
      if (!principal.isGeneralAdmin) return reply(403, { error: "تجميد الاختبارات أو إعادة تفعيلها متاح لمدير النظام العام فقط." });
      if (typeof body.is_frozen !== "boolean") return reply(400, { error: "حالة التجميد غير صالحة." });
      const { data, error } = await db.rpc("exam_control_set_frozen", {
        p_is_frozen: body.is_frozen,
        p_actor: principal.name,
      });
      if (error || data?.ok !== true) throw new Error("Unable to update exam-control freeze state");
      return reply(200, { ...data, updated_by: principal.name });
    }

    if (body.action === "reset_exam_observers") {
      // Observer reset requires a fresh server-side check of the general
      // administrator password through the Student Affairs authentication gate.
      // Never allow the existing app session alone to bypass that second factor.
      return reply(403, { error: "تصفير المراقبين يتطلب إعادة التحقق من كلمة مرور مدير النظام." });
    }

    if (body.action === "reset_exam_schedule") {
      if (!principal.isGeneralAdmin) return reply(403, { error: "تصفير جدول الاختبارات متاح لمدير النظام العام فقط." });
      const { data, error } = await db.rpc("exam_control_reset_schedule", { p_actor: principal.name });
      if (error) throw new Error("Unable to reset isolated exam-control schedule");
      if (data?.frozen === true) return reply(423, { error: "قسم الاختبارات مجمّد. لا يمكن تنفيذ التصفير حتى إعادة تفعيله.", is_frozen: true });
      if (data?.ok !== true) throw new Error("Exam schedule reset was not confirmed");
      return reply(200, { ...data, action: body.action });
    }

    // Independent ledger writes read the authoritative state immediately below.
    // exam_control_fetch_state and exam_control_save_state both enforce the frozen
    // flag, so do not spend an additional sequential settings-RPC round trip here.
    // All other actions retain the existing early frozen-state gate.
    const independentLedgerWrite =
      body.action === "save_reserve_assignments" ||
      body.action === "save_floor_monitor_assignments";
    // get_state immediately calls exam_control_fetch_state, which returns the
    // authoritative frozen flag itself. Avoid a second, sequential settings
    // RPC for a read that already receives this value from the state gateway.
    const stateReadUsesAuthoritativeFreeze = body.action === "get_state";
    const settings = independentLedgerWrite || stateReadUsesAuthoritativeFreeze
      ? { is_frozen:false }
      : await readExamControlSettings();
    if (settings.is_frozen) {
      return reply(423, {
        error: "قسم الاختبارات النهائية مجمّد حالياً من الإدارة. لا يمكن فتحه أو تنفيذ أي عملية فيه.",
        is_frozen: true,
      });
    }

    if (body.action === "get_access") {
      const access = await getAccess(principal);
      return reply(access.can_view ? 200 : 403, {
        ...access,
        is_frozen: false,
        principal: { type: principal.type, name: principal.name },
        error: access.can_view ? undefined : "لا تملك صلاحية الاطلاع على الاختبارات النهائية.",
      });
    }

    if (body.action === "get_state") {
      const access = await getAccess(principal);
      if (!access.can_view) return reply(403, { error: "لا تملك صلاحية الاطلاع على كنترول الاختبارات النهائية." });
      const knownRevision = typeof body.known_revision === "number" &&
        Number.isSafeInteger(body.known_revision) && body.known_revision > 0
        ? body.known_revision : null;
      let result = knownRevision !== null
        ? await db.rpc("exam_control_fetch_state_if_changed", { p_known_revision: knownRevision })
        : await db.rpc("exam_control_fetch_state");
      // Compatibility with an older database schema. Do not fall back on
      // permission, transport, or other database errors.
      if (knownRevision !== null && result.error?.code === "PGRST202") {
        result = await db.rpc("exam_control_fetch_state");
      }
      const { data, error } = result;
      if (error) throw new Error("Unable to read exam-control state");
      if (data?.is_frozen === true) return reply(423, {
        error: "قسم الاختبارات النهائية مجمّد حالياً من الإدارة.",
        is_frozen: true,
      });
      const revision = Number(data?.revision || 0);
      const metadata = {
        revision,
        updated_at: data?.updated_at ?? null,
        updated_by: data?.updated_by ?? null,
        can_view: access.can_view,
        can_manage: access.can_manage,
        is_general_admin: access.is_general_admin,
        principal: { type: principal.type, name: principal.name },
      };
      // The live session, access and authoritative freeze gates above always run.
      // Keep the same response contract, including on the legacy RPC path.
      const unchanged = knownRevision !== null &&
        Number.isSafeInteger(revision) && knownRevision === revision;
      if (data?.not_modified === true && !unchanged) {
        throw new Error("Invalid conditional exam-control state");
      }
      if (unchanged) {
        return reply(200, { ...metadata, not_modified: true });
      }
      return reply(200, { payload: data?.payload ?? null, ...metadata });
    }

    if (body.action === "save_floor_monitor_assignments") {
      const access = await getAccess(principal);
      if (!access.can_manage || !access.is_general_admin) {
        return reply(403, { error: "إدارة سجل مراقبي الدور المستقل متاحة لمدير النظام العام فقط." });
      }
      const assignmentsInput: unknown = body.floor_monitor_assignments;
      const subjectLabelsInput: unknown = body.floor_monitor_subject_labels ?? {};
      if (!Array.isArray(assignmentsInput) || !isPlainObject(subjectLabelsInput)) {
        return reply(400, { error: "قائمة مراقبي الدور أو تسميات المواد غير صالحة." });
      }
      const expectedRevision = body.expected_revision;
      if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        return reply(400, { error: "رقم إصدار بيانات الكنترول غير صالح." });
      }
      const { data: current, error: currentError } = await db.rpc("exam_control_fetch_state");
      if (currentError) throw new Error("Unable to read Exam Control before saving its independent floor-monitor roster");
      if (current?.is_frozen === true) return reply(423, {
        error: "قسم الاختبارات مجمّد. لم يتم حفظ مراقبي الدور.", is_frozen:true,
      });
      const currentRevision = Number(current?.revision || 0);
      if (currentRevision !== expectedRevision) {
        return reply(409, {
          error: "توجد نسخة أحدث من بيانات الكنترول على جهاز آخر. أعد تحميل الصفحة قبل حفظ مراقبي الدور.",
          revision: currentRevision,
        });
      }
      if (!isPlainObject(current?.payload)) {
        return reply(409, {
          error: "لا توجد نسخة كنترول رسمية يمكن ربط سجل مراقبي الدور بها. حدّث الصفحة ثم حاول مجدداً.",
          revision: currentRevision,
        });
      }
      const currentPayload = current.payload;
      const currentOfficial = currentPayload.schemaVersion === 8 && isPlainObject(currentPayload.officialSnapshot)
        ? currentPayload.officialSnapshot : currentPayload;
      const ledger = {
        assignments: assignmentsInput,
        subjectLabels: subjectLabelsInput,
      };
      if (!validIndependentFloorMonitorLedger(
        ledger.assignments, ledger.subjectLabels, currentOfficial
      )) {
        return reply(400, { error: "قائمة مراقبي الدور أو تسميات المواد لا تطابق بنية جدول الكنترول." });
      }
      let nextEnvelope: Record<string, unknown>;
      if (currentPayload.schemaVersion === 8) {
        const currentReserveAssignments = storedReserveAssignments(currentPayload);
        const previousFloorLedger = storedFloorMonitorLedger(currentPayload);
        const previousOfficialLedgers = {
          reserveTeacherAssignments: currentReserveAssignments,
          floorMonitorAssignments: previousFloorLedger.assignments,
          floorMonitorSubjectLabels: previousFloorLedger.subjectLabels,
        };
        const reserveEnvelope = attachIndependentReserveAssignments(
          currentPayload, currentReserveAssignments
        );
        nextEnvelope = rebaseUnchangedIndependentLedgersInEnvelope(
          attachIndependentFloorMonitorLedger(reserveEnvelope, ledger),
          {
            reserveTeacherAssignments: currentReserveAssignments,
            floorMonitorAssignments: ledger.assignments,
            floorMonitorSubjectLabels: ledger.subjectLabels,
          },
          previousOfficialLedgers,
        );
      } else if (currentPayload.schemaVersion === 7) {
        nextEnvelope = {
          schemaVersion: 8,
          officialSnapshot: stripFloorMonitorFromCore(stripReserveFromCore(currentPayload)),
          workspace: null,
          officialEditWorkspace: null,
          recoveryWorkspaces: [],
          reserveTeacherAssignments: storedReserveAssignments(currentPayload),
          floorMonitorAssignments: ledger.assignments,
          floorMonitorSubjectLabels: ledger.subjectLabels,
        };
      } else {
        return reply(409, {
          error: "بنية بيانات الكنترول الحالية غير متوافقة مع الحفظ المستقل لمراقبي الدور. لم نغيّر أي بيانات.",
          revision: currentRevision,
        });
      }
      if (!validExamPayload(nextEnvelope)) {
        return reply(400, { error: "تعذر التحقق من بيانات الكنترول مع سجل مراقبي الدور الجديد." });
      }
      const encoded = JSON.stringify(nextEnvelope);
      if (encoded.length > 6_000_000) return reply(413, { error: "حجم بيانات الكنترول يتجاوز الحد المسموح." });
      const { data: saved, error: saveError } = await db.rpc("exam_control_save_state", {
        p_expected_revision: expectedRevision,
        p_payload: nextEnvelope,
        p_actor: principal.name,
      });
      if (saveError) throw new Error("Unable to save the independent Exam Control floor-monitor roster");
      if (saved?.frozen === true) {
        return reply(423, { error: "قسم الاختبارات مجمّد. لم يتم حفظ مراقبي الدور.", is_frozen: true });
      }
      if (saved?.ok !== true) {
        return reply(409, {
          error: "تغيّرت نسخة الكنترول أثناء حفظ مراقبي الدور. أعد تحميل الصفحة قبل إعادة المحاولة.",
          revision: Number(saved?.revision || 0),
        });
      }
      return reply(200, {
        ok: true,
        revision: Number(saved.revision),
        updated_at: saved.updated_at,
        floor_monitor_count: ledger.assignments.length,
      });
    }

    if (body.action === "save_reserve_assignments") {
      const access = await getAccess(principal);
      if (!access.can_manage || !access.is_general_admin) {
        return reply(403, { error: "إدارة سجل الاحتياط المستقل متاحة لمدير النظام العام فقط." });
      }
      const reserveInput: unknown = body.reserve_teacher_assignments;
      if (!Array.isArray(reserveInput) || !validReserveTeacherAssignments(reserveInput)) {
        return reply(400, { error: "قائمة الاحتياط غير صالحة أو تحتوي على بيانات مكررة." });
      }
      const reserveAssignments: unknown[] = reserveInput;
      const expectedRevision = body.expected_revision;
      if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        return reply(400, { error: "رقم إصدار بيانات الكنترول غير صالح." });
      }
      const { data: current, error: currentError } = await db.rpc("exam_control_fetch_state");
      if (currentError) throw new Error("Unable to read Exam Control before saving its independent reserve roster");
      if (current?.is_frozen === true) return reply(423, {
        error: "قسم الاختبارات مجمّد. لم يتم حفظ الاحتياط.", is_frozen:true,
      });
      const currentRevision = Number(current?.revision || 0);
      if (currentRevision !== expectedRevision) {
        return reply(409, {
          error: "توجد نسخة أحدث من بيانات الكنترول على جهاز آخر. أعد تحميل الصفحة قبل حفظ الاحتياط.",
          revision: currentRevision,
        });
      }
      if (!isPlainObject(current?.payload)) {
        return reply(409, {
          error: "لا توجد نسخة كنترول رسمية يمكن ربط سجل الاحتياط بها. حدّث الصفحة ثم حاول مجدداً.",
          revision: currentRevision,
        });
      }
      const currentPayload = current.payload;
      let nextEnvelope: Record<string, unknown>;
      if (currentPayload.schemaVersion === 8) {
        const previousReserveAssignments = storedReserveAssignments(currentPayload);
        const floorLedger = storedFloorMonitorLedger(currentPayload);
        const previousOfficialLedgers = {
          reserveTeacherAssignments: previousReserveAssignments,
          floorMonitorAssignments: floorLedger.assignments,
          floorMonitorSubjectLabels: floorLedger.subjectLabels,
        };
        nextEnvelope = rebaseUnchangedIndependentLedgersInEnvelope(
          attachIndependentFloorMonitorLedger(
            attachIndependentReserveAssignments(currentPayload, reserveAssignments),
            floorLedger,
          ),
          {
            reserveTeacherAssignments: reserveAssignments,
            floorMonitorAssignments: floorLedger.assignments,
            floorMonitorSubjectLabels: floorLedger.subjectLabels,
          },
          previousOfficialLedgers,
        );
      } else if (currentPayload.schemaVersion === 7) {
        const floorLedger = storedFloorMonitorLedger(currentPayload);
        nextEnvelope = {
          schemaVersion: 8,
          officialSnapshot: stripFloorMonitorFromCore(stripReserveFromCore(currentPayload)),
          workspace: null,
          officialEditWorkspace: null,
          recoveryWorkspaces: [],
          reserveTeacherAssignments: reserveAssignments,
          floorMonitorAssignments: floorLedger.assignments,
          floorMonitorSubjectLabels: floorLedger.subjectLabels,
        };
      } else {
        return reply(409, {
          error: "بنية بيانات الكنترول الحالية غير متوافقة مع الحفظ المستقل للاحتياط. لم نغيّر أي بيانات.",
          revision: currentRevision,
        });
      }
      if (!validExamPayload(nextEnvelope)) {
        return reply(400, { error: "تعذر التحقق من بيانات الكنترول مع سجل الاحتياط الجديد." });
      }
      const encoded = JSON.stringify(nextEnvelope);
      if (encoded.length > 6_000_000) return reply(413, { error: "حجم بيانات الكنترول يتجاوز الحد المسموح." });
      const { data: saved, error: saveError } = await db.rpc("exam_control_save_state", {
        p_expected_revision: expectedRevision,
        p_payload: nextEnvelope,
        p_actor: principal.name,
      });
      if (saveError) throw new Error("Unable to save the independent Exam Control reserve roster");
      if (saved?.frozen === true) {
        return reply(423, { error: "قسم الاختبارات مجمّد. لم يتم حفظ الاحتياط.", is_frozen: true });
      }
      if (saved?.ok !== true) {
        return reply(409, {
          error: "تغيّرت نسخة الكنترول أثناء حفظ الاحتياط. أعد تحميل الصفحة قبل إعادة المحاولة.",
          revision: Number(saved?.revision || 0),
        });
      }
      return reply(200, {
        ok: true,
        revision: Number(saved.revision),
        updated_at: saved.updated_at,
        reserve_count: reserveAssignments.length,
      });
    }

    if (body.action === "save_assignment_movement") {
      const access = await getAccess(principal);
      if (!access.can_manage || !access.is_general_admin) {
        return reply(403, { error: "تنفيذ حركات التكليفات العابرة لأنواع المهام متاح لمدير النظام العام فقط." });
      }
      const requestedInput = body.payload;
      if (!isPlainObject(requestedInput) || requestedInput.schemaVersion !== 8 ||
          !Array.isArray(requestedInput.reserveTeacherAssignments) ||
          !Array.isArray(requestedInput.floorMonitorAssignments) ||
          !isPlainObject(requestedInput.floorMonitorSubjectLabels)) {
        return reply(400, { error: "حزمة حركة التكليفات غير مكتملة؛ يجب إرسال مسودة اللجان وسجلي الاحتياط ومراقبي الدور معاً." });
      }
      const expectedRevision = body.expected_revision;
      if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        return reply(400, { error: "رقم إصدار بيانات الكنترول غير صالح." });
      }
      const { data: current, error: currentError } = await db.rpc("exam_control_fetch_state");
      if (currentError) throw new Error("Unable to read Exam Control before the atomic assignment-movement save");
      const currentRevision = Number(current?.revision || 0);
      if (currentRevision !== expectedRevision) {
        return reply(409, {
          error: "توجد نسخة أحدث من بيانات الكنترول. رُفضت حركة التكليفات كلها دون حفظ جزئي؛ حدّث المسودة وأعد المعاينة.",
          revision: currentRevision,
        });
      }
      if (!isPlainObject(current?.payload)) {
        return reply(409, {
          error: "لا توجد نسخة كنترول رسمية يمكن ربط حركة التكليفات بها. لم يُحفظ أي جزء من الحركة.",
          revision: currentRevision,
        });
      }

      const currentPayload = current.payload;
      const currentOfficial = currentPayload.schemaVersion === 8 && isPlainObject(currentPayload.officialSnapshot)
        ? currentPayload.officialSnapshot
        : currentPayload.schemaVersion === 7
          ? stripFloorMonitorFromCore(stripReserveFromCore(currentPayload))
          : null;
      if (!isPlainObject(currentOfficial)) {
        return reply(409, {
          error: "بنية بيانات الكنترول الحالية غير متوافقة مع حركة التكليفات الذرية. لم تتغير البيانات.",
          revision: currentRevision,
        });
      }

      let requestedEnvelope: Record<string, unknown> = requestedInput;
      if (!Object.prototype.hasOwnProperty.call(requestedEnvelope, "recoveryWorkspaces")) {
        const preserved = preserveExamRecoveryArchiveWhenOmitted(requestedEnvelope, currentPayload);
        if (!isPlainObject(preserved)) {
          return reply(400, { error: "تعذر الحفاظ على سجل استرداد الكنترول قبل حركة التكليفات." });
        }
        requestedEnvelope = preserved;
      }

      const requestedEditWorkspace = isPlainObject(requestedEnvelope.officialEditWorkspace) &&
        requestedEnvelope.officialEditWorkspace.mode === "edit"
        ? requestedEnvelope.officialEditWorkspace
        : isPlainObject(requestedEnvelope.workspace) && requestedEnvelope.workspace.mode === "edit"
          ? requestedEnvelope.workspace : null;
      if (!requestedEditWorkspace || !isPlainObject(requestedEditWorkspace.payload)) {
        return reply(409, {
          error: "حركة المقاعد وسجلات التكليف تتطلب مسودة تعديل رسمية نشطة؛ لم يُحفظ أي جزء.",
          revision: currentRevision,
        });
      }
      const baseVersion = Number(requestedEditWorkspace.baseDistributionVersion);
      const officialVersion = Number(currentOfficial.distributionVersion || 0);
      if (!Number.isSafeInteger(baseVersion) || baseVersion !== officialVersion) {
        return reply(409, {
          error: "مسودة الحركة مبنية على إصدار توزيع قديم. حدّث المعاينة قبل إعادة المحاولة.",
          revision: currentRevision,
        });
      }

      const canonical = (value: unknown): string => {
        const normalize = (item: any): any => {
          if (Array.isArray(item)) return item.map(normalize);
          if (item && typeof item === "object") {
            const output: Record<string, unknown> = {};
            for (const key of Object.keys(item).sort()) output[key] = normalize(item[key]);
            return output;
          }
          return item;
        };
        return JSON.stringify(normalize(value));
      };
      if (canonical(requestedEnvelope.officialSnapshot) !== canonical(currentOfficial)) {
        return reply(403, {
          error: "الحركة الذرية لا تسمح بتعديل التوزيع الرسمي أو جدوله؛ التغييرات محصورة في المسودة وسجلات التكليف المحددة.",
          revision: currentRevision,
        });
      }

      const currentReserveAssignments = storedReserveAssignments(currentPayload);
      const currentFloorLedger = storedFloorMonitorLedger(currentPayload);
      const draftLedgers = requestedEditWorkspace.independentLedgers;
      const baseLedgers = requestedEditWorkspace.independentLedgersBase;
      const reserveAssignments = isPlainObject(draftLedgers)
        ? draftLedgers.reserveTeacherAssignments : null;
      const floorAssignments = isPlainObject(draftLedgers)
        ? draftLedgers.floorMonitorAssignments : null;
      const floorSubjectLabels = isPlainObject(draftLedgers)
        ? draftLedgers.floorMonitorSubjectLabels : null;
      const officialRootLedgers = {
        reserveTeacherAssignments: currentReserveAssignments,
        floorMonitorAssignments: currentFloorLedger.assignments,
        floorMonitorSubjectLabels: currentFloorLedger.subjectLabels,
      };
      const submittedRootLedgers = {
        reserveTeacherAssignments: requestedEnvelope.reserveTeacherAssignments,
        floorMonitorAssignments: requestedEnvelope.floorMonitorAssignments,
        floorMonitorSubjectLabels: requestedEnvelope.floorMonitorSubjectLabels,
      };
      if (canonical(submittedRootLedgers) !== canonical(officialRootLedgers)) {
        return reply(403, {
          error: "حركة التكليفات لا تكتب فوق السجلات الرسمية؛ يجب أن تبقى التغييرات داخل مسودة التعديل حتى اعتمادها.",
          revision: currentRevision,
        });
      }
      if (!isPlainObject(baseLedgers) || canonical(baseLedgers) !== canonical(officialRootLedgers)) {
        return reply(409, {
          error: "تغير سجل الاحتياط أو مراقبي الدور الرسمي بعد فتح المسودة. لم تُحفظ الحركة؛ حدّث المعاينة.",
          revision: currentRevision,
        });
      }
      if (!Array.isArray(reserveAssignments) || !Array.isArray(floorAssignments) ||
          !isPlainObject(floorSubjectLabels) ||
          !validReserveTeacherAssignments(reserveAssignments) ||
          !validIndependentFloorMonitorLedger(
            floorAssignments, floorSubjectLabels, requestedEditWorkspace.payload
          )) {
        return reply(400, { error: "أحد سجلي الاحتياط أو مراقبي الدور داخل المسودة غير صالح؛ رُفضت الحزمة كاملة." });
      }

      // The atomic write persists the committee workspace and its independent-duty
      // draft together, but leaves the root official ledgers unchanged. The
      // approval path promotes both only after the complete committee validation.
      const nextEnvelope = requestedEnvelope;
      if (!validExamPayload(nextEnvelope)) {
        return reply(400, { error: "تعذر التحقق من حزمة حركة التكليفات الكاملة؛ لم تُحفظ أي قائمة." });
      }
      const encoded = JSON.stringify(nextEnvelope);
      if (encoded.length > 6_000_000) {
        return reply(413, { error: "حجم حزمة حركة التكليفات يتجاوز الحد المسموح؛ لم تُحفظ أي قائمة." });
      }

      const { data: saved, error: saveError } = await db.rpc("exam_control_save_state", {
        p_expected_revision: expectedRevision,
        p_payload: nextEnvelope,
        p_actor: principal.name,
      });
      if (saveError) throw new Error("Unable to atomically save the Exam Control assignment movement envelope");
      if (saved?.frozen === true) {
        return reply(423, { error: "قسم الاختبارات مجمّد. لم يتم حفظ أي جزء من الحركة.", is_frozen: true });
      }
      if (saved?.ok !== true) {
        return reply(409, {
          error: "تغير إصدار الكنترول أثناء الحفظ الذري. رُفضت الحركة كاملة؛ حدّث المعاينة.",
          revision: Number(saved?.revision || 0),
        });
      }
      return reply(200, {
        ok: true,
        revision: Number(saved.revision),
        updated_at: saved.updated_at,
        atomic: true,
        reserve_count: reserveAssignments.length,
        floor_monitor_count: floorAssignments.length,
        official_ledgers_unchanged: true,
      });
    }

    if (body.action === "save_state") {
      const access = await getAccess(principal);
      if (!access.can_manage) return reply(403, { error: "هذه العملية متاحة لمن يملك صلاحية إدارة كنترول الاختبارات فقط." });
      let savePayload: unknown = body.payload;
      let currentStateForSave: Record<string, unknown> | null = null;
      if (isPlainObject(savePayload)) {
        const { data: current, error: currentError } = await db.rpc("exam_control_fetch_state");
        if (currentError) throw new Error("Unable to preserve independent reserve/floor-monitor records and Exam Control recovery data");
        currentStateForSave = isPlainObject(current) ? current : null;
        const currentPayload = isPlainObject(currentStateForSave?.payload)
          ? currentStateForSave.payload : null;
        if (!isPlainObject(currentPayload)) {
          return reply(409, {
            error: "تعذر قراءة نسخة الكنترول الحالية بصيغة صالحة. لم نغيّر أي بيانات؛ حدّث الصفحة ثم أعد المحاولة.",
            revision: Number(currentStateForSave?.revision || 0),
          });
        }
        if (currentPayload.schemaVersion === 8 && savePayload.schemaVersion !== 8) {
          return reply(409, {
            error: "هذه الصفحة أقدم من بنية الكنترول الحالية. حدّث الصفحة قبل حفظ أي تعديل حتى لا تفقد سجلات الاحتياط ومراقبي الدور المستقلة.",
            revision: Number(currentStateForSave?.revision || 0),
          });
        }
        if (savePayload.schemaVersion === 8) {
          let requestedEnvelope: Record<string, unknown> = savePayload;
          if (!Object.prototype.hasOwnProperty.call(requestedEnvelope, "recoveryWorkspaces")) {
            const preserved = preserveExamRecoveryArchiveWhenOmitted(requestedEnvelope, currentPayload);
            if (!isPlainObject(preserved)) {
              return reply(400, { error: "تعذر الحفاظ على سجل استرداد الكنترول قبل الحفظ." });
            }
            requestedEnvelope = preserved;
          }
          const currentReserveLedger = storedReserveAssignments(currentPayload);
          const currentFloorLedger = storedFloorMonitorLedger(currentPayload);
          const currentOfficial = currentPayload.schemaVersion === 8 && isPlainObject(currentPayload.officialSnapshot)
            ? currentPayload.officialSnapshot : currentPayload;
          const currentEditWorkspace = isPlainObject(currentPayload.officialEditWorkspace) &&
              currentPayload.officialEditWorkspace.mode === "edit"
            ? currentPayload.officialEditWorkspace
            : isPlainObject(currentPayload.workspace) && currentPayload.workspace.mode === "edit"
              ? currentPayload.workspace : null;
          const requestedOfficial = isPlainObject(requestedEnvelope.officialSnapshot)
            ? requestedEnvelope.officialSnapshot : null;
          const requestedRootLedgers = {
            reserveTeacherAssignments: requestedEnvelope.reserveTeacherAssignments,
            floorMonitorAssignments: requestedEnvelope.floorMonitorAssignments,
            floorMonitorSubjectLabels: requestedEnvelope.floorMonitorSubjectLabels,
          };
          const currentOfficialLedgers = {
            reserveTeacherAssignments: currentReserveLedger,
            floorMonitorAssignments: currentFloorLedger.assignments,
            floorMonitorSubjectLabels: currentFloorLedger.subjectLabels,
          };
          const draftLedgers = isPlainObject(currentEditWorkspace?.independentLedgers)
            ? currentEditWorkspace.independentLedgers : null;
          const draftBaseLedgers = isPlainObject(currentEditWorkspace?.independentLedgersBase)
            ? currentEditWorkspace.independentLedgersBase : null;
          const draftReserveAssignments = Array.isArray(draftLedgers?.reserveTeacherAssignments)
            ? draftLedgers.reserveTeacherAssignments : null;
          const draftFloorAssignments = Array.isArray(draftLedgers?.floorMonitorAssignments)
            ? draftLedgers.floorMonitorAssignments : null;
          const draftFloorSubjectLabels = isPlainObject(draftLedgers?.floorMonitorSubjectLabels)
            ? draftLedgers.floorMonitorSubjectLabels : null;
          const isWorkspaceLedgerPromotion = principal.isGeneralAdmin === true &&
            draftLedgers !== null && draftBaseLedgers !== null &&
            draftReserveAssignments !== null && draftFloorAssignments !== null &&
            draftFloorSubjectLabels !== null &&
            canonicalExamEnvelope(draftBaseLedgers) === canonicalExamEnvelope(currentOfficialLedgers) &&
            canonicalExamEnvelope(draftLedgers) === canonicalExamEnvelope(requestedRootLedgers) &&
            requestedOfficial !== null &&
            Number(requestedOfficial.distributionVersion) ===
              Number(currentOfficial.distributionVersion || 0) + 1 &&
            requestedEnvelope.officialEditWorkspace == null &&
            !(isPlainObject(requestedEnvelope.workspace) && requestedEnvelope.workspace.mode === "edit");
          const hasActiveEditWorkspace = !!currentEditWorkspace;
          // While an edit workspace is open, independent ledgers remain official at
          // the envelope root. Only the same revision-checked approval that advances
          // the official committee snapshot may promote the workspace ledger draft.
          // Outside an edit workspace, retain the existing admin date-only floor-ledger
          // update behavior and the independent reserve-save ownership boundary.
          const withIndependentReserve = attachIndependentReserveAssignments(
            requestedEnvelope,
            isWorkspaceLedgerPromotion
              ? (draftReserveAssignments ?? currentReserveLedger)
              : currentReserveLedger,
          );
          const suppliedFloorLedger = principal.isGeneralAdmin &&
            (Object.prototype.hasOwnProperty.call(requestedEnvelope, "floorMonitorAssignments") ||
              Object.prototype.hasOwnProperty.call(requestedEnvelope, "floorMonitorSubjectLabels"));
          const floorLedgerForSave = isWorkspaceLedgerPromotion
            ? {
                assignments: draftFloorAssignments ?? currentFloorLedger.assignments,
                subjectLabels: draftFloorSubjectLabels ?? currentFloorLedger.subjectLabels,
              }
            : hasActiveEditWorkspace
              ? currentFloorLedger
              : suppliedFloorLedger
                ? {
                    assignments: Array.isArray(requestedEnvelope.floorMonitorAssignments)
                      ? requestedEnvelope.floorMonitorAssignments : currentFloorLedger.assignments,
                    subjectLabels: isPlainObject(requestedEnvelope.floorMonitorSubjectLabels)
                      ? requestedEnvelope.floorMonitorSubjectLabels : currentFloorLedger.subjectLabels,
                  }
                : currentFloorLedger;
          savePayload = attachIndependentFloorMonitorLedger(
            withIndependentReserve,
            floorLedgerForSave,
          );
        }
      }
      if (!validExamPayload(savePayload)) return reply(400, { error: "بنية بيانات الكنترول غير صالحة." });
      const encoded = JSON.stringify(savePayload);
      if (encoded.length > 6_000_000) return reply(413, { error: "حجم بيانات الكنترول يتجاوز الحد المسموح." });
      const requestedEnvelope = isPlainObject(savePayload) ? savePayload : {};
      const requestedPayload = requestedEnvelope.schemaVersion === 8 &&
        isPlainObject(requestedEnvelope.officialSnapshot)
        ? requestedEnvelope.officialSnapshot
        : requestedEnvelope;
      const expectedRevision = body.expected_revision;
      if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        return reply(400, { error: "رقم إصدار البيانات غير صالح." });
      }

      // Release dates directly remove teachers from the invigilation pool.
      // Only non-general administrators need a read-back comparison here;
      // ordinary saves by the general administrator use the existing atomic
      // expected-revision check in exam_control_save_state.
      if (!principal.isGeneralAdmin) {
        let current: Record<string, unknown> | null = currentStateForSave;
        if (!current) {
          const result = await db.rpc("exam_control_fetch_state");
          if (result.error) throw new Error("Unable to verify current exam-control release decisions");
          current = isPlainObject(result.data) ? result.data : null;
        }
        const currentRevision = Number(current?.revision || 0);
        if (currentRevision !== expectedRevision) {
          return reply(409, {
            error: "توجد نسخة أحدث من بيانات الكنترول على جهاز آخر. أعد تحميل الصفحة قبل إجراء أي تعديل.",
            revision: currentRevision,
          });
        }
        const currentEnvelope = isPlainObject(current?.payload) ? current.payload : {};
        if (JSON.stringify(storedReserveAssignments(requestedEnvelope)) !==
            JSON.stringify(storedReserveAssignments(currentEnvelope))) {
          return reply(403, {
            error: "حساب مدير الاختبارات المفوض لا يستطيع تغيير سجل الاحتياط المستقل.",
          });
        }
        const currentPayload = stripReserveFromCore(
          currentEnvelope.schemaVersion === 8 && isPlainObject(currentEnvelope.officialSnapshot)
            ? currentEnvelope.officialSnapshot
            : currentEnvelope
        );
        const normalizeWorkspaceReserve = (value: unknown): unknown => {
          if (!isPlainObject(value) || !isPlainObject(value.payload)) return value ?? null;
          return { ...value, payload: stripReserveFromCore(value.payload) };
        };
        const currentWorkspace = currentEnvelope.schemaVersion === 8
          ? normalizeWorkspaceReserve(currentEnvelope.workspace)
          : null;
        const currentOfficialEditWorkspace = currentEnvelope.schemaVersion === 8
          ? normalizeWorkspaceReserve(currentEnvelope.officialEditWorkspace)
          : null;
        const currentRecoveryWorkspaces = Array.isArray(currentEnvelope.recoveryWorkspaces)
          ? currentEnvelope.recoveryWorkspaces.map(record => {
              if (!isPlainObject(record) || !isPlainObject(record.workspace)) return record;
              return { ...record, workspace: normalizeWorkspaceReserve(record.workspace) };
            })
          : [];
        if (!isDelegatedExamWorkspaceSaveAllowed(
          currentPayload, currentWorkspace, requestedEnvelope, expectedRevision, currentRevision,
          currentOfficialEditWorkspace,
          currentRecoveryWorkspaces
        )) {
          return reply(403, {
            error: "الحساب المفوّض يستطيع حفظ مسودة مرتبطة بالنسخة الحالية فقط؛ لا يمكنه تعديل النسخة الرسمية أو اعتمادها.",
          });
        }
        const requestedWorkspacePayload = requestedEnvelope.schemaVersion === 8 &&
          isPlainObject(requestedEnvelope.workspace) && isPlainObject(requestedEnvelope.workspace.payload)
          ? requestedEnvelope.workspace.payload
          : null;
        const currentDecisions = currentPayload.gradingReleaseDecisions;
        const requestedDecisions = requestedPayload.gradingReleaseDecisions;
        const requestedWorkspaceDecisions = requestedWorkspacePayload?.gradingReleaseDecisions;
        const savedWorkspacePayload = isPlainObject(currentWorkspace) &&
          isPlainObject(currentWorkspace.payload) ? currentWorkspace.payload : currentPayload;
        if (gradingReleaseDecisionSignature(requestedDecisions) !==
              gradingReleaseDecisionSignature(currentDecisions) ||
            (requestedWorkspacePayload !== null &&
              gradingReleaseDecisionSignature(requestedWorkspaceDecisions) !==
                gradingReleaseDecisionSignature(savedWorkspacePayload.gradingReleaseDecisions))) {
          return reply(403, {
            error: "تحديد أو تعديل تفريغ المواد للتصحيح متاح لمدير النظام العام فقط.",
          });
        }
      }

      const { data: saved, error: saveError } = await db.rpc("exam_control_save_state", {
        p_expected_revision: expectedRevision,
        p_payload: savePayload,
        p_actor: principal.name,
      });
      if (saveError) throw new Error("Unable to save exam-control state");
      if (saved?.frozen === true) {
        return reply(423, {
          error: "قسم الاختبارات النهائية مجمّد. لم يتم حفظ أي تغيير.",
          is_frozen: true,
        });
      }
      if (saved?.ok !== true) {
        return reply(409, {
          error: "توجد نسخة أحدث من بيانات الكنترول على جهاز آخر. أعد تحميل الصفحة قبل إجراء أي تعديل.",
          revision: Number(saved?.revision || 0),
        });
      }
      const nextRevision = Number(saved.revision);
      return reply(200, { ok: true, revision: Number(saved.revision), updated_at: saved.updated_at });
    }

    if (body.action === "get_teacher_access") {
      const permissionOverrides = isPlainObject(principal.permissions.additionalAdminOverrides)
        ? principal.permissions.additionalAdminOverrides
        : {};
      const canManageTeacherPermissions = principal.isGeneralAdmin ||
        (principal.type === "admin" && (principal.permissions.teachers === true || permissionOverrides.teachers === true));
      if (!canManageTeacherPermissions) return reply(403, { error: "إدارة صلاحيات المعلمين متاحة للمخولين بذلك فقط." });
      const targetName = typeof body.principal_name === "string" ? body.principal_name.trim() : "";
      if (!targetName || targetName.length > 200) return reply(400, { error: "اسم المعلم غير صالح." });
      const { data: teacher, error: teacherError } = await db.from("teachers")
        .select("name,role,permissions").eq("name", targetName).maybeSingle();
      if (teacherError || !teacher || teacher.role !== "teacher") return reply(404, { error: "لم يتم العثور على حساب المعلم." });
      const access = await readTeacherAccess(targetName);
      const permissions = isPlainObject(teacher.permissions) ? teacher.permissions : {};
      const overrides = permissions.additionalAdmin === true && isPlainObject(permissions.additionalAdminOverrides)
        ? permissions.additionalAdminOverrides
        : {};
      const hasExplicitView = (permissions.additionalAdmin === true && Object.prototype.hasOwnProperty.call(overrides, "examFinalView")) ||
        Object.prototype.hasOwnProperty.call(permissions, "examFinalView");
      const hasExplicitControl = (permissions.additionalAdmin === true && Object.prototype.hasOwnProperty.call(overrides, "examFinalControl")) ||
        Object.prototype.hasOwnProperty.call(permissions, "examFinalControl");
      return reply(200, {
        principal_name: targetName,
        can_view: access.can_view === true,
        can_manage: access.can_manage === true,
        has_explicit_view: hasExplicitView,
        has_explicit_control: hasExplicitControl,
      });
    }

    if (body.action === "update_teacher_access") {
      if (!principal.isGeneralAdmin) return reply(403, { error: "إدارة صلاحيات الكنترول متاحة لمدير النظام فقط." });
      const targetName = typeof body.principal_name === "string" ? body.principal_name.trim() : "";
      if (body.can_manage === true) {
        return reply(403, { error: "إدارة كنترول الاختبارات مخصصة لمدير النظام العام فقط." });
      }
      const canView = body.can_view === true;
      if (!targetName || targetName.length > 200) return reply(400, { error: "اسم المعلم غير صالح." });
      const { data: teacher, error: teacherError } = await db.from("teachers")
        .select("name,role").eq("name", targetName).maybeSingle();
      if (teacherError || !teacher || teacher.role !== "teacher") return reply(404, { error: "لم يتم العثور على حساب المعلم." });

      const { data: updated, error: accessError } = await db.rpc("exam_control_set_teacher_access", {
        p_principal_name: targetName,
        p_can_view: canView,
        p_can_manage: false,
        p_actor: principal.name,
      });
      if (accessError || updated?.ok !== true) throw new Error("Unable to update exam-control access");
      return reply(200, { ok: true, principal_name: targetName, can_view: canView, can_manage: false });
    }

    return reply(400, { error: "Unknown exam-control action." });
  } catch (error) {
    console.error("Exam-control request failed", safeErrorCode(error));
    return reply(500, { error: "تعذر تنفيذ العملية في كنترول الاختبارات. لم يتم تأكيد الحفظ." });
  }
}

Deno.serve(async (req: Request) => {
  try { return await handle(req); }
  catch (error) {
    console.error("Exam-control handler failed", safeErrorCode(error));
    return reply(500, { error: "حدث خطأ داخلي في خدمة كنترول الاختبارات." });
  }
});