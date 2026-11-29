import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

// Spawn executables directly rather than interpolating shell strings (also works on Windows).
const require = createRequire(import.meta.url);
const vite = path.join(
  path.dirname(
    require.resolve("vite/package.json", { paths: [path.resolve("apps/web")] }),
  ),
  "bin/vite.js",
);
const children = [];
let closing = false;
function stop(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill("SIGTERM");
  process.exitCode = code;
}
for (const args of [
  ["--import", "tsx", "services/api/src/server.ts"],
  [vite, "apps/web"],
]) {
  const child = spawn(process.execPath, args, {
    stdio: "inherit",
    env: process.env,
  });
  children.push(child);
  child.on("error", () => stop(1));
  child.on("exit", (code) => {
    if (!closing) stop(code ?? 1);
  });
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
