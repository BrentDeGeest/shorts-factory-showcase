# Architecture plan


Status: desktop app plus private updates and local import/library/preview are implemented. The single-user library uses built-in SQLite and bounded MediaInfo WASM inspection through sender-checked IPC; see [local import design](LOCAL_IMPORT.md). Fastify still serves health/status, static desktop assets and a disabled general job-claim stub. The broader PostgreSQL/tenant/processing/publishing architecture below remains planned. Local permission confirmation/revocation is enforced; cloud/server identity and media-processing jobs are not implemented.

## Components

Use a modular TypeScript/Fastify control-plane API and React/Vite review UI, PostgreSQL 18, Python 3.13 workers and FFmpeg/ffprobe. M0 pins Node/npm and dependencies, uses SQL migrations with checksums and Node/Python tests. Keep transactional policy in one service; isolate heavy, untrusted decoding in workers.

PostgreSQL owns domain state, jobs, leases and a transactional outbox. Begin with database-backed scheduling; add a broker only when measured load warrants it. Artifact storage starts with a local filesystem adapter and later gains an S3-compatible adapter. Both support immutable writes, checksums, authorized access and deletion. Never store media in git.

```mermaid
flowchart LR
  Platforms[Twitch / YouTube metadata] --> Monitor[Monitor and reconcile]
  Monitor --> Rights[Rights gate]
  Owner[Owner supplied media] --> Rights
  Rights --> Acquire[Authorized acquisition]
  Acquire --> Detect[Transcribe and rank]
  Detect --> Render[Vertical render]
  Render --> Review[Human review]
  Review --> Gate[Approval and rights recheck]
  Gate --> Publish[Destination adapters]
  DB[(PostgreSQL)] --- Rights
  DB --- Review
  DB --- Gate
```

## Pipeline

1. Monitor allowlisted Twitch/YouTube channels. Twitch EventSub online/offline notifications trigger reconciliation; Helix metadata supports stream/VOD discovery. Use quota-aware YouTube Data API polling with caching, pagination and backoff for live/VOD discovery. Discovery is separate from media acquisition and does not grant reuse or download rights.
2. Start with creator-supplied VOD files. Later acquire only through a specifically authorized feed, owner recording or supported permitted method. Unsupported acquisition returns `blocked_source`; never work around access restrictions.
3. Authorized live capture writes bounded segments to a ring buffer, preserving presentation timestamps, offsets, gaps and discontinuities. Pin candidate segments before eviction. Handle reconnect/offline gracefully and reconcile live recordings with later VODs without duplicates.
4. Normalize/probe media and transcribe locally with word timestamps. Cloud transcription is opt-in with placement and budget checks. Rank bounded candidate intervals with deterministic transcript/audio baselines; optional permitted chat bursts add signals. Store model/config version, component scores and confidence. Allow manual selection; do not promise viral detection.
5. Build an immutable render recipe containing source interval in milliseconds, crop/layout keyframes, captions, branding asset checksums, preset and codec settings. Render baseline 1080×1920 H.264/AAC MP4, configurable frame rate and loudness target, burned captions and optional sidecar. Verify destination-specific limits during adapter implementation.
6. Sample face/subject detection, interpolate and smooth tracking, bound motion, apply hysteresis and reset on scene cuts. Preserve gameplay/context through split-layout or fit-with-background. Low confidence falls back to fit/letterbox or manual keyframes. Preview all output.
7. Validate dimensions, duration, decodability, audio/video alignment and caption timing. The UI supports trimming, crop changes, caption correction and licensed branding. Each edit creates a new version and invalidates old approval.
8. Human approval covers exact output and destination metadata/account. Dispatch rechecks approval hashes, grant version and adapter eligibility. Publishing stays disabled until each adapter passes its milestone gate.

## Hybrid operation and security

Local mode runs API, database and CPU/GPU workers on the creator's machine, binding services to loopback by default. Twitch WebSocket transport can avoid an exposed laptop webhook. Cloud mode optionally hosts authenticated control services/storage; local workers connect outbound over authenticated TLS. Cloud workers use the same job protocol and declare GPU/memory/codec capabilities. Placement is explicit: `local_only` or `cloud_allowed`. Local-only media and transcripts must never enter cloud jobs or stores.

Workers get per-job expiring artifact access, no publishing refresh tokens. Authorize every artifact and callback by tenant/job. Never trust arbitrary storage paths supplied by workers. Restrict fetch hosts and protocols, sanitize filenames, use subprocess argument arrays, sandbox decoding, and cap CPU, RAM, disk, network and wall time. Secrets use a local protected store or cloud secret manager, not source files.

## Recovery and operations

Jobs use unique dedupe keys, heartbeat leases, monotonically increasing fencing tokens, bounded retry with exponential backoff/jitter and manual recovery after exhaustion. A stale worker cannot finalize. Write temporary objects, validate checksums, then atomically promote. Database changes and outbox events commit together; consumers deduplicate IDs. Rights cancellation is advisory in queues: workers recheck authoritative grants between phases and before finalization.

An upload timeout can mean a remote post already exists. Enter `reconciling`, query provider state and require manual resolution if safe reconciliation is unavailable. Never blindly re-upload. Revocation cannot retract an already accepted external request; audit the race and initiate takedown handling.

Logs contain sanitized trace/job IDs, no OAuth tokens, signed URLs or raw transcripts. Track discovery lag, queue age, render time/failure, disk usage, quota budget and publish outcome. Add health/readiness, graceful shutdown, backup/restore drills and disk-full backpressure. Stop capture before deleting pinned segments.

MVP: authorized VOD to local reviewed export. Monitoring and authorized live capture follow. YouTube publishing comes first; TikTok and Instagram are separate capability-gated adapters with manual export fallback. Cloud capacity follows stable local processing.
