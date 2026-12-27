# Exam evidence and seed controls

## Reproduction at 6d61aabc, 27 December 2026

I inspected only the five shared exam tables in the local 26 December release snapshot, the local 27 December review and its two audit reports. No account tables, live services or administrator credentials were involved. The original raw collector directory is absent. The shared copy includes the imported instructions, rendered page, transcript and keys. Do not treat these as an independently licensed publisher key or an independent human listening check.

I bundled the existing scoring module in the system temporary directory with esbuild. For every listed answer, including each alternative individually and each full pooled choice set, I compared gradeQuestion with gradeAttempt on a synthetic attempt. I ran validateCatalog on the same rows. The ignored local report is local/audits/evidence-v1-exam-before.json. The result was 56 papers, 392 sections, 4,339 groups, 4,480 slots, 4,757 trials, zero skipped, zero disagreement between the two graders and all 133 complete multiple sets accepted. Among 4,206 other groups, 8 primaries failed, 5 retained a passing alternative, and 3 had no accepted key. **26 groups** lost at least one listed answer, including 18 outside the primary-key review. Only two got an importer warning. A passing alternative is insufficient evidence that a question is sound.

| Synthetic listed key | Import warning | Accepted | Required decision |
| --- | --- | --- | --- |
| One word and/or a number, room B2 | No | No | Two word tokens, reject |
| Same, 7 10 | No | No | Two numbers, reject |
| Same, room 7 | No | Yes | One of each, accept |
| One number only, no metadata, green | No | No | Reject |
| One word only, no metadata, green room | No | Yes | Derive limit, reject |
| Same, green | No | Yes | Accept |
| One word only, explicit one, green room | Yes | No | Reject |

The importer ignored every token containing a digit and skipped missing numeric metadata. The grader counted alphanumeric tokens but missed some instructions. [IELTS Listening](https://ielts.org/take-a-test/test-types/ielts-academic-test/ielts-academic-format-listening) and [Academic Reading](https://ielts.org/take-a-test/test-types/ielts-academic-test/ielts-academic-format-reading) format pages, full HTML consulted on 27 December 2026, require following the question-specific limits, count hyphenated words as one, and caution about spelling. Reading short-answer guidance permits figures or words for numbers. The [IDP numbers article](https://ielts.idp.com/prepare/article-how-to-write-numbers-in-ielts) returned HTTP 403. I read the full [IDP Australia edition](https://ielts.com.au/australia/prepare/article-how-to-write-numbers-in-ielts), dated 20 May 2020, on 27 December 2026. It illustrates ordinal dates, grouped telephone numbers and unit abbreviations. It advises copying punctuation in Reading. No claim of an official universal parser follows. Fieldbook compares declared forms with case, outer punctuation, grouping commas and the existing explicit regional spelling variants normalised. A mixed token counts as a word. A numeric date or time can be one number. Do not collapse arbitrary numeric sequences, guess a synonym or accept unlimited text on a numeric instruction. Use narrow reviewed formatting rules for specific source fields. Deduplicate selections before charging slots, cap partial credit at the number of distinct correct selections, and award zero for over-selection. These are app policies.

## Disposition and design

Do not distribute source strings or change historical snapshots. Apply a versioned pure projection to fresh questions with matching provenance, then freeze that view in the existing snapshot. Retain identifiers, option order and exact planned targets. Grade the saved snapshot on resume. Re-run import validation and the independent golden tests on the fresh view. Flag residual rejected keys, ambiguous instructions and unresolved numbering for review. Preserve the original denominator and response, mark affected questions pending, expose confirmed marks separately and exclude affected attempts from readiness. A completed historical grade stays unchanged. Reviewing a result must never rescore an absent mark against newer material.

| Local identifier | Observed evidence | Proposed handling and check |
| --- | --- | --- |
| 10011 | Date field, transcript and unadorned alternative agree on day and month | Recognise listed ordinal date formats for this slot only |
| 10053 | Group title covers 1–4, embedded instruction changes at 5 through 10, two-word title in transcript | Use the second two-word limit for that range |
| 10056 | Same embedded instruction, two-word title in transcript | Same correction, independently check the answer |
| 10057 | Same range, shorter alternative also present in transcript | Retain both supplied forms and apply the two-word limit |
| 10169 | Postcode field and equivalent compact alternative | Permit spacing for that code only |
| 8501 | Numeric interval and hyphenated equivalent, the latter occurs in transcript | Accept both supplied representations in this slot |
| 8558 | Telephone field, grouped digits in transcript, compact key | Treat the listed groups as one phone number here |
| 9535 | Postcode field, compact transcript matches after normalising case and spacing | Treat spacing as formatting in this slot |
| 8922 in 937 | 71 outside range, prompt starts with 17, heading 14–17 and neighbours 16 and 18 | Project 17 and require one occurrence of each slot |
| 9769 in 1050 | Two-slot item starts at 24, prompt explicitly covers 23–24, group covers 21–24, next item is 25 | Project 23 and require contiguous nonoverlapping slots |

The same scan found a second instruction change in section 1043 and a missing parsed limit in 1024. Inspect the rendered ranges when deriving limits. A change to an unrelated source hash must not inherit an exception. Exercise all historical and projected keys, distinguish unresolved variants from entirely rejected sets and compare all 40 positions per skill and paper. Restore old behaviour by withdrawing the projection for future sessions only. Retain the reader for already-created revised snapshots and the warning for disputed results.

## Administrator surfaces

Static baseline inspection found that seed-bank reads an environment file, silently substitutes public samples per missing private input, upserts all three tables, then deletes excess IDs using one unpaginated selection. Vocabulary seeding selects a fallback and writes immediately. Exam seeding defaults to local validation but lacks target and difference confirmation. No other JavaScript importer issues catalogue upserts. Use credential-free dry runs by default. Require explicit source, matching reviewed input digest and exact target before a remote comparison. Compare every page with stable ordering, bind an apply confirmation to the computed difference and separate deletion confirmation to the exact stale set. Verify completed writes before deletion. Never delete vocabulary, exam or personal data. A failed run may have written earlier batches. Re-plan from the current target, check the new difference and replay confirmed changes. Restore from an independently reviewed prior catalogue if a release is withdrawn. No remote run is authorised here.

Use disposable synthetic sources and a memory adapter for absent, empty, sample, incomplete, duplicate and wrong-target inputs, truncated pages, upload interruption, partial writes, drift, prune failures and replay. The production client must be unreachable in local mode. Confirm no writes on invalid input and no deletion before full success. The input digest and remote comparison protect separate failure modes.

An isolated instrumented copy of the old bank CLI, pointed only at synthetic public samples with the private directory absent, received --dry-run. The in-memory adapter recorded three single-row upserts and three single-ID deletes. Replacing the client and the two environment lookups in that copy prevented network and credential use. The flag was ineffective. This is a controlled reproduction of the old path, with no database changes.

## Implementation and local replay

The runtime and CLI share [answer rules](../../src/domain/exam/answerRules.ts) and [versioned source projections](../../src/domain/exam/questionRevisions.ts). The account store still uses schema v13. Fresh attempts on the identified 2026-10 Academic catalogue record the track and explicit initial help state. Unknown catalogues retain unknown category. Scoring freezes the question set and uses that set on submission. A terminal result is never recalculated, even when a score is absent. Historical limitations and disputed rows exclude the result from readiness.

Replay with Node 22.18 or newer, pointing only at the directory containing the five shared exam table exports. The command reads no personal tables.

~~~sh
node scripts/audit-exam-integrity.mjs --database <local-shared-table-directory> --out local/audits/evidence-v1-exam-after.json
npx vitest run tests/domain/seed-controls.test.ts tests/domain/exam-contract.test.ts tests/domain/exam.test.ts tests/domain/exam-import.test.ts tests/storage/examCatalog.test.ts src/features/exam --maxWorkers=1
npm run test:browser -- e2e/exam-evidence.spec.ts --project=chromium
~~~

Rerun on 27 December covered all 4,757 trials without skipped rows. The old view had 8 failed primaries, 19 groups with at least one rejected alternative, 26 affected groups overall and 3 entirely rejected sets. On the revised view, 31 groups carry a scoped revision. All 4,206 primary keys and all 133 complete choice sets now pass direct replay. There are zero remaining number warnings and all 112 paper/skill pairs have precisely the slots 1–40. Per-question outcomes record the accepted flags before and after, the disposition and the whole-attempt cross-check. The audit preserves its raw warnings as well as revised ones. No bank row was modified.

In addition to the eight and the two numbering corrections above, the reviewed rules preserve listed ordinal-date alternatives for 7292, 7328 and 8418. The limits for 1042 apply to all six later questions, the second block in 1043 changes the numeric allowance for 6–10, and both pages in 1024 provide the omitted one-word instruction. Local rendered markup, accessible source metadata and transcript strings were checked. No publisher reissue, live validation, manual audio adjudication or source edit is implied.

**15 groups still require source adjudication.** In each, a primary passes but at least one listed alternative fails the instruction. Preserve the original key. Treat the whole group as pending in a new submission, retaining the response, total slots and other marks. Leave it out of wrong-answer retries. Do not present an accepted answer, band or learner error for that slot. A historical verdict stays on file with a warning. The count of pending attempts can fall only with separately reviewed new material.

| IDs | Unresolved interpretation |
| --- | --- |
| 10237, 10321, 10399, 10908, 10989, 10995, 11195, 11273, 6461, 8390, 9211, 9485 | Written number, time, currency or unit expressions with multiple words. Do not silently ignore word counts or convert an arbitrary phrase to a digit. |
| 11188, 11193 | Multiple additional date variants include articles and prepositions. The general date examples do not resolve every form for this slot. |
| 6857 | Expanded possessive phrase exceeds the declared two words. |

For each pending row, compare the declared key with the exact question range and the authorised original, verify alternate forms independently, bind a new correction to the reviewed edition, and replay both views. A new source version must not inherit an earlier exception. Prior snapshots and prior grades remain immutable.

Initial golden checks failed 11 of 21 before implementation. Final targeted run passed 459 tests in 34 files. A first UI sweep exposed an empty alternative that should never be treated as meaningful content, and an independent navigation change blocking the intensive-listening return path. Both were repaired before the passing run. In Chromium at 320 px, the synthetic number-only hint rejected a word and cleared for a number. A disputed gap retained the typed response and denominator with 1/2 confirmed marks, no error retry or band. Local evidence is under %TEMP%/ielts54 in phase2-*.log and exam-e2e/pending.png. No browser tests exposed catalogue data.

## Catalogue operator checklist

Use the current Node 22 LTS release or newer. No seed is part of this local iteration. The isolated test suite supplies synthetic files and a memory adapter, including 1,003 stale rows, a simulated 77-row server cap, repeated and incomplete pages, drift, an interrupted upload, thrown and silent upsert failures, interrupted deletion, replay and changed confirmation. The CLI checks all local objects before constructing a remote adapter. Empty input, missing IDs, duplicate IDs, missing assets, unauthorised personal fields and the public bank samples are rejected. The bank only uploads the referenced assets. No CLI loads environment files or falls back to editorial or public samples.

1. Obtain separate authorisation and backups before accessing a target. Review source, schema, content rights, counts and every unresolved issue. Use the same explicit paths and HTTPS origin in every step. Keep private output local. No service key is needed for the first check.
2. Run the relevant script with the following arguments. The target is used locally to construct image URLs. Capture the returned input digest. Compare counts against the expected full release. Confirm incomplete topics with the curator. Use a new path for each optional exam manifest and omit that flag from subsequent steps.

~~~sh
node scripts/seed-bank.mjs --source <private-bank-directory> --target <origin> --dry-run
node scripts/seed-vocabulary.mjs --source <reviewed-catalogue.json> --target <origin> --dry-run
node scripts/seed-exams.mjs --catalog <catalog.json> --assets <directory> --audit <audit.json> --target <origin> --dry-run
~~~

3. For an authorised comparison only, provide SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the isolated job environment. Replace --dry-run with --compare --input <digest>. Inspect counts, the complete extra-ID list for bank pruning and the target-specific confirmation digest. Never copy credentials to command arguments. The exact origin must equal SUPABASE_URL.
4. Under an exclusive maintenance window, replace --compare with --apply --confirm <difference-digest>, retaining --input. Apply re-reads the whole difference, uploads reviewed media and verifies the rows before any optional deletion. Exam and vocabulary tools never prune. Bank deletion additionally requires --prune --confirm-delete <deletion-digest>. Omit both to preserve extra rows. Recompare if any input or target row changes. The digest binds the complete prior state including payloads and reviewed local asset hashes.
5. On any interruption inspect the partially applied catalogue and repeat the comparison. Upload and row batches are not atomic. A second administrator could still race an upsert or removal after the last read, so serialize administrator jobs. A storage object does not participate in a database transaction. Retain old media and backups for recovery. Do not use these tools to restore personal data.
