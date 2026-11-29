# Local event capture — 0.9.0

The owner's latest request authorizes recording: preserve 15 seconds before an event, collect roughly one minute, then suggest a tighter cut. This supersedes the 0.7/0.8 chat-only scope. Capture is opt-in per Twitch channel, not started by Watch or chat analysis alone. YouTube capture and visual gameplay analysis are not implemented.

## Flow

1. Enable capture on a saved Twitch channel. First use downloads hash-pinned upstream FFmpeg 9.0.2, Whisper.cpp CPU binaries b5454 and Whisper tiny.en into the app's tools folder. Progress is shown. No account, paid endpoint or public platform clip is created.
2. Existing bundled yt-dlp resolves a public Twitch HLS feed. A hidden FFmpeg process copies audiovisual packets into 2-second target MPEG-TS segments. Best source up to 1080p60 is selected. Actual keyframes determine boundaries: originals can be a few seconds longer than requested, without quality loss.
3. Up to two independent buffers run, with ~120 seconds of history, a 512 MB per-buffer cap, 2 GB free-space reserve and stall detection. Closed CSV-listed segments alone are eligible. Incomplete/gapped candidates fail clearly. A manual save or opted-in excitement alert pins a candidate; overlapping pending windows merge up to 120 seconds. Two collecting windows per source, 100 retained candidates. Remove old clips to make room.
4. Candidate segments are copied before eviction, concatenated without re-encoding, probed, then analysed locally. Whisper transcribes English speech with timestamps. The suggestion retains setup and aftermath around the chat event, using speech segment boundaries. Missing speech/evidence/ASR failure preserves the full candidate for manual trim. The model does not understand game action, camera cuts or clip-worthiness.
5. Library → Clips groups original and latest edited version, filters by streamer, previews each and provides adjustable start/end handles. Save edited version produces H.264 CRF18/AAC MP4 with accurate decoded boundaries and source dimensions/frame rate. Save to computer uses the native save dialog. Original remains unchanged. No auto-publishing.

## Timing and recovery

Chat alert time is arrival time; video timeline is estimated from the latest closed segment on first arrival. CDN latency, polling and sustained-alert detection affect alignment. Timing adjustment (−30 to +30 seconds) shifts the entire window; negative shifts earlier. Default lead-in 15 seconds, length 60 seconds; settings allow 5–30 seconds lead-in and 30–90 seconds length. Newly filled buffers skip automatic events until enough lead-in exists.

Closing the app, removing/disabling a source or stopping capture stops its video process. Stopping before post-roll completes marks those candidates incomplete. SQLite stores completed candidate metadata, transcript and local assets. Restart marks interrupted jobs, keeps completed originals/edits, and clears old UUID-named managed buffer directories. Buffers do not resume automatically. Setup/capture/ASR/render children are hidden, bounded and terminated on exit; no user terminal is required.

Damaged feeds (0.72): after the pieces are joined, every clip's picture is decoded once (`desktop/clip-join.ts`). Healthy captures give no decoder errors. A feed that lost frames on the way in (18 Nov 2026: an OhnePixel capture carried only about half of its 60 fps frames for 78 s until the feed restarted on a fresh keyframe) gives thousands; that clip gets `video_check.errors` ≥ 30, a "feed broke up" message and is left out of the weekly pick. Lost frames cannot be rebuilt, so the clip is only marked, never deleted. Clips saved before 0.72 are checked at start-up in the background, newest first, while nothing else runs (about 8 s each).

## Isolation and provenance

Main-process IPC is sender-checked and validates saved source IDs/settings. Renderer gets only opaque local protocol URLs; protocol lookup validates candidate/version IDs and supports byte ranges. It cannot read arbitrary paths or signed Twitch URLs. Native children receive a small OS environment allowlist, no inherited AI/GitHub credentials, no shell. Resolver uses only the Twitch-stream extractor and fixed canonical channel URLs. Remote stream media access is limited to Twitch's HTTPS CDN; recording subprocess disables local-file protocols.

Tool setup uses HTTPS, fixed upstream revisions and SHA256 checks before extraction, path/symlink/archive size guards and atomic installation. Upstream license/material files remain beside tools. FFmpeg GPL source/build information is available from the pinned Gyan upstream release; downloads come directly from upstream and are not redistributed in this repository/installer. Whisper.cpp and model use MIT licensing. Source/model URLs and hashes live in desktop/capture-setup.py. Runtime tools/model are ignored, never committed. Speech transcript stays local and is excluded from problem reports.

## Validation

Unit tests cover windows, delay shift, overlap bounds, gaps, invalid settings and no-evidence fallback. `npm run test:capture-live` explicitly records one private local test moment from sodapoppin, performs real CPU speech inference and renders a separate edit. `npm run test:capture-ui` uses that local artifact in an isolated packaged profile, verifies original/edited playback, seeking, handles, accurate rendered duration and live enable/warm/save/stop. These network tests are opt-in and never run on paid CI. Synthetic/offline and packaged regression checks remain separate.

## 0.10.0 review and memory update

New candidates are visually sampled every five seconds (up to 28 frames) using local Windows OCR. Explicit commercial-break text flags a candidate for a separate, reversible Commercial checks view; originals are retained. Speech inference is skipped on obvious break candidates. Existing clips can be scanned individually or with Scan older clips. Windows OCR can be unavailable and generic ads can be missed; no-marker means sampled text had no known marker, not guaranteed ad-free footage. [Windows OCR API](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine).

Titles/notes/favorites/review/ad overrides live in candidate metadata. Sequences use a separate SQLite store, explicit clip IDs/ranges, a six-cut/ten-minute cap, 1080p60 H.264/AAC normalization (silent sources get silence), ordered joins, disk checks and cancel-on-exit. Referenced originals are protected from removal until the sequence is removed. Related clips use shared words from saved text, not a language model. Raw sampled OCR text and PNG samples are discarded; a small evidence timeline and thumbnail remain locally. A fixed bundled helper uses the Windows OCR runtime; its process-only execution option does not change system script policy.
