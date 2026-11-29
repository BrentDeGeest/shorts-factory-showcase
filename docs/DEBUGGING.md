# Finding out why something worked or failed

Since 0.72 the app keeps a local activity log: `%APPDATA%\Shorts Factory\logs\activity.jsonl` (one JSON line per
event, about 5 MB, the previous file kept as `activity.1.jsonl`). It never leaves the computer. Written by
`desktop/activity-log.ts`; paths, links with tokens and secret-looking fields are removed, text is cut to 300 characters.

Read it (works while the app is closed):

```
node scripts/weekly/app.mjs log                 last 40 events
node scripts/weekly/app.mjs log 100 warn        last 100 warnings and errors
node scripts/weekly/app.mjs log render aed49cd2 everything about one Short's renders
```

What is logged:

| area | events |
|---|---|
| app | start (version), quit, uncaught errors |
| media | every failed ffmpeg / ffprobe / Python / whisper run: tool and script, exit code, time-out, its last error line |
| render | phone:start / :ok / :fail (reason and the step it was on), music-removal-skipped, thumbnail-failed |
| speech | subtitles-failed |
| clip | saved (length, fps, decoder errors), not-saved, processing-failed (step it was on) |
| clip-check | checked (decoder errors) for clips saved before 0.72 |
| capture | feed-lost (streamer, message) |
| youtube | upload-done, upload-failed / upload-unknown (kind, bytes sent, message) |
| facebook, instagram | every post state change with its message |

When something fails: read `log warn` first, then reproduce only the step it names. Add a log line to any new step
that can fail (`activity.step(area, what, fields)` → `ok()` / `fail(error)`), so the next failure explains itself.
