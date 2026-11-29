# Auto-clip top 6 GTA - 0.65.0

Toggle on Watch streams (desktop/gta-top.ts). While on, every 3 minutes it asks Twitch (desktop/twitch-top.py, the bundled yt-dlp public client, no account or key) for the top 10 live English streams in Grand Theft Auto VI and Grand Theft Auto V, merges them by viewers and captures the top 6. Missing streamers are added to the watchlist. Rules: the top 6 take every capture place (6 at once), so any other capture, hand-started or not, is stopped for them; a streamer already being captured just below the top keeps its place unless the newcomer has at least 10% more viewers (avoids restarts over small changes); a capturing streamer can be locked (🔓 Lock on its card while the toggle is on; stored in gta-top.json): it is never stopped by the toggle and keeps its place, so fewer places go to GTA; watchlist entries are never removed; a top streamer whose capture the owner stopped is skipped (the next one down fills in) until the toggle is switched on again; switching off stops the captures it started (captures it stopped are not restarted). On/off and its own captures are remembered across restarts (gta-top.json in the profile). English only, Twitch only (capture is Twitch-only). Packaged check: scripts/smoke-gta-top-ui.mjs (real Twitch lookup, isolated profile).

# Current scope update - 0.9.0

The owner has authorized opt-in local event capture and speech-assisted trimming. This supersedes earlier chat-only restrictions below. See [EVENT_CAPTURE.md](EVENT_CAPTURE.md) for the implemented flow and limits.

# Stream viewer — 0.8.0

## 0.8.0 UX and control fixes

Home is the default screen with illustrated Library/Watch streams cards. Normal pages use short casual labels and no marketing/setup/cost slogans. Watch opens the player and starts chat together; Chat only is an explicit alternative. Selected stream view contains a source switcher, player controls and pause/resume above the chat. Source creation is a dialog; secondary source actions are under More.

The 0.7.0 player denied every fullscreen request and every popup/navigation. Fullscreen is now allowed specifically for the Twitch player origin, with native view sizing tied to the app's fullscreen state, Escape restoration and cleanup on close. User-triggered HTTPS links to Twitch/its login host are routed to the default browser with rate limiting. Other destinations, POST popups, device access, downloads and app privileges remain blocked. Main renderer network policy is unchanged.

Live checks use browser-level mouse clicks/hit-testing in the isolated viewer target, not DOM element.click() or video.play() as a substitute for user controls. They verify both fullscreen controls, view bounds, Escape, Twitch's current Watch on Twitch button, continuing chat messages visibly rendered, pause/resume and navigation. Earlier smoke tests proved playback/connection but did not cover those interactions. Chat transport/scoring is unchanged after the owner clarified that manually starting analysis was the source of the missing-chat confusion.

The retained 0.7.0 implementation details below describe transport/scoring and isolation. Its former UI instructions are superseded by the flow above.

## 0.7.0 implementation baseline

## Current implementation

The 0.6.0 watchlist is extended with an official Twitch player in a native WebContentsView and a read-only chat/analysis panel. One player and up to four independent chat connections. Main renderer CSP/network allowlist is unchanged. The remote view has a dedicated nonpersistent session, sandbox/context isolation, no preload/Node, denied popups/downloads/device permissions and a fixed provider/CDN network allowlist. A nonce-routed loopback-only HTTP host supplies an iframe with parent=localhost. Viewing is an explicitly selected source; no arbitrary renderer URL is accepted. Bounds are finite, viewport constrained and hidden off-screen or over app dialogs. Switching to Library/closing the view destroys the player; its chat continues only if clip capture is on for that streamer (see below).

ChatService reads the fixed Twitch TLS WebSocket IRC endpoint. It sends only capability negotiation, an anonymous nickname, JOIN and PONG; never chat posts, cookies or credentials. Anonymous public reads were accepted in real tests on riotgames and sodapoppin. This is observed compatibility, not a documented long-term guarantee; Twitch recommends authenticated EventSub for fuller integrations. Failures produce bounded reconnects/backoff and actionable errors. Source validation remains authoritative. Unticking/removing a source stops its analysis; closing the app stops all sessions. No auto-start after reopen.

Chat is held only while in use (desktop/chat-keep.ts, tests/chat-keep.test.ts): a streamer keeps a chat connection while clip capture is on for them (live or waiting for them to go live, so the baseline is ready) or while their stream is open on the Watch page (Watch / Chat only). Leaving the stream page, switching to another stream or stopping capture lets every other chat go within a moment (checked again every 30 seconds); the card then shows Ready. At start-up only remembered captures reconnect their chat. This keeps the owner's setup well under the eight-chat limit (at most six captures plus the open stream).

Each channel has its own analyser/baseline. A 15-second current window compares with up to 90 prior seconds. Activity and reaction/boredom-word patterns produce learning/excited/active/steady/quiet/unknown states. Minimum contributors, per-author caps, repeat deduplication, warm-up, sustained-state delays and a 45-second alert cooldown reduce false positives. Disconnects pause scoring and reconnect resets the baseline. No messages means insufficient evidence, not automatically boring. English/emote patterns are estimates, not semantic AI or calibrated stream-quality measurements.

Bounded memory: 80 displayed messages, 5,000 analyser records and dedupe IDs per connection, 30 recent alert records, at most 20 remembered sessions (four active). Old records are pruned; high-volume truncation adjusts the observed baseline horizon. Received/alert/reconnect totals are session counters. Moderation deletion/clear messages remove matching display and analysis data. Raw chat, authors and readings are not persisted or included in reports. No language model, remote AI endpoint, recording or clipping pipeline.

The dashboard displays twelve statistics and in-app alerts. One player's visibility is independent of chat analysis; closing a view does not pretend to stop background chat. A stopped session clears raw messages while aggregate alert history remains in memory until app exit. All remote text is untrusted display data, never instructions or HTML.

## Verified scope and next work

Pure tests exercise per-channel bursts/lulls, sparse chat, spam, moderation, cooldown and disconnected-state suppression. Browser fixtures verify statistics switching and escaped text. Packaged tests retain import/updater/watchlist regression checks. An explicit live smoke check joins both user-selected Twitch channels, requires messages from each, verifies the official video element loads without an app bridge, and checks viewer cleanup on navigation. No chat messages are posted. Live excitement labels are not a proof of classifier accuracy; owner feedback on false positives is the next calibration step.

YouTube remains watchlist/browser-only. Its chat analysis needs a separate API connection/quota strategy; do not claim parity. Future semantic analysis may use an optional local model, but must be labelled separately and cost-approved before any paid service. Desktop notifications/sound, persistence/export of aggregate history and richer language coverage are not implemented. Current alerts appear inside the app.

Official references: [Twitch IRC endpoint and protocol](https://dev.twitch.tv/docs/chat/irc/), [Twitch embedded player](https://dev.twitch.tv/docs/embed/video-and-clips/), [recommended EventSub setup](https://dev.twitch.tv/docs/chat/authenticating/), [YouTube chat API](https://developers.google.com/youtube/data/live/reference/rest/v3/liveChatMessages). Checked 2026-11-14; verify again before new provider work.
