# Short style: the approved look (source of truth)

This file and [short-style.json](short-style.json) are the one place the approved Shorts style lives. The
`/weekly-shorts` skill and `scripts/weekly/` read them on every run, so change the style **here**, not in the skill.
Every time the owner gives feedback on a Short, update this file (and the JSON numbers) and add a line to the changelog.

Approved by the owner: voice + zooms on 2026-11-20, Round 3 layout and openers on 2026-11-24.
Reference channel: Davinki On A Quest (@DavinkiQuest): opinions and reactions, strong first second, punchy titles.

## 1. Pick the right clips
- A week is `per_day × 7` slots (the app's posting schedule; currently 10 a day, 10:00–22:00).
- **Must look at** clips first (the app's own `mustLook` rule), then the highest score (the stronger of speech and chat).
- At most **3 Shorts of the same streamer per day** (`max_per_streamer_day`).
- Skip a clip when nothing happens: no clear line, joke, reaction or payoff. An empty slot beats a boring Short.
- Skip clips that already have a Short that is uploaded, scheduled or approved, and clips another session is working on.

## 2. Open with a BANG (the most important rule)
The first second decides whether people stay. Choose one of two openers per clip:
- **Strong start (preferred):** if the clip has a strong line or action, cut so the Short *starts on it*. No intro voice,
  no flash-forward: talking over a strong opener kills it.
- **Flash-forward (only for slow starts with a late payoff):** play the payoff first (3–6 s) with a thick **yellow
  border** and **"WAIT FOR IT…"** at the top, then a ~1 s **tape rewind** (grey, grain, rolling lines, ⏪ sign,
  "HOW IT STARTED", rewind whine), then the **Michael intro** over the start, then the whole clip.
  Don't use it on every clip; it exists so viewers stay through a boring start.

## 3. Michael intro voice (flash-forward Shorts)
- Kokoro (free, local) voice **`am_michael`**, speed 1.05. About 5 s, one or two short sentences.
- A funny line that gives context: who, what game, what's about to go wrong. e.g. "Kai Cenat has a guy locked in his
  trunk in GTA 6, and the guy has questions." Names the streamer and the game.
- Stream sound ducks under the voice; the first frame holds if the streamer talks right away.

## 4. Layout
- **Streamer's webcam across the full width on top** (760 px), the **whole game below at full width** (not cropped in),
  a thin lime seam line between them, the blurred game filling the rest.
- **Twitch chat beside the streamer only when they are talking to chat.** Otherwise no chat.
- No webcam found: whole game, big, with the blurred fill.
- Channel badge top-left, handles small in the top corners. No centre banner.

## 5. Punch-in zooms
- Show the whole game by default. Add short eased punch-ins (about **2–2.6×, 2–6 s**) on what the streamer talks
  about: on-screen text and cards, money, the funny object, a face in the game on a reaction.
- Never punch in on the streamer's own webcam inside the game (it's already big on top).
- Usually 1–3 zooms per Short.

## 6. Captions
- Uppercase, white, Bowlby One, the strongest word in **yellow**, at the seam just under the webcam.
- Fix misheard game words (e.g. "merry time" → "maritime").

## 7. Title, description, tags
- Title: emoji optional + streamer + the opinion/number/conflict, short and punchy. "Kai Cenat locked a guy in his
  trunk in GTA 6". Use names the app knows (Kai Cenat, IShowSpeed, TheBurntPeanut…).
- Description: one-sentence summary, the streamer's channel link, `#Shorts #GTA6`.
- Tags: broad is fine, including neighbouring topics (gta 5, gta online) while the GTA hype lasts.

## 8. Platforms
- YouTube: the app's posting schedule; uploads go out at their slot.
- Facebook + Instagram: follow YouTube once the owner connected Meta in the app. **Instagram only 2–3 a day** (originality warning 2026-11-20).
- TikTok: scheduled from TikTok Studio in the owner's Chrome with the `social-schedule` skill (TikTok rejects personal-use apps). Facebook + Instagram the same way through Meta Business Suite, at the YouTube times.

## 9. Clip campaigns (paid per view)
- **OhnePixel** (Clipster, ohnePixel Clipping Discord): TikTok and Instagram only, $100 per 1M views, max $100 per video.
  Every OhnePixel Short gets a big purple **@ohnepixel** watermark for the whole video, in the free strip under the
  game (weekly.py does this from `campaigns` in short-style.json). `#ohnepixel` goes on the hashtag line of the
  description and the Meta/TikTok captions (scripts/weekly/campaign.mjs, used by app.mjs and social-schedule).
- No gambling or casino content anywhere on the page: `pick` drops gambling categories and flags clips with
  gambling words (`gambling_words`), e.g. CS2 case openings. Leave flagged clips out until the campaign staff say
  case openings are fine.
- OhnePixel clips go first in the weekly pick (campaign streamers first, then Must look, then score). The 3 per
  streamer per day limit still applies.
- Views only count after the post is submitted to the campaign (Clipster website or `/submit` in the Discord's
  #commands): see the `clipster-submit` skill.

## Changelog
- 2026-11-24: written from the owner's approvals of 20 Nov (voice, zooms) and 24 Nov (Round 3 openers and layout).
- 2026-11-24: first Short from scripts/weekly (IShowSpeed backflip, flash-forward): owner: "looks very good, the style is amazing".
  Crop the webcam tight enough to leave out the stream's own overlays (follower counters above/below the cam).
- 2026-11-26: OhnePixel campaign: @ohnepixel watermark, #ohnepixel hashtag, gambling filter, OhnePixel first in the pick.
