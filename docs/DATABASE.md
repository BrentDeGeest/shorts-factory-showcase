# Database plan

> Updated owner direction (0.4.0): the original rights/grant requirements below are superseded by product policy. No copyright/ownership prompts or gates. Livestream-first small updates follow [roadmap](ROADMAP.md); tested private delivery is authorized under CLAUDE.md. Historical architecture/API/database sketches are not implemented functionality.

The current desktop import library uses a separate, automatic SQLite store (media, rights_grants, append-only rights_history/audit_events and import_jobs) under app user data. See [local import design](LOCAL_IMPORT.md). It is single-user and not a replacement implementation of the future multi-tenant PostgreSQL schema below.

Planned PostgreSQL domain schema. M0 implements only tenants, jobs and migration history in `infra/migrations/001_initial.sql`; the remaining tables and tenant-scoped relations arrive in M1+. No enqueue/lease API is enabled. IDs are UUIDs, timestamps UTC `timestamptz`, offsets integer milliseconds, sizes bigint. Domain records include `tenant_id`; future composite foreign keys must include tenant identity to reject cross-tenant references. APIs must enforce membership. Connections hold secret references, never plaintext tokens.

| Entity | Fields and constraints |
| --- | --- |
| tenants / memberships | User, tenant, role; unique tenant/user; owner, editor, reviewer, publisher |
| connections | Provider/account, secret reference, scopes, expiry, status; unique tenant/provider/account |
| sources | Platform/channel, enabled, monitor/acquisition mode, placement; unique tenant/platform/channel |
| rights_grants | Source/asset scope, grantor, evidence reference/hash, actions, destinations, territories, validity, revocation, monotonic version |
| media_assets | Source, external ID or upload ID, recording identity, checksum, duration, object key, placement, grant; unique tenant/platform/external ID when present |
| segments | Asset, sequence, source PTS interval, timeline offset, checksum, object key, pin expiry; unique asset/sequence; end greater than start |
| transcripts | Asset, immutable version, engine/config hash, language, artifact key; unique asset/version |
| candidates | Asset, start/end, scores, confidence, detector version; start nonnegative, end greater than start and within asset duration |
| render_versions | Candidate/version, recipe hash, output hash/key, captions/brand hashes, validation status; unique candidate/version; completed output immutable |
| destination_accounts | Platform/account, connection, capability profile version, enabled; unique tenant/platform/account |
| publication_intents | Render, destination, canonical metadata hash, schedule, rights version, optimistic version, state |
| approvals | Intent, output/metadata hashes, rights version, reviewer, approved_at, invalidated_at; historical rows immutable |
| publications | Intent unique, tenant-scoped idempotency key unique, remote ID, state, error, attempt/reconciliation times |
| jobs | Kind/schema, payload reference, dedupe key, state, attempts, available_at, lease_until, fence, worker; unique tenant/kind/dedupe key |
| outbox / inbox | Event ID/schema/type, aggregate, payload reference, created/sent; unique consumer/event in inbox |
| audit_events | Actor/action/entity, state references, reason, timestamp, trace; append-only with sensitive values redacted |

## Transactions

Claim ready jobs with `FOR UPDATE SKIP LOCKED`, increment fence/attempt and set lease. Renewal/completion compare worker, fence and expiry. Expired jobs can be reclaimed; stale completions fail. Validate candidate bounds against asset duration transactionally.

Lock candidate while allocating render versions. Hash canonical recipes and actual artifacts. Never overwrite an approved artifact. Approval locks intent/current grant, checks role and ready output, snapshots hashes and grant version, and writes audit/outbox atomically. Grant changes bump version and invalidate dependent approvals.

Dispatch locks intent/publication/grant and validates schedule, destination, hashes and approval, then records an attempt. Never hold a transaction open through remote HTTP. Recheck revocation before sending; audit residual external-call races and route them to takedown. Reuse one logical publication/idempotency key; keep resumable session references secure. Unknown outcomes block fresh uploads until reconciled.

## Indexes and lifecycle

Index jobs(state, available_at), jobs(lease_until), sources(enabled, next_poll_at), grants(tenant_id, valid_until), outbox(sent_at, created_at), intents(state, scheduled_at) and audit(entity_id, created_at). Refine from measured queries.

Proposed retention: unpinned live buffer 24 hours, unselected raw media 7 days, renders 30 days; confirm before capture. Active jobs, approval/publication references and legal holds pin artifacts. Deletion retries safely and records outcomes. Evidence/audit retention needs an owner policy; do not retain media indefinitely. Back up database/protected evidence, test restore and reconcile orphan objects. Disconnecting credentials blocks integrations without cascading away audit history.
