# Instagram Reels upload — research 16 November 2026, built in 0.63.0 (desktop/meta-posting.ts)

0.63.0 posts Facebook page Reels (scheduled ahead) and Instagram Reels (published by the app at the slot) for every Short scheduled on YouTube. Permissions are Standard Access, which Meta grants automatically to Business apps for people with a role on the app (graph-api/overview/access-levels, read 19 November 2026), so the owner's own app needs no App Review. Sign-in: Facebook Login for Business with a configuration ID, manual flow in an embedded window back to https://www.facebook.com/connect/login_success.html. Not yet verified against the real API.

Source: Meta's content publishing guide, https://developers.facebook.com/docs/instagram-platform/content-publishing (read 16 November 2026). Re-read before building.

## What the documentation says

- Publishing needs an Instagram **professional account**.
- Two ways to hand over the video:
  - `video_url`: the file "must be hosted on a publicly accessible server at the time of the attempt". Not acceptable here: nothing of the owner's is hosted publicly.
  - `upload_type=resumable`: upload the local file to `rupload.facebook.com`. Documented as only for apps using **Facebook Login for Business**, which goes through a Facebook Page linked to the Instagram account and uses `graph.facebook.com`.
- Flow for a local file: `POST /<IG_ID>/media` with `media_type=REELS` and `upload_type=resumable` → `POST https://rupload.facebook.com/ig-api-upload/<version>/<container id>` with `Authorization: OAuth <token>`, `offset: 0`, `file_size` and the bytes → poll `GET /<container id>?fields=status_code` → `POST /<IG_ID>/media_publish` with `creation_id`.
- Permissions with Facebook Login: `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`.
- Limit: 100 API-published posts per 24 hours (one place on the same page says 50). `GET /<IG_ID>/content_publishing_limit` reports usage.
- No private or unlisted option appears in the publishing guide: a published Reel is public.

## Not confirmed

- Whether the owner's own app can publish to his own account in development mode without App Review.
- Reel duration, size and codec limits (the guide points elsewhere).
- Token lifetime and how sign-in works for a desktop app (redirect requirements for Facebook Login).

## What the owner needs first (free)

1. Instagram account `mychannel` switched to a professional account.
2. A Facebook Page linked to it.
3. A Meta developer app with Facebook Login for Business.

## Design notes for when it is built

- Same safeguards as YouTube: only the exact approved render, once per approved version, channel/account identity checked before sending, unsure outcomes held for an owner check, secrets in encrypted storage only.
- Instagram publishes publicly at once, so this is the app's first public upload path. The owner asked for Instagram on 16 November 2026; treat that as approval for Instagram only, still one explicit Upload press per approved Short. Confirm with the owner before the first real upload.
- Tests must use a local stand-in server; no real uploads in checks.
