# Workspace refinements

Base release [PR #52](https://github.com/EnosElinsa/ielts-fieldbook/pull/52) merged as f6defc01 on 27 December 2026. The preview and master trees match. [Production](https://ielts-fieldbook.pages.dev) and the [immutable deployment](https://195c44ce.ielts-fieldbook.pages.dev) were checked after the merge. Cloudflare Pages deployed the same entry HTML, JS and CSS at the site root and the immutable deployment. Verified 36 MP3 files against the sources, then the login page and eight authenticated UI cases with a synthetic account and all backend traffic intercepted. Local unit tests passed 19,449 with one missing legacy fixture. This branch is for local improvements after that release.

## Acceptance plan

- [x] UI. Reproduce unequal Today status labels and adjacent rules in dark mode. Check phone, tablet and desktop, including schedule, review, settings, vocabulary and practice pages. Compare before and after geometry and screenshots. Preserve focus, contrast, hit areas and collapse behaviour.
- [x] Interaction. Record navigation with synthetic history, establish cold and repeated costs, eliminate unnecessary work, and repeat the same visits. Keep exact planned materials, boundary times, account checks, draft isolation and read-only history projections.
- [x] Vocabulary. Resolve every group membership, compare the teaching meaning, part of speech, register and usage in the actual learning context, and check default and dictionary surfaces separately. Identify the source and precise scope for each repair. Preserve old URLs and edited senses. Distinguish automated coverage from editorial judgement.
- [x] Reliability. Reproduce failure paths including local recovery, media, plan and review navigation, and exact assessment binding. Fix verified regressions with tests. Use isolated browser fixtures, cross-review and final serial gates. No live student data.
- [x] Delivery. Record outcomes and constraints in this ledger. Local changes require a separate release decision.

## Practice review and recording safety

Follow-on scope for a separate local branch after PR #52 deployment verification. Leave v13 history, practice identities, assignments, band calculations and cloud writes unchanged. Use the existing journal formats, with additive fields only in the exported notes.

- [x] R1. Find marked practice. On the preview, finish a reading note with Still unsure, then return to Learn. The menu only reports 1 of 3 and defaults to an untouched lesson. Show a direct return to the marked response and an explicit status in All lessons. Keep manual selection, unfinished drafts and due checks ahead of a marked item. Keep every marked response available and allow a specific mark to be resolved by revising the response. Review must preserve the first answer and the first finish time.
- [x] R2. Avoid overstating spaced practice. An old worked example and an accurate check five minutes ago can currently yield a delayed writing count for an immediate second check. Use the most recent prior completed prompt at first exposure for eligibility, consistent with the other areas. Check the clock boundary and unchanged help accounting. Never infer an IELTS score.
- [x] R3. Export usable personal notes. Existing JSON omits reading text, map rows, choices and explanations. Add only the context unlocked for each item. Keep answers, notes and drafts. No unopened examples, hidden feedback, account IDs, media or unrevealed transcripts. Test the download and the eligibility logic.
- [x] R4. Keep learners from losing a take when navigating. In-memory audio expires when a prompt is left. Warn on internal prompt changes, return to lesson, leaving the route or reloading. Stop capture while deciding. Cancel keeps playback and download available. Avoid warnings for same-prompt steps, downloads or a denied microphone. Revoke URLs on unmount and release tracks on account change. No recording uploads.
- [x] R5. Verify with focused tests, synthetic desktop and mobile accounts, storage failure probes, and serial repository checks. Keep the changes local for separate approval. Revert the UI commits to withdraw without deleting study data.

The focused review and writing run passed 62 tests. Fourteen Chromium scenarios verified selection priority, marked responses, a second tab, downloading during a failed save, multi-take playback and release, microphone denial and the seven blocked-write cases. In particular, a failed new-prompt write preserves the recording. A cancelled leave while recording stops capture and keeps the take available. The browser cannot tell whether a download was saved, so the prompt still warns about its temporary audio until the learner leaves. Account changes end capture without delaying sign-out.

## Layout and navigation

The [master workflow](https://github.com/EnosElinsa/ielts-fieldbook/actions/runs/52059379157) passed the checks, four test jobs and three browser jobs. Subsequent measurements are local. Unequal Today labels, stacked borders and cramped narrow layouts failed the original checks. All nine regression cases passed across Chromium, Firefox and WebKit. A separate Chromium sweep checked 33 routes at seven widths and eight rest-day states, for 239 states in total. At 375 px, the 22.5 px streak label and 44 px due link now both have 44 px height. The three Planning totals now align at 320 px even when one heading wraps. An additional sweep of four routes at 20 widths caught and verified the repairs between breakpoints. Reviewed representative dark-mode screenshots at 320 and 375 px. Rest days now omit empty counters and repeated copy while retaining the overdue link. The sweep covers browser emulation, without physical devices.

## Repeated visits

Synthetic Chromium run with 1,000 saved words and 657 due. Phone used 1,000 reviews and desktop 10,000. Medians of five warm visits after a first round trip, in milliseconds from click to the first stable ready frame. The loaded case opens wordbooks first. Blocking sums the portion above 50 ms of each long task.

| Width | Teaching | Planning before / after | Today before / after |
| --- | --- | ---: | ---: |
| 390 | loaded | 902 / 171 | 4138 / 87 |
| 1440 | loaded | 911 / 228 | 3960 / 96 |
| 390 | metadata | 389 / 62 | 961 / 49 |
| 1440 | metadata | 392 / 171 | 882 / 47 |

Phone blocking in the loaded case fell from 299 to 0 ms for Planning and from 3429 to 0 ms for Today. First visible frames fell from 121 to 52 ms and 897 to 29 ms. The first visit to Planning after opening wordbooks took 1,277 / 460 ms on the phone viewport and 1,133 / 492 ms on desktop. These timings measure this fixture and machine, using desktop Chrome without CPU throttling. Network, authentication and physical device costs can differ.

No warm backend requests, teaching downloads, writes or runtime exceptions occurred. Compared all 37 generated tasks and visible IDs to the full metadata baseline. Three previously inconsistent batch numbers now follow the complete published ordering even if only part of a group was loaded first. All four final scenarios reproduced the same ordered plan and 657 due words. Frozen targets stay intact.

Public lookup indexes follow immutable teaching arrays. Review candidates are local to an owner and epoch and expire at time boundaries or input changes. No saved plan is cached. Each pass reconciles completion evidence again. The schedule shares group inputs and stages collapsed days on small screens. Targeted coverage passed 349 tests across 14 files plus type and lint checks.

## Reliability follow-up

A synthetic state with one submitted session in the planning summary showed two reviews in the synchronous preview and none in the saved async schedule. The candidate reader now projects the relevant read-only session summaries, expires on changes, and defers to the actual record by ID. Unbound tasks describe material selection instead of advertising zero questions. Manual writing drills and intensive listening show the chosen exercise. Vocabulary-only budgets are checked against effective weekday minutes, including rounding.

Two delayed starts previously opened Writing or Speaking after the learner had navigated elsewhere. Account, load and location checks now shield the intervening page and drafts. Module loads merge into current state after imports, with regional spelling repairs limited to vocabulary states. A failed save at mock expiry no longer consumes the deadline submission. Reproduced the delayed starts and failed deadline path before integration. All 374 tests in the five targeted suites passed against the combined changes.

A second pass found three routing and review defects. Binding now respects a paused exam when the only available record is a summary. The active review matches the visible skill and clones only errors and plans, leaving full practice histories in place. Completed writing and speaking tasks open their matching review even when the current workspace is on another skill. The three affected suites passed 225 tests.

## Wordbooks and practice

See [Vocabulary lesson review](vocabulary-lesson-review.md) for the material, review boundaries and verification. Work found during the final cross-check was first reproduced on the integrated branch. Of 30 focused cases, 29 failed before the fixes. The ten affected suites then passed 274 tests. A further 33 tests cover recommendations, including older results with an empty secondary example.

- [x] Bind practice, recommendations and confusion checks to the selected lesson even when the saved source points to an earlier meaning. Reject unrelated groups. Preserve explicit dictionary choices.
- [x] Keep both failed meanings on retry after a planned dictation. Honour multiple deliberate choices within the requested capacity. Report collisions when two old questions would resolve to one new card. Keep automatic dictation deduplication.
- [x] Distinguish dictionary references and excerpts from usable practice examples. Do not read relation lists aloud or fill an empty secondary example with the first sense. Retain frozen answers and session text.
- [x] Stop enrolment on stale, failed or superseded loads. Check account identity and its cancellation signal after asynchronous work. Only save enrolments, vocabulary and vocabulary states. Preserve cleared notes, archive flags, concurrent drafts and existing review counts.

Enrolling a whole book formerly searched and normalised both the catalogue and account lists again for each member. A single operation now indexes entries, saved terms, IDs and existing learning states, and merges a sanitised public entry only once per word. A local Node replay compared the pre-change function at b258c2e9 to three new runs against an empty synthetic store. It verified ordered identities, source links, word content and initial learning records, excluding timestamps and the change to word-level membership. IELTS Vocabulary took 1,870 ms before and a median 37 ms after for 3,592 distinct words. IELTS Listening Vocabulary took 2,483 ms and 27 ms for 3,012 words. Network and cloud persistence time are separate.

## Compatibility and release scope

A public read of the live PR #52 site returned the correct current manifest and a 404 for the earlier PR #44 manifest. Reconstructing the bytes in memory alone leaves an open tab dependent on the previous deployment. [Pages builds](deployment.md#historical-vocabulary-resource-offload-r2--pages-function) now include retained packs by default. Use active-only output on Pages after verifying the R2 binding and its historical contents. A dry run verified 8,460 content-addressed files including 7,998 historical files. No bucket or deployment was changed.

Rebuilt the October catalogue independently from commit 47d98291 using its own script and 16 original public inputs. The 460 files include manifest 594ea6a804861668 and teaching index 61322c9fd3ccb3d1. Supplied the reconstructed archive as the legacy fixture. Separately compared every URL, length and full SHA-256 from the 462 files in the previous production build, totalling 276,068,202 bytes.

A separate local build with `CF_PAGES=1` produced 14,623 files and 3,783,820,135 bytes. The largest file was 5,173,213 bytes. These fit the [Pages file count and size limits](https://developers.cloudflare.com/pages/platform/limits/). All 8,460 resource files matched their SHA-256 filename prefixes. All 8,223 distinct resource links in 158 manifests and 79 teaching indexes resolved. The previous production files, the October fixture and the 462 active files from the regular build all matched byte for byte. The current manifest is 0a6ed65abf229499 and the teaching index is 7fd6d6dc04a45451. Both the earlier 3ce90c4c5b58aa11 manifest and c5d5268a5217c70d from PR #52 are present. This verifies local output. Actual hosting, previous-tab navigation and cache behaviour need a preview before the next production release.

## Integration checks

At 3dc4f8e6, the serial run with the historical fixture passed 19,519 tests in 317 files, followed by the production build and JavaScript budget check. Login scripts totalled 154,468 bytes gzipped. The largest JavaScript asset was 375,575 bytes. Both build modes passed the budget. Type coverage, lint, dictionary and quality reports, vocabulary identities, SQL compatibility, Deno and the three-engine CSP and HSTS preview all passed. The test run logged a jsdom navigation warning and Vite reported the existing mixed static and dynamic assessment import.

The complete local Playwright run at 3f83789f passed all 95 Chromium cases, 94 Firefox cases and 94 WebKit cases in 30.2 minutes. The virtual microphone exercise ran in Chromium and skipped the other two engines by design. No retries were needed. An earlier run on b258c2e9 had three Chromium timeouts during parallel work. All three passed on isolated replay and again in this full run.

A follow-up compared 18 readings with 15 complete dictionary entries. The new source assertions and count check failed before correction. Three focused suites then passed 54 tests. The full run at d232ae8e caught an explicit link to *democracy* that no longer agreed with the approved default. Removed the redundant override and kept the original assertion. Four focused suites passed all 63 tests. The final dictionary probe found no changes to the 717 affected learning contexts. The [review](vocabulary-lesson-review.md) documents source selection and remaining editorial work.

Both active resource paths passed an independent comparison with the source audit. The first read 165 complete groups then 64 entry shards. The second read the 64 teaching shards first and then the 165 teaching groups. Each recovered all 16,296 distinct contexts with matching text, reading and reference flags, priorities, sentence gaps and distinction availability. This comparison must use only active manifest links. Loading every historical revision into a single runtime mixes incompatible legacy and current IDs. The other retained packs were checked separately by URL and hash.

After the reference fixes, 18 browser scenarios across Chromium, Firefox and WebKit passed. Each engine also opened the 18 source readings individually at 375 px. This included the earlier explicit *democracy* link, the example text and reading-note labels. A screenshot exposed a 5.19 px difference between the tops of the practice buttons when one label wrapped. Stretching the two buttons along the cross axis corrected it. The regression verifies matching positions, heights and overflow at six widths from 320 to 1280 px, then opens the mode menu. All 12 visual tests passed in the three engines.

The final full run at 3dc4f8e6 used two workers. Of 288 cases, 284 passed on the first attempt, two passed on retry and two skipped by design. Chromium completed 96, Firefox 95 and WebKit 95. Both retries were the first Chromium checks of the parallel run. The account deletion form and listening map error message each missed a five-second initial wait. A separate fresh-server run with a single worker and no retries passed both and the new layout check. The timing sensitivity remains worth monitoring.

## Proposed pull request

`fix(study): speed up planning and keep practice aligned with each lesson`

Learners can return to Today and Planning with less waiting, use narrow screens without overlapping controls and enrol in a wordbook with fewer repeated searches. Group lessons, exercise prompts and results keep the selected meaning. Vocabulary changes leave earlier answers and personal notes intact. Practice marked Still unsure is easier to find. Exported notes include the context already unlocked. The recording warning gives learners time to download a temporary take.

The branch leaves the v13 study schema and cloud contracts in place. Release through a separate pull request and squash merge after approval. Before merging, verify static resource delivery, a previous open tab, a fresh session and a recorded attempt on the preview. Verify the deployed SHA and recheck the public site with intercepted synthetic accounts. Keep the previous deployment available for rollback. No change to the database or to account permissions is required.
