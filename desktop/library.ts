import { YoutubeError, youtubeMessages } from './youtube.js';
import { videoLink } from './video-link.js';
import { DatabaseSync } from "node:sqlite";
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  open,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  readdir,
  lstat,
} from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import type {
  ImportProgress,
  LibrarySnapshot,
  LibraryVideo,
  VideoMetadata,
  VideoSelection,
} from "../packages/contracts/src/library.js";

const extensions = new Set([".mp4", ".m4v", ".mov", ".mkv", ".webm"]);
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class LibraryError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
const errors: Record<string, string> = {
  invalid_selection:
    "Choose your video again. The file selection is no longer available.",
  unsupported_video:
    "We couldn’t read this video. Choose a finished MP4, MOV, MKV or WebM recording with a valid video track.",
  source_changed:
    "This recording changed during import. Finish recording or copying it, then try again.",
  no_space:
    "There isn’t enough free space for a local copy. Free some space and try again.",
  busy: "Another recording is importing. Wait for it to finish or cancel it first.",
  cancelled: "Import cancelled. Your original recording is unchanged.",
  inspection_timeout:
    "Reading this video took too long. Try another recording or report the problem.",
  unavailable:
    "This recording is unavailable.",
  import_failed:
    "The video couldn’t be imported. Your original is unchanged. Try again or report the problem.",
};
export function libraryFailure(error: unknown) {
  const code =
    error instanceof LibraryError || error instanceof YoutubeError
      ? error.code
      : error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOSPC"
        ? "no_space"
        : "import_failed";
  return {
    ok: false as const,
    code,
    message: code === "link_url" && error instanceof YoutubeError ? error.message : errors[code] ?? youtubeMessages[code] ?? errors.import_failed,
  };
}
type PendingSelection = VideoSelection & {
  file: string;
  ino: number;
  mtime: number;
  created: number;
  extension: string;
};
type Options = {
  directory: string;
  inspect(file: string, signal: AbortSignal): Promise<VideoMetadata>;
  changed(): void;
  progress(value: ImportProgress): void;
  invalidate(id: string): void;
  availableBytes?(): Promise<number>;
  download?(url: string, directory: string, signal: AbortSignal, progress: (percent: number) => void): Promise<{file: string; title: string}>;
};

export class LocalLibrary {
  private db: DatabaseSync;
  private mediaDirectory: string;
  private selections = new Map<string, PendingSelection>();
  private controller?: AbortController;
  private running?: Promise<void>;
  private current: ImportProgress | null = null;
  private closed = false;
  private constructor(private options: Options) {
    this.mediaDirectory = path.join(options.directory, "media");
    this.db = new DatabaseSync(path.join(options.directory, "library.sqlite"));
    try {
      const schemaVersion = Number(
        this.db.prepare("PRAGMA user_version").get()?.user_version ?? 0,
      );
      if (schemaVersion > 2) {
        throw new Error("This library needs a newer app version.");
      }
      this.db
        .exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1500;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, name TEXT NOT NULL, extension TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes>0), sha256 TEXT,
        duration_ms INTEGER, width INTEGER, height INTEGER, video_codec TEXT, audio_codec TEXT, frame_rate REAL,
        state TEXT NOT NULL CHECK(state IN ('importing','ready','revoked','error','cancelled','duplicate','removed')), created_at TEXT NOT NULL, imported_at TEXT, source_type TEXT NOT NULL DEFAULT 'file', source_url TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS media_hash ON media(sha256) WHERE state IN ('ready','revoked');
      CREATE TABLE IF NOT EXISTS import_jobs(id TEXT PRIMARY KEY, media_id TEXT NOT NULL REFERENCES media(id), phase TEXT NOT NULL, percent INTEGER NOT NULL, message TEXT NOT NULL, result_id TEXT);
      CREATE TABLE IF NOT EXISTS audit_events(id INTEGER PRIMARY KEY, media_id TEXT NOT NULL REFERENCES media(id), action TEXT NOT NULL, at TEXT NOT NULL);
      `);
      const columns = this.db.prepare('PRAGMA table_info(media)').all().map(row => row.name);
      if (!columns.includes('source_type')) this.db.exec("ALTER TABLE media ADD COLUMN source_type TEXT NOT NULL DEFAULT 'file'");
      if (!columns.includes('source_url')) this.db.exec('ALTER TABLE media ADD COLUMN source_url TEXT');
      this.db.exec("UPDATE media SET state='ready' WHERE state='revoked'; PRAGMA user_version=2; COMMIT;");
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  static async create(options: Options) {
    await mkdir(path.join(options.directory, "media"), { recursive: true });
    const library = new LocalLibrary(options);
    try {
      await library.recover();
    } catch (error) {
      library.close();
      throw error;
    }
    return library;
  }
  get busy() {
    return !!this.running;
  }
  private audit(id: string, action: string) {
    this.db
      .prepare("INSERT INTO audit_events(media_id,action,at) VALUES(?,?,?)")
      .run(id, action, new Date().toISOString());
  }
  private async recover() {
    const incoming = path.join(this.options.directory, 'incoming');
    await mkdir(incoming, {recursive:true});
    for (const item of await readdir(incoming,{withFileTypes:true})) {
      const target = path.resolve(incoming,item.name);
      if (item.isDirectory() && uuid.test(item.name) && path.dirname(target) === path.resolve(incoming)) await rm(target,{recursive:true,force:true});
    }
    // Only our own known partial files can be cleaned; never touch source recordings.
    for (const file of await readdir(this.mediaDirectory))
      if (/^[0-9a-f-]{36}\.partial$/.test(file))
        await rm(path.join(this.mediaDirectory, file), { force: true });
    for (const row of this.db
      .prepare(
        "SELECT id,extension FROM media WHERE state NOT IN ('ready','revoked')",
      )
      .all()) {
      if (uuid.test(String(row.id)) && extensions.has(String(row.extension)))
        await rm(
          path.join(
            this.mediaDirectory,
            String(row.id) + String(row.extension),
          ),
          { force: true },
        );
    }
    this.db.exec(
      "UPDATE import_jobs SET phase='complete',percent=100,result_id=media_id,message='Your recording is ready. The original hasn’t been changed.' WHERE phase IN ('downloading','copying','inspecting') AND media_id IN (SELECT id FROM media WHERE state='ready'); UPDATE media SET state='error' WHERE state='importing'; UPDATE import_jobs SET phase='error', message='Import was interrupted. Choose the recording again; your original is unchanged.' WHERE phase IN ('downloading','copying','inspecting')",
    );
    const last = this.db
      .prepare("SELECT * FROM import_jobs ORDER BY rowid DESC LIMIT 1")
      .get();
    if (last) {
      const result = last.result_id
        ? this.db
            .prepare("SELECT state FROM media WHERE id=?")
            .get(last.result_id)
        : undefined;
      if (last.phase !== "complete" || result?.state === "ready")
        this.current = this.job(last);
    }
  }
  private job(row: Record<string, any>): ImportProgress {
    return {
      job_id: row.id,
      phase: row.phase,
      percent: row.percent,
      message: row.message,
      ...(row.result_id ? { result_id: row.result_id } : {}),
    };
  }
  snapshot(): LibrarySnapshot {
    const rows = this.db
      .prepare(
        "SELECT m.* FROM media m WHERE m.state='ready' ORDER BY m.created_at DESC",
      )
      .all();
    return {
      videos: rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        bytes: Number(row.bytes),
        status: "ready" as const,
        source_type: row.source_type === "youtube" ? "youtube" as const : row.source_type === "direct" ? "direct" as const : "file" as const,
        source_url: row.source_url ? String(row.source_url) : undefined,
        imported_at: String(row.imported_at),
        duration_ms: Number(row.duration_ms),
        width: Number(row.width),
        height: Number(row.height),
        video_codec: String(row.video_codec),
        audio_codec: String(row.audio_codec),
        frame_rate: Number(row.frame_rate),
        preview_url: `studio-media://library/${row.id}`,
      })),
      current_import: this.current ? { ...this.current } : null,
    };
  }
  async select(file: string): Promise<VideoSelection> {
    // Only the main-process native file picker calls this; renderer input is never a path.
    const resolved = await realpath(file);
    if (
      resolved.startsWith("\\\\") ||
      resolved.startsWith("//") ||
      !extensions.has(path.extname(resolved).toLowerCase())
    )
      throw new LibraryError("unsupported_video", errors.unsupported_video);
    const details = await stat(resolved);
    if (!details.isFile() || details.size < 1 || details.size > 500 * 1024 ** 3)
      throw new LibraryError("unsupported_video", errors.unsupported_video);
    for (const [id, item] of this.selections)
      if (Date.now() - item.created > 15 * 60 * 1000)
        this.selections.delete(id);
    if (this.selections.size >= 10) this.selections.clear();
    const value: PendingSelection = {
      selection_id: randomUUID(),
      name: path
        .basename(resolved)
        .replace(/[\x00-\x1f]/g, "")
        .slice(0, 200),
      bytes: details.size,
      file: resolved,
      ino: details.ino,
      mtime: details.mtimeMs,
      created: Date.now(),
      extension: path.extname(resolved).toLowerCase(),
    };
    this.selections.set(value.selection_id, value);
    return {
      selection_id: value.selection_id,
      name: value.name,
      bytes: value.bytes,
    };
  }
  private begin(name: string, extension: string, bytes: number, source?: {url: string; type: string}) {
    if (this.busy) throw new LibraryError('busy', errors.busy);
    const id = randomUUID(), jobId = randomUUID(), now = new Date().toISOString();
    const phase = source ? 'downloading' : 'copying';
    const message = source ? 'Downloading your video…' : 'Making your local copy…';
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare("INSERT INTO media(id,name,extension,bytes,state,created_at,source_type,source_url) VALUES(?,?,?,?,'importing',?,?,?)").run(id,name,extension,bytes,now,source?.type ?? 'file',source?.url ?? null);
      this.db.prepare('INSERT INTO import_jobs VALUES(?,?,?,?,?,NULL)').run(jobId,id,phase,0,message);
      this.audit(id,'import_started'); this.db.exec('COMMIT');
    } catch(error) { this.db.exec('ROLLBACK'); throw error; }
    this.controller = new AbortController();
    this.current = { job_id: jobId, phase, percent: 0, message };
    this.options.progress(this.current);
    return id;
  }
  private launch(id: string, operation: (signal: AbortSignal) => Promise<void>) {
    this.running = operation(this.controller!.signal).catch(error => {
      const failure = libraryFailure(error);
      // If journaling itself failed (for example a full disk), still return a
      // sanitized terminal state without an unhandled rejection.
      try {
        this.db.prepare("UPDATE media SET state='error' WHERE id=?").run(id);
        this.progress({ phase: 'error', message: failure.message });
      } catch {
        this.current = { ...this.current!, phase: 'error', message: failure.message };
        this.options.progress({ ...this.current });
      }
    }).finally(() => { this.running = undefined; this.controller = undefined; this.options.changed(); });
    return { ...this.current! };
  }
  start(input: unknown) {
    const data = input && typeof input === 'object' ? input as Record<string,unknown> : {};
    const selection = typeof data.selection_id === 'string' ? this.selections.get(data.selection_id) : undefined;
    if (!selection || Date.now() - selection.created > 15 * 60 * 1000) throw new LibraryError('invalid_selection',errors.invalid_selection);
    const id = this.begin(selection.name, selection.extension, selection.bytes);
    this.selections.delete(selection.selection_id);
    return this.launch(id, signal => this.perform(id, selection, signal));
  }
  startLink(input: unknown) {
    const link = videoLink(input);
    if (!this.options.download) throw new YoutubeError('youtube_tools',youtubeMessages.youtube_tools);
    const stored = new URL(link.url); stored.search = ''; stored.hash = '';
    const id = this.begin('Linked video',link.extension,1,{type:link.type,url:link.type === 'youtube' ? link.url : stored.href});
    return this.launch(id,signal => this.performLink(id,link.url,signal));
  }
  private async performLink(id: string, url: string, signal: AbortSignal) {
    const incoming = path.resolve(this.options.directory,'incoming');
    const directory = path.resolve(incoming,id);
    if (!uuid.test(id) || path.dirname(directory) !== incoming) throw new Error('Invalid download directory');
    await mkdir(directory,{recursive:true});
    try {
      const result = await this.options.download!(url,directory,signal,percent => {
        const value = Math.floor(Math.min(100,Math.max(0,percent)) * .7);
        if (this.current!.percent !== value) this.progress({percent:value});
      });
      signal.throwIfAborted();
      const resolved = await realpath(result.file);
      if (path.dirname(resolved) !== await realpath(directory) || !(await lstat(result.file)).isFile()) throw new Error('Invalid downloaded file');
      const picked = await this.select(resolved);
      const selection = this.selections.get(picked.selection_id)!;
      this.selections.delete(picked.selection_id);
      selection.name = result.title.replace(/[\x00-\x1f]/g,'').slice(0,200) || 'Linked video';
      this.db.prepare('UPDATE media SET name=?,extension=?,bytes=? WHERE id=?').run(selection.name,selection.extension,selection.bytes,id);
      this.progress({phase:'copying',percent:70,message:'Adding the video to your library…'});
      await this.perform(id,selection,signal,70);
    } catch(error) {
      const failure = libraryFailure(signal.aborted ? new YoutubeError('cancelled','Download cancelled.') : error);
      this.db.prepare('UPDATE media SET state=? WHERE id=?').run(signal.aborted ? 'cancelled' : 'error',id);
      this.progress({phase:signal.aborted ? 'cancelled' : 'error',message:failure.message});
    } finally { await rm(directory,{recursive:true,force:true}).catch(() => {}); }
  }
  private progress(change: Partial<ImportProgress>) {
    this.current = { ...this.current!, ...change };
    this.db
      .prepare(
        "UPDATE import_jobs SET phase=?,percent=?,message=?,result_id=? WHERE id=?",
      )
      .run(
        this.current.phase,
        this.current.percent,
        this.current.message,
        this.current.result_id ?? null,
        this.current.job_id,
      );
    this.options.progress({ ...this.current });
  }
  private async perform(
    id: string,
    selection: PendingSelection,
    signal: AbortSignal,
    offset = 0,
  ) {
    const partial = path.join(this.mediaDirectory, id + ".partial");
    const final = path.join(this.mediaDirectory, id + selection.extension);
    let promoted = false;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const space = this.options.availableBytes
        ? await this.options.availableBytes()
        : await statfs(this.mediaDirectory).then(
            (value) => value.bavail * value.bsize,
          );
      if (space < selection.bytes + 64 * 1024 ** 2)
        throw new LibraryError("no_space", errors.no_space);
      signal.throwIfAborted();
      handle = await open(selection.file, "r");
      const before = await handle.stat();
      if (
        !before.isFile() ||
        before.ino !== selection.ino ||
        before.size !== selection.bytes ||
        before.mtimeMs !== selection.mtime
      )
        throw new LibraryError("source_changed", errors.source_changed);
      const hash = createHash("sha256");
      let copied = 0;
      let lastPercent = -1;
      const meter = new Transform({
        transform: (chunk, _encoding, done) => {
          try {
            hash.update(chunk);
            copied += chunk.length;
            const percent = Math.min(
              89,
              offset + Math.floor((copied / selection.bytes) * (89 - offset)),
            );
            if (percent !== lastPercent) {
              lastPercent = percent;
              this.progress({ percent });
            }
            done(null, chunk);
          } catch (error) {
            done(error as Error);
          }
        },
      });
      await pipeline(
        handle.createReadStream({ autoClose: false }),
        meter,
        createWriteStream(partial, { flags: "wx", mode: 0o600, flush: true }),
        { signal },
      );
      const after = await handle.stat();
      await handle.close();
      handle = undefined;
      if (
        copied !== selection.bytes ||
        after.size !== selection.bytes ||
        after.mtimeMs !== selection.mtime
      )
        throw new LibraryError("source_changed", errors.source_changed);
      const checksum = hash.digest("hex");
      const duplicate = this.db
        .prepare(
          "SELECT id FROM media WHERE sha256=? AND state IN ('ready','revoked')",
        )
        .get(checksum);
      if (duplicate) {
        signal.throwIfAborted();
        const result = String(duplicate.id);
        this.db.prepare("UPDATE media SET state='duplicate' WHERE id=?").run(id);
        this.audit(result,'duplicate_import');
        await rm(partial, { force: true });
        this.progress({
          phase: "complete",
          percent: 100,
          result_id: result,
          message:
            "This recording is already in your library.",
        });
        return;
      }
      this.progress({
        phase: "inspecting",
        percent: 92,
        message: "Reading video details…",
      });
      let metadata: VideoMetadata;
      try {
        metadata = await this.options.inspect(partial, signal);
      } catch (error) {
        const code = signal.aborted
          ? "cancelled"
          : error instanceof Error && error.message === "inspection_timeout"
            ? "inspection_timeout"
            : "unsupported_video";
        throw new LibraryError(code, errors[code]);
      }
      signal.throwIfAborted();
      await rename(partial, final);
      promoted = true;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db
          .prepare(
            "UPDATE media SET sha256=?,duration_ms=?,width=?,height=?,video_codec=?,audio_codec=?,frame_rate=?,state='ready',imported_at=? WHERE id=?",
          )
          .run(
            checksum,
            metadata.duration_ms,
            metadata.width,
            metadata.height,
            metadata.video_codec,
            metadata.audio_codec,
            metadata.frame_rate,
            new Date().toISOString(),
            id,
          );
        this.audit(id, "import_completed");
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
      this.progress({
        phase: "complete",
        percent: 100,
        result_id: id,
        message: "Your recording is ready. The original hasn’t been changed.",
      });
    } catch (error) {
      const cancelled = signal.aborted;
      const failure = libraryFailure(
        cancelled ? new LibraryError("cancelled", errors.cancelled) : error,
      );
      this.db
        .prepare("UPDATE media SET state=? WHERE id=?")
        .run(cancelled ? "cancelled" : "error", id);
      this.audit(id, cancelled ? "import_cancelled" : "import_failed");
      this.progress({
        phase: cancelled ? "cancelled" : "error",
        message: failure.message,
      });
      if (promoted) await rm(final, { force: true }).catch(() => {});
    } finally {
      await handle?.close().catch(() => {});
      await rm(partial, { force: true }).catch(() => {});
    }
  }
  async cancel() {
    this.controller?.abort();
    await this.running;
  }
  async waitForIdle() {
    await this.running;
  }
  async media(id: string) {
    if (!uuid.test(id))
      throw new LibraryError("unavailable", errors.unavailable);
    const row = this.db
      .prepare(
        "SELECT m.extension,m.bytes FROM media m WHERE m.id=? AND m.state='ready'",
      )
      .get(id);
    if (!row) throw new LibraryError("unavailable", errors.unavailable);
    if (!extensions.has(String(row.extension)))
      throw new LibraryError("unavailable", errors.unavailable);
    const file = path.join(this.mediaDirectory, id + String(row.extension));
    if (!(await lstat(file)).isFile())
      throw new LibraryError("unavailable", errors.unavailable);
    const resolved = await realpath(file);
    const details = await stat(resolved);
    if (
      path.dirname(resolved) !== (await realpath(this.mediaDirectory)) ||
      !details.isFile() ||
      details.size !== Number(row.bytes)
    )
      throw new LibraryError("unavailable", errors.unavailable);
    const mime =
      row.extension === ".webm"
        ? "video/webm"
        : row.extension === ".mkv"
          ? "video/x-matroska"
          : row.extension === ".mov"
            ? "video/quicktime"
            : "video/mp4";
    return { file: resolved, bytes: details.size, mime };
  }
  async remove(id: string) {
    if (!uuid.test(id)) throw new LibraryError('unavailable',errors.unavailable);
    const row = this.db.prepare("SELECT extension FROM media WHERE id=? AND state='ready'").get(id);
    if (!row || !extensions.has(String(row.extension))) throw new LibraryError('unavailable',errors.unavailable);
    this.db.prepare("UPDATE media SET state='cancelled' WHERE id=?").run(id);
    this.options.invalidate(id);
    try {
      await rm(path.join(this.mediaDirectory,id + String(row.extension)),{force:true});
      this.db.prepare("UPDATE media SET state='removed' WHERE id=?").run(id);
      this.audit(id,'local_copy_removed');
      if (this.current?.result_id === id) this.current = null;
    } catch(error) {
      this.db.prepare("UPDATE media SET state='ready' WHERE id=?").run(id); throw error;
    } finally { this.options.changed(); }
  }
  close() {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
