import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const routes = JSON.parse(await readFile(new URL("../_routes.json", import.meta.url), "utf8"));
const expectedRoutes = [
  "/admin-login-diagnostics",
  "/admin-login-diagnostics.html",
  "/backups",
  "/backups/*",
  "/supabase",
  "/supabase/*",
  "/tests",
  "/tests/*",
];

test("Cloudflare invokes Functions only for the known private routes", () => {
  assert.equal(routes.version, 1);
  assert.deepEqual(routes.include, expectedRoutes);
  assert.deepEqual(routes.exclude, []);
  assert.equal(routes.include.includes("/*"), false);
  assert.equal(routes.include.includes("/"), false);
});

test("each private route handler returns 404 and never falls through to a static asset", async () => {
  const handlers = [
    "../functions/admin-login-diagnostics.js",
    "../functions/admin-login-diagnostics.html.js",
    "../functions/backups/_middleware.js",
    "../functions/supabase/_middleware.js",
    "../functions/tests/_middleware.js",
  ];
  for (const relative of handlers) {
    const source = await readFile(new URL(relative, import.meta.url), "utf8");
    const executable = source.replace("export function onRequest()", "function onRequest()");
    assert.notEqual(executable, source, "missing Pages Function export in " + relative);
    const onRequest = new Function("Response", executable + "\nreturn onRequest;")(Response);
    let nextCalled = false;
    const response = await onRequest({
      request: new Request("https://example.invalid/private"),
      next: async () => {
        nextCalled = true;
        return new Response("static private asset", { status: 200 });
      },
    });
    assert.equal(response.status, 404, relative);
    assert.equal(await response.text(), "Not Found", relative);
    assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(nextCalled, false, "private static asset must never be served: " + relative);
  }
});
