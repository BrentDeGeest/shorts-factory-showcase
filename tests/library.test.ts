import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LocalLibrary } from "../desktop/library.js";
import { byteRange, mediaResponse } from "../desktop/media-response.js";
import { inspectVideo } from "../desktop/media-inspector.js";

const metadata = {
  duration_ms: 2000,
  width: 640,
  height: 360,
  video_codec: "AVC",
  audio_codec: "AAC",
  frame_rate: 24,
};
async function fixture(t: TestContext, overrides: Record<string, any> = {}) {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  const directory = await mkdtemp(path.join(base, "library-test-"));
  const source = path.join(directory, "owned.mp4");
  await writeFile(source, Buffer.alloc(32 * 1024, 7));
  let library = await LocalLibrary.create({
    directory: path.join(directory, "store"),
    inspect: async () => metadata,
    changed() {},
    progress() {},
    invalidate() {},
    ...overrides,
  });
  t.after(async () => {
    await library.cancel();
    library.close();
    assert.equal(path.dirname(directory), base);
    await rm(directory, { recursive: true, force: true });
  });
  return {
    directory,
    source,
    get library() {
      return library;
    },
    async reopen() {
      library.close();
      library = await LocalLibrary.create({
        directory: path.join(directory, "store"),
        inspect: async () => metadata,
        changed() {},
        progress() {},
        invalidate() {},
        ...overrides,
      });
    },
  };
}

test("direct imports hide paths and cannot be forged or replayed", async (t) => {
  const value = await fixture(t);
  const selected = await value.library.select(value.source);
  assert.equal(JSON.stringify(selected).includes(value.directory), false);
  assert.throws(
    () =>
      value.library.start({
        selection_id: value.source,
      }),
    /Choose/,
  );
  value.library.start({
    selection_id: selected.selection_id,
  });
  await value.library.waitForIdle();
  assert.throws(
    () =>
      value.library.start({
        selection_id: selected.selection_id,
      }),
    /Choose/,
  );
  const video = value.library.snapshot().videos[0];
  assert.equal(video.duration_ms, 2000);
  assert.deepEqual(
    await readFile((await value.library.media(video.id)).file),
    await readFile(value.source),
  );
});

test("duplicates reuse the stored recording and removal preserves the original", async (t) => {
  const value = await fixture(t);
  const importFile = async () => {
    const picked = await value.library.select(value.source);
    value.library.start({
      selection_id: picked.selection_id,
    });
    await value.library.waitForIdle();
  };
  await importFile();
  const id = value.library.snapshot().videos[0].id;
  await importFile();
  assert.equal(value.library.snapshot().videos.length, 1);
  assert.equal(value.library.snapshot().videos[0].id, id);
  assert.equal(
    (await readdir(path.join(value.directory, "store/media"))).length,
    1,
  );
  await value.reopen();
  assert.equal(value.library.snapshot().videos[0].id, id);
  await value.library.remove(id);
  assert.equal(value.library.snapshot().videos.length, 0);
  assert.equal((await stat(value.source)).size, 32 * 1024);
});

test("low disk space and invalid media fail safely without modifying original recordings", async (t) => {
  const low = await fixture(t, { availableBytes: async () => 0 });
  const selected = await low.library.select(low.source);
  low.library.start({
    selection_id: selected.selection_id,
  });
  await low.library.waitForIdle();
  assert.equal(low.library.snapshot().current_import?.phase, "error");
  assert.match(
    low.library.snapshot().current_import!.message,
    /enough free space/,
  );
  assert.equal(
    (await readdir(path.join(low.directory, "store/media"))).length,
    0,
  );
  const invalid = await fixture(t, {
    inspect: async () => {
      throw new Error("Raw sensitive path must never reach the UI");
    },
  });
  const picked = await invalid.library.select(invalid.source);
  invalid.library.start({
    selection_id: picked.selection_id,
  });
  await invalid.library.waitForIdle();
  assert.equal(invalid.library.snapshot().videos.length, 0);
  assert.equal(invalid.library.snapshot().current_import?.phase, "error");
  assert.equal(
    JSON.stringify(invalid.library.snapshot()).includes("sensitive"),
    false,
  );
  assert.equal(
    (await readdir(path.join(invalid.directory, "store/media"))).length,
    0,
  );
  assert.deepEqual(await readFile(invalid.source), Buffer.alloc(32 * 1024, 7));
});

test("cancellation removes partial copies, and modified selections cannot be imported", async (t) => {
  const value = await fixture(t);
  const selected = await value.library.select(value.source);
  value.library.start({
    selection_id: selected.selection_id,
  });
  await value.library.cancel();
  assert.equal(value.library.snapshot().current_import?.phase, "cancelled");
  assert.equal(
    (await readdir(path.join(value.directory, "store/media"))).length,
    0,
  );
  const changed = await value.library.select(value.source);
  await writeFile(value.source, Buffer.alloc(100, 2));
  value.library.start({
    selection_id: changed.selection_id,
  });
  await value.library.waitForIdle();
  assert.match(
    value.library.snapshot().current_import!.message,
    /changed during import/,
  );
});

test("media ranges support seek/suffix requests and reject traversal or removed media", async (t) => {
  assert.deepEqual(byteRange("bytes=10-19", 100), {
    start: 10,
    end: 19,
    partial: true,
  });
  assert.deepEqual(byteRange("bytes=-10", 100), {
    start: 90,
    end: 99,
    partial: true,
  });
  for (const range of [
    "bytes=100-",
    "bytes=20-10",
    "bytes=0-1,5-6",
    "bytes=-0",
    "bytes=999999999999999999999-",
  ])
    assert.equal(byteRange(range, 100), null);
  const value = await fixture(t);
  const selected = await value.library.select(value.source);
  value.library.start({
    selection_id: selected.selection_id,
  });
  await value.library.waitForIdle();
  const id = value.library.snapshot().videos[0].id;
  await assert.rejects(value.library.media("../owned.mp4"));
  const media = await value.library.media(id);
  const response = mediaResponse(
    new Request("studio-media://library/" + id, {
      headers: { Range: "bytes=0-9" },
    }),
    media,
    () => {},
  );
  assert.equal(response.status, 206);
  assert.equal((await response.arrayBuffer()).byteLength, 10);
  await value.library.remove(id);
  await assert.rejects(value.library.media(id));
});

test("bundled WASM worker reads real synthetic video metadata without external tools", async () => {
  const worker = path.resolve("desktop/media-worker.runtime.cjs");
  const file = path.resolve("tests/fixtures/owned-test.mp4");
  const result = await inspectVideo(file, worker, new AbortController().signal);
  assert.equal(result.width, 640);
  assert.equal(result.height, 360);
  assert.equal(result.duration_ms, 2000);
});

test("legacy blocked recordings become available when upgrading without changing media", async (t) => {
  const value = await fixture(t);
  const selected = await value.library.select(value.source);
  value.library.start({selection_id: selected.selection_id});
  await value.library.waitForIdle();
  const id = value.library.snapshot().videos[0].id;
  const db = new DatabaseSync(path.join(value.directory,"store/library.sqlite"));
  db.exec("UPDATE media SET state='revoked'; ALTER TABLE media DROP COLUMN source_type; ALTER TABLE media DROP COLUMN source_url; CREATE TABLE rights_grants(media_id TEXT, revoked_at TEXT); INSERT INTO rights_grants VALUES('legacy','2026-01-01'); PRAGMA user_version=1;");
  db.close();
  await value.reopen();
  assert.equal(value.library.snapshot().videos[0].status,"ready");
  assert.deepEqual(await readFile((await value.library.media(id)).file),await readFile(value.source));
});

test("an interrupted journal is recovered without losing completed recordings or deleting sources", async (t) => {
  const value = await fixture(t);
  const picked = await value.library.select(value.source);
  value.library.start({
    selection_id: picked.selection_id,
  });
  await value.library.waitForIdle();
  const id = value.library.snapshot().videos[0].id;
  const database = new DatabaseSync(
    path.join(value.directory, "store/library.sqlite"),
  );
  const interrupted = "00000000-0000-4000-8000-000000000099";
  database
    .prepare(
      "INSERT INTO media(id,name,extension,bytes,state,created_at) VALUES(?,'.test','.mp4',32,'importing',?)",
    )
    .run(interrupted, new Date().toISOString());
  database
    .prepare(
      "INSERT INTO import_jobs VALUES('interrupted',?,'copying',25,'copying',NULL)",
    )
    .run(interrupted);
  database.close();
  await writeFile(
    path.join(value.directory, "store/media", interrupted + ".partial"),
    "partial",
  );
  await value.reopen();
  assert.equal(value.library.snapshot().videos[0].id, id);
  assert.equal(value.library.snapshot().current_import?.phase, "error");
  assert.match(value.library.snapshot().current_import!.message, /interrupted/);
  assert.equal(
    (await readdir(path.join(value.directory, "store/media"))).length,
    1,
  );
  assert.equal((await stat(value.source)).size, 32 * 1024);
});


test("link download joins the existing library, deduplicates, sanitizes URL metadata and cleans staging", async t => {
  const value = await fixture(t, { download: async (_url: string, directory: string, _signal: AbortSignal, progress: (n:number) => void) => {
    progress(50);
    const file = path.join(directory,'video.mp4');
    await writeFile(file, Buffer.alloc(32768,7));
    return {file,title:'Linked sample'};
  }});
  value.library.startLink('https://example.com/sample.mp4?signature=private-value');
  await value.library.waitForIdle();
  const video = value.library.snapshot().videos[0];
  assert.equal(video.name,'Linked sample');
  assert.equal(video.source_type,'direct');
  assert.equal(video.source_url,'https://example.com/sample.mp4');
  assert.equal(value.library.snapshot().current_import?.phase,'complete');
  assert.deepEqual(await readdir(path.join(value.directory,'store/incoming')),[]);
  value.library.startLink('https://youtu.be/jNQXAC9IVRw');
  await value.library.waitForIdle();
  assert.equal(value.library.snapshot().videos.length,1);
});

test("cancelled link work is interrupted, cleans staging and allows another import", async t => {
  const value = await fixture(t, {download: async (_url:string,directory:string,signal:AbortSignal) => {
    await writeFile(path.join(directory,'video.mp4.part'),'partial');
    await new Promise<void>((_resolve,reject) => { if(signal.aborted) reject(new Error('cancel')); else signal.addEventListener('abort',()=>reject(new Error('cancel')),{once:true}); });
    return {file:'',title:''};
  }});
  value.library.startLink('https://youtu.be/jNQXAC9IVRw');
  await value.library.cancel();
  assert.equal(value.library.snapshot().current_import?.phase,'cancelled');
  assert.equal(value.library.snapshot().videos.length,0);
  assert.deepEqual(await readdir(path.join(value.directory,'store/incoming')),[]);
  const selected = await value.library.select(value.source);
  value.library.start({selection_id:selected.selection_id});
  await value.library.waitForIdle();
  assert.equal(value.library.snapshot().videos.length,1);
});
