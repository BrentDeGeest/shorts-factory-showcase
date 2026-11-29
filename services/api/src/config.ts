export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.PORT ?? 3001);
  if (
    !Number.isInteger(port) ||
    port < (env.DESKTOP_APP === "1" ? 0 : 1) ||
    port > 65535
  )
    throw new Error("PORT must be between 1 and 65535.");
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl) {
    const url = new URL(databaseUrl);
    if (!["postgres:", "postgresql:"].includes(url.protocol))
      throw new Error("DATABASE_URL must use PostgreSQL.");
  }
  return { host: "127.0.0.1", port, databaseUrl };
}
