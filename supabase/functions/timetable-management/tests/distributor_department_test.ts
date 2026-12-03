import { resolveSubstitutionDistributorDepartmentName } from "../distributor_department.ts";

function assertEqual(actual: string, expected: string, message: string) {
  if (actual !== expected) throw new Error(message + ": expected " + expected + ", received " + actual);
}

Deno.test("saved reserve distributor resolves to the creator's department, not the absent teacher", () => {
  const directory = [
    { name: "منسق تجريبي", departmentName: "اللغة العربية", departmentId: "arabic" },
    { name: "معلم غائب تجريبي", departmentName: "العلوم", departmentId: "science" },
  ];
  assertEqual(
    resolveSubstitutionDistributorDepartmentName("منسق تجريبي", directory),
    "اللغة العربية",
    "The archive must show the distributor's department",
  );
});

Deno.test("distributor department resolver uses directory fallbacks and never guesses", () => {
  assertEqual(
    resolveSubstitutionDistributorDepartmentName("منسق آخر", [{ name: "منسق آخر", departmentId: "internal-uuid" }]),
    "",
    "An internal department id must never be displayed as a department name",
  );
  assertEqual(resolveSubstitutionDistributorDepartmentName("غير موجود", []), "", "Unknown creator");
  assertEqual(resolveSubstitutionDistributorDepartmentName("", [{ name: "اسم", departmentName: "قسم" }]), "", "Missing creator");
});
