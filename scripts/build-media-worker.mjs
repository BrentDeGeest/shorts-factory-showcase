import { build } from "esbuild";
await build({
  entryPoints: ["desktop/media-worker.ts"],
  outfile: "desktop/media-worker.runtime.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["mediainfo.js"],
});
