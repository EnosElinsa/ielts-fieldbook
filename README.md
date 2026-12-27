# IELTS Fieldbook

An English-only IELTS study workspace for writing, speaking, reading, listening and vocabulary. Practise with a plan, collect useful language from feedback, and review it across skills without losing its original context.

[Open the app](https://ielts-fieldbook.pages.dev) · [Report an issue](https://github.com/EnosElinsa/ielts-fieldbook/issues/new)

See the [evidence and recovery work log](docs/evidence/plan.md) for current estimate rules, practice editions and local verification. Review [rollout conditions](docs/evidence/release.md) before upgrading clients or deploying draft changes.

## Study Workflow

1. Set an exam date, target band, study days and daily time.
2. Open Today to continue your next task. Planning keeps a seven-day schedule with specific practice targets, time budgets, rescheduling and skipping.
3. Export a Markdown scoring request, have it assessed outside Fieldbook, and import the feedback.
4. Save expressions from the feedback to your vocabulary. Review meanings, listening, spelling and usage separately.
5. Use the next practice task to apply corrections, then follow progress over time.

Fieldbook does not issue official IELTS scores. Pronunciation remains unscored without an external assessment using the recording.

## Vocabulary

Words, phrases and sentence patterns share a single vocabulary model across wordbooks and personal collections. Each meaning has its own learning state; occurrences retain their source task, passage or recording.

- List or focused dictation with automatic UK/US audio and clearly identified browser speech fallback.
- The vocabulary home prioritises resumed sessions, due review and enrolled books; first-time learners choose a wordbook.
- Theme-based learning uses 10-word batches by default, tests the same fixed words and meanings, and offers the next batch after results. The final batch can be smaller. Browsing, assessment completion and mastery remain separate; whole-group assessments remain available.
- List practice shows 50 items per page without splitting the session. Arrow keys move between single-line answers, Ctrl/Command+Enter replays audio, and Escape pauses with progress recovery.
- Submit a whole session once, then see responses and answers together. Immediate feedback remains optional.
- Account-scoped answer recovery, exit/resume, saved session history and retrying mistakes.
- Practice preferences for review batch size, order, layout, feedback, accent, speed, volume and repetitions. Settings retain unsaved edits across tabs and failed saves.
- English definition recall, contextual cloze, synonym and confusing-word practice.
- Audio loops and sentence production. Playback does not count as a successful review; unassessed production remains pending.
- FSRS review scheduling with separate meaning, listening, spelling and usage evidence.
- Foundation Familiar/Mastered from three/five verified spaced successes in meaning, listening and spelling per meaning, with persistent manual overrides. Usage stays separate and mastery keeps its review schedule.
- Permanent answer history and current wrong-word tracking. Recovery requires three successful reviews in the failed mode, including a delay of at least 24 hours.
- Wordbook chapter progress independent of vocabulary mastery.
- CSV import previews, repeated-import detection, and atomic saves.
- English Wiktionary definitions and examples with attribution and licensing per sense, alongside original IELTS teaching material.

The public catalogue covers six source wordbooks: IELTS Vocabulary (Liu Hongbo), IELTS Reading 538 Key Words, IELTS Listening Corpus (Core Chapters), IELTS Listening 179 Key Words, and Cambridge IELTS 20/21 Listening. Source membership counts, dictionary coverage and unavailable content are shown separately. Personal learning records are never included in the shared catalogue.

See [vocabulary content and provenance](docs/vocabulary-content.md) for source data, licensing and import formats.
Open **Learn** in Reading, Listening, Speaking or Vocabulary for a worked example, two further prompts, local notes and a route back to full practice. Listening includes short synthetic clips. Optional speaking recordings stay in the tab and can be downloaded before leaving. [Skill guide design and sources](docs/skill-guides.md).

See [learning and review rules](docs/vocabulary-learning-rules.md) for Studied, foundation mastery, planned assessments and missed-day recovery.

## Writing And Speaking

Open **Writing → Learn** and select a lesson from the numbered menu. Task 1 covers line graphs, bar charts, pie charts, tables, mixed charts, manufacturing processes, natural cycles and maps. Task 2 covers discussion, opinion, weighing advantages and disadvantages, problems and solutions, and two direct questions.

Choose **Practise one skill** for a worked decision, a short response and a revision. **Try a new prompt** opens a separate original task. Write before seeing choices, reveal help if needed and compare your own versions. Return after a day to try another topic. Each lesson has two such checks. **Progress → Writing** reports first choices separately from Band trends. The app cannot determine the quality of your prose or what you have seen outside this browser.

For the full lesson, start with two short questions and feedback, sketch a plan and write four paragraphs. An optional sentence exercise helps you practise before the first body paragraph. **Guided** shows instructions and explains a model after you write. Later lessons default to **Fewer hints**, with instructions and examples available on request. Both modes use the same draft. Review your response and self-check it before moving on.

**Timed rewrite** gives you the same prompt with a blank response and 20 or 40 minutes. Leaving the exercise pauses the timer. Compare the result with your lesson draft and the model, then revise a copy or choose **Find similar questions**. This filter uses chart categories or question wording. Clear it to see questions outside the match.

Lesson notes, answers, timed rewrites and self-checks stay in this browser for the signed-in account and clear on sign-out. Use **Download my work** to keep a text copy of the current lesson and **Download practice** for a local JSON copy of the short exercise history. Neither file is a cloud backup. Lesson work is separate from scored attempts, synced drafts and plan completion. Scheduled exercises still open their assigned questions. For prompts while practising, expand **Plan this response** before starting the timer.

Writing includes Task 1/2 question banks, chart assets, short exercises, timed/full essays, focused editing and draft history. Speaking includes Part 1/2/3 banks, blind practice, story planning, recording and three-part mocks.

Export a request from the saved attempt. For current writing feedback, preserve the identifiers, mode, task and exact candidate response. From a verified edit, select **Practise a related skill** or **Rewrite**. A targeted rewrite of a timed essay uses an untimed copy. Keep earlier versions in Review. See [writing practice design and acceptance checks](docs/writing-transfer.md).

Feedback links back to the original attempt. Vocabulary occurrences are initially pending; imported feedback can confirm correct usage only with an exact quotation from that attempt. Short exercises and historical attempts with unknown modes are excluded from comparable band trends.

The workspace includes unified Today, seven-day Planning, questions, practice, review, vocabulary and progress. Settings manages study targets, schedule, skills, vocabulary, audio, appearance, account and backups. Drafts survive category changes and failed saves; plan changes show affected tasks before saving.

## Development

Reading and listening cover Cambridge IELTS 8–21 in an authenticated shared catalog. Practice supports method notes, evidence, pause/resume, answer checks and mistake retries; full mocks hide guidance and grade on submission. Intensive listening combines sentence playback, A/B loops, dictation comparison, shadowing recordings, blind replay and delayed recall. Practice, supported practice and mock results can be viewed separately.

Source content and audio live in ignored local snapshots or the private Supabase catalog/storage. Public builds include metadata only. See [exam content and deployment](docs/exam-content.md) for acquisition, completeness audits, seeding and local sentence alignment.

Use Node.js 22.18 or newer for native TypeScript imports in the exam tools.

```bash
npm ci
npm run dev
```

The development server uses `http://localhost:8000`. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` using `.env.example`. A Supabase account is required to save learning data.

```bash
npm test
npm run build
```

Stack: React 19, TypeScript, Vite, Supabase, FSRS, Radix UI and Cloudflare Pages. Study records use schema **v13**. Historical backups migrate to the current model; the old Phrases route is removed.

## Data And Privacy

Shared question and vocabulary catalogues are read-only to signed-in users. Attempts, drafts, feedback, vocabulary learning states, review history, plans, stories and recordings belong to the signed-in account and are protected by Supabase row-level security.

JSON backups include study data but omit recordings. Recordings remain in private account storage and can be downloaded separately. Account deletion removes owned records and recordings. Draft recovery and pending audio are scoped to the account in the current browser.

`local/` is gitignored and holds personal exports, source snapshots and deployment backups. See [local workspace conventions](docs/contributing.md#local-workspace) for backups, logs and recoverable archives. Never commit `.env`, service credentials, login sessions or personal learning history. Code uses the MIT license; dictionary and other content retain their own source licenses.

## Deploy

Apply SQL migrations in `supabase/migrations` in timestamp order before releasing a frontend that depends on the new schema. Inspect shared data locally. These commands require no credentials and make no network requests. For a separately authorised update, follow the [seed controls](docs/evidence/exam.md#catalogue-operator-checklist).

```bash
npm run seed:bank -- --dry-run
npm run seed:vocabulary -- --dry-run
npm run seed:exams -- --dry-run
```

Push `master`. The connected Cloudflare Pages project `ielts-fieldbook` builds with `npm run build`, publishes `dist`, and serves https://ielts-fieldbook.pages.dev. The GitHub Check workflow runs tests and a production build. Deployments are verified through the Cloudflare Pages check for the exact commit.

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Pages build settings. Configure the production origin in Supabase authentication site/redirect URLs. `public/_redirects` serves application routes through `index.html`. Do not upload `dist` with Wrangler for routine releases.

See the [deployment runbook](docs/deployment.md) for migration, catalogue seeding, verification and recovery.

See [contributing](docs/contributing.md) for commit titles, squash merges and reproducible audit reports. Detailed generated JSON reports belong in gitignored `local/audits/`.

## Limits

There is no offline installation or concurrent editing of the same record. Open-dictionary coverage varies by term. Source explanations and sentence timing have explicitly audited gaps; unavailable content stays visible. Shadowing uses recording and self-rating rather than AI pronunciation scoring.

## License

Application code: [MIT](LICENSE). English Wiktionary content: CC-BY-SA-4.0 with contributors and source URLs. Original Fieldbook teaching content: CC-BY-4.0. Source wordbook names identify their providers and are not an endorsement or claim of ownership.
