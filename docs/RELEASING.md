# Private Windows releases and updates

## Owner experience

Download the Setup executable from the private GitHub Releases page while signed in, run it once, and use the new desktop/Start menu shortcut. This per-user NSIS installer bundles the runtime and does not need administrator access.

Inside Updates, open the guided GitHub access page. Select only BrentDeGeest/shorts-factory and Contents: read-only. Paste the generated token into the app only. Windows-backed Electron safeStorage encrypts it in the app's user-data directory; it is never embedded in a build, returned to the renderer, logged or included in reports. Closing the access dialog clears its input. Disconnect removes the saved encrypted access. If secure storage is unavailable, connection fails rather than storing plaintext. An expired/revoked token requires reconnecting; no public repository or paid relay exists.

With private access connected, check on startup and every 300,000 ms while running. Prevent overlapping checks; pause checks while downloading or awaiting restart. Stable versions only, no downgrades. Downloads use the fixed private GitHub provider with authentication and installer SHA-512 verification. Downloaded updates wait for explicit Restart and update confirmation. Closing normally does not install. The app works offline and retries at the next check. Future processing jobs must be checkpointed/finished before enabling installation; no such jobs exist in this skeleton.

The preview installer has no paid code-signing certificate. Trust rests on authenticated HTTPS access to the owner's private release channel plus metadata checksum verification. Windows may show an unknown-publisher prompt. Do not disable system security settings. Code signing can be added later; it is not a subscription prerequisite for this preview.

## Developer procedure (not user steps)

The owner has given standing authorization to merge tested feature PRs and publish private preview updates for requested work. The owner does not need to merge on GitHub. This does not authorize media publishing, paid CI/services or protection bypass.

1. Use a feature branch. Bump root/desktop versions and lockfile, add `docs/releases/vVERSION.md`, inspect the diff and commit. Never reuse a version.
2. Run `npm run ship` locally on Windows with authenticated GitHub CLI and installed Chrome. It requires a clean checkout, the fixed private origin, no existing version/tag and current main as an ancestor. It runs verification, browser checks, installer build, packaged tests and release verification.
3. The script pushes the feature, creates a draft PR (or updates its body), marks it ready and merges only the tested head without admin bypass. Required reviews/checks or main drift stop delivery; do not weaken protections. It verifies that the merged tree exactly matches the built tree before releasing.
4. Four assets are uploaded to a draft targeting the merged commit: installer, blockmap, latest.yml and SHA256SUMS.txt. Uploaded names, sizes and SHA-256 digests must match before publication as latest. No token is embedded. No automatic hosted runner runs.
5. If interrupted after merge/upload, inspect the PR and draft release. The script intentionally refuses to overwrite an existing version; complete the verified draft or use a higher corrected version. A pending merge queue must complete before release. Preserve previous releases; clients reject downgrades.

Never upload builder diagnostics, test profiles, credentials or raw logs. Do not run the delivery script on unreviewed or untrusted code. Local test/build scripts execute repository code with the developer's permissions.

Future release makers must retain appId `com.brentdegeest.shorts-factory`, private owner/repository and product identity so shortcuts, per-user installation, settings and reports survive upgrades. Do not embed GH_TOKEN or a personal token into app-update.yml. Use the developer's authenticated GitHub CLI for publication and the owner's in-app read-only access for downloads.

## Validation limits

The five-minute scheduler, access gating, overlap prevention, download/restart transitions, encryption wrapper, metadata integrity and packaged setup UI are tested. The initial release cannot prove an upgrade between two real published installer versions before a newer version exists. Windows installation/SmartScreen and the first real authenticated upgrade require validation on the owner's installed copy; do not claim these were exercised by mocked updater events.
