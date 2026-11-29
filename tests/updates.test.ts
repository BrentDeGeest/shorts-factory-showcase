import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  UpdateService,
  UPDATE_INTERVAL_MS,
} from "../desktop/update-service.js";
import { UpdateAccess, verifyPrivateAccess } from "../desktop/update-access.js";

class FakeUpdater extends EventEmitter {
  checks = 0;
  installs = 0;
  result: any = {};
  async checkForUpdates() {
    this.checks++;
    return this.result;
  }
  quitAndInstall() {
    this.installs++;
  }
}

test("private updates wait for access, check immediately, then schedule every five minutes", async () => {
  const engine = new FakeUpdater();
  let tick: () => void = () => {};
  let delay = 0;
  let cleared = false;
  const schedule = ((callback: () => void, ms: number) => {
    tick = callback;
    delay = ms;
    return 1 as unknown as NodeJS.Timeout;
  }) as typeof setInterval;
  const clear = (() => {
    cleared = true;
  }) as typeof clearInterval;
  const service = new UpdateService(engine, "0.2.0", () => {}, schedule, clear);
  service.start();
  service.start();
  assert.equal(delay, 300000);
  assert.equal(delay, UPDATE_INTERVAL_MS);
  tick();
  await Promise.resolve();
  assert.equal(engine.checks, 0);
  service.enable();
  await Promise.resolve();
  assert.equal(engine.checks, 1);
  engine.emit("update-not-available", { version: "0.2.0" });
  tick();
  await Promise.resolve();
  assert.equal(engine.checks, 2);
  service.stop();
  assert.equal(cleared, true);
});

test("downloaded updates wait for an explicit restart and never install on the timer", async () => {
  const engine = new FakeUpdater();
  const service = new UpdateService(engine, "0.2.0", () => {});
  assert.equal(service.install(), false);
  service.enable();
  await Promise.resolve();
  engine.emit("update-available", { version: "0.2.1" });
  engine.emit("download-progress", { percent: 47 });
  assert.equal(service.snapshot().percent, 47);
  const checks = engine.checks;
  await service.check();
  assert.equal(engine.checks, checks);
  engine.emit("update-downloaded", { version: "0.2.1" });
  assert.equal(service.snapshot().phase, "ready");
  assert.equal(engine.installs, 0);
  await service.check();
  assert.equal(engine.installs, 0);
  assert.equal(service.install(), true);
  assert.equal(engine.installs, 1);
});

test("a newer release replaces a downloaded update, so one restart brings the latest version", async () => {
  const engine = new FakeUpdater();
  const service = new UpdateService(engine, "0.20.1", () => {});
  service.enable();
  await Promise.resolve();
  engine.emit("update-available", { version: "0.21.0" });
  engine.emit("update-downloaded", { version: "0.21.0" });
  assert.equal(service.snapshot().phase, "ready");
  // Five minutes later the app checks again even though 0.21.0 is waiting.
  const checks = engine.checks;
  await service.check();
  assert.equal(engine.checks, checks + 1, "checks continue while an update is ready");
  engine.emit("checking-for-update");
  engine.emit("update-available", { version: "0.21.0" });
  assert.equal(service.snapshot().phase, "ready", "the same version again changes nothing");
  engine.emit("update-available", { version: "0.22.0" });
  assert.equal(service.snapshot().phase, "downloading");
  assert.match(service.snapshot().message, /0\.22\.0.*replaces 0\.21\.0/);
  assert.equal(service.install(), false, "no restart while the newer one is half downloaded");
  engine.emit("update-downloaded", { version: "0.21.0" });
  assert.equal(service.snapshot().phase, "downloading", "an older download never wins");
  engine.emit("update-downloaded", { version: "0.22.0" });
  assert.deepEqual([service.snapshot().phase, service.snapshot().next_version], ["ready", "0.22.0"]);
  // A failed re-check keeps the ready update.
  engine.emit("error", new Error("offline"));
  assert.equal(service.snapshot().phase, "ready");
  assert.equal(service.install(), true);
});

test("errors expose no credentials, retries work, and disconnect blocks late events", async () => {
  const engine = new FakeUpdater();
  const service = new UpdateService(engine, "0.2.0", () => {});
  service.enable();
  await Promise.resolve();
  engine.emit("error", new Error("token=private-test-value"));
  assert.equal(service.snapshot().phase, "error");
  assert.equal(
    JSON.stringify(service.snapshot()).includes("private-test-value"),
    false,
  );
  await service.check();
  assert.equal(engine.checks, 2);
  service.disconnect();
  engine.emit("update-downloaded", { version: "0.2.1" });
  assert.equal(service.snapshot().phase, "needs_access");
  assert.equal(service.install(), false);
});

test("overlapping checks are suppressed and downgrade metadata is rejected", async () => {
  const engine = new FakeUpdater();
  let resolve: (value: unknown) => void = () => {};
  engine.result = new Promise((result) => {
    resolve = result;
  });
  const service = new UpdateService(engine, "0.2.0", () => {});
  service.enable();
  await service.check();
  assert.equal(engine.checks, 1);
  resolve({});
  await Promise.resolve();
  engine.emit("update-available", { version: "0.1.0" });
  assert.equal(service.snapshot().phase, "error");
  assert.equal(service.install(), false);
});

test("private access is encrypted at rest, removable, and never falls back to plaintext", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "shorts-update-access-"),
  );
  try {
    const fakeEncryption = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) =>
        Buffer.from(value.split("").reverse().join("")),
      decryptString: (value: Buffer) =>
        value.toString().split("").reverse().join(""),
    };
    const access = new UpdateAccess(directory, fakeEncryption);
    const token = "github_pat_" + "example".repeat(6);
    await access.save(token);
    assert.equal(
      (
        await readFile(path.join(directory, "private-update-access.bin"))
      ).includes(Buffer.from(token)),
      false,
    );
    assert.equal(await access.load(), token);
    await access.remove();
    assert.equal(await access.load(), null);
    const unavailable = new UpdateAccess(directory, {
      ...fakeEncryption,
      isEncryptionAvailable: () => false,
    });
    await assert.rejects(unavailable.save(token));
    assert.equal(await unavailable.load(), null);
  } finally {
    assert.equal(path.dirname(directory), os.tmpdir());
    assert.equal(
      path.basename(directory).startsWith("shorts-update-access-"),
      true,
    );
    await rm(directory, { recursive: true, force: true });
  }
});

test("private access verification uses only the fixed private release endpoint and never redirects credentials", async () => {
  const token = "github_pat_" + "example".repeat(6);
  let requestCount = 0;
  const request = (async (url: string, options: RequestInit) => {
    requestCount++;
    assert.equal(
      url,
      "https://api.github.com/repos/BrentDeGeest/shorts-factory/releases/latest",
    );
    assert.equal(options.redirect, "error");
    assert.equal(
      (options.headers as Record<string, string>).Authorization,
      `Bearer ${token}`,
    );
    return { ok: true } as Response;
  }) as typeof fetch;
  assert.equal(await verifyPrivateAccess(token, request), token);
  await assert.rejects(verifyPrivateAccess("not-a-token", request));
  assert.equal(requestCount, 1);
});
