# Evidence and recovery work log

Branch feat/evidence-and-recovery. Clean start on master at 6d61aabc6b0313253d625e04403f1f9e17f9490e (#53). Local only. The last of 18 registered migrations on disk is 20261226120000_recoverable_account_deletion. No remote checks or execution. Keep v13.

| Stage and owner | Dependency | Failure or control → deliverable | Gate | State |
| --- | --- | --- | --- | --- |
| 0 Lead with three independent reviewers | #53 | Reproduce, read sources, freeze assets → design and inventory | Isolated Vite Pages build, synthetic Chromium, PGlite | Baseline recorded |
| 1 Persistence | 0 | Immediate exit and full quota vs delayed save → destination receipts and loss guard | Targeted persistence and browser tests | Single-editor controls and 15 three-engine tab checks passed. Three independent prior copies survived reload and export. See [tab protocol](exit-tabs.md). |
| 2 Exams | 0 | Rejected supplied keys vs valid alternatives, absent private bank → shared rules and safe dry run | Golden, complete local replay and memory adapter | 4,757 trials, 31 scoped revisions and 15 groups pending source review. 459 targeted tests plus 320 px Chromium control passed. |
| 3 Lead | 2 interface | 1/1 replaces 30/40 → evidence selector and review links | npx vitest run tests/domain/readiness.test.ts and Progress tests | 54 targeted checks and 390 px browser control passed. Ties on the same sections, reused assessment IDs, guessed timestamps and contradictory mark ledgers excluded after independent replay. |
| 4 Persistence | 1 | PT409 vs successful reread and reversed releases → conflict resolution | npm run test:sql and plan regressions | Isolated SQL replay and 8 Chromium concurrency cases passed in both release orders. Six of seven cross-device completion rows supplied by fixture. |
| 5 Lead | 1, version contract | Notes absent from account export → separate restore preview | Same owner, wrong owner, corrupted file, intervening save | Both editions required before package restore. Added shared edition reader first. 13 full workbooks + timed drafts and fresh-context package transfer verified. 15 Chromium controls passed. |
| 6 Lessons and lead | 5 format | Surface guessing vs meaningful choices → revised material and frozen history | Audit, blind review and all 174 flows | 174 flows × two editions. 72 audio endings per edition. Fixed legacy rows passed in all three engines. |
| 7 Lead | 3, 5, 6 | Open today and finish tomorrow vs genuinely new context → optional next action | Five return paths and delayed first-response counters | Chromium 12/12 with anchored return, permission denial, two audio takes and exact sense. Separate reviewer replayed conflict exposure on 320 and 390 px. |
| 8 Lead and independent reviewer | 1–7 | Old tabs and new account → compatibility, QA and release draft | Full serial checks below | Candidate assembled. The per-commit local acceptance report and command logs are the final gate record. See [release conditions](release.md). |

Use npm test → npm run build → node scripts/check-bundle-budget.mjs, then check:types, tsc -b, check:lint, dictionary --check, vocabulary:quality -- --check, test:identities, test:sql, Deno account-deletion check, CSP preview, test:browser serial by engine, branch-base diff --check and status including untracked files. No full tests alongside builds, browser tests or benchmarks. The recorded run under ignored local/audits/evidence-54-<short-commit>/acceptance.md takes precedence over targeted counts. Release constraints include outstanding source review, mixed-version writers and physical device coverage. No deployment, PR, upload, R2 change, enrolment or user study.

## Baseline measurements

Windows, i7-14700, Chromium 159.0.8154.6, 1280 × 850. Browser plugin not available. Playwright intercepts all requests, serving a production build from disk and the synthetic account fixture. Three independent contexts per route, then a repeat visit in each. Warm here means an in-memory response cache for non-document files in the interceptor. Playwright routing disables the browser HTTP cache. Count requests including intercepted API calls up to 350 ms after a visible route-specific control or heading. JS counts uncompressed requested bytes. Reads count local files, all warm visits read one document. Wall-clock median from navigation start to visible route UI is a reproducible readiness proxy including automation polling, not a field TTI. No vocabulary packs fetched. Evidence lives under %TEMP%/ielts54 (bench.cjs, before-bench.json, before-*.png). Never compare page performance against a development server.

| Route | Requests | Reads | JS bytes | File bytes | Cold / warm ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Today |69|51|1333371|1507184|927 / 868|
| Progress |68|46|1278189|1424986|902 / 862|
| Writing Learn |42|39|1404699|1603102|899 / 878|
| Reading Learn |39|36|1261853|1429530|896 / 862|
| Listening Learn |39|36|1245128|1412805|898 / 871|
| Speaking Learn |39|36|1246783|1414460|894 / 869|
| Vocabulary Learn |41|38|1237768|1420352|892 / 877|

A separate copy of the 462 existing files preceded the CF_PAGES=1 reference build in %TEMP%/ielts54/before (8,460 resources, 3,724,726,655 bytes). The independent active manifest is the supplied #53 export. Compare path, length and SHA-256 against both before accepting any build.

## Reproductions and ownership

See [input and conflicts](persistence.md), [exam and seed probes](exam.md), [58 lessons](lessons.md), [source review](research.md) and [product and technical design](design.md). The lead bundled the original readiness selector with esbuild. With listening and reading at 30/40 and two assessed productive exercises at 7, the displayed reading / overall / gap was 7 / 7 / −0.5. Adding an unrevealed retry of one reading question gave 9 / 7.5 / 0. Removing writing still gave 9 / 7.5 / 0. Existing tests even reward a single supported section as an overall score. Preserve the legacy data as negative fixtures. Require full evidence for the positive control.

## Integration review

- Keep the edition reader before the package writer. A baseline ordinal may refer to a different statement in the new edition. Resolve it in the saved edition. The initial shared reader commit precedes restore and the complete content audit. Plan implementation and parallel browser checks overlapped this independent work.
- The independent review reproduced a missing first decimal, duplicate pooled key, contradictory pronunciation fields, a cancelled revision rejected by restore and form-only sample bypasses. Regression probes first failed, then passed with the new rules. The local content replay still has 4,757 trials with zero skipped and 15 pending groups. The original first-key failure count alone missed 18 groups.
- Imported conflicts also establish exposure. A separate copy once allowed the same reservoir prompt to count as new. The new reader keeps both histories and subtracts the union of opened IDs. Two independent contexts now offer only the remaining ferry or employee prompt. Imported or uncertain answers stay outside independent counts. Reopening a known prompt is always separate from success on a fresh check. A user can review a separate copy under Settings. The 24-hour display uses elapsed time at first opening and is a local default.
- Use the current account's existing work or a recorded error on a specific completed item. Prioritise a pending save, unfinished work, marked uncertainty, a matching error, a due check and then comparison. Keep the actual start button primary. No default collection, server requests for recommendation, study mutations or inference from prose. An optional result is a self-check. A formal attempt requires its own submission.
- Reproduce the paths with e2e/practice-return.spec.ts, e2e/skill-guides.spec.ts and e2e/evidence-recovery.spec.ts. Chromium returned focus to a question, a report and one of two meanings, with access to a complete part and Part 3 via a Part 2 card. The media check uses virtual input. Denial still permits an open response. No human learning or real-device quality result is implied.
