# Local desktop import — 0.4.0

The Windows main process owns a built-in SQLite library and private copied media. Everyday use needs no terminal or database setup. Choose a recording and importing begins immediately. No ownership confirmation, evidence note or legal-use gate is required.

The renderer receives opaque single-use selection IDs and safe metadata, never source paths. Sender-checked IPC exposes picker, import, list/progress, cancellation and confirmed local-copy removal. Browser preview cannot import files. Source paths are not persisted.

Regular local MP4/M4V, MOV, MKV and WebM files up to 500 GB are accepted. A copy plus 64 MB reserve is required. Files are streamed to exclusive partial files, hashed, flushed and atomically promoted. Source identity, size and modification time are rechecked. Duplicates reuse one stored entry. Cancellation/error cleans partial data; interrupted jobs recover without deleting originals. Newer/corrupt databases are not wiped.

Bundled MediaInfo WASM inspects only the copied file in a bounded worker (20-second deadline, chunk/read and heap limits). Only duration, dimensions, codecs and frame rate return to the UI. Metadata validation is not full decode validation. H.264/AAC MP4 and WebM preview best; no transcoding is implemented.

The private `studio-media://library/UUID` protocol supports HEAD and single/suffix byte ranges. Each request validates managed-file boundaries, state and size. Removal invalidates active streams, deletes only the app copy and asks first. Originals remain unchanged. Nothing is uploaded or sent to AI.

Schema version 2 adds source metadata for later integrations. Existing version-1 recordings with legacy revoked state are restored to ready; media files remain unchanged. Legacy grant/history tables, if present, are unused and preserved; fresh libraries do not create them. No permission fields are returned to the renderer.

Tests cover direct imports, forged/replayed selections, duplicates, cancellation, source changes, low disk space, invalid media, recovery, legacy blocked-state migration, private ranges and unchanged originals. Packaged checks exercise direct picker flow, bundled worker with no tools on PATH, decoded preview/seeking, reopen and removal. Long recordings, unusual codecs and removable-drive performance still need owner testing.

## Video links — 0.5.0

Sender-checked library:link IPC validates YouTube video IDs or direct HTTPS video-file URLs. Main downloads into managed incoming/UUID staging, inspects and copies through the existing library workflow, and cleans staging on success/failure/cancel/restart. Source metadata records type and a sanitized URL (no direct query/fragment). Interrupted downloads become recoverable errors. One import at a time; updates cannot restart during a download.

Pinned Python 3.14.10, yt-dlp 2026.10.26 and yt-dlp-ejs 0.8.0 are hash-verified by the developer preparation step and bundled with their licenses. App Electron supplies the JS runtime; no external Node/Python/FFmpeg is required. User configs/plugins/remote components and playlists are disabled. Only YouTube extractor is enabled. Combined audio/video formats avoid a separate muxing tool, with reduced format coverage/resolution. Download errors expose no raw logs.

Direct file requests use HTTPS only, reject credentials/nonstandard ports/private or reserved IPv4 addresses and validate every redirect. Requests pin the resolved public address to prevent DNS rebinding. Downloads cap size/time, check disk space, and run metadata validation before promotion. IPv6-only sources and website page extraction outside YouTube are deferred.

Developer-only `npm run test:links` after packaging explicitly downloads two small public samples to an isolated test profile; it is not a CI test. Set SHORTS_FACTORY_LINK_SMOKE=1 for delivery to require this live smoke check before merging/releasing.
