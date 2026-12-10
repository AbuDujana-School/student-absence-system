import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const GENERAL_ADMIN_NAME = "مدير النظام العام";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function bearerToken(header: string | null): string | null {
  const match = /^Bearer ([a-f0-9]{64})$/i.exec((header || "").trim());
  return match ? match[1].toLowerCase() : null;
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

async function getAccess(principal: Principal) {
  if (principal.isGeneralAdmin) {
    return { can_view: true, can_manage: true, is_general_admin: true };
  }
  const teacherBackedPrincipal = principal.type === "teacher" || principal.type === "admin";
  if (!teacherBackedPrincipal) {
    return { can_view: false, can_manage: false, is_general_admin: false };
  }
  const access = await readTeacherAccess(principal.name);
  return {
    can_view: access.can_view === true,
    can_manage: false,
    is_general_admin: false,
  };
}

function validExamPayload(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value) || value.schemaVersion !== 6) return false;
  if (!Array.isArray(value.examSchedule) || value.examSchedule.length < 1 || value.examSchedule.length > 1000) return false;
  if (!Array.isArray(value.examStages) || value.examStages.length < 1 || value.examStages.length > 100) return false;

  const stageIds = new Set<string>();
  const committeeIds = new Set<number>();
  const stageById = new Map<string, Record<string, unknown>>();
  for (const rawStage of value.examStages) {
    if (!isPlainObject(rawStage) || typeof rawStage.id !== "string" || !rawStage.id.trim() ||
        typeof rawStage.label !== "string" || !rawStage.label.trim() ||
        !Array.isArray(rawStage.committeeNumbers) || rawStage.committeeNumbers.length < 1 ||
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
        !/^\\d{4}\\/\\d{2}\\/\\d{2}$/.test(String(rawExam.date || "")) ||
        !/^([01]\\d|2[0-3]):[0-5]\\d$/.test(String(rawExam.start || "")) ||
        !/^([01]\\d|2[0-3]):[0-5]\\d$/.test(String(rawExam.end || "")) ||
        !Number.isSafeInteger(rawExam.startMin) || !Number.isSafeInteger(rawExam.endMin) ||
        rawExam.endMin <= rawExam.startMin) return false;
    const stage = stageById.get(rawExam.stageId);
    if (!stage || stage.label !== rawExam.grade) return false;
    examIds.add(rawExam.id);
  }

  const teachers = value.teachers;
  if (!isPlainObject(teachers) || !Array.isArray(teachers.omani) || !Array.isArray(teachers.expat)) return false;
  if (teachers.omani.length + teachers.expat.length > 3000) return false;
  if (value.assignments !== null && value.assignments !== undefined && !Array.isArray(value.assignments)) return false;
  if (Array.isArray(value.assignments) && value.assignments.length > 5000) return false;
  return true;
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: "Invalid JSON request" }); }
  if (!isPlainObject(body) || typeof body.action !== "string") return reply(400, { error: "Invalid request" });

  const principal = await readPrincipal(req);
  if (!principal) return reply(401, { error: "انتهت جلسة الدخول أو تعذر التحقق منها. سجّل الدخول من تطبيق المدرسة مرة أخرى." });

  try {
    if (body.action === "get_access") {
      const access = await getAccess(principal);
      return reply(access.can_view ? 200 : 403, {
        ...access,
        principal: { type: principal.type, name: principal.name },
        error: access.can_view ? undefined : "لا تملك صلاحية الاطلاع على كنترول الاختبارات النهائية.",
      });
    }

    if (body.action === "get_state") {
      const access = await getAccess(principal);
      if (!access.can_view) return reply(403, { error: "لا تملك صلاحية الاطلاع على كنترول الاختبارات النهائية." });
      const { data, error } = await db.rpc("exam_control_fetch_state");
      if (error) throw new Error("Unable to read exam-control state");
      return reply(200, {
        payload: data?.payload ?? null,
        revision: Number(data?.revision || 0),
        updated_at: data?.updated_at ?? null,
        updated_by: data?.updated_by ?? null,
        can_manage: access.can_manage,
        principal: { type: principal.type, name: principal.name },
      });
    }

    if (body.action === "save_state") {
      const access = await getAccess(principal);
      if (!access.can_manage) return reply(403, { error: "هذه العملية متاحة لمن يملك صلاحية إدارة كنترول الاختبارات فقط." });
      if (!validExamPayload(body.payload)) return reply(400, { error: "بنية بيانات الكنترول غير صالحة." });
      const encoded = JSON.stringify(body.payload);
      if (encoded.length > 3_000_000) return reply(413, { error: "حجم بيانات الكنترول يتجاوز الحد المسموح." });
      const expectedRevision = body.expected_revision;
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        return reply(400, { error: "رقم إصدار البيانات غير صالح." });
      }

      const { data: saved, error: saveError } = await db.rpc("exam_control_save_state", {
        p_expected_revision: expectedRevision,
        p_payload: body.payload,
        p_actor: principal.name,
      });
      if (saveError) throw new Error("Unable to save exam-control state");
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
      if (!principal.isGeneralAdmin) return reply(403, { error: "إدارة صلاحيات الكنترول متاحة لمدير النظام فقط." });
      const targetName = typeof body.principal_name === "string" ? body.principal_name.trim() : "";
      if (!targetName || targetName.length > 200) return reply(400, { error: "اسم المعلم غير صالح." });
      const { data: teacher, error: teacherError } = await db.from("teachers")
        .select("name,role").eq("name", targetName).maybeSingle();
      if (teacherError || !teacher || teacher.role !== "teacher") return reply(404, { error: "لم يتم العثور على حساب المعلم." });
      const access = await readTeacherAccess(targetName);
      return reply(200, { principal_name: targetName, can_view: access.can_view === true, can_manage: access.can_manage === true });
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
    console.error("Exam-control request failed", error instanceof Error ? error.message : "unknown error");
    return reply(500, { error: "تعذر تنفيذ العملية في كنترول الاختبارات. لم يتم تأكيد الحفظ." });
  }
}

Deno.serve(async (req: Request) => {
  try { return await handle(req); }
  catch (error) {
    console.error("Exam-control handler failed", error instanceof Error ? error.message : "unknown error");
    return reply(500, { error: "حدث خطأ داخلي في خدمة كنترول الاختبارات." });
  }
});