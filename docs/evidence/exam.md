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
