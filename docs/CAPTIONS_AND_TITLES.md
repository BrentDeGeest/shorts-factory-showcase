# Captions, titles and app icon — 0.14.x

## Captions that follow the speech

Before 0.14.0 a subtitle line covered a whole recognised segment and long lines were divided evenly, so text appeared seconds before it was said. Now:

- `desktop/speech-words.ts` runs the local recogniser with its alignment output (`whisper-cli -ojf -dtw tiny.en -nfa`; flash attention must be off or no word times are produced) and builds words with start and end times.
- What was measured on real captured clips: the alignment time lands near the end of each token, about 0.1 s late, and the first token after silence is sometimes placed seconds early. So a word starts where the previous word ended, never more than a plausible word length before its own end, and, when the audio has a clear quiet level, never inside measured silence.
- A segment where more than 40% of the word times are missing, out of order or outside the segment gets **no** word timing. It becomes a plain line that shows all at once. Nothing is spread evenly and called aligned.
- `packages/contracts/src/captions.ts` is the one caption timeline, used by the render (`captionAss`) and the editor preview.
- **0.14.1, after the owner's first look at 0.14.0:** 0.14.0 showed six words at a time and revealed them one by one. On real speech the recogniser often gives no punctuation, so cards cut sentences apart, single words flashed for 0.3 s and the reveal felt out of sync. Now `phraseLines` shows **one sentence at a time, whole**: a sentence ends at its punctuation or at a pause of 0.7 s; one too long for two lines is divided at its strongest inner break (comma, short pause, joining word) into balanced parts; a lone word or a card that would last under 0.8 s joins its neighbour. A card appears 0.12 s before its first word, stays 0.9 s after its last word and at least long enough to read, and never overlaps the next.
- Word times are still stored on each line (`words`); they decide where cards start and where long sentences divide. Correcting words keeps the timing. Changing the number of words keeps the line's start and end but marks it "not timed".
- **Timing is automatic. There is no button to press.** `ShortsService` times the subtitles when a Short is prepared, when the cut grows beyond the part already timed (`timed_range`), when an older Short is opened, and before a render. Automatic timing keeps lines already timed (and possibly corrected) and only adds the newly included part. It does not touch Shorts in review, ready or uploaded. **Redo subtitles from speech** remains as a small optional action that replaces the text inside the cut after asking.
- Projects saved by 0.14.0 with six-word phrases are regrouped into sentences once at start-up (`caption_version`), keeping corrected words. A Short that was in review or ready goes back to editing and needs a new render; uploaded Shorts are left alone.
- Older untimed lines (before 0.14.0) in an unfinished Short are replaced by the automatic timing the first time it is opened. Hand corrections made to those old lines are not kept; this was accepted so that nothing has to be pressed.

Checks: `tests/captions.test.ts` (sentence cards, unpunctuated run-on speech, no lone words, no overlap, nothing before the first word, cut starting mid-sentence, edits, regrouping, repaired and rejected recogniser timing, silence check). `npm run test:shorts-media` renders word-timed captions. `npm run test:shorts-ui` checks the packaged preview against the timeline.

Real-audio check on 15 November 2026: 20 of the owner's captured clips, first word after each pause, caption start minus loudness onset. With the silence check: median 0.01 s, 10th–90th percentile −0.03 to 0.20 s, worst 0.65 s late, none more than 0.15 s early. 7 of the 20 clips had no clear quiet level (constant game sound), where only alignment applies: there the spread was about −0.5 to +0.5 s. 135 of 142 segments got word timing. This compares against measured loudness, not a person listening. The owner watched 0.14.0 and found it worse; 0.14.1 has not been watched by anyone yet.

Limits: tiny English recognition still mishears words; timing mid-phrase was not measured separately; overlapping voices and loud music reduce accuracy; no translation.

## Titles

`packages/contracts/src/titles.ts`, used by the clip speech read and live in the Short editor. Fixed local rules, no language model:

- A subject is a noun-like word or short phrase said at least twice in the selected cut. A word heard once is never used, because it may be a recognition mistake.
- Titles are plain templates: "Sodapoppin on gold", "Sodapoppin's take on …", "… tells a story about …", with the game name only when the clip has one. A complete, short sentence that stands alone may be offered as a quote, never first.
- With no clear subject the suggestion is a neutral label ("Sodapoppin discussion", "Sodapoppin clip").
- The clipped quotation is no longer a title. The most telling sentence is kept as `insight.evidence`.
- The editor shows "Ideas from this cut" under the title; they follow the cut and edited subtitle text. Clicking one fills the title field. The owner's title is never replaced automatically.

Limits: this does not understand the clip. It cannot tell what the point of an argument is, the subject can be a misheard word said twice, and many clips get only the neutral label. A better title needs a person or an optional local language model (see LOCAL_MODEL_EXPERIMENT.md); none is connected.

## App icon

`branding/app.ico` and `branding/app.png` (play-button artwork). `scripts/package-windows.mjs` writes the icon and the name "Shorts Factory" into the copied Electron executable with the `resedit` library, because electron-builder is run with `signAndEditExecutable: false` and would otherwise leave Electron's icon. `electron-builder.yml` uses the same icon for the installer and uninstaller; the window uses `branding/app.png`. Shortcuts point at the executable and take its icon. The app ID and updater settings are unchanged. Windows may show the old icon on an existing shortcut until its icon cache refreshes.
