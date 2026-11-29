# Reproduce the 0.23.0 review

> From 0.23.1 on these scripts stop at the first fixed defect instead of printing `BUG`. They are kept as written, as a record. The regression tests are `tests/review-0.23.0-storage.test.ts` and `tests/review-0.23.0-upload.test.ts`; see [RESPONSE.md](../../docs/reviews/0.23.0/RESPONSE.md).

Report: [docs/reviews/0.23.0/REVIEW.md](../../docs/reviews/0.23.0/REVIEW.md).

Run from the repository root after `npm ci`, using the supported Node 24 engine:

```sh
node --import tsx scripts/review-0.23.0/probes.ts
node --import tsx scripts/review-0.23.0/edge-cases.ts
```

These diagnostic scripts use temporary synthetic files, seeded SQLite databases, fake uploaders and fake HTTP responses. They never upload to YouTube. Their `BUG` output describes what was observed on the reviewed version; an exit code of zero is not an assertion that the product is correct. Inspect the output and convert each confirmed case into a regression test expecting the fixed behavior. They are intentionally outside the standard test glob until converted.

- `probes.ts`: missing/invalid scheduled time accepted; same-drive move crash recovery; incompatible upload session reuse after metadata/schedule changes.
- `edge-cases.ts`: simultaneous uploads; uncertain final-chunk cancellation; filesystem rollback after settings-write failure.

The move-crash case constructs the exact persisted boundary after a rename, rather than killing a real production app. It creates its own temporary clip, and cleanup removes only the temporary fixture tree.

Optional real media test, run sequentially after the probes:

```sh
node --import tsx scripts/review-0.23.0/media.ts
```

This script uses actual FFmpeg/ffprobe, synthetic video, a bundled font and ShortsService to check fit/crop/stack layouts, silent input, captions, thumbnails, output geometry/duration/audio, and approval invalidation. It writes only under ignored `artifacts/codex-review-0.23.0`.

The original media run used Linux FFmpeg 7.1.5 at `/usr/bin/ffmpeg` and `/usr/bin/ffprobe`. On Windows, set the script's `paths.ffmpeg` and `paths.ffprobe` to existing local executables from the app's capture tool installation; do not download or replace production tools automatically. The tools adapter bypasses speech setup; this script does not validate the recognizer or packaged Windows runtime.
