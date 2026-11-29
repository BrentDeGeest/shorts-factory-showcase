import { createReadStream, type ReadStream } from "node:fs";
import { Readable } from "node:stream";

export function byteRange(header: string | null, size: number) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  let start: number, end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix < 1) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start >= size ||
      end < start
    )
      return null;
    end = Math.min(size - 1, end);
  }
  return { start, end, partial: true };
}

export function mediaResponse(
  request: Request,
  media: { file: string; bytes: number; mime: string },
  track: (stream: ReadStream) => void,
) {
  if (!["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 405 });
  const range = byteRange(request.headers.get("range"), media.bytes);
  if (!range)
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${media.bytes}` },
    });
  const headers: Record<string, string> = {
    "Content-Type": media.mime,
    "Accept-Ranges": "bytes",
    "Content-Length": String(range.end - range.start + 1),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (range.partial)
    headers["Content-Range"] =
      `bytes ${range.start}-${range.end}/${media.bytes}`;
  if (request.method === "HEAD")
    return new Response(null, { status: range.partial ? 206 : 200, headers });
  const stream = createReadStream(media.file, {
    start: range.start,
    end: range.end,
  });
  track(stream);
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
    status: range.partial ? 206 : 200,
    headers,
  });
}
