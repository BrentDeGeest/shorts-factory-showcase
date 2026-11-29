import { ReleaseNotes } from "./ReleaseNotes.js";
import { useEffect, useRef, useState } from "react";
import type { UpdateStatus } from "@shorts-factory/contracts/updates";
import "./report.css";

export function UpdatesButton() {
  const bridge = window.shortsFactory;
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!bridge) return;
    let disposed = false;
    void bridge
      .getUpdateStatus()
      .then((value) => {
        if (!disposed) setStatus(value);
      })
      .catch(() => {});
    const unsubscribe = bridge.onUpdateStatus((value) => setStatus(value));
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [bridge]);
  if (!bridge) return null;
  return (
    <>
      <button
        className="report-trigger"
        onClick={() => dialog.current?.showModal()}
      >
        {status?.phase === "ready" ? "Update ready" : "Updates"}
      </button>
      <dialog
        ref={dialog}
        className="report-dialog"
        aria-labelledby="updates-title"
        onClose={() => setToken("")}
      >
        <div className="report-heading">
          <h2 id="updates-title">Keep your studio up to date.</h2>
          <button
            className="report-close"
            aria-label="Close updates"
            onClick={() => {
              setToken("");
              dialog.current?.close();
            }}
          >
            ×
          </button>
        </div>
        <p>
          Updates are checked when you open the app and every five minutes while
          it’s running. New versions download automatically. You choose when to
          restart.
        </p>
        <p role="status">
          <strong>{status?.message ?? "Reading update status…"}</strong>
        </p>
        {status?.current_version && (
          <p>
            Installed version: {status.current_version}
            {status.next_version ? ` · Available: ${status.next_version}` : ""}
          </p>
        )}
        <ReleaseNotes current={status?.current_version} next={status?.next_version} />
        {status?.phase === "downloading" && (
          <progress
            max={100}
            value={status.percent ?? 0}
            aria-label="Update download progress"
          />
        )}
        {status?.phase === "ready" && (
          <div className="report-actions">
            <button
              onClick={async () => {
                try {
                  await bridge.installUpdate();
                } catch {
                  setMessage("Couldn’t restart. Try again when you’re ready.");
                }
              }}
            >
              Restart and update
            </button>
          </div>
        )}
        {(status?.phase === "needs_access" || status?.phase === "error") && (
          <section>
            <h3>One-time private access</h3>
            <p>
              Your downloads are private. Create a read-only GitHub access token
              for <strong>BrentDeGeest/shorts-factory</strong>, then paste it
              below. It stays encrypted on this computer, outside reports.
            </p>
            <ol className="update-steps">
              <li>Open the GitHub setup page using the button below.</li>
              <li>
                Under Repository access, choose{" "}
                <strong>Only select repositories → shorts-factory</strong>.
              </li>
              <li>
                Keep <strong>Contents: Read-only</strong>, generate the token
                and copy it.
              </li>
            </ol>
            <div className="report-actions">
              <button
                onClick={() => {
                  void bridge
                    .openUpdateAccessHelp()
                    .catch(() =>
                      setMessage("Couldn’t open GitHub. Please try again."),
                    );
                }}
              >
                Open GitHub access setup
              </button>
            </div>
            <label>
              Private update access token
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                maxLength={255}
                onChange={(event) => setToken(event.target.value)}
                placeholder="Paste it here—not into a chat or report"
              />
            </label>
            <div className="report-actions update-actions">
              <button
                disabled={busy || !token.trim()}
                onClick={async () => {
                  setBusy(true);
                  setMessage("Connecting…");
                  try {
                    const result = await bridge.connectUpdates(token);
                    setToken("");
                    setMessage(
                      result.connected
                        ? "Connected. Future checks and downloads are automatic."
                        : (result.message ?? "Couldn’t connect. Try again."),
                    );
                  } catch {
                    setToken("");
                    setMessage("Couldn’t connect. Please try again.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? "Connecting…" : "Connect private updates"}
              </button>
            </div>
          </section>
        )}
        {status?.phase !== "needs_access" && (
          <div className="report-actions update-actions">
            <button
              disabled={
                busy ||
                status?.phase === "checking" ||
                status?.phase === "downloading"
              }
              onClick={() => {
                void bridge
                  .checkForUpdates()
                  .then(setStatus)
                  .catch(() => setMessage("Couldn’t check. Please try again."));
              }}
            >
              Check now
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                try {
                  setStatus(await bridge.disconnectUpdates());
                  setMessage("Private access removed from this computer.");
                } catch {
                  setMessage("Couldn’t disconnect. Please try again.");
                }
              }}
            >
              Disconnect private updates
            </button>
          </div>
        )}
        {message && (
          <p role="status" className="report-message">
            {message}
          </p>
        )}
        <p className="report-privacy">
          No subscription, AI service or report upload is involved. If access
          expires, reconnect here. The app keeps working while offline.
        </p>
      </dialog>
    </>
  );
}
