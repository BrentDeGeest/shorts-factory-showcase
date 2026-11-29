# Official references

Planning reference date: 2026-11-14. Recheck before implementation: quotas, eligibility and capabilities change. No reference grants reuse rights.

- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents): frontmatter/tools/models/discovery/shared usage; runtime check still needed.
- [Model configuration](https://code.claude.com/docs/en/model-config): aliases and account-dependent availability.
- [Claude Code setup](https://code.claude.com/docs/en/setup): installation and environments.
- [Twitch EventSub](https://dev.twitch.tv/docs/eventsub/): event transports/lifecycle plus reconciliation.
- [Twitch API](https://dev.twitch.tv/docs/api/reference/): verify streams/videos/scopes/limits during implementation.
- [YouTube search.list](https://developers.google.com/youtube/v3/docs/search/list): quota-aware metadata discovery.
- [YouTube videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert): authorized uploads and restrictions.
- [YouTube API policies](https://developers.google.com/youtube/terms/developer-policies): acquisition/storage review gate.
- [TikTok Content Posting](https://developers.tiktok.com/products/content-posting-api/): research gate, no eligibility claimed.
- [Instagram platform](https://developers.facebook.com/docs/instagram-platform/): account/publishing research gate.
- [FFmpeg](https://ffmpeg.org/documentation.html): verify build/filter/codec/licensing in M0/M3.
- [Fastify server](https://fastify.dev/docs/latest/Reference/Server/), [Vite](https://vite.dev/guide/), [Node test runner](https://nodejs.org/api/test.html): M0 server, build and test reference points; pinned versions are recorded in package-lock.json.
- [PostgreSQL CREATE TABLE](https://www.postgresql.org/docs/current/sql-createtable.html): migration constraints.
- [Playwright configuration](https://playwright.dev/docs/test-configuration): local browser checks and server lifecycle.
- [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [packaging](https://www.electronjs.org/docs/latest/tutorial/application-distribution), [IPC](https://www.electronjs.org/docs/latest/api/ipc-main): desktop isolation, bundled runtime and local report actions.
- [Fastify static](https://github.com/fastify/fastify-static): desktop asset serving.
- [Electron updates](https://www.electronjs.org/docs/latest/tutorial/updates), [electron-updater source](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater): NSIS update lifecycle and private provider behavior.
- [GitHub fine-grained tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens), [release API](https://docs.github.com/en/rest/releases/releases): least-privilege private access and publication.
- [Node SQLite](https://nodejs.org/api/sqlite.html), [MediaInfo.js](https://github.com/buzz/mediainfo.js), [MediaInfo usage](https://mediainfo.js.org/docs/getting-started/usage/): built-in local store and bundled chunk-based WASM media inspection. No FFmpeg binary is distributed in 0.3.0.
