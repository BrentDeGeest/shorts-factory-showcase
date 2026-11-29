# Claude Code development guide

> Updated owner direction (0.4.0): the original rights/grant requirements below are superseded by product policy. No copyright/ownership prompts or gates. Livestream-first small updates follow [roadmap](ROADMAP.md); tested private delivery is authorized under CLAUDE.md. Historical architecture/API/database sketches are not implemented functionality.

Review the foundation draft PR. From repository root run `claude --model sonnet`. Ask Claude to list eight project agents with models/tools; restart if a newly created agent directory is not detected. Ask researcher for a small read-only inventory and inspect the actual model in session. `/agents` behavior varies by version. Static Markdown validation cannot prove runtime recognition.

## Resume the next update

Start with next-session handoff. It records the verified 0.5.0 baseline, latest owner preferences and bounded watcher scope.

## First-session prompt

> Read CLAUDE.md, README, LOCAL_IMPORT.md and the roadmap. Inspect the desktop import/library and run its documented checks. Work in a new feature branch. Propose the next small, terminal-free slice: a persistent multi-stream watchlist before capture. Preserve input and account-access checks and bundle required tools only after their distribution/licensing choice is documented. Keep fixtures synthetic/owned and providers mocked. Do not publish media or provision paid services. Use the tested private delivery procedure. Report exact checks and a short handoff.

## Routing

| Agent | Model | Scope |
| --- | --- | --- |
| architect | Sonnet | Read-only design/contracts review |
| backend-engineer | Sonnet | API, database, jobs, publishing control |
| stream-engineer | Sonnet | Monitoring, authorized acquisition |
| detection-engineer | Sonnet | Transcript, scoring |
| video-engineer | Sonnet | Crop, render, captions, branding |
| frontend-engineer | Sonnet | Review workflow |
| qa-engineer | Sonnet | Read-only review, focused checks |
| researcher | Haiku | Official-source research/inventory |

Main session coordinates and integrates. These are project subagents, not persistent sessions. Use one relevant specialist; all usage shares account allowance. Haiku handles simple bounded work; consequential reviews stay on Sonnet. Main model switches do not change explicit agent models. Avoid global subagent overrides defeating routing.

Inspect available models with `/model`. Optional Opus/Fable requires deliberate user selection and account support; do not assume version IDs. Confirm actual model and return to Sonnet after review. No reset/usage guarantees.

Worker assignment: goal, allowed paths, contract sections, existing check command, acceptance and stop condition. Parallel work needs disjoint files. Review diffs. Handoff: milestone, decisions, paths, actual checks, blockers, next task; no secrets/transcripts/media.

Tool lists are not full security boundaries: Bash can mutate or access network. Keep normal permission prompts; no bypass mode/blanket approvals. Architect/researcher have no execute/write tools; supervise QA checks. Files configure no credentials, hooks, MCP servers or paid services.

Use `npm run verify` for build/types, API/contracts, Python tests and repository checks. `npm run test:web` needs a browser; `npm run test:db` needs an empty disposable TEST_DATABASE_URL and otherwise reports a skip. See README for actual setup. Run provider-free checks locally; GitHub verification is manual to avoid automatic runner consumption. Follow official installation guidance.
