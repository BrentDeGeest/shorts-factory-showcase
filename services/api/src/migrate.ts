import pg from "pg";
import { readConfig } from "./config.js";
import { migrate } from "./migrations.js";

async function main() {
  const { databaseUrl } = readConfig();
  if (!databaseUrl) throw new Error("Database not configured.");
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 3000,
  });
  try {
    await client.connect();
    await migrate(client);
    console.log("Database migrations applied.");
  } finally {
    await client.end();
  }
}
main().catch(() => {
  console.error(
    "Migration failed. Check database setup and connectivity. Existing migrations must not be edited.",
  );
  process.exitCode = 1;
});
