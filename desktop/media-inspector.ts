import { Worker } from "node:worker_threads";
import type { VideoMetadata } from "../packages/contracts/src/library.js";

export function inspectVideo(
  file: string,
  workerFile: string,
  signal: AbortSignal,
): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("cancelled"));
      return;
    }
    const worker = new Worker(workerFile, {
      workerData: { file },
      execArgv: [],
      resourceLimits: {
        maxOldGenerationSizeMb: 128,
        maxYoungGenerationSizeMb: 32,
        stackSizeMb: 4,
      },
    });
    let settled = false;
    const finish = (error?: Error, value?: VideoMetadata) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      void worker.terminate().finally(() => {
        if (error) reject(error);
        else resolve(value!);
      });
    };
    const timer = setTimeout(
      () => finish(new Error("inspection_timeout")),
      20000,
    );
    const abort = () => finish(new Error("cancelled"));
    signal.addEventListener("abort", abort, { once: true });
    worker.once("message", (value) => {
      if (
        !value ||
        value.error ||
        !Number.isSafeInteger(value.duration_ms) ||
        value.duration_ms < 1 ||
        !Number.isInteger(value.width) ||
        !Number.isInteger(value.height)
      )
        finish(new Error("unsupported_video"));
      else finish(undefined, value as VideoMetadata);
    });
    worker.once("error", () => finish(new Error("unsupported_video")));
    worker.once("exit", () => {
      if (!settled) finish(new Error("unsupported_video"));
    });
  });
}
