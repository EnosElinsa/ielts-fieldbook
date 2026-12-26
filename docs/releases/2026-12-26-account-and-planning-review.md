# Account isolation and planning review, 26 December 2026

Baseline `52f81e70`. The review followed sign-in, recovery, account settings,
study planning, storage, route loading and release checks. All account
experiments used local fixtures.

## Implementation plan and acceptance criteria

1. Reproduce account transitions with deferred requests. A newer authentication
   event must win after a late lookup, password save, cancellation or sign-out.
   Verify both sign-out and a direct switch between two synthetic accounts.
2. Check the owner again after recording cleanup and before account deletion.
   Stop on a different session or workspace generation. Preserve the next
   account's in-memory state when old IndexedDB operations finish.
3. Exercise bulk scheduling with two selected tasks and a full destination.
   Preserve both task identities and count existing minutes once. Require
   consent for overtime. Match Waiting copy to the planner's seven calendar days.
4. Check route preloading against actual navigation links. Resolve query strings,
   fragments, trailing slashes and the vocabulary progress redirect before
   choosing a page module.
5. Run the full suite, production build and bundle budget in order. Check lint,
   type safety, content snapshots, SQL compatibility and synthetic browser flows.

## Reproduction and decisions

| Area | Observed behavior | Regression coverage |
| --- | --- | --- |
| Account display | A delayed initial lookup restored the previous identity after a new event. | `src/auth/AuthGate.test.tsx` |
| Recovery | A late save or cancellation closed the second account's form. | `src/auth/AuthGate.test.tsx` |
| Sign-out | A delayed recording cleanup reset the currently loaded store. A stale menu could request sign-out for a different owner. | `src/auth/signOut.test.ts` |
| Account deletion | The audio loop checked identity before requests but the final handoff to account deletion lacked a fresh session check. | `src/features/account/AccountPage.test.tsx` |
| Planning | Moving 20 minutes onto a selected 30-minute automatic task in a 30-minute day removed that task. A confirmed preview should keep 50 minutes and report 20 extra. | `src/lib/backlogRecovery.test.ts` |
| Navigation | Both skill-filtered Review links missed the exact list route. Group URLs with parameters also missed the intended module. | `tests/vocabulary/practice-and-preload.test.ts` |

The planning evidence view merges full local rows over summaries. Completion
recovery runs before carryover. The change leaves these rules, writable
collections, schema v13, vocabulary resource identities and SQL untouched.
The jsdom scroll shim only supplies a missing browser API. Layout and scrolling
still need browser coverage.

## Browser findings

The first cold Chromium run failed in listening, reading and accessibility
checks. Traces placed the invalid hook call in ThemeProvider and showed
different Vite optimizer versions for React and its renderer. Prebundling the
runtime dependencies, including lazy route imports, fixed those three checks
on a fresh start. The production chunking rules are unchanged.

The subsequent full Playwright run passed 188 of 189 checks. The Windows
WebKit intensive listening test found a closed timing panel after clicking
while a media error was being displayed. The test now waits for playback
readiness or a visible audio error before clicking. All original timing and
comparison assertions remain. Two repetitions per engine passed, six of six,
using the synthetic fixtures. The Windows WebKit fixture exercises the media
error path and cannot verify successful audio decoding on that platform.

## Content and performance priorities

The quality report covers 52,152 dictionary senses, of which 42,601 await
editorial review. This queue is distinct from the 10,070 learning variants.
All learning variants have a displayed example or reading note. Only 3,700
have collocations or reading cues. Start with the 398 variants flagged
without enrichment signals, check the context for each meaning, and require
editorial review before updating the published snapshots. Preserve existing
URLs and exact session bindings when publishing content changes.

The largest production JavaScript file is the charts chunk. Keep it lazy.
Measure progress-page load time before splitting it further. The existing
bundle gate checks both login size and the largest runtime chunk.

## Remaining boundaries

Follow-up work on the first two items is documented in the [account deletion release checklist](2026-12-26-recoverable-account-deletion.md). The observations below describe the earlier review.

- Recording deletion and account deletion use separate services. A failed
  account request cannot restore already removed recordings. Client checks
  cannot make those operations atomic. A future server-side workflow should
  bind a deletion request to the confirmed owner, record progress and support
  safe retries after partial failure. Test it on disposable staging accounts
  before adopting it.
- A local request timeout does not cancel an already issued Supabase operation.
  The revision checks protect subsequent UI state. They cannot roll back a
  remote operation that has already committed.
- Historical asset comparison requires an independently retained 460-file
  archive. Current generated files cannot serve as that reference. Keep the
  existing resource baselines until the deployment runbook's staging checks pass.

## Local verification

- Vitest passed 19,185 checks across 295 files. One optional archive
  comparison was skipped because the independent directory was unavailable.
  jsdom also logged a non-failing unsupported navigation diagnostic.
- Production build and bundle checks passed. Login JavaScript totaled 153,916
  gzip bytes across three assets. The largest runtime file was 368,212 bytes.
- ESLint, type-safety policy, dictionary snapshot, vocabulary quality,
  vocabulary identities, PGlite SQL compatibility and whitespace checks passed.
- No live database migration, production deployment or personal account
  operation was performed.
