# YouTube upload — 0.13.0

The app uploads the approved phone render of a Short to the MyChannel channel (ID in CHANNELS.md) as **Unlisted** (anyone with the link can watch; not in search or on the channel page) or **Private** (only the channel). From 0.23.0 it can also schedule a Short to go public at a chosen time (uploaded Private with a publish time) or make an uploaded Short public now. Both only on the owner's press plus a confirmation dialog.

**Status: the owner made the first real upload on 15 November 2026 (Private, on the MyChannel channel), so sign-in and upload work against real YouTube.** Not yet confirmed: an Unlisted upload, that YouTube lists it as a Short (YouTube decides that from length and shape alone), and tags (added in 0.15.0, tested against the stand-in only).

## What "private" meant

The owner wants test uploads he can watch and share by link. On YouTube that is Unlisted, which is the default choice. Private remains available. Eventual goal: upload, schedule and publish automatically; that needs an explicit owner setting and is not built.

## Owner setup (free, once, in a browser)

1. Open Google Cloud Console signed in with the brand account. Create a project.
2. Enable **YouTube Data API v3**.
3. Configure the OAuth consent screen (External). Add the brand account as a test user. In Testing status the sign-in expires every 7 days; publishing the consent screen to production avoids that but shows an unverified-app warning.
4. Create credentials → OAuth client ID → **Desktop app**.
5. In the app: Shorts → a Short that is Ready to upload → YouTube → Connect YouTube. Paste the client ID and client secret, press Connect, sign in as MyChannel in the browser.

The client ID, secret and refresh token are stored together, encrypted with Windows-backed secure storage (`youtube-access.bin` in the app data folder). They are never in git, reports or the app window after saving. Disconnect deletes them.

## How it works

- `desktop/youtube-upload.ts`
  - `YouTubeAccount`: system-browser sign-in with a one-time loopback listener on 127.0.0.1, random port, state check and PKCE (S256). Scopes: `youtube.upload` and `youtube.readonly` (readonly is used to confirm the channel and read back the video; whether upload alone would do is untested).
  - The signed-in account must return exactly the expected channel ID, at connect and again before every upload. Otherwise nothing is stored or sent.
  - `uploadVideo`: resumable protocol, 8 MB chunks, continues from the offset YouTube confirms. After a dropped response it asks YouTube how much arrived instead of resending. Only `unlisted` or `private` can be put in the request.
  - `confirmVideo`: reads the video back; success requires the requested visibility on the expected channel.
- `ShortsService.upload`: only a Short in Ready to upload, whose file hash equals the approved hash, checked before and after sending. One upload per approved version. Editing, rendering or removing waits for a running upload. Cancel keeps the session so Upload again resumes.
- Unsure outcomes (all bytes sent but no answer, app closed at the end, or YouTube shows a different visibility) become **Check YouTube Studio**: no automatic retry until the owner says it is there or not there.
- A new Short from a clip starts with the transcript-quoted title and a description naming the streamer with a Twitch link and hashtags; both are editable under Upload details.

## Tests (no real uploads)

- `tests/youtube-upload.test.ts`: fake Google/YouTube server on loopback. Sign-in with PKCE, wrong state, wrong channel, expired sign-in, restart, exact bytes, never public, lost responses, expired session, quota, cancel, visibility mismatch; and service rules for approval, duplicates, edits during upload, resume and unsure outcomes.
- `npm run test:shorts-ui`: packaged app signs in and uploads the approved file to `scripts/fake-youtube.mjs`, checks the bytes, Unlisted, link copy, no duplicate and sign-in after restart. The stand-in address is honoured only in an isolated test profile and only for 127.0.0.1.

## Not verified / limits

- Real Google sign-in, real quota and real processing have not been exercised. The stand-in follows the documentation as read on 15 November 2026.
- Requirements summary (re-read live pages before changing): desktop apps must use the system browser with loopback and PKCE ([native apps](https://developers.google.com/identity/protocols/oauth2/native-app)); the old automatic private lock for unverified projects is reported removed and an omitted privacy defaults to public ([revision history](https://developers.google.com/youtube/v3/revision_history)), which is why the app always sends and re-checks visibility; uploads have their own daily bucket, roughly 100 a day ([quota](https://developers.google.com/youtube/v3/determine_quota_cost)); resumable protocol ([guide](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol)).
- No scheduling, no Public, no playlists, no thumbnail upload, no processing poll after the first check.
- Category is Gaming (20); made-for-kids is sent as false.
- Instagram is deferred until clip quality improves. TikTok is paused.
