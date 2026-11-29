import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import { migrate } from "../services/api/src/migrations.js";
import { createDatabase } from "../services/api/src/database.js";

// Use an empty disposable database only; never point this test at a real workspace.
const url = process.env.TEST_DATABASE_URL;
test(
  "PostgreSQL migrations are repeatable and enforce tenant/dedupe/lease constraints",
  { skip: !url },
  async (t) => {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 3000,
    });
    await client.connect();
    t.after(() => client.end());
    const existing = await client.query(
      "SELECT to_regclass('public.tenants') AS name",
    );
    assert.equal(
      existing.rows[0].name,
      null,
      "Use an empty disposable TEST_DATABASE_URL.",
    );
    await migrate(client);
    await migrate(client);
    assert.equal(
      (
        await client.query(
          "SELECT count(*)::int AS count FROM schema_migrations",
        )
      ).rows[0].count,
      1,
    );
    const database = createDatabase(url);
    t.after(() => database.close());
    assert.equal(await database.status(), "ready");
    const tenant = "00000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO tenants(id, name) VALUES ($1, $2)", [
      tenant,
      "Synthetic test",
    ]);
    const insert = `INSERT INTO jobs(id, tenant_id, kind, schema_version, dedupe_key, input, rights_version, placement)
    VALUES ($1, $2, 'render', 1, $3, '{}', 1, 'local_only')`;
    await client.query(insert, [
      "00000000-0000-4000-8000-000000000002",
      tenant,
      "same",
    ]);
    await assert.rejects(
      client.query(insert, [
        "00000000-0000-4000-8000-000000000003",
        tenant,
        "same",
      ]),
      { code: "23505" },
    );
    await assert.rejects(
      client.query(insert, [
        "00000000-0000-4000-8000-000000000004",
        "00000000-0000-4000-8000-000000000099",
        "other",
      ]),
      { code: "23503" },
    );
    await assert.rejects(client.query("UPDATE jobs SET state = 'leased'"), {
      code: "23514",
    });
    await assert.rejects(client.query("UPDATE jobs SET rights_version = 0"), {
      code: "23514",
    });
  },
);
