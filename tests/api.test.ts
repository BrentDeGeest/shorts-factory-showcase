import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../services/api/src/app.js";
import { readConfig } from "../services/api/src/config.js";
import { createDatabase } from "../services/api/src/database.js";
import { validateError } from "@shorts-factory/contracts";

test("dashboard is available without a database but readiness is not claimed", async (t) => {
  const app = buildApp({ status: async () => "not_configured" });
  t.after(() => app.close());
  assert.equal((await app.inject("/health/live")).statusCode, 200);
  const readiness = await app.inject("/health/ready");
  assert.equal(readiness.statusCode, 503);
  assert.equal(readiness.json().database, "not_configured");
  const status = (await app.inject("/v1/system/status")).json();
  assert.equal(status.publishing, "disabled");
  assert.equal(status.cloud, "disabled");
  assert.equal(status.processing, "not_implemented");
});

test("missing migrations and an unavailable database do not report ready", async (t) => {
  for (const state of ["unavailable", "migration_required"] as const) {
    const app = buildApp({ status: async () => state });
    t.after(() => app.close());
    assert.equal((await app.inject("/health/ready")).statusCode, 503);
  }
  const app = buildApp({ status: async () => "ready" });
  t.after(() => app.close());
  assert.equal((await app.inject("/health/ready")).statusCode, 200);
});

test("no unauthenticated client can claim work or publish in M0", async (t) => {
  const app = buildApp({ status: async () => "ready" });
  t.after(() => app.close());
  const claim = await app.inject({
    method: "POST",
    url: "/v1/jobs/claim",
    payload: { tenant_id: "forged" },
  });
  assert.equal(claim.statusCode, 501);
  assert.equal(validateError(claim.json()), true);
  assert.equal(claim.json().error.code, "worker_not_enabled");
  const publish = await app.inject({
    method: "POST",
    url: "/v1/publication-intents/forged/dispatch",
    payload: {},
  });
  assert.equal(publish.statusCode, 404);
});

test("malformed requests and unexpected failures return sanitized contract errors", async (t) => {
  const app = buildApp({
    status: async () => {
      throw new Error("private connection detail");
    },
  });
  t.after(() => app.close());
  const failure = await app.inject("/health/ready");
  assert.equal(failure.statusCode, 500);
  assert.equal(validateError(failure.json()), true);
  assert.equal(failure.body.includes("private connection detail"), false);
  const malformed = await app.inject({
    method: "POST",
    url: "/v1/jobs/claim",
    headers: { "content-type": "application/json" },
    payload: "{broken",
  });
  assert.equal(malformed.statusCode, 400);
  assert.equal(validateError(malformed.json()), true);
});

test("configuration binds locally and rejects invalid ports and non-PostgreSQL URLs", () => {
  assert.equal(readConfig({}).host, "127.0.0.1");
  assert.equal(readConfig({ DESKTOP_APP: "1", PORT: "0" }).port, 0);
  for (const PORT of ["0", "65536", "abc", "1.5", ""])
    assert.throws(() => readConfig({ PORT }));
  assert.throws(() => readConfig({ DATABASE_URL: "https://example.com" }));
});

test("unconfigured database never attempts a connection", async () => {
  const database = createDatabase();
  assert.equal(await database.status(), "not_configured");
  await database.close();
});
