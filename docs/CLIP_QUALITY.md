# Clip quality — speech read (0.12.0)

Problem: many chat-spike clips are routine travel, inventory talk, music or donation noise. Chat pace says viewers reacted; it does not say the footage is worth watching.

## What exists

`desktop/clip-quality.ts` is a pure, deterministic reader of the saved Whisper transcript. No model download, network or paid service.

1. Drops non-speech lines (music, blank audio), recogniser loops (the same words repeated) and one-word lines stretched over many seconds.
2. Groups remaining lines into passages (split at pauses of 2.5 s or non-speech).
3. Scores each passage 0–100 from length and pace, reasoning/opinion/comparison/explaining cues, story cues (quoted speech, sequence, past events), a closing reaction, and a penalty for directions, travel and inventory talk.
4. The best passage sets kind, score, reasons, a rule-based title (0.14.0: see CAPTIONS_AND_TITLES.md; the quoted sentence is kept as evidence) and, at 45+, a suggested cut from that passage's first line to its last. Stories over 75 s keep their ending. A cut that touches the capture edge is flagged as possibly incomplete and is not auto-applied.
5. Chat reaction adds four points when it overlaps the passage. It never decides the result.

New captures use a confident suggested cut; otherwise the earlier chat-anchored `speechTrim`. Existing clips are read on startup without changing their saved cut. `insight.version` forces a re-read when rules change.

## Evaluation

- `tests/fixtures/clip-quality-eval.json`: 24 synthetic labelled transcripts in Sodapoppin-style variety/MMO talk and Riot-style casting: routine travel/inventory/small talk, discussion, story with payoff, short reactions, music, blank audio, recogniser loop, promo voice-over. `tests/clip-quality.test.ts` requires every case on the right side of the 50-point line, at most two kind mismatches, grounded titles and in-bounds cuts.
- These fixtures were written by the same session as the rules. They are a regression set, **not** independent validation.
- 15 November 2026 local check on the owner's 88 transcribed Sodapoppin captures (not committed): 12 scored 50+, 64 routine, 10 reaction, 2 no speech. Reading the text, the top results were real discussions or stories and the bottom were music/fragments. No owner ratings existed, so there is no measured accuracy.
- In-app **Ratings vs suggestions** counts kept/favorite and dismissed clips scoring 50+. Use it before trusting or retuning the score.

## Known limits

- Tiny English recognition garbles names and drops punctuation; titles and evidence quotes need checking.
- Text cannot judge gameplay. Reaction clips are capped at 55 and labelled as needing a look.
- Cue lists are English and lean on MMO vocabulary for routine talk.
- Promo/trailer voice-over can read as speech.
- A meaningful talk with no chat spike is still never captured: detection remains chat-triggered.
- No semantic memory across clips; no local language model (see LOCAL_MODEL_EXPERIMENT.md).

## Next

Collect owner ratings (30+), retune against them, then consider a larger speech model or the optional local model for titles. Speech-triggered capture for quiet but meaningful talk needs rolling transcription and a CPU budget decision.
