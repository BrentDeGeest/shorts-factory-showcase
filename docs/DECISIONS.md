# Decisions and questions

> Updated owner direction (0.4.0): the original rights/grant requirements below are superseded by product policy. No copyright/ownership prompts or gates. Livestream-first small updates follow [roadmap](ROADMAP.md); tested private delivery is authorized under CLAUDE.md. Historical architecture/API/database sketches are not implemented functionality.

Architecture direction plus implemented M0 choices. Media processing remains planned.

| ID | Decision | Reason / revisit |
| --- | --- | --- |
| ADR-001 | Modular control plane, separate media workers | Transactional policy, isolated decoding; split further with scale evidence |
| ADR-002 | PostgreSQL jobs/outbox | Fewer local dependencies; broker after measurement |
| ADR-003 | Local-first, optional cloud | Privacy/hardware use; cloud explicit/budgeted |
| ADR-004 | TypeScript control/UI, Python media | Web/media ecosystem; pin tools in M0 |
| ADR-005 | Immutable output/destination approval | Prevent stale preview authorizing changed content |
| ADR-006 | Default-deny rights, human approval | Provider access and reuse rights independent |
| ADR-007 | Sonnet coordination, Haiku research | Lower overhead; explicit stronger-model escalation |
| ADR-008 | VOD/export before live/publish | Establish quality/recovery before external effects |
| ADR-009 | Built-in SQLite for the single-user desktop library | Avoid terminal/server setup for local import; PostgreSQL remains the future multi-tenant/cloud control-plane plan |

## Local desktop import — 2026-11-14

The accepted next milestone is local owner-supplied import, metadata, preview and persistent library. Electron's Node 24.22.2 includes node:sqlite. MediaInfo.js 0.3.8 (BSD-2-Clause) supplies bundled WASM inspection, avoiding a separate FFmpeg/Python install or redistributing a GPL media binary for this feature. Inspection is a bounded worker; no external media/network reader exists. The private custom protocol enforces range-request rights and asset ownership boundaries. See LOCAL_IMPORT.md for scope, schema, revocation races and recovery. General API authentication, tenants, processing leases and PostgreSQL rights migrations are not implemented by this desktop-only slice.

Resolve by milestone: M0 runtimes/framework/migrations/tests/FFmpeg distribution; M1 owner/evidence/retention/attribution; M2/M3 languages/content/hardware/tolerances; M4/M5 acquisition/latency/quota; M6/M7 eligibility/review/reconciliation; M8 budget/region/keys/recovery.

These do not block credential-free M0. Confirmed decisions record date, owner, alternatives, consequence and verification links.

## M0 implementation record — 2026-11-14

Desktop follow-up: Electron 45.3.2 supplies a portable Windows runtime, built UI and loopback engine. @fastify/static 10.1.11 serves built assets; esbuild 0.28.2 emits runtime entries. A sender-checked preload bridge exposes only local report/retry actions. Context isolation, sandbox, CSP and denied external navigation/permissions protect the renderer. The engine does not inherit developer database/AI configuration. Reports require explicit sharing; paid AI diagnosis is deferred. USER_EXPERIENCE.md sets terminal-free acceptance gates.

The requested basic skeleton uses Node 24.20.0/npm 11.19.0, TypeScript 7.0.2, Fastify 5.12.8, React 19.3.1, Vite 8.3.8, pg 8.23.1 and Python 3.13.15 (stdlib worker). Exact transitive dependencies are locked. PostgreSQL 18.7 is the local Compose/CI target. FFmpeg is a PATH prerequisite, not redistributed; the generated fixture was verified with 9.0.2 and libx264/AAC. CI fixture generation awaits a pinned distribution decision.

Plain checksummed SQL migrations avoid another framework. No queue broker, cloud SDK, model download or provider integration is installed. Job leasing returns 501 until M1 authentication/rights exist. The database is optional for viewing the studio but required for readiness. Local Compose uses loopback trust auth and must never be deployed/shared. CI is manual rather than automatic to control runner usage. After a transient disk-space issue cleared, migrations and database constraints passed against disposable PostgreSQL 18.6 binaries outside the repository. Docker Compose/PostgreSQL 18.7 and hosted workflow execution remain unverified; Docker is absent on the development host. Temporary database binaries are not application dependencies.
