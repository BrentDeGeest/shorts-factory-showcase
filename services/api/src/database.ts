import pg from "pg";
import type { SystemStatus } from "@shorts-factory/contracts";

export type DatabaseState = SystemStatus["database"];
export function createDatabase(url?: string) {
  const pool = url
    ? new pg.Pool({
        connectionString: url,
        max: 3,
        connectionTimeoutMillis: 1500,
        query_timeout: 1500,
      })
    : undefined;
  // Idle-client errors must not terminate the local dashboard process.
  pool?.on("error", () => {});
  return {
    async status(): Promise<DatabaseState> {
      if (!pool) return "not_configured";
      try {
        const result = await pool.query(
          "SELECT to_regclass('public.schema_migrations') AS table_name",
        );
        if (!result.rows[0].table_name) return "migration_required";
        const applied = await pool.query(
          "SELECT version FROM schema_migrations WHERE version = $1",
          ["001_initial.sql"],
        );
        return applied.rowCount === 1 ? "ready" : "migration_required";
      } catch {
        return "unavailable";
      }
    },
    async close() {
      await pool?.end();
    },
  };
}
