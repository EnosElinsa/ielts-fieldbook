# Draft and planning investigation

Local investigation on 27 December 2026 at 6d61aabc. The browser probes use the intercepted synthetic account, Chromium, Phoenix time fixed at 17 November and a local Vite server. Assertions observe request contents and mounted controls. They do not depend on a fixed typing delay.

## Baseline experiments

| Trigger | Observed failure | Control |
| --- | --- | --- |
| Enter a distinctive sentence on /write without starting the timer. Immediately choose Sign out from the account menu. Wait for Sign in and check the recovery keys. | Logout was the only matching request. No recovery remained. | Wait for a commit containing the sentence. Commit preceded logout. |
| Write the line lesson introduction, reload, replace it while writes to writing:lessons:v1 throw QuotaExceededError. Open Question bank. Wait for Question layout and removal of the original field. Go back. | The introductory sentence reverted to the first version. | With writable storage the replacement survived. |
| Return PT409 on automatic schedule writes until load_planning_workspace runs twice. | Today retried the stale version. The probe counted one read and three attempted writes. | Planning → Refresh plan fetched again. Two reads and two writes. |
| Use PGlite with the registered workspace function and two batches based on the same missing draft. Release the newer edit first and the older one second. | Both commits succeeded. The older text won even with an extra drafts object under baseline. | Reverse release order. The newer text won. |

The draft timer, local recovery and cloud receipt are three different signals. Both productive editors update memory synchronously. A 1.5 s debounce usually follows. The desk only guards failure or a running timer. The sign-out path verifies the account but never waits for the draft queue. The workbook store holds failed patches in memory and checks envelope revisions. A footer warning alone cannot protect an unmount. A workspace advisory lock serializes commits but does not validate the draft version they edited. The current refresh reads targeted vocabulary evidence only. Loaded full histories override every summary, including stale rows with the same ID.

## Proposed transitions and boundaries

1. Keep owner and account scope, per-response edit generation, local persistence and cloud acknowledgement separate. Before voluntary sign-out block further interaction, drain outstanding edits through the existing queue and check the current generation again immediately before logout. Bound the wait. On failure stay signed in and offer retry, cancellation, an export from memory and an explicit destructive exit. Offer a separate file for device-only lessons. Never promote downloads to receipts. On forced invalidation abort the operation and unmount the old workspace. Native unload is best effort. An OS kill can omit it entirely.
2. For failed workbook writes use the existing practice guard on links, task switches, Back, Forward and reload. Keep the latest book and timed response available in the existing download. Do not treat a conflict as permission to overwrite another tab.
3. Route both plan pages through one retry operation. A transport error can retry the save. A stale stamp needs a fresh workspace and comparison before rebuilding automatic changes. Keep manual editor state and concurrent drafts. Limit completion reads to projections keyed by started plans or their exact review targets. Reconcile those durable rows only in a temporary planning view before carryover. Never replace a full collection with a projection, replay productive mocks or save histories during schedule repair.
4. Check per-draft baselines in an additive SQL entry point under the same owner lock. Protect inserts, updates, deletes and mixed transactions. Respect receipt replay. A mismatch keeps the server copy and the local recovery copy. A refreshed session can compare them before choosing. Reject unguarded fallback on an older server. Rolling back the UI must retain the new function and all local recovery while newer tabs may still depend on them. Legacy clients remain last-writer-wins and need a coordinated upgrade before concurrent editing is safe.

## Acceptance gates

Repeat each control. Hold an older acknowledgement through another edit. Verify the downloaded bytes, rejected saves, late callbacks after an owner switch and repeated clicks. Check that cancel leaves the same textbox editable. Return a second plan conflict and a failed refresh without creating a retry loop. Exercise both response orders in isolated SQL, stale deletes, mixed rollback, unrelated drafts, idempotent replay and owners A and B. Check exact completion for reading, listening, writing, speaking, vocabulary and intensive review against same-material wrong-plan and partial-work controls. Inspect the emitted collection names as well as the rendered result.
