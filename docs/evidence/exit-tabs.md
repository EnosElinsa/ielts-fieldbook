# Signing out with another editor open

## Failure and decision

On 27 December 2026 an intercepted Chromium session exposed a race after single-tab saving had been fixed. Two tabs opened the same writing question. Tab A started signing out. While the logout response was held, tab B accepted another sentence and wrote it locally. On release, both tabs returned to Sign in. The sentence was absent from both the recorded cloud requests and device storage. Rechecking local storage just before logout would miss this interval. A second probe combined a draft conflict with full device storage. Only tab B held the latest words.

Each live workspace now holds a shared Web Lock for its owner. Signing out requests an exclusive lock. A BroadcastChannel message carries a random request identifier only. Each peer suspends editing before releasing its shared lock. An input composition, pending exit, guarded practice or unconfirmed draft prevents that release. An unresponsive peer blocks the request after three seconds. Save or download work in the other tab and return to retry. A first version let WebKit reacquire a shared lock too soon. A separate lock now holds returning peers until the exit attempt finishes.

The initiator checks the session generation, current draft and reviewed device revisions again before logout. If work changed while the warning was open, the learner must review it again. Download drafts includes the current editor, each stored recovery copy, outstanding comparisons and pending review notes. The practice package is separate. Save recordings individually. Cancellation keeps the editor available. When the installed auth SDK reports an error, cleanup depends on whether local sign-out occurred. A simulated HTTP 400 still ended the local session. A failed logout with an active session preserved the drafts.

## Reproduction and limits

Use the synthetic account fixture with intercepted requests. Run `npx playwright test e2e/sign-out-tabs.spec.ts --workers=1`. The initial three Chromium checks failed. The final five checks passed on Chromium, Firefox and WebKit, 15 runs in total. They cover delayed success and HTTP error, a second tab unable to save anywhere, a changed lesson after a discard prompt, and an unresolved local recovery alongside a newer confirmed edit. The last check reads the downloaded file and verifies both texts, cancellation and zero logout requests.

Three additional Chromium probes passed. Dispatching composition start in a peer prevented logout until composition end and retry. Holding a synthetic shared lock without a listener returned control to the initiating editor. A timed rewrite could still be explicitly discarded after waiting across timer ticks. Simulated composition events cannot establish native mobile keyboard behavior.

The lock applies to participating same-origin tabs in one browser storage partition. Before switching builds, save and close older tabs that predate the protocol. Browsers without the required APIs show a warning and require an explicit exit choice. Other devices require server-side draft conflict detection. A forced process exit, browser storage eviction or an already submitted authentication request cannot be undone by the client. Keep local recovery records when rolling back and export all unresolved versions first. Older clients cannot read the new per-editor recovery slots.
