import assert from "node:assert/strict";
import test from "node:test";
import { validateJob } from "@shorts-factory/contracts";

const valid = {
  schema_version: 1,
  job_id: "00000000-0000-4000-8000-000000000001",
  tenant_id: "00000000-0000-4000-8000-000000000002",
  kind: "render",
  dedupe_key: "render:1",
  input: { render_version_id: "00000000-0000-4000-8000-000000000003" },
  rights_version: 1,
  placement: "local_only",
  attempt: 1,
  fence: 1,
  trace_id: "example",
};

test("job envelopes reject unknown versions, missing rights, invalid placement and secret fields", () => {
  assert.equal(validateJob(valid), true);
  for (const change of [
    { schema_version: 2 },
    { rights_version: 0 },
    { placement: "anywhere" },
    { fence: -1 },
    { tenant_id: "invalid" },
    { input: {} },
    { refresh_token: "not-a-real-token" },
  ])
    assert.equal(
      validateJob({ ...valid, ...change }),
      false,
      JSON.stringify(change),
    );
  const { rights_version, ...missing } = valid;
  assert.equal(validateJob(missing), false);
});
