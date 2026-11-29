# Independent 0.23.1 probes

These are diagnostic reproductions, **not a passing acceptance suite**: assertions marked `BUG`/`OBSERVED` intentionally establish the behavior found in 0.23.1. A corrected product should make those assertions fail; convert them to desired-behavior regressions when fixing it. Product code is not modified.

Run from the repository root with Node 24 and installed dependencies:

```powershell
node --import tsx scripts/review-0.23.1/storage.ts
# Optional existing scratch parent on a SECOND drive; creates/deletes only a unique sf0231-review-* child:
node --import tsx scripts/review-0.23.1/storage.ts D:/
node --import tsx scripts/review-0.23.1/upload.ts
node --import tsx scripts/review-0.23.1/other-services.ts
node --import tsx scripts/review-0.23.1/packaged.ts
```

`packaged.ts` requires `npm run desktop:package`, launches the repository's portable Windows executable, and retains a synthetic profile under ignored `artifacts/review-0231-ui-*` for inspection. It never opens the owner's profile. Other probes create and remove uniquely named temporary directories. Storage uses a 256 MiB synthetic file; require spare space on both drives. No physical unplug or power interruption is attempted. The storage child is terminated by PID, never by executable name.

`upload.ts` imports `scripts/fake-youtube.mjs`, uses dummy credentials directly in a test account object (no OAuth sign-in), and asserts every request has the loopback server's origin. Selected responses are replaced to simulate lost responses and refusals. It records init counts and bytes, not just UI messages. The server has one session/video slot, so the duplicate reproduction establishes a second initiation after acceptance, not two distinct real YouTube IDs. No real service effect is claimed.

Storage boundary kills notify through the existing `fault` hook, then block the child; the parent really kills it before opening a fresh service. The game-folder probe instruments the service instance's persistence method to stop after the actual rename and before the actual database write. This widens that real boundary deterministically without changing product files. The mid-copy test polls an actual `fs.cp` destination; `PASS interrupted` means a short file was observed before kill, while `LIMIT` means the copy won the race. Neither proves power-loss durability. Equal-size corruption is deliberately constructed, not a measured spontaneous disk fault.

The packaged probe uses synthetic rows and placeholder media, not a playback benchmark. It exercises filtering/game/archive/unarchive/delete/dismiss at 501 rows, quick editor switching, native close before autosave, restart, and invalid protocol URLs. Native confirmations for deleting these synthetic rows are answered by the test only. It does not alter updater access or sign into any account.

Results on Windows, 16 November 2026:

- Storage: 12 boundary kills passed (rename, forced same-drive copy, genuine C:→D: copy; journal, item, database, settings boundaries). C: and D: were disk 0 and disk 1. One run caught an in-progress copy; later runs printed `LIMIT`. All retained the original bytes. Settings-write failure recovered. Game-folder kill made media unreachable. Constructed equal-size corruption let recovery delete the good alternate copy.
- Upload: 50 simultaneous calls initiated once; missing schedule rejected; changed title dropped the partial session; accepted upload + auth failure on re-check allowed a different new job; scheduled re-check failed inside the ten-minute horizon. Thumbnail and publish-refusal checks passed against fake responses.
- Other services: missing-folder flags stayed stale in both directions; failed capture startup resolved successfully; changed title retained old thumbnail identity; fake updater replacement/disconnect passed.
- Packaged: 501 rows appeared; filtered actions and 489 dismissals passed; 11-row archive took about 190 ms in this run; quick switching saved; native close lost the last title edit (about 190 ms from close request to shutdown); restart confirmed it; three traversal requests were rejected.

See [the report](../../docs/reviews/0.23.1/REVIEW.md) for findings, limits and acceptance tests. Do not commit synthetic profiles, raw logs, media, or account data.
