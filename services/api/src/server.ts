import { buildApp } from "./app.js";
import { readConfig } from "./config.js";
import { createDatabase } from "./database.js";
import { fileURLToPath } from "node:url";

async function main() {
  const config = readConfig();
  const database = createDatabase(config.databaseUrl);
  const desktop = process.env.DESKTOP_APP === "1";
  const app = buildApp(
    database,
    desktop
      ? {
          webRoot: fileURLToPath(
            new URL("../../../apps/web/dist/", import.meta.url),
          ),
        }
      : {},
  );
  app.addHook("onClose", () => database.close());
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void app.close().catch(() => {
        process.exitCode = 1;
      });
    });
  }
  const address = await app.listen({ host: config.host, port: config.port });
  if (desktop)
    console.log(
      `SHORTS_FACTORY_READY=${JSON.stringify({ port: Number(new URL(address).port) })}`,
    );
  else console.log(`Shorts Factory API: ${address}`);
}
main().catch(() => {
  console.error(
    "API startup failed. Check PORT, DATABASE_URL and whether the local port is already in use.",
  );
  process.exitCode = 1;
});
