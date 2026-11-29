# API and job contracts

> Updated owner direction (0.4.0): the original rights/grant requirements below are superseded by product policy. No copyright/ownership prompts or gates. Livestream-first small updates follow [roadmap](ROADMAP.md); tested private delivery is authorized under CLAUDE.md. Historical architecture/API/database sketches are not implemented functionality.

Local desktop import is implemented through sender-checked IPC and a private `studio-media` protocol, not these general HTTP product endpoints. Types are in `packages/contracts/src/library.ts`; selected/source paths are never accepted from or returned to the renderer. See [local import design](LOCAL_IMPORT.md). The general HTTP job-claim endpoint remains disabled.

The product endpoints below are proposed, not implemented. M0 implements `/health/live`, `/health/ready`, `/v1/system/status` and a disabled `POST /v1/jobs/claim` stub returning 501 `worker_not_enabled`. Job/error JSON schemas are executable under `packages/contracts/schemas/`; accepting a schema does not grant permission to process a job. JSON uses snake_case, UUID IDs, RFC3339 UTC times, integer millisecond offsets. Future authenticated membership determines tenant. Enforce object ownership, roles, CSRF and mutation audit. Lists use opaque cursors; artifact access is authorized and expiring.

| Method/path | Contract |
| --- | --- |
| POST /sources | Platform/channel, monitoring/acquisition mode, placement; disabled until rights validated |
| POST /rights-grants | Scope/actions/destinations, evidence reference, validity; owner-only; grant/version |
| POST /rights-grants/{id}/revoke | Reason, expected version; invalidates dependent work/approvals |
| POST /media/imports | Source/grant and uploaded object reference; verify type/checksum; job ID, 202 |
| GET /sources/{id}/media | Discovered media and acquisition availability; no implied reuse permission |
| POST /media/{id}/analysis | Detector config version; job ID, 202 |
| GET /jobs/{id} | State, progress, sanitized error, retryability |
| GET /candidates | Filter by media/status; ranked intervals and explanations |
| POST /candidates/{id}/renders | Range, crop/layout, captions/branding references, preset; immutable version/job |
| GET /renders/{id} | Recipe, validation report, preview access, checksum |
| POST /publication-intents | Render, destination account, metadata, schedule; unapproved intent |
| POST /publication-intents/{id}/approve | Expected version, output/metadata hashes, rights version; reviewer gate |
| POST /publication-intents/{id}/dispatch | Expected version; publisher role and all gates; queues logical publication |
| POST /publication-intents/{id}/cancel | Cancel queued work; report already-dispatched state |
| GET /publications/{id} | Upload/reconciliation state, confirmed remote URL, error/next action |

POST mutations accept tenant/route-scoped `Idempotency-Key`; persist request hash/result for at least retry window (proposed 7 days). Same body/key returns original result; different body with same key returns 409. State mutations use expected version/If-Match. Server recomputes hashes.

## States

- Job: queued → leased → succeeded; transient failure → retry_wait → queued; permanent/exhausted → failed; cancellation → cancelled. Rights failure → blocked_rights, requiring explicit revalidation/new work.
- Render: queued → rendering → validating → ready or failed. Edits create a new version.
- Publication: draft → approved → queued → dispatching → published. Edits/rights changes invalidate approval. Unknown outcome → reconciling; confirmed failure → failed; known-safe retry → queued; ambiguity → manual_action. Cancellation after remote acceptance becomes takedown handling.

## Example job (no secrets)

```json
{
  "schema_version": 1,
  "job_id": "00000000-0000-4000-8000-000000000001",
  "tenant_id": "00000000-0000-4000-8000-000000000002",
  "kind": "render",
  "dedupe_key": "render-version:example-v1",
  "input": {"render_version_id": "00000000-0000-4000-8000-000000000003"},
  "rights_version": 1,
  "placement": "local_only",
  "attempt": 1,
  "fence": 1,
  "trace_id": "example"
}
```

Authenticated claims add lease expiry and scoped artifact references, never publishing credentials. Completion includes fence, output checksum and validation report. Events include event_id, schema_version, type, tenant_id, aggregate ID, occurred_at, trace_id. Types: source.live_detected, media.available, candidate.created, render.ready, rights.revoked, publication.updated. Keep transcripts out of queue payloads.

Errors: `{"error":{"code":"approval_stale","message":"Review the current render before publishing.","retryable":false,"trace_id":"example"}}`. Use 400 invalid input, 401 unauthenticated, 403 forbidden/rights blocked, 404 inaccessible, 409 state/version/idempotency conflict, 422 unsupported capability, 429 with Retry-After, 503 transient outage. Hide other tenants' object existence.

Adapters expose capabilities, validate, upload, reconcile, optional delete. Declare codec/size/duration, account eligibility, metadata, scheduling and idempotency support. Policy errors remain blocked; 429/5xx use bounded backoff. Unknown upload outcomes never blindly retry. Verify webhook signatures, replay window and unique IDs; WebSockets need authenticated lifecycle/reconnect handling.
