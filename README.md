# Shorts Factory

A Windows desktop app that turns long gaming streams and recordings into vertical short videos (9:16): find the best moments, cut them, add captions, check them and prepare them for upload, with a human approving every video.

> Personal project (2026). I designed the features, tested every release and directed AI coding agents (Claude Code, OpenAI Codex) that wrote most of the code. It's the project where I learned the most about building and shipping real software with AI.

## What it does

1. **Import or capture**: import a recording (MP4, MOV, MKV, WebM) into a local library, or capture a live stream to a rolling buffer.
2. **Find moments**: local speech-to-text (whisper.cpp, word timestamps) plus chat activity and audio signals suggest highlight candidates.
3. **Render**: 1080×1920 vertical video with face/camera detection, adaptive crop, captions that follow the speech, and branding corners.
4. **Quality check**: scores each clip from its transcript (drops music, silence and recogniser loops; rewards story, reasoning and reaction cues) and checks audio/video sync.
5. **Human review**: nothing is uploaded without your approval in the app.
6. **Upload**: YouTube upload through the official YouTube Data API (OAuth), as Private or Unlisted first.

## Tech stack

| Part | Technology |
|---|---|
| Desktop app | Electron, TypeScript |
| Interface | React 19, Vite |
| Media | FFmpeg / ffprobe, MediaInfo (WASM), whisper.cpp |
| Helpers | Python scripts (capture, music separation, face finding) |
| Data | SQLite (local library); PostgreSQL schema + migrations planned for a server mode |
| API | Fastify (local health/status service) |
| Testing | Node test runner (281 tests), Playwright end-to-end tests |
| Delivery | electron-builder installer, auto-updates from GitHub Releases |

## Design principles

- **Local-first**: no cloud account, paid API or AI subscription needed. Media and transcripts stay on your PC.
- **Human in the loop**: AI suggests, a person decides.
- **Safe by default**: secrets live in Windows-protected storage, never in source code. Services bind to localhost. Subprocesses use argument arrays, not shell strings.
- **No terminal for the user**: everyday use must work from the app alone (see [user experience requirements](docs/USER_EXPERIENCE.md)).

## Run it from source

Requires Node.js 22+ and Windows 10/11.

```bash
npm ci
npm test            # 281 tests
npm run build
```

See [DEVELOPMENT.md](docs/DEVELOPMENT.md) for the desktop dev loop and [RELEASING.md](docs/RELEASING.md) for packaging.

## Documentation

| Doc | Topic |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, pipeline and security model |
| [CLIP_QUALITY.md](docs/CLIP_QUALITY.md) | How a clip is checked before review |
| [CAPTIONS_AND_TITLES.md](docs/CAPTIONS_AND_TITLES.md) | Caption timing and title ideas |
| [STREAM_WATCHER.md](docs/STREAM_WATCHER.md) | Live capture and the rolling buffer |
| [YOUTUBE_UPLOAD.md](docs/YOUTUBE_UPLOAD.md) | OAuth and the upload flow |
| [DECISIONS.md](docs/DECISIONS.md) | Why things were built the way they are |

## About this repository

This is a public copy of my private development repository, with account details and internal notes removed. Development continues in the private repository.

## License

[MIT](LICENSE)
