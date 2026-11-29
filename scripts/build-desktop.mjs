import { build } from "esbuild";
await build({
  entryPoints: ["desktop/main.ts"],
  outfile: "desktop/main.runtime.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron", "electron-updater", "node:sqlite"],
});
await build({
  entryPoints: ["services/api/src/server.ts"],
  outfile: "services/api/src/server.runtime.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["fastify", "@fastify/static", "pg"],
});
console.log("Desktop launcher and local engine built.");
await import("./build-media-worker.mjs");
