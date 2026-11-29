import { open } from "node:fs/promises";
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import mediaInfoFactory from "mediainfo.js";
import type { VideoMetadata } from "../packages/contracts/src/library.js";

async function inspect() {
  const handle = await open(workerData.file, "r");
  const require = createRequire(__filename);
  let closeMedia = () => {};
  let answer: VideoMetadata | undefined;
  try {
    const media = await mediaInfoFactory({
      format: "object",
      full: false,
      coverData: false,
      locateFile: () => require.resolve("mediainfo.js/MediaInfoModule.wasm"),
    });
    closeMedia = () => media.close();
    let bytesRead = 0;
    const { size } = await handle.stat();
    const result = await media.analyzeData(size, async (length, offset) => {
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(length) ||
        length < 0 ||
        length > 16 * 1024 ** 2
      )
        throw new Error("Probe limits exceeded.");
      bytesRead += length;
      if (bytesRead > 64 * 1024 ** 2) throw new Error("Probe limits exceeded.");
      const data = Buffer.alloc(Math.min(length, Math.max(0, size - offset)));
      const read = await handle.read(data, 0, data.length, offset);
      return new Uint8Array(data.buffer, data.byteOffset, read.bytesRead);
    });
    const tracks = result.media?.track ?? [];
    const video = tracks.find((item) => item["@type"] === "Video");
    const general = tracks.find((item) => item["@type"] === "General");
    const audio = tracks.find((item) => item["@type"] === "Audio");
    if (!video) throw new Error("No video stream.");
    const duration = Number(video.Duration ?? general?.Duration);
    const width = Number(video.Width),
      height = Number(video.Height);
    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 32768 ||
      height > 32768
    )
      throw new Error("Invalid video metadata.");
    answer = {
      duration_ms: Math.round(duration * 1000),
      width,
      height,
      video_codec: String(video.Format ?? "Unknown").slice(0, 40),
      audio_codec: String(audio?.Format ?? "None").slice(0, 40),
      frame_rate: Number.isFinite(Number(video.FrameRate))
        ? Number(video.FrameRate)
        : 0,
    };
  } finally {
    try {
      closeMedia();
    } finally {
      await handle.close();
    }
  }
  parentPort!.postMessage(answer);
}
inspect().catch(() => {
  parentPort!.postMessage({ error: "unsupported_video" });
});
