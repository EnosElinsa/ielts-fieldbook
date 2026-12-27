# Workspace refinements

Base release [PR #52](https://github.com/EnosElinsa/ielts-fieldbook/pull/52) merged as f6defc01 on 27 December 2026. The preview and master trees match. Cloudflare Pages deployed the same entry HTML, JS and CSS at the site root and the immutable deployment. Verified 36 MP3 files against the sources, then the login page and eight authenticated UI cases with a synthetic account and all backend traffic intercepted. Local unit tests passed 19,449 with one missing legacy fixture. This branch is for local improvements after that release.

## Acceptance plan

- [x] UI. Reproduce unequal Today status labels and adjacent rules in dark mode. Check phone, tablet and desktop, including schedule, review, settings, vocabulary and practice pages. Compare before and after geometry and screenshots. Preserve focus, contrast, hit areas and collapse behaviour.
- [x] Interaction. Record navigation with synthetic history, establish cold and repeated costs, eliminate unnecessary work, and repeat the same visits. Keep exact planned materials, boundary times, account checks, draft isolation and read-only history projections.
- [ ] Vocabulary. Resolve every group membership, compare the teaching meaning, part of speech, register and usage in the actual learning context, and check default and dictionary surfaces separately. Identify the source and precise scope for each repair. Preserve old URLs and edited senses. Distinguish automated coverage from editorial judgement.
- [ ] Reliability. Reproduce failure paths including local recovery, media, plan and review navigation, and exact assessment binding. Fix verified regressions with tests. Use isolated browser fixtures, cross-review and final serial gates. No live student data.
- [ ] Delivery. Record outcomes and constraints in this ledger. Local changes require a separate release decision.

## Practice review and recording safety

Follow-on scope for a separate local branch after PR #52 deployment verification. Leave v13 history, practice identities, assignments, band calculations and cloud writes unchanged. Use the existing journal formats, with additive fields only in the exported notes.

- [x] R1. Find marked practice. On the preview, finish a reading note with Still unsure, then return to Learn. The menu only reports 1 of 3 and defaults to an untouched lesson. Show a direct return to the marked response and an explicit status in All lessons. Keep manual selection, unfinished drafts and due checks ahead of a marked item. Keep every marked response available and allow a specific mark to be resolved by revising the response. Review must preserve the first answer and the first finish time.
- [x] R2. Avoid overstating spaced practice. An old worked example and an accurate check five minutes ago can currently yield a delayed writing count for an immediate second check. Use the most recent prior completed prompt at first exposure for eligibility, consistent with the other areas. Check the clock boundary and unchanged help accounting. Never infer an IELTS score.
- [x] R3. Export usable personal notes. Existing JSON omits reading text, map rows, choices and explanations. Add only the context unlocked for each item. Keep answers, notes and drafts. No unopened examples, hidden feedback, account IDs, media or unrevealed transcripts. Test the download and the eligibility logic.
- [x] R4. Keep learners from losing a take when navigating. In-memory audio expires when a prompt is left. Warn on internal prompt changes, return to lesson, leaving the route or reloading. Stop capture while deciding. Cancel keeps playback and download available. Avoid warnings for same-prompt steps, downloads or a denied microphone. Revoke URLs on unmount and release tracks on account change. No recording uploads.
- [ ] R5. Verify with focused tests, synthetic desktop and mobile accounts, storage failure probes, and serial repository checks. Keep the changes local for separate approval. Revert the UI commits to withdraw without deleting study data.

The focused review and writing run passed 62 tests. Fourteen Chromium scenarios verified selection priority, marked responses, a second tab, downloading during a failed save, multi-take playback and release, microphone denial and the seven blocked-write cases. In particular, a failed new-prompt write preserves the recording. A cancelled leave while recording stops capture and keeps the take available. The browser cannot tell whether a download was saved, so the prompt still warns about its temporary audio until the learner leaves. Account changes end capture without delaying sign-out.

## Layout and navigation

The [master workflow](https://github.com/EnosElinsa/ielts-fieldbook/actions/runs/52059379157) passed the checks, four test jobs and three browser jobs. Subsequent measurements are local. Unequal Today labels, stacked borders and cramped narrow layouts failed the original checks. All nine regression cases passed across Chromium, Firefox and WebKit. A separate Chromium sweep checked 33 routes at seven widths and eight rest-day states. Reviewed representative dark-mode screenshots at 320 and 375 px. Rest days now omit empty counters and repeated copy while retaining the overdue link. The sweep covers browser emulation, without physical devices.

## Repeated visits

Synthetic Chromium run with 1,000 saved words and 657 due. Phone used 1,000 reviews and desktop 10,000. Medians of five warm visits after a first round trip, in milliseconds from click to the first stable ready frame. The loaded case opens wordbooks first. Blocking sums the portion above 50 ms of each long task.

| Width | Teaching | Planning before / after | Today before / after |
| --- | --- | ---: | ---: |
| 390 | loaded | 902 / 137 | 4138 / 109 |
| 1440 | loaded | 911 / 242 | 3960 / 94 |
| 390 | metadata | 389 / 63 | 961 / 45 |
| 1440 | metadata | 392 / 179 | 882 / 49 |

Phone blocking in the loaded case fell from 299 to 0 ms for Planning and from 3429 to 0 ms for Today. First visible frames fell from 121 to 32 ms and 897 to 23 ms. These timings measure this fixture and machine. No warm backend requests, teaching downloads, writes or runtime exceptions occurred. Compared all 37 generated tasks and visible IDs to the full metadata baseline. Three previously inconsistent batch numbers now follow the complete published ordering even if only part of a group was loaded first. Frozen targets stay intact.

Public lookup indexes follow immutable teaching arrays. Review candidates are local to an owner and epoch and expire at time boundaries or input changes. No saved plan is cached. Each pass reconciles completion evidence again. The schedule shares group inputs and stages collapsed days on small screens. Targeted coverage passed 349 tests across 14 files plus type and lint checks.

## Reliability follow-up

A synthetic state with one submitted session in the planning summary showed two reviews in the synchronous preview and none in the saved async schedule. The candidate reader now projects the relevant read-only session summaries, expires on changes, and defers to the actual record by ID. Unbound tasks describe material selection instead of advertising zero questions. Manual writing drills and intensive listening show the chosen exercise. Vocabulary-only budgets are checked against effective weekday minutes, including rounding.

Two delayed starts previously opened Writing or Speaking after the learner had navigated elsewhere. Account, load and location checks now shield the intervening page and drafts. Module loads merge into current state after imports, with regional spelling repairs limited to vocabulary states. A failed save at mock expiry no longer consumes the deadline submission. Reproduced the delayed starts and failed deadline path before integration. All 374 tests in the five targeted suites passed against the combined changes.

A second pass found three routing and review defects. Binding now respects a paused exam when the only available record is a summary. The active review matches the visible skill and clones only errors and plans, leaving full practice histories in place. Completed writing and speaking tasks open their matching review even when the current workspace is on another skill. The three affected suites passed 225 tests.
