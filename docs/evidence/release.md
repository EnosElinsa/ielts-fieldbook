# Local review and proposed release

## Pull request draft

**feat: protect drafts and connect practice feedback to traceable IELTS estimates**

### What changes for learners

- Save the latest draft before signing out. If the save fails, keep the editor open, retry or download the work. Review differing versions before discarding anything. Participating tabs pause editing during sign-out.
- Keep the original response and all mark positions for disputed questions. Explain why a practice score, retry or partial assessment cannot establish an estimate. Link eligible scores to dated attempts and original work.
- Refresh stale plans and reconcile exact, durable completions before moving work. Keep conflicts visible and preserve the user's schedule edits for comparison.
- Move local practice between devices using a separate opt-in package. Preview changes for the same account, keep both sides of conflicts and continue with the saved lesson edition.
- Return from one optional practice action to a specific source. Preserve first decisions, support, subsequent attempts and open responses. Direct practice, full lessons, mocks, question choice and manual plans remain available.

### Review focus

Start with [evidence and counterexamples](plan.md), [research](research.md), [design](design.md), [draft and plan races](persistence.md), [other tabs](exit-tabs.md), [exam rules and import controls](exam.md) and [the 58-lesson matrix](lessons.md). The original plan assumed one local copy per question could suffice. Saving another version disproved that assumption. Keep an independent slot per editor. A second counterexample involved an imported conflict that made a seen prompt appear fresh. Preserve separate histories and combine exposure when suggesting a check.

The study state stays at v13. One additional database function signature is proposed. There are no changes to the 18 earlier migrations. This change does not require a catalogue import, data backfill, new storage binding, remote telemetry or rescoring. Existing incomplete evidence may no longer earn an estimate. The remaining disputed questions need authorised source review. The raw paper counts, browser checks and first-response calculations do not establish a learning gain.

### How to verify locally

Use the serial command order in [the work log](plan.md) on the exact candidate, followed by the isolated Pages build. Keep the run stamp and acceptance report in ignored local storage. Inspect browser skips and failures, the independent URL inventory, old-tab requests, cold and warm timings and a paged long history. Repeat on the release candidate if the tree changes. Exercise immediate exit with a second edit during a pending save, an out-of-order draft on another device, a PT409 after an exact completion and a package restored into an empty account context. Check that a one-question retry cannot replace the original 30/40 or supply an absent skill. Verify no help appears inside an active mock.

## Release conditions for a separate decision

1. Obtain approval for the PR, migration, release and any remote checks. Keep database and storage backups with a verified restore procedure. Review the outstanding questions with an authorised editor and keep any unresolved marks isolated. Review revised lesson language independently. Repeat the IME, recorder, focus, screen reader and interrupted exit checks on physical devices. Retest with the actual previous asset release if more historical files are available.
2. In an authorised staging environment run the new migration on the registered baseline, replay it, inspect grants and refresh the API schema cache. Verify both RPC signatures, idempotent receipts, reversed release order, deletion conflicts and two owners. The overload compares the stored value under the owner lock. An edit that restores an identical previous value is indistinguishable from no intervening change. The old signature remains writable. A new client with an old server stops draft writes with a visible error and retains recovery where possible. There is no unsafe fallback.
3. Ask users to save work and close previous tabs before switching clients. Coordinate refresh across devices. Old writers can overwrite new drafts and do not understand new editor slots, tab locks or lesson editions. Keep draft downloads, local practice packages, account backups and recordings separately. Files contain private material. A text download is not a cloud receipt. Storage eviction, forced session loss and termination can defeat recovery of unsaved input.
4. Only after separate authorisation, introduce the additional signature first. Check the API before serving the coordinated client build. Use the normal reviewed PR and squash workflow for master. Confirm Pages contains every previously published resource at the original path and hash. Do not switch R2 or run any seed as part of this change. If additional catalogue work is ever authorised, follow the independent dry-run, comparison, apply and separate pruning controls in [exam.md](exam.md).

## Read-only checks after a future release

Inspect the published shell, CSP, content types and cache headers. Compare known public resource fingerprints including a retained entry, a teaching pack, an audio index and a recording. Confirm a missing resource returns a non-cacheable 404. Check deployment errors and API schema visibility using authorised read-only tools. Use an authorised synthetic fixture for read-only route checks, inspect score provenance and verify that pending marks stay visible. Never open personal histories, submit answers, seed data or exercise logout against production for a smoke test. Keep all write and race probes in an isolated environment. Stop rollout if either signature, an existing resource, draft recovery or account separation fails.

## Withdrawal by area

| Area | Safe withdrawal and retained data |
| --- | --- |
| Exit and draft writes | Pause rollout. Preserve the new review, download and slot readers and both RPC signatures. Resolve or export all device copies first. Keep the guard for writers until all dependent clients retire. Never clear local storage as a recovery step. |
| Reconciliation | Withdraw automatic movement and keep explicit plan review with fresh reads. Retain completion evidence and original bindings. Do not roll plans back over subsequent edits or resubmit mock stages. |
| Exams and estimates | Withdraw the projection for future material only. Retain versioned snapshot readers and pending-mark warnings. Hide combined estimates if necessary. Preserve grades, original reports, drafts and assessments. |
| Catalogue tools | Suspend administrative writes. Preserve the local preflight and explicit confirmations. Review a fresh full difference against a known backup before any separately authorised recovery. |
| Practice and lessons | Disable new imports, recommendations or new-edition starts independently. Retain exports, both edition readers, versioned option order, journal copies and exposure. Do not open new numeric choices in an unmodified old client. |
| Pages | Rebuild a compatible earlier UI with the preserved readers and the union of asset paths. Retain old media and all content-addressed bytes. Verify fingerprints and missing paths before switching. No history rewrites or database downgrade. |
