import manifest from "../../../package.json" with { type: "json" };
export const eventCodes = [
  "connection_failed",
  "interface_error",
  "engine_stopped",
  "startup_failed",
  "import_failed",
  "import_cancelled",
] as const;
export type EventCode = (typeof eventCodes)[number];
export type DiagnosticEvent = { code: EventCode; at: string };
export type ProblemReport = {
  report_version: 1;
  report_id: string;
  created_at: string;
  app_version: string;
  summary: string;
  description: string;
  location: string;
  studio: { connection: string; database: string };
  recent_events: DiagnosticEvent[];
};

// Reports use an allowlist, not raw logs, stack traces, environment variables or request URLs.
export function redactText(value: unknown, max = 2000): string {
  if (typeof value !== "string") return "";
  return value
    .slice(0, max)
    .replace(/\b(?:Bearer\s+)[^\s,;]+/gi, "[redacted credential]")
    .replace(
      /\b(?:sk-ant-|sk-|gh[pousr]_|github_pat_|AKIA)[A-Za-z0-9_\-]{8,}/g,
      "[redacted credential]",
    )
    .replace(
      /\b(?:password|passwd|token|secret|api[_ -]?key|authorization)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "[redacted credential]",
    )
    .replace(/https?:\/\/[^\s<>]+/gi, "[redacted URL]")
    .replace(/[A-Z]:\\[^\r\n]+/gi, "[redacted local path]")
    .replace(/\/(?:Users|home|tmp|var)\/[^\s]+/g, "[redacted local path]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[redacted email]");
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const choice = (value: unknown, allowed: string[], fallback: string) =>
  typeof value === "string" && allowed.includes(value) ? value : fallback;

export function createReport(input: unknown): ProblemReport {
  const data = object(input);
  const studio = object(data.studio);
  const events = Array.isArray(data.recent_events) ? data.recent_events : [];
  return {
    report_version: 1,
    report_id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    app_version: manifest.version,
    summary: redactText(data.summary, 160) || "Problem in Shorts Factory",
    description: redactText(data.description),
    location: redactText(data.location,500) || 'App',
    studio: {
      connection: choice(
        studio.connection,
        ["loading", "connected", "error"],
        "error",
      ),
      database: choice(
        studio.database,
        [
          "ready",
          "not_configured",
          "unavailable",
          "migration_required",
          "not_checked",
        ],
        "not_checked",
      ),
    },
    recent_events: events.slice(-20).flatMap((value) => {
      const event = object(value);
      if (
        !eventCodes.includes(event.code as EventCode) ||
        typeof event.at !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(event.at) ||
        Number.isNaN(Date.parse(event.at))
      )
        return [];
      return [{ code: event.code as EventCode, at: event.at }];
    }),
  };
}

export function feedbackMessage(report:ProblemReport):string {
  return `Shorts Factory feedback\n\nWhere: ${report.location}\n\nWhat should change:\n${report.description || report.summary}\n\nApp version: ${report.app_version}\nApp status: ${report.studio.connection}\n${report.recent_events.length?`Recent issues: ${report.recent_events.map(e=>e.code).join(', ')}\n`:''}`;
}
