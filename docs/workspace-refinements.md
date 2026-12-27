# Workspace refinements

Base release [PR #52](https://github.com/EnosElinsa/ielts-fieldbook/pull/52) merged as f6defc01 on 27 December 2026. The preview and master trees match. Cloudflare Pages deployed the same entry HTML, JS and CSS at the site root and the immutable deployment. Verified 36 MP3 files against the sources, then the login page and eight authenticated UI cases with a synthetic account and all backend traffic intercepted. Local unit tests passed 19,449 with one missing legacy fixture. This branch is for local improvements after that release.

## Acceptance plan

- [ ] UI. Reproduce unequal Today status labels and adjacent rules in dark mode. Check phone, tablet and desktop, including schedule, review, settings, vocabulary and practice pages. Compare before and after geometry and screenshots. Preserve focus, contrast, hit areas and collapse behaviour.
- [ ] Interaction. Record navigation with synthetic history, establish cold and repeated costs, eliminate unnecessary work, and repeat the same visits. Keep exact planned materials, boundary times, account checks, draft isolation and read-only history projections.
- [ ] Vocabulary. Resolve every group membership, compare the teaching meaning, part of speech, register and usage in the actual learning context, and check default and dictionary surfaces separately. Identify the source and precise scope for each repair. Preserve old URLs and edited senses. Distinguish automated coverage from editorial judgement.
- [ ] Reliability. Reproduce failure paths including local recovery, media, plan and review navigation, and exact assessment binding. Fix verified regressions with tests. Use isolated browser fixtures, cross-review and final serial gates. No live student data.
- [ ] Delivery. Record outcomes and constraints in this ledger. Local changes require a separate release decision.

## Practice review and recording safety

Follow-on scope for a separate local branch after PR #52 deployment verification. Leave v13 history, practice identities, assignments, band calculations and cloud writes unchanged. Use the existing journal formats, with additive fields only in the exported notes.

- [ ] R1. Find marked practice. On the preview, finish a reading note with Still unsure, then return to Learn. The menu only reports 1 of 3 and defaults to an untouched lesson. Show a direct return to the marked response and an explicit status in All lessons. Keep manual selection, unfinished drafts and due checks ahead of a marked item. Keep every marked response available and allow a specific mark to be resolved by revising the response. Review must preserve the first answer and the first finish time.
- [ ] R2. Avoid overstating spaced practice. An old worked example and an accurate check five minutes ago can currently yield a delayed writing count for an immediate second check. Use the most recent prior completed prompt at first exposure for eligibility, consistent with the other areas. Check the clock boundary and unchanged help accounting. Never infer an IELTS score.
- [ ] R3. Export usable personal notes. Existing JSON omits reading text, map rows, choices and explanations. Add only the context unlocked for each item. Keep answers, notes and drafts. No unopened examples, hidden feedback, account IDs, media or unrevealed transcripts. Test the download and the eligibility logic.
- [ ] R4. Keep learners from losing a take when navigating. In-memory audio expires when a prompt is left. Warn on internal prompt changes, return to lesson, leaving the route or reloading. Stop capture while deciding. Cancel keeps playback and download available. Avoid warnings for same-prompt steps, downloads or a denied microphone. Revoke URLs on unmount and release tracks on account change. No recording uploads.
- [ ] R5. Verify with focused tests, synthetic desktop and mobile accounts, storage failure probes, and serial repository checks. Keep the changes local for separate approval. Revert the UI commits to withdraw without deleting study data.
