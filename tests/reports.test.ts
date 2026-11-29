import assert from "node:assert/strict";
import test from "node:test";
import { createReport, redactText, feedbackMessage } from "@shorts-factory/contracts/report";

test("report builder drops raw logs, environment variables and arbitrary objects", () => {
  const report = createReport({
    summary: "Cannot connect",
    description: "A button stopped working.",
    env: { PASSWORD: "example-only" },
    logs: ["private raw log"],
    footage_path: "private-file",
    studio: {
      connection: "connected",
      database: "ready",
      arbitrary: "not included",
    },
    recent_events: [
      {
        code: "connection_failed",
        at: new Date().toISOString(),
        raw_error: "not included",
      },
      { code: "arbitrary_log", at: "invalid" },
    ],
  });
  const text = JSON.stringify(report);
  assert.equal(text.includes("example-only"), false);
  assert.equal(text.includes("private raw log"), false);
  assert.equal(text.includes("private-file"), false);
  assert.equal(text.includes("not included"), false);
  assert.equal(report.recent_events.length, 1);
});

test("common credentials, local paths, email and URLs are redacted before sharing", () => {
  for (const value of [
    "token=example-only",
    "Bearer example-only",
    "password: example-only",
    "https://example.com/?token=example-only",
    "C:\\Users\\Example\\private.mp4",
    "/home/example/private.mp4",
    "person@example.com",
  ]) {
    assert.equal(redactText(value).includes(value), false, value);
  }
  assert.equal(
    createReport({ description: "x".repeat(10000) }).description.length,
    2000,
  );
});

test("reports tolerate malformed input and cap diagnostic history", () => {
  assert.equal(createReport(null).studio.database, "not_checked");
  assert.equal(
    createReport({ studio: { connection: "arbitrary" } }).studio.connection,
    "error",
  );
  const at = new Date().toISOString();
  assert.equal(
    createReport({
      recent_events: Array.from({ length: 100 }, () => ({
        code: "interface_error",
        at,
      })),
    }).recent_events.length,
    20,
  );
});


test('feedback shares the requested change and exact location as sanitized plain text',()=>{
  const report=createReport({location:'Library / Clips / soda / Healing setup',description:'Move the Keep button below the player. token=example-only',summary:'Move button',studio:{connection:'connected'}});
  const text=feedbackMessage(report);
  assert.ok(text.includes('Where: Library / Clips / soda / Healing setup'));
  assert.ok(text.includes('Move the Keep button below the player.'));
  assert.ok(text.includes('App version:'));
  assert.equal(text.includes('example-only'),false);
  assert.equal(createReport({location:'token=example-only'}).location.includes('example-only'),false);
  assert.ok(createReport({location:'x'.repeat(900)}).location.length<=500);
});
