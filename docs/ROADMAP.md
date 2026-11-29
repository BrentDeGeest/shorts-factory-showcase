# Current update - 0.10.0

Streamer clip folders, single-player browsing, local commercial-break OCR, saved titles/notes/review states, lexical related moments and manually arranged joined sequences are implemented. See STORY_MEMORY_NEXT.md for the next semantic setup/payoff milestone. Historical boundaries below are superseded where applicable.

# Development roadmap

Ship small usable updates on feature branches, run local checks, then automatically merge and publish private previews with `npm run ship`. No paid CI or extra subscriptions. Every feature needs clear in-app controls, recovery and problem reporting.

## Current and next updates

**0.9.0:** Opt-in local Twitch rolling buffers, manual/excitement-triggered candidates, local English speech boundary suggestions, review/trim and separate MP4 export are implemented. This supersedes the chat-only scope and official public-clip plan below. See [EVENT_CAPTURE.md](EVENT_CAPTURE.md). Next: tune timing on owner feedback, add better action-aware boundaries, then 9:16 crop/captions/branding. YouTube live capture remains separate.

**0.8.0:** Casual Home navigation and working player/fullscreen controls.

### Historical sequence

**0.7.0:** Twitch in-app player, read-only multi-stream chat and local statistical excitement/lull signals with twelve statistics. No recording/clipping or language model. Owner explicitly chose chat-only analysis for riotgames and sodapoppin. [Current boundary](STREAM_WATCHER.md). Next: calibrate with owner feedback, then a separately scoped YouTube connection or optional local semantic model. Recording/capture is deferred until requested again.

**0.6.0:** Persistent stream watchlist, platform/search filters, per-source future inclusion preferences, statistics placeholders and safe Open stream action. This is a foundation only; embedded viewing and real live status are next. [Implementation boundary](STREAM_WATCHER.md).

**0.5.1:** Local thumbnails plus scrollable list/grid browsing with a remembered desktop view setting.

**0.5.0:** YouTube video/Shorts and direct public HTTPS video-file import added. Finished videos only; livestream capture remains next-phase work. See [link import limitations](releases/v0.5.0.md).

- **0.4.0 — simple import and delivery:** direct file import; remove ownership/legal forms and gates; restore previously blocked local recordings; tested PR merge/private release automation. Existing updater still checks every five minutes while open and asks before restarting.
- **Foundation delivered; next integrate viewing — stream watchlist:** add Twitch/YouTube stream links, persist several streamers, show individual connection/live status and independent start/stop controls. No browser tabs required for background monitoring. Exit: add/remove/reopen, URL validation, offline/reconnect and quota/backoff tests. Do not label capture active in this stage.
- **Then — Twitch manual capture:** in-app account connection, official Create Clip call, completion polling, clear errors, cooldown/dedupe, cancel queued work. Confirm official download capability for the connected account separately. Exit: mocked expiry/429/offline/duplicate flows plus an owner-tested live capture. Never promise arbitrary-channel official downloads.
- **Then — hype-triggered multi-stream capture:** score each stream separately, explain triggers, cap simultaneous work and disk use, offer sensitivity/cooldown and manual override. Baseline chat bursts, repeated reactions and audio peaks are proposed signals, not an agreed scoring specification. Twitch's named Hype Train is a distinct event, not a replacement for general excitement scoring. Confirm signals with the owner before final thresholds.
- **Then — YouTube live capture and existing links:** choose a bounded local capture mechanism, bundle or install required free tools through the app, recover stream gaps and disk-full safely. YouTube's documented Data API has no clip-creation method; do not promise Twitch API parity. Completed-video/clip link import is useful alongside live capture, not the primary workflow.
- **Then — clip editing/export:** select ranges, 9:16 adaptive crop with stable smoothing and manual fallback, captions and branding, preview and local export. Validate dimensions, timing, audio and subtitle placement on synthetic fixtures.
- **Then — publishing:** independent YouTube/TikTok/Instagram connections, final human approval tied to output/metadata/destination, scheduling, resumable delivery and ambiguous-upload reconciliation. Disabled until implemented and tested.
- **Later — optional cloud:** outbound isolated workers, scoped temporary artifact access, placement, budgets and backpressure. Local-first remains the free baseline; paid usage requires a concrete cap first.

The desktop SQLite library is implemented. General tenant APIs, PostgreSQL processing leases and the worker-claim endpoint remain inactive scaffolding; do not enable historical rights fields as new product gates. The owner handles reuse decisions outside the app. Keep technical authentication, account isolation and credential protection.

Provider references checked 2026-11-14: [Twitch clips](https://dev.twitch.tv/docs/api/reference/clips), [Twitch scopes](https://dev.twitch.tv/docs/authentication/scopes/), [YouTube API methods](https://developers.google.com/youtube/data/reference/rest). Recheck capabilities when implementing. Twitch official clip downloads currently require broadcaster/editor authorization.

Every PR reports actual checks and limitations. Terminal-free acceptance follows [user experience](USER_EXPERIENCE.md). Use synthetic test fixtures; no real uploads, paid calls or production credentials in tests.
