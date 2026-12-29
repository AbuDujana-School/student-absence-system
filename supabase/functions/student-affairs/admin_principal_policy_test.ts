import { isAdditionalAdminTeacher } from "./admin_principal_policy.ts";

Deno.test("additional admin identity depends only on its dedicated marker and teacher role", () => {
  if (!isAdditionalAdminTeacher({ role: "teacher", permissions: { additionalAdmin: true } })) {
    throw new Error("Dedicated additional-admin marker was not recognized without the generic admin bit");
  }
  if (!isAdditionalAdminTeacher({ role: "teacher", permissions: { admin: false, additionalAdmin: true } })) {
    throw new Error("Generic admin=false must not disable the dedicated additional-admin identity");
  }
  if (isAdditionalAdminTeacher({ role: "teacher", permissions: { admin: true } })) {
    throw new Error("A teacher with only the generic admin bit was elevated");
  }
  if (isAdditionalAdminTeacher({ role: "custom", permissions: { additionalAdmin: true } })) {
    throw new Error("A custom principal was elevated");
  }
});


Deno.test("additional admin permission overrides disable only the explicitly selected capability", async () => {
  const { buildAdditionalAdminPermissions } = await import("./admin_principal_policy.ts");
  const result = buildAdditionalAdminPermissions({ role: "teacher", permissions: { admin: true, additionalAdmin: true, duty: false, additionalAdminOverrides: { morningAssemblyLateness: false } } });
  if (result.morningAssemblyLateness !== false) throw new Error("Explicit morning-lateness override was ignored");
  if (result.studentAffairs !== true || result.users !== true || result.reports !== true) throw new Error("Disabling one capability unexpectedly disabled other capabilities");
  if ("additionalAdminOverrides" in result) throw new Error("Override metadata leaked into effective permissions");
});


Deno.test("additional admin report and reserve capabilities are opt-in and independently overridable", async () => {
  const { buildAdditionalAdminPermissions } = await import("./admin_principal_policy.ts");
  const denied = buildAdditionalAdminPermissions({ role: "teacher", permissions: { admin: true, additionalAdmin: true } });
  if (denied.reportSubstitutionDistribution !== false || denied.reserve !== false) {
    throw new Error("Reserve and report capabilities must not be granted by the admin marker");
  }
  if (denied.admin !== false) {
    throw new Error("Additional-admin permissions must not project the legacy generic admin flag");
  }
  const granted = buildAdditionalAdminPermissions({ role: "teacher", permissions: {
    admin: true, additionalAdmin: true,
    additionalAdminOverrides: { reportSubstitutionDistribution: true, reserve: true },
  } });
  if (granted.reportSubstitutionDistribution !== true || granted.reserve !== true) {
    throw new Error("Explicit additional-admin capability overrides were ignored");
  }
});


Deno.test("additional admins receive the administrative-records portal only when explicitly granted", async () => {
  const { buildAdditionalAdminPermissions } = await import("../_shared/admin_principal_policy.ts");
  const denied = buildAdditionalAdminPermissions({ role: "teacher", permissions: { additionalAdmin: true } });
  if (denied.adminRecords !== false) throw new Error("Administrative records access must default to denied");

  const granted = buildAdditionalAdminPermissions({ role: "teacher", permissions: {
    additionalAdmin: true,
    adminRecords: true,
  } });
  if (granted.adminRecords !== true) throw new Error("The explicit administrative-records permission was not preserved");

  const overridden = buildAdditionalAdminPermissions({ role: "teacher", permissions: {
    additionalAdmin: true,
    adminRecords: true,
    additionalAdminOverrides: { adminRecords: false },
  } });
  if (overridden.adminRecords !== false) throw new Error("The explicit additional-admin override must take precedence");
});

Deno.test("additional-admin daily duty is separate from the legacy duty-management override", async () => {
  const { buildAdditionalAdminPermissions } = await import("./admin_principal_policy.ts");
  const daily = buildAdditionalAdminPermissions({
    role: "teacher",
    permissions: {
      additionalAdmin: true,
      duty: true,
      additionalAdminOverrides: { duty: false },
    },
  });
  if (daily.duty !== true) throw new Error("The stored permanent daily-duty assignment was not preserved");
  if (daily.dutyManagement !== false) throw new Error("The legacy disabled management override was not carried forward");

  const manager = buildAdditionalAdminPermissions({
    role: "teacher",
    permissions: {
      additionalAdmin: true,
      duty: false,
      additionalAdminOverrides: { duty: true },
    },
  });
  if (manager.duty !== false) throw new Error("The old management override was incorrectly converted into a daily assignment");
  if (manager.dutyManagement !== true) throw new Error("The legacy management grant was not mapped to dutyManagement");

  const explicitlyDenied = buildAdditionalAdminPermissions({
    role: "teacher",
    permissions: {
      additionalAdmin: true,
      duty: true,
      additionalAdminOverrides: { duty: true, dutyManagement: false },
    },
  });
  if (explicitlyDenied.duty !== true || explicitlyDenied.dutyManagement !== false) {
    throw new Error("The new explicit management override did not take priority over the legacy setting");
  }
});

Deno.test("only the General System Admin may grant or change academic-performance beneficiary scope", async () => {
  const { canMutateBeneficiaryAcademicScope } = await import("./beneficiary_academic_scope_policy.ts");
  const empty = {};
  if (!canMutateBeneficiaryAcademicScope(false, "create", null, { academicPerformance: false, academicPerformanceScope: "assigned" })) {
    throw new Error("A delegated administrator could not create an ordinary beneficiary without academic access");
  }
  if (canMutateBeneficiaryAcademicScope(false, "create", null, { academicPerformance: true, academicPerformanceScope: "assigned" })) {
    throw new Error("A delegated administrator created a beneficiary with academic entry enabled");
  }
  if (canMutateBeneficiaryAcademicScope(false, "create", null, { academicPerformance: false, academicPerformanceScope: "school_read" })) {
    throw new Error("A delegated administrator attached school-wide academic scope during creation");
  }
  if (canMutateBeneficiaryAcademicScope(false, "update", empty, { academicPerformance: true, academicPerformanceScope: "school_read" })) {
    throw new Error("A delegated administrator escalated an existing beneficiary to school-wide academic access");
  }
  if (!canMutateBeneficiaryAcademicScope(false, "update",
    { academicPerformance: true, academicPerformanceScope: "school_read",
      academicPerformanceExtraScopes: ["1/9\\u001fاللغة العربية"] },
    { academicPerformance: true, academicPerformanceScope: "school_read",
      academicPerformanceExtraScopes: ["1/9\\u001fاللغة العربية"], reports: true })) {
    throw new Error("An unrelated permission update was blocked despite preserving an active academic grant and manual scopes");
  }
  if (!canMutateBeneficiaryAcademicScope(false, "update",
    { academicPerformance: false, academicPerformanceScope: "assigned",
      additionalAdminOverrides: { academicPerformance: true, academicPerformanceScope: "school_read",
        academicPerformanceExtraScopes: ["1/12\\u001fاللغة العربية"] } },
    { academicPerformance: false, academicPerformanceScope: "assigned",
      additionalAdminOverrides: { academicPerformance: true, academicPerformanceScope: "school_read",
        academicPerformanceExtraScopes: ["1/12\\u001fاللغة العربية"], reports: true } })) {
    throw new Error("An unrelated nested override update was blocked despite preserving the nested academic grant");
  }
  if (!canMutateBeneficiaryAcademicScope(false, "update",
    { academicPerformance: false, academicPerformanceScope: "assigned" },
    { academicPerformance: false, academicPerformanceScope: "assigned", reports: true })) {
    throw new Error("An unrelated permission update was blocked when academic scope remained unchanged");
  }
  if (canMutateBeneficiaryAcademicScope(false, "create", null, {
    academicPerformance: false,
    academicPerformanceScope: "assigned",
    additionalAdminOverrides: { academicPerformance: true, academicPerformanceScope: "school_read" },
  })) {
    throw new Error("A delegated administrator bypassed the entry gate through additionalAdminOverrides during creation");
  }
  if (canMutateBeneficiaryAcademicScope(false, "update",
    { academicPerformance: false, academicPerformanceScope: "assigned", additionalAdminOverrides: {} },
    { academicPerformance: false, academicPerformanceScope: "assigned",
      additionalAdminOverrides: { academicPerformance: true, academicPerformanceScope: "school_read" } })) {
    throw new Error("A delegated administrator escalated access through nested additional-admin overrides");
  }
  if (canMutateBeneficiaryAcademicScope(false, "update",
    { academicPerformance: false, academicPerformanceScope: "assigned",
      additionalAdminOverrides: { academicPerformance: false, reports: false } },
    { academicPerformance: false, academicPerformanceScope: "assigned",
      additionalAdminOverrides: { academicPerformance: true, reports: true } })) {
    throw new Error("A delegated administrator changed the protected nested academic grant with another permission");
  }
  if (!canMutateBeneficiaryAcademicScope(false, "update",
    { academicPerformance: false, academicPerformanceScope: "assigned",
      additionalAdminOverrides: { academicPerformance: false, reports: false } },
    { academicPerformance: false, academicPerformanceScope: "assigned",
      additionalAdminOverrides: { academicPerformance: false, reports: true } })) {
    throw new Error("An unrelated nested override update was blocked while the academic grant stayed unchanged");
  }
  if (!canMutateBeneficiaryAcademicScope(true, "create", null, { academicPerformance: true, academicPerformanceScope: "school_read" }) ||
      !canMutateBeneficiaryAcademicScope(true, "update", empty, { academicPerformance: true, academicPerformanceScope: "school_read" })) {
    throw new Error("The General System Admin was incorrectly blocked from granting academic access");
  }
});

Deno.test("additional administrators preserve the independently granted duty-teacher-lateness report permission", async () => {
  const { buildAdditionalAdminPermissions } = await import("./admin_principal_policy.ts");
  const denied = buildAdditionalAdminPermissions({
    role: "teacher",
    permissions: { additionalAdmin: true },
  });
  if (denied.reportDutyTeacherLateness !== false) {
    throw new Error("The duty-teacher-lateness report must default to denied");
  }
  const granted = buildAdditionalAdminPermissions({
    role: "teacher",
    permissions: {
      additionalAdmin: true,
      additionalAdminOverrides: { reportDutyTeacherLateness: true },
    },
  });
  if (granted.reportDutyTeacherLateness !== true) {
    throw new Error("The explicit duty-teacher-lateness report grant was dropped from the effective session permissions");
  }
});
