# Compilations (plan, not built yet)

Longer videos made from clips that already went out as Shorts: per game, per streamer, clips of the week and clips of the month. Long 16:9 versions go to YouTube; short vertical "top 3" cuts can go to TikTok, Reels and Shorts.

## What exists to build on

- **Joined sequences** (`desktop/clip-stories.ts`): 1–6 clip cuts joined into one 1920×1080 60 fps MP4, at most 10 minutes. Hard cuts only: no titles, transitions, intro or outro.
- **Shorts projects** keep each clip's cut (`start`/`end`), title, description, streamer, game and captions. That is the material a compilation needs.
- **The YouTube uploader** (`desktop/youtube-upload.ts`) isn't tied to Shorts: it uploads any MP4 with a title, description, tags and a scheduled publish time.

## The video

| Part | Length | What it is |
|---|---|---|
| Intro | 3–4 s | Title card: "Best of Asmongold · Week 47" with the MyChannel logo. A short whoosh made locally, no music. |
| Each clip | its Short cut, 20–60 s | Original 16:9 clip (full gameplay plus webcam, sharper than the vertical crop). A lower-third title for the first 2.5 s: clip title, streamer and game. |
| Between clips | 0.4 s | Quick crossfade or a whip-swipe transition with a sound. |
| Outro | 20 s | "Subscribe" card with space for YouTube's end screen (two videos plus the subscribe button). |

- **Subtitles:** optional, landscape style along the bottom, using the Short's captions that were already corrected.
- **Chapters:** written into the description automatically (`0:00 Intro`, `0:04 Kai Cenat finds out what happened to Donnie`, …). YouTube then shows each clip as a chapter.
- **Thumbnail:** best frame from the top clip, with the compilation title in the Short thumbnail style.

## The four kinds

| Kind | Picks clips from | Target length | Suggested rhythm |
|---|---|---|---|
| Clips of the week | Shorts posted in the last 7 days | 8–12 min (about 15–20 clips) | Every Sunday |
| Clips of the month | Last month's weekly picks plus the top clips | 15–20 min | 1st of the month |
| Per streamer | That streamer, any time | 8–12 min | When 15+ new clips exist |
| Per game | That game (GTA 6, WoW, …) | 8–12 min | When 15+ new clips exist |

The app suggests a list ranked by the clip's hype score and the Short's views once those are known. You remove, reorder or add clips before rendering. No clip appears in two compilations of the same kind.

**Short versions:** "Top 3 of the week", "Top 3 Asmongold moments" and so on. These are the vertical Short renders that already exist, with a 1 s number card ("#3", "#2", "#1") between them, under 60 s for Shorts, Reels and TikTok.

## In the app

A **Compilations** tab next to Shorts:
1. Pick the kind and the period or streamer or game; the suggested clip list appears.
2. Drag to reorder, remove clips, rename the title.
3. Render and preview it (the same "watch it, then approve" step as Shorts).
4. Approve, and it goes on the YouTube schedule as a normal video. The short version can follow the regular Shorts schedule.

## Build order (each one testable on its own)

1. **Render engine:** intro, title cards, crossfades, outro and chapters, from a list of clip cuts. Ends with one test render of "Clips of the week" for you to watch before anything else.
2. **Compilations tab:** suggestions, edit list, render, preview, approve, YouTube scheduling.
3. **Short versions** and the compilation thumbnail.
4. **Optional:** a weekly suggestion every Sunday, waiting for approval like the auto-made Shorts.

Tests cover the cut list, chapter timestamps, length limits, and an interrupted render resuming cleanly. They run with synthetic clips only.

## Things to know

- **YouTube length limit:** videos over 15 minutes need a phone-verified YouTube account, and so do custom thumbnails. Weekly videos fit under 15 minutes. Monthly ones need the verification, or must be cut to 15.
- **Mid-roll ads** become available from 8 minutes once the channel is monetized, which is why the weekly target is 8–12.
- **No music** in intro or outro unless you have a track you want to use. The transition sound is generated locally.
- **Other platforms:** until the Meta developer account works, long versions for Facebook are a file plus captions, the same as today. TikTok and Reels get the short vertical versions.
