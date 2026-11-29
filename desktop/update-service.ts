import type { UpdateStatus } from "../packages/contracts/src/updates.js";
import { valid, gt } from "semver";

export const UPDATE_INTERVAL_MS = 5 * 60 * 1000;
type Engine = {
  on(event: string, listener: (value: any) => void): unknown;
  checkForUpdates(): Promise<any>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
};

export class UpdateService {
  private status: UpdateStatus;
  private enabled = false;
  private checking = false;
  private timer?: ReturnType<typeof setInterval>;
  private cancellation?: { cancel(): void };
  constructor(
    private engine: Engine,
    version: string,
    private changed: (status: UpdateStatus) => void,
    private schedule: typeof setInterval = setInterval,
    private unschedule: typeof clearInterval = clearInterval,
  ) {
    this.status = {
      phase: "needs_access",
      current_version: version,
      interval_minutes: 5,
      message: "Connect private updates once to keep your app up to date.",
    };
    engine.on("checking-for-update", () => {
      if (this.enabled && this.status.phase !== "ready")
        this.set({ phase: "checking", message: "Checking for updates…" });
    });
    engine.on("update-not-available", () => {
      if (this.enabled && this.status.phase !== "ready")
        this.set({
          phase: "current",
          checked_at: new Date().toISOString(),
          message: "You’re up to date.",
        });
    });
    engine.on("update-available", (value) => {
      if (!this.enabled) return;
      const version = value?.version;
      if (
        typeof version !== "string" ||
        !valid(version) ||
        !gt(version, this.status.current_version)
      ) {
        this.error();
        return;
      }
      // An update is already waiting: the same version again is nothing new; only a newer one replaces it.
      if (
        this.status.phase === "ready" &&
        this.status.next_version &&
        !gt(version, this.status.next_version)
      )
        return;
      this.set({
        phase: "downloading",
        next_version: version,
        percent: 0,
        checked_at: new Date().toISOString(),
        message:
          this.status.phase === "ready" && this.status.next_version
            ? `A newer version (${version}) is downloading. It replaces ${this.status.next_version}; restart when it is ready.`
            : "An update is downloading in the background.",
      });
    });
    engine.on("download-progress", (value) => {
      if (this.enabled && this.status.phase === "downloading")
        this.set({
          percent: Number.isFinite(value?.percent)
            ? Math.min(100, Math.max(0, value.percent))
            : 0,
        });
    });
    engine.on("update-downloaded", (value) => {
      if (
        this.enabled &&
        typeof value?.version === "string" &&
        valid(value.version) &&
        gt(value.version, this.status.current_version) &&
        // Never step back to an older download once a newer one was announced.
        (!this.status.next_version || !gt(this.status.next_version, value.version))
      )
        this.set({
          phase: "ready",
          next_version: value.version,
          percent: 100,
          message: "Update ready. Restart whenever you’re ready to use it.",
        });
    });
    engine.on("error", () => {
      // A failed re-check keeps the update that is already downloaded and ready.
      if (this.enabled && this.status.phase !== "ready") this.error();
    });
  }
  private set(change: Partial<UpdateStatus>) {
    this.status = { ...this.status, ...change };
    this.changed(this.snapshot());
  }
  private error() {
    this.set({
      phase: "error",
      message:
        "Couldn’t update. Check your connection and private access, then try again.",
    });
  }
  snapshot(): UpdateStatus {
    return { ...this.status };
  }
  start() {
    if (!this.timer)
      this.timer = this.schedule(() => {
        void this.check();
      }, UPDATE_INTERVAL_MS);
  }
  enable() {
    this.enabled = true;
    this.set({
      phase: "idle",
      message: "Private updates connected. Checking now…",
    });
    void this.check();
  }
  disconnect() {
    this.enabled = false;
    this.cancellation?.cancel();
    this.set({
      phase: "needs_access",
      next_version: undefined,
      percent: undefined,
      message: "Connect private updates once to keep your app up to date.",
    });
  }
  async check() {
    // A downloaded update does not stop checking: if something newer was released since, it replaces the
    // waiting one, so one restart always brings the latest version.
    if (!this.enabled || this.checking || this.status.phase === "downloading")
      return;
    this.checking = true;
    try {
      const result = await this.engine.checkForUpdates();
      this.cancellation = result?.cancellationToken;
      if (!this.enabled) this.cancellation?.cancel();
      // Re-checking while an update waits must not show "checking" in place of the ready update.
      // Updater owns the download; observe rejection so it cannot become an unhandled promise.
      if (result?.downloadPromise)
        void result.downloadPromise.catch(() => {
          if (this.enabled && this.status.phase !== "ready") this.error();
        });
    } catch {
      if (this.enabled && this.status.phase !== "ready") this.error();
    } finally {
      this.checking = false;
    }
  }
  install() {
    if (this.status.phase !== "ready") return false;
    this.engine.quitAndInstall(false, true);
    return true;
  }
  stop() {
    if (this.timer) this.unschedule(this.timer);
    this.timer = undefined;
  }
}
