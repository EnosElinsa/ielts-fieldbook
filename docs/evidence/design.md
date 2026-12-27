# Product and implementation decisions

## Learner paths

| Situation | Desktop | 320 px, error, empty and return |
| --- | --- | --- |
| First visit | Keep Today’s plan primary. Allow choosing a skill, direct bank, workbook, independent check, mock or manual task. | Stack actions. Without evidence say “Choose a skill”. Never infer a weakness. |
| Working draft | Show device and account status separately beside the editor. Sign out first waits for the latest receipt. | Keep a focused dialog with Cancel, Retry, Download and explicit discard. Return to the same field on cancel. A failed local save blocks unguarded navigation. |
| Shared device | Describe local practice before removing it. Offer a private file. Recordings stay separate. | Preview counts before Restore. On invalid file or changed account do nothing. Existing work stays current on conflict. |
| Long history | Progress shows a dated source for each skill, a four-skill estimate only with complete evidence and an expandable practice trail. | Wrap labels, links and counts. “No comparable mock” links to practice. Loading and read errors never mean zero. Open the original review and return with filters. |
| Parallel devices | Show a stale plan separately from network failure. Compare both versions of a conflicting draft. | Retry reads the new schedule first. Preserve the local draft for export. Do not replay a productive stage. |
| After feedback | Show a single optional skill action with reason and expected duration below the primary action. | First response → explanation or self-check → revise a copy → unseen prompt → return. Leave free choice and skip available. No help inside an active mock. |

## Boundaries

~~~text
owner + session generation
  memory edit → local recovery revision → guarded draft batch → account draft receipt
       ↓ explicit download                                      ↓ explicit submit
  private file                                     immutable attempt + linked feedback
                                                                ↓ projection
  exact bound completion → reconcile before carryover ← read-only planning summaries
                                      ↓
                              plans + settings only
  lesson, drill, guide ↔ owner-scoped device envelope ↔ optional validated file
        ↓ local, descriptive only
  next action and first-response counts       full history → comparable evidence → gap
~~~

An acknowledgement must match the submitted version. Logout, forced expiry or A → B → A invalidates callbacks even if the owner string matches again. Re-read a stale stamp before carryover and compare durable bindings. Never hydrate writable histories with summary rows. A later server request can overwrite an earlier draft despite client cancellation. Use an additive, tested server check, keep the old reader and make a missing guard visible. See [persistence](persistence.md).

Prefer conservative estimates to proportionally scaling fragments. The old 1/1 counterexample survives a mere answer-revealed filter. Keep raw outcomes for review, require a complete versioned independent mock and reject ambiguous or repeated material. Require traceable original scripts for both tasks and audio-assessed coverage for all speaking parts. Label combinations assembled from separate dates. Do not backfill provenance. This can leave established learners without a combined number. Verify complete replacements, missing skills, track changes, conflicts and equal timestamps.

Use the three existing recovery key families. Validate tightly against the material version, owner and phase before preview. Recheck the previewed destination at confirmation. Retain both sides of conflicts and support resumption after interruption. Mark imported exposure conservatively. Freeze original option text and order for saved attempts. Never map an old ordinal onto a revised choice. Reuse guided practice, two independent checks, PracticeProgress, existing deep links and selection routes. Load editing catalogues on demand. A help request that cannot be recorded must leave the help closed. Native close, storage eviction and OS termination allow only best-effort recovery.

Release can withdraw new entry points while retaining readers, both versions of content, conflict files and compatible SQL. Preserve immutable resource URLs even when usage changes. The review and seed gates are detailed in [exam controls](exam.md).

## Measurement decisions after replay

Legacy clock fallbacks support timing only. Missing help, date, category or question identities cannot certify independence. Ambiguous first openings of the same sections, inconsistent result ledgers and reused feedback IDs are excluded. A partial pooled question can have a nonzero mark and still be incorrect as a whole. No reassessment runs on stored responses. A remaining pending mark is labelled even for a single retry.

The local writing bank contains 112 rows with a matching source URL and question identifier. Topic labels, including translated categories, cannot establish a track. Capture the exact active timed plan stage at submission, using this known Academic source or explicit track metadata. Speaking uses the track at the start of each recorded stage, with every planned prompt and audio-based pronunciation required. Only one plan within a four-hour span can supply each productive estimate. This local upper bound allows breaks while rejecting stages weeks apart. A tighter bound could reject interrupted attempts. Check both sides of the boundary. A combined estimate can use different dates across skills. Individual report dates and links remain visible. Existing evidence is never backfilled.
