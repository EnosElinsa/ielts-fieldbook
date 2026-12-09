# Vocabulary learning and review

These rules describe the unified system. Scheduling details and release evidence are maintained in [planning behaviour](#vocabulary-planning-behaviour) and [the implementation ledger](unified-learning-implementation.md).

## Studied and mastery

**Studied** means that the learner answered the assessment prompts. It does not mean every answer was correct. A wordbook group becomes Studied when its required words have been covered by complete group assessments or learning batches. A reliable graded historical group record can also establish that coverage, including a zero score. Browsing cards or playing audio alone does not establish Studied.

Automatic labels are calculated separately for each saved meaning from dated, verified retrieval evidence:

| Label | Foundation requirement |
| --- | --- |
| Familiar | At least three effective successes in each of meaning, listening and spelling |
| Mastered | At least five effective successes in each of those three dimensions |

Counted successes in the same dimension must be at least 24 hours apart. Repeating a question on the same day can be useful practice without adding another spaced success. An unresolved foundation mistake blocks promotion until recovery. Recovery requires three distinct spaced successful retries in the failed mode, each at least 24 hours after the previous counted recovery success (same-day repeats update FSRS scheduling without advancing the recovery count).

Meaning recall develops meaning evidence. Dictation develops listening and spelling evidence. Usage and assessed sentence production are independent advanced evidence (`Productive: Building` after a single usage partial/success or `Productive: Verified` after two spaced assessed productions or mastered usage); neither is a prerequisite for foundation Mastered, and self-rated production cannot create verified foundation successes. Manual labels remain visibly marked and can be returned to automatic. A Mastered meaning keeps its FSRS review schedule.

## FSRS scheduling, fluency, retention, and leeches

- **Seeded FSRS fuzz**: Review-state cards with `scheduled_days >= 3` receive a deterministic seeded interval fuzz (derived from entry, sense, mode, and previous repetitions) bounded within ±5% (and capped at 365 days) so due dates spread evenly without non-deterministic randomness. Short, Learning, and Relearning steps under 3 days stay exact.
- **Fluency (`Rating.Easy`)**: Fast, unassisted (`!usedHint`) correct answers with no active error on the card (`<= 4,000 ms` in recognition modes such as meaning recall, cloze, synonym, and distinction; `<= 7,000 ms` in dictation and production; per-card timing bounded to `0–120,000 ms`) schedule with `Rating.Easy` instead of `Rating.Good`.
- **Configurable target retention**: Learners can tune `targetRetention` in `0.75–0.97` (default `0.90`; recommended `0.94` within 14 days of an exam and `0.92` within 45 days).
- **Early review (`?early=1`)**: When no cards are currently due, an explicit early review loads learned, non-archived cards that already have an FSRS schedule, ordered soonest-due first.
- **Leech detection and remediation**: Meanings reaching 5 or more lapses or unresolved failures are flagged as leeches (`Leech · Confusion check`), surfacing distinction/confusion notes and prioritizing `distinction` or `cloze` remediation; completing a `distinction` or `cloze` success clears the active leech flag until another failure occurs.

## What the planner selects

The planner evaluates saved, attempted meanings in this order:

1. An eligible confirmed mistake.
2. Leech confusion-check remediation (`distinction` or `cloze`, outside foundation-only planning).
3. An active recovery opportunity.
4. A review whose saved FSRS date has arrived.
5. A missing foundation dimension.
6. Another eligible spaced foundation practice.

The automatic foundation modes are meaning recall and dictation. A preferred mode breaks equivalent ties; it cannot displace more urgent work. A never-practised mode is a learning opportunity, rather than an overdue review merely because the word was saved long ago. Specialist exercises remain available for deliberate practice.

The initial estimate is approximately one minute per prompt. Review batches contain one mode and at most one meaning per word. Another saved meaning remains available for a later batch. After protected tasks and bounded carryover, the planner sets aside up to half the available vocabulary minutes, rounded up, for due reviews and mistake recovery. It allocates new words up to the daily goal (default 10, adjustable to 0) and uses the remaining time for review. New automatic learning tasks can contain an exact partial word list. The page shows the assigned number and any shortfall. Existing fixed batches retain their original requirements.

New words come from enabled, unpaused enrolled books, following the user's book order and then group/member order. Batch rotation is optional. An entry already learned or reserved by another protected task is excluded across books. Home uses the same selector. Distinct meanings have separate review progress; the learning card shows their definitions while reading and hides them during unrevealed recall.

Learning batch indexes use the ordered eligible words, with archived words and duplicate memberships removed before counting or slicing. A short final batch uses only its actual prompt count. External wordbook metadata can reserve prospective learning time before resources arrive; exact cards are bound only after loading. If the loaded group is smaller, untouched automatic slots are reduced or removed without changing frozen or manually arranged work.

Due for review requires a valid FSRS schedule whose date has arrived for the selected word, meaning and practice mode. Saving a word does not make it due. Words to retry includes unresolved errors in the selected mode even before its due date. Custom selection allows explicit word and meaning choices from saved or learned content. Self-directed sessions accept 1–100 prompts and report the requested and available counts; planned sessions keep their own fixed requirements.

## Fixed tasks and recovery

Learning offers Cards and List layouts for the same fixed batch. List selection does not mark a word viewed or alter the batch's meaning IDs. The selected layout is retained in the learning URL. The word content scrolls independently above a stable Previous / Mark viewed / Next action row; longer definitions must not move those controls. At a card or list scroll boundary, scrolling continues through the page. The learning stage has a bounded height so tall screens do not create excessive empty space below short definitions. Recall concealment applies in Cards; List is an overview with meanings visible.

Wordbook learning cards show one learning meaning with its matching example. Word details preserves the meaning and return address, and places other dictionary meanings in a disclosure. When a learner opens a distinct dictionary meaning, a link returns to the wordbook meaning. Each meaning has its own practice identity.

For ordinary group learning, the selected meaning and example are the group's teaching content. Old public imports and wordbook enrolments may contain empty optional fields created by the former normalizer. An exact published snapshot with recorded import provenance can receive current teaching for display; these generated empty fields do not make it a personal note. Real edits, deliberate clears and explicit different meaning identities remain protected. Saved assessment snapshots and immutable histories are never rewritten by this display compatibility path.

Session results display the definition and available part of speech for the assessed meaning. If the current teaching differs, the result identifies the meaning used in the session and offers a separate disclosure with the current definition and its example. Detail links preserve the sense identity and return location.

Unassigned learning links pick up recorded curriculum replacements for former public defaults. Cards, list, Word details and newly launched batch assessments share the corrected selections. A direct choice of meaning stays with the batch when moving between words. When reopening a previously assessed batch, the cards can show the latest wordbook examples and meanings while the original assessment retains its saved targets.

An unfinished learning task with a recorded curriculum correction can preview current group meanings and explicitly update the whole batch. The update keeps the same word identities, order, count, batch coordinates, task and assessed mode; its plan records both sense lists. It never treats distinct sense IDs as aliases or transfers old mastery. Personal edits, explicit custom selections, completed tasks and tasks with submitted assessments are protected. A saved unfinished assessment must be finished or discarded before updating; a failed save keeps the original contract. The test stays unavailable while previewing until the update succeeds, or the learner chooses to use the original task meanings.

Dynamic review slots reserve time without freezing their word lists. Planning forecasts valid due dates within the seven-day window. When a slot opens, automatic selection uses the current priority within the assigned mode, excludes targets reserved by another frozen unfinished task, and saves the exact list before opening practice. User appointments can instead save a fixed word list. Submitting a graded answer updates the corresponding mode's FSRS schedule. Moving a task or leaving an answer blank preserves the current review dates.

An already started review keeps its full list and answer draft. Legacy tasks may contain multiple meanings of one word or more than 50 prompts. Those exact targets remain valid and are not reduced by free-practice filters, shuffle order, wordbook selection or session-size preferences.

Loading failure is retryable. Missing targets are reported explicitly. If an automatic dynamic slot no longer has eligible content, it is system-handled as currently no review needed instead of being recorded as completed. A planned assessment completes its task only after all exact targets have submitted nonblank graded answers in the required mode. Incorrect answers still satisfy the attempt requirement; mastery and error recovery remain separate.

Restoring a no-longer-due slot lets it select newly eligible words on its next start. Editing an unstarted dynamic review's duration also updates its prompt capacity. An exact frozen target cannot be shortened to fit a smaller duration.

Practice opened from Planning or Today retains its source through settings, refresh, recovery and results. Direct visits default back to Vocabulary. Return paths are restricted to allowed internal routes.

## Missed study days

Schedule shows the selected seven-day window, while Waiting and History have separate views with 20 records per page. Automatic carryover defaults to at most 30% of daily time and respects study days, module capacity and indivisible task size. Started tasks come first, followed by the oldest eligible unstarted tasks. Tasks that cannot fit remain waiting with a reason. Protected future manual, started or frozen arrangements keep their existing allocations if settings are later reduced; automatic placement does not create additional overtime.

Only unstarted automatic dynamic reviews can be recorded as **merged and replanned**. Their records are retained, while current memory state supplies the next review candidates. Manual tasks, fixed lists and started work keep their material and drafts. Held tasks do not automatically return to the schedule.

Planning previews rearranging, holding and skipping selected waiting tasks. Selecting this page and all filtered results are distinct; including started work requires an explicit selection. Skipping retains identity, history and drafts and creates no learning evidence. Clearing skipped history archives it recoverably and prevents the same task being regenerated. Unarchive restores visibility only; running it again requires an explicit date. A word's actual review debt remains separate and can lead to a new eligible review.

Plan mutations use the existing save queue. Failed saves leave the prior account state available for retry. Repeated refreshes do not duplicate tasks or repeatedly archive the same review. All storage remains in the existing JSON records; no database table is added.


Ordinary Review prepares teaching only for saved nonarchived words with a valid due schedule in the selected mode, or an unresolved current-mode error for Words to retry. Setup refreshes at the earliest future due boundary and on foreground return; an active frozen session does not reload or change its question list. Custom selection loads the wider saved scope before enabling Start. Readiness includes account, requested identities and explicit retry; failures never become empty-content success. Metadata/memberships merge through account context without replaying older saved-word rows. This optimization does not alter due dates, task requirements or learning evidence.

<a id="vocabulary-planning-behaviour"></a>

## Vocabulary planning behaviour

These are the current unified rules. Implementation and remaining acceptance are tracked in [the continuous ledger](unified-learning-implementation.md).

Daily time, enabled weekdays, weekday overrides and module weights determine capacity. Vocabulary uses an explicit fixed allocation or a percentage; existing fixed settings remain. Vocabulary-only plans use the study time for vocabulary. Started, manual, completed and frozen tasks retain their contracts when settings reduce capacity.

After protected work, the planner shares vocabulary time between the review reservation and the daily new-word goal. A precise partial word list can use time insufficient for a full batch. Planning shows assigned new words and shortfall. Existing fixed batches and history retain their original identity, count and contract.

New words come from enrolled, unpaused books. Ordered mode follows user book order, then group/member order;rotation advances after each batch. Learned entries and protected learning reservations are excluded across books. Home uses the same selector and resumes today's existing task first. Exact tasks browse and assess their frozen words, including nonconsecutive source words.

Review priority is confirmed error, leech remediation (for open practice), active recovery, actual due, foundation evidence gap, then spaced consolidation. Tasks show their reason and assessed mode. A strict due item requires a valid FSRS schedule for that word, meaning and mode. Creation timestamps and legacy imported dates never invent mode schedules. Wrong-word retries need not be due; recovery requires at least three correct retries in that mode, each spaced at least 24 hours after the previous counted recovery success.

Dynamic reviews choose candidates when started and freeze them. Only unstarted automatic dynamic reviews merge or rebuild. Manual, fixed, started, held and archived tasks remain protected. An automatic task with no eligible review is system-handled as currently no review needed, separate from completion.

A task completes when a linked submission matches the exact word/meaning set and assessed mode, has valid times and nonblank graded answers for every prompt. Incorrect answers count as attempts. Audio-only listening, ungraded production and incomplete responses do not satisfy this condition. Fixed batches additionally retain book, group, batch index and size.

Learning save and task update are separate operations. Submission waits for both, reports which failed and retries the same session ID. Cross-device conflicts refresh the current plan and preserve another completion. A stale local tab cannot submit over a newer draft revision.

Automatic carryover defaults to at most 30% of daily time, and respects module budgets, study days and whole-task size. Oversized tasks stay waiting with a reason. Hold stops automatic return. Waiting can arrange selected tasks today/on a date or preview bounded replan; started tasks require explicit bulk selection. Previews also show related generated-task changes.

History uses server pages of 20 tasks, filters and exact target links. Opening a target asks the server for the page containing it. Select this page and select all filtered results have separate scopes; all-result selection reads IDs first and fetches selected task requirements before previewing changes. Archive hides skipped records recoverably while retaining identities against regeneration. Unarchive restores visibility; scheduling requires a date. Allocated, unfinished and completed minutes are estimates rather than measured study time.

Initial workspace reads load open tasks,today/future history,the active task and scheduling anchors. Historical payloads arrive only as needed; unloaded tasks cannot be treated as deletions. A coherent whole-schedule stamp checks concurrent changes inside the atomic account save. A replay returns its original stamp; an intervening change requires refresh and a new preview. Full account exports request complete history before constructing the backup.

Writing and speaking drafts load on entry to their productive module. Delayed loading preserves local field edits and untouched cloud sections/responses. Recovery is checked after loading the corresponding cloud drafts; Planning and Settings never save or erase unloaded drafts.
