import { test } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as core from '../../src/domain';
import type { AssessmentRecord, Attempt } from '../../src/domain/state';
import type { StudyPlan } from '../../src/domain/plans';
import { speakingPrompts } from '../../src/domain/speaking';

const essay = 'A complete candidate response kept for history.';
const samplePath = path.join(import.meta.dirname, '..', 'fixtures', 'assessment-sample.md');
const sampleText = fs.readFileSync(samplePath, 'utf8');

function localPlus(iso: string, days: number) {
  const date = new Date(iso);
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

function structuredAssessment(overrides?: Partial<AssessmentRecord>): AssessmentRecord {
  return Object.assign({
    id: 'a1',
    date: '2026-01-01T00:00:00.000Z',
    filename: 'a.md',
    sessionId: 's1',
    questionId: '1342',
    overall: '6.0',
    practiceMode: 'full',
    criteria: [{ name: 'Task Achievement', score: '6', evidence: 'ok' }],
    summary: 'Main issue is data.',
    rawText: '# full markdown that can be rebuilt',
  }, overrides || {}) as AssessmentRecord;
}

test('A1: v6 state migrates to v7 without dropping essays, assessments, or lexicon', () => {
  const migrated = core.migrateState({
    schemaVersion: 6,
    sessions: [{ id: 's1', questionId: 1342, essay, assessmentId: 'a1' }],
    assessments: [{ id: 'a1', rawText: 'legacy score', sessionId: 's1', overall: '5.5' }],
    lexicon: [{ id: 'l1', term: 'overall', meaning: '总体上' }],
    drafts: { '1342': 'still here', 'topic-1:notes': 'cue notes', 'topic-1': 'spoken draft' },
  });
  assert.equal(migrated.schemaVersion, 13);
  assert.equal(core.STATE_VERSION, 13);
  assert.equal(migrated.sessions.length, 1);
  assert.equal(migrated.sessions[0].essay, essay);
  assert.equal(migrated.assessments.length, 1);
  assert.equal(migrated.vocabulary.length, 1);
  assert.equal(core.draftText(migrated.drafts['1342'], 'writing'), 'still here');
  assert.equal(migrated.drafts['1342'].text, 'still here');
  assert.equal(migrated.drafts['1342'].parentSessionId, null);
  assert.equal(migrated.drafts['topic-1'].notes, 'cue notes');
  assert.equal(core.draftText(migrated.drafts['topic-1'], 'speaking'), 'spoken draft');
  assert.equal(migrated.drafts['topic-1:notes'], undefined);
});
test('A1: normalizeDraft accepts strings and speaking objects', () => {
  assert.deepEqual(core.normalizeDraft('hello'), {
    text: 'hello', transcript: '', notes: '', parentSessionId: null, practiceMode: 'unknown', targetErrorIds: [],
  });
  assert.equal(core.draftText({ transcript: 'said this', text: 'ignored' }, 'speaking'), 'said this');
  assert.equal(core.draftText({ text: 'written' }, 'writing'), 'written');
});

test('A2: persistShape omits question banks and preserves structured rawText', () => {
  const state = core.migrateState({
    questions: [{ id: '1342', type: '1', prompt: 'chart' }],
    speakingTopics: [{
      id: 't1', part: 2, title: 'Save time', titleZh: '省时', cueCard: 'Describe…', bullets: ['a'],
      part3: ['why?'], incomplete: false, sampleAnswer: 'SECRET SAMPLE', samples: ['nope'],
    }],
    assessments: [structuredAssessment()],
    sessions: [{ id: 's1', questionId: '1342', essay }],
  });
  const payload = core.persistShape(state);
  const payloadRecord = payload as Record<string, unknown>;
  assert.equal(payload.schemaVersion, 13);
  assert.equal(payloadRecord.questions, undefined);
  assert.equal(payloadRecord.speakingTopics, undefined);
  assert.equal(payload.assessments[0].rawText, state.assessments[0].rawText);
  assert.equal(payload.assessments[0].overall, '6.0');
  assert.equal(payload.assessments[0].summary, 'Main issue is data.');
  assert.ok(state.assessments[0].rawText);
  assert.equal(state.questions.length, 1);
});

test('A2: persistShape keeps rawText when structured fields are incomplete', () => {
  const state = core.migrateState({
    assessments: [{ id: 'a2', rawText: 'only source', overall: '', criteria: [], summary: '' }],
  });
  const payload = core.persistShape(state);
  assert.equal(payload.assessments[0].rawText, 'only source');
});

test('A2: compactAssessmentsForQuota strips oldest rawText first', () => {
  const state = core.migrateState({
    assessments: [
      { id: 'old', date: '2026-01-01T00:00:00.000Z', rawText: 'old raw', overall: '' },
      { id: 'new', date: '2026-06-01T00:00:00.000Z', rawText: 'new raw', overall: '' },
    ],
  });
  const result = core.compactAssessmentsForQuota(state);
  assert.equal(result.stripped, 1);
  const oldAssessment = state.assessments.find(item => item.id === 'old');
  assert.ok(oldAssessment);
  assert.equal(oldAssessment.rawText, undefined);
  assert.equal(state.assessments.find(item => item.id === 'new')?.rawText, 'new raw');
});

test('A2: bank cache is slim and legacy keys can be cleared on a fake store', () => {
  const cache = core.bankCacheShape({
    writing: [{ id: '1342', type: '1' }],
    speakingTopics: [{ id: 't1', part: 2, title: 'X', sampleAnswer: 'hide me', samples: ['a'] }],
    cachedAt: '2026-09-19T00:00:00.000Z',
  });
  assert.deepEqual(cache.writing, [{ id: '1342', type: '1' }]);
  const slim0 = cache.speakingTopicsSlim[0] as Record<string, unknown>;
  assert.equal(slim0.sampleAnswer, undefined);
  assert.equal(slim0.samples, undefined);
  assert.equal(cache.speakingTopicsSlim[0].title, 'X');
  assert.equal(cache.cachedAt, '2026-09-19T00:00:00.000Z');
  const removed: string[] = [];
  const storage = { removeItem(key: string) { removed.push(key); } };
  core.clearLegacyStores(storage);
  assert.deepEqual(removed, core.LEGACY_STORES);
});

test('A3: rewrite parent survives migrate and createAttempt stays rewrite', () => {
  const migrated = core.migrateState({
    drafts: { '1342': { text: 'old essay', parentSessionId: 's-parent' } },
  });
  assert.equal(migrated.drafts['1342'].parentSessionId, 's-parent');
  const state = core.migrateState({});
  core.createAttempt(state, {
    questionId: 't1', essay: 'again', skill: 'speaking', part: '2', parentSessionId: 's-old',
  }, { id: () => 's-new' });
  assert.equal(state.sessions[0].attemptKind, 'rewrite');
  assert.equal(state.sessions[0].parentSessionId, 's-old');
});

test('A4: saving a Task 1 essay does not complete a review plan', () => {
  const state = core.migrateState({
    plans: [{ id: 'p-review', kind: 'review', status: 'in_progress' }],
    activePlanId: 'p-review',
  });
  const attempt = core.createAttempt(state, { questionId: '1342', type: '1', essay }, { id: () => 's1' });
  assert.equal(core.planMatchesAttempt(state.plans[0], attempt), false);
  assert.equal(core.completePlanIfMatched(state, 'p-review', attempt), null);
  assert.equal(state.plans[0].status, 'in_progress');
  assert.equal(state.activePlanId, 'p-review');
});

test('A4: saving Task 1 only completes kind 1, and stories are not completed by an attempt', () => {
  const state = core.migrateState({
    plans: [
      { id: 'p1', kind: '1', status: 'in_progress' },
      { id: 'p2', kind: '2', status: 'in_progress' },
      { id: 'ps', kind: 'stories', status: 'in_progress' },
      { id: 'plx', kind: 'lexicon', status: 'in_progress' },
    ],
    activePlanId: 'p1',
  });
  const task1 = core.createAttempt(state, { questionId: '1342', type: '1', essay }, { id: () => 's1' });
  assert.equal(core.planMatchesAttempt(state.plans[0], task1), true);
  assert.equal(core.planMatchesAttempt(state.plans[1], task1), false);
  assert.ok(core.completePlanIfMatched(state, 'p1', task1));
  assert.equal(state.plans[0].status, 'completed');
  const speaking = core.createAttempt(state, {
    questionId: 't1', type: '2', skill: 'speaking', part: '2', essay: 'talk',
  }, { id: () => 's2' });
  assert.equal(core.planMatchesAttempt({ kind: 'speaking-p2' } as Parameters<typeof core.planMatchesAttempt>[0], speaking), true);
  assert.equal(core.planMatchesAttempt({ kind: 'speaking-p1' } as Parameters<typeof core.planMatchesAttempt>[0], speaking), false);
  assert.equal(core.planMatchesAttempt(state.plans[2], speaking), false);
  assert.equal(core.planMatchesAttempt(state.plans[3], task1), false);
  state.activePlanId = 'ps';
  const story = core.addStory(state, { title: 'Library' }, { id: () => 'st1' });
  assert.equal(story.duplicate, false);
  assert.ok(core.completeStoriesPlan(state));
  assert.equal(state.plans[2].status, 'completed');
});

test('A4: vocabulary completion cannot be inferred from a shrinking due queue', () => {
  const state = core.migrateState({
    plans: [{ id: 'plx', kind: 'lexicon', status: 'in_progress' }],
    activePlanId: 'plx',
    lexicon: [{
      id: 'l1', term: 'overall', skill: 'writing', meaning: '总体上',
      nextReviewAt: '2020-01-01T00:00:00.000Z', status: 'learning',
    }],
  });
  assert.equal(core.completeVocabularyPlan(state, 1 as unknown as Parameters<typeof core.completeVocabularyPlan>[1], '2026-09-19T00:00:00.000Z'), null);
  assert.equal(state.plans[0].status, 'in_progress');
  core.getVocabularyReviewQueue(state, { now: '2026-09-19T00:00:00.000Z' }).forEach(card => core.recordVocabularyReview(state, { entryId: card.entryId, senseId: card.senseId, mode: card.mode, result: 'success', occurredAt: '2026-09-19T00:00:00.000Z' }));
  assert.equal(core.completeVocabularyPlan(state, 1 as unknown as Parameters<typeof core.completeVocabularyPlan>[1], '2026-09-19T00:00:00.000Z'), null);
  assert.equal(state.plans[0].status, 'in_progress');
});

test('A4: completeReview finishes the review plan without auto-reviewing errors', () => {
  const state = core.migrateState({
    plans: [{ id: 'pr', kind: 'review', status: 'in_progress' }],
    activePlanId: 'pr',
    errors: [{ id: 'e1', code: 'TA-DATA', text: 'series', resolved: false, reviewCount: 0 }],
  });
  assert.ok(core.completeReview(state));
  assert.equal(state.plans[0].status, 'completed');
  assert.equal(state.errors[0].reviewCount, 0);
  assert.equal(state.activePlanId, null);
});

test('A5: isBandScore accepts 6, 6.0, 6.00 and 5.5', () => {
  assert.equal(core.isBandScore('6'), true);
  assert.equal(core.isBandScore('6.0'), true);
  assert.equal(core.isBandScore('6.00'), true);
  assert.equal(core.isBandScore('5.5'), true);
  assert.equal(core.isBandScore('9'), true);
  assert.equal(core.isBandScore('9.5'), false);
  assert.equal(core.isBandScore('6.25'), false);
  assert.equal(core.isBandScore('unscored'), false);
});

test('A5: overall 6.0 parses, and a numeric Pronunciation score is flagged not averaged', () => {
  const text = `review_contract_version: speaking-1
skill: speaking
part: 2
overall: 6.0

## Candidate response

I saved time.

## 四项评分

| 项目 | 分数 | 依据 |
|---|---:|---|
| Fluency and Coherence | 6 | ok |
| Lexical Resource | 6.0 | ok |
| Grammatical Range and Accuracy | 5.5 | ok |
| Pronunciation | 7 | invented |

## 总体判断

Estimated.

## 下一次 30 分钟练习

Retell.`;
  const parsed = core.parseAssessmentFile(text, 'fake-p.md');
  assert.equal(parsed.overall, '6.0');
  assert.equal(parsed.reviewContractVersion, 'speaking-1');
  assert.equal(parsed.inventedPronunciation, true);
  const scored = core.scoredCriteria(parsed);
  assert.equal(scored.length, 3);
  assert.ok(!scored.some(item => /pronunciation/i.test(item.name)));
});

test('A5: missing session_id does not silently attach to another attempt of the same question', () => {
  const state = core.migrateState({
    questions: [{ id: '1342', type: '1', name: 'C21T1' }],
    sessions: [{ id: 'different', questionId: '1342', essay: 'saved essay', date: '2026-09-16' }],
  });
  const parsed = core.parseAssessmentFile(`question_id: 1342
task: Task 1
overall: 5.5

## Candidate response

${essay}

## 四项评分

| 项目 | 分数 | 依据 |
|---|---:|---|
| Task Achievement | 5 | x |

## 总体判断

Needs work.

## 下一次 30 分钟练习

Table.`, 'a.md');
  const result = core.resolveAssessmentEssay(state, parsed, { id: () => 'generated', now: () => '2026-09-16T00:00:00.000Z' });
  assert.equal(result.created, true);
  assert.equal(result.reason, 'candidate_response');
  assert.ok(result.session);
  assert.equal(result.session.id, 'generated');
  assert.equal(result.session.essay, essay);
  assert.equal(state.sessions.length, 2);
});

test('A5: same-question unlink is repaired only when the essay hash matches', () => {
  const state = core.migrateState({
    questions: [{ id: '1342', type: '1', name: 'C21T1' }],
    sessions: [{ id: 'saved-session', questionId: '1342', essay }],
  });
  const parsed = core.parseAssessmentFile(`question_id: 1342
task: Task 1
overall: 5.5

## Candidate response

${essay}

## 总体判断

Needs work.`, 'a.md');
  const result = core.resolveAssessmentEssay(state, parsed);
  assert.equal(result.created, false);
  assert.equal(result.reason, 'content_hash');
  assert.ok(result.session);
  assert.equal(result.session.id, 'saved-session');
});

test('A5: imports a synthetic assessment fixture and links by session_id', () => {
  const state = core.migrateState({
    questions: [{ id: '9001', type: '1', name: 'Sample T1' }],
    sessions: [{
      id: 'sample-session-0001',
      questionId: '9001',
      essay: core.parseAssessmentFile(sampleText).candidateResponse,
    }],
  });
  const result = core.importAssessmentText(state, sampleText, 'assessment-sample.md', {
    id: () => 'a-sample', now: () => '2026-09-16T00:00:00.000Z',
  });
  assert.notEqual(result.invalid, true);
  if (result.invalid) throw new Error('Expected valid import');
  assert.equal(result.resolution, 'session_id');
  assert.ok(result.session);
  assert.equal(result.session.id, 'sample-session-0001');
  assert.ok(result.assessment);
  assert.equal(result.assessment.overall, '5.5');
  assert.equal(result.assessment.reviewContractVersion, '2');
  assert.equal(state.sessions.length, 1);
});

test('A5: reconstructs markdown when rawText was omitted', () => {
  const markdown = core.reconstructAssessmentMarkdown(structuredAssessment({
    candidateResponse: essay,
    priorities: 'Check data.',
    nextExercise: 'Write a table.',
    criteria: [
      { name: 'Task Achievement', score: '6', evidence: 'overview present' },
    ],
  }));
  assert.match(markdown, /overall: 6\.0/);
  assert.match(markdown, /## Candidate response\n\nA complete candidate response kept for history\./);
  assert.match(markdown, /Task Achievement/);
  assert.match(markdown, /## Summary\n\nMain issue is data\./);
});

test('B1: unresolved errors are immediately due; review uses local calendar intervals', () => {
  const state = core.migrateState({
    errors: [{ id: 'e1', code: 'TA-DATA', text: 'series', resolved: false }],
  });
  const now = new Date().toISOString();
  assert.equal(core.dueErrors(state, now).length, 1);
  core.reviewError(state, 'e1', now);
  assert.equal(state.errors[0].nextReviewAt, localPlus(now, 1));
  assert.equal(core.dueErrors(state, now).length, 0);
  core.resolveError(state, 'e1', true);
  core.resolveError(state, 'e1', false, now);
  assert.equal(state.errors[0].resolved, false);
  assert.equal(core.dueErrors(state, now).length, 1);
});

test('B1: TA due errors prefer a different Task 1 format; CC prefers Task 2', () => {
  const questions = [
    { id: 't1-line', type: '1', format: '折线图' },
    { id: 't1-bar', type: '1', format: '柱状图' },
    { id: 't2-a', type: '2', format: '议论文' },
  ];
  const state = core.migrateState({
    questions,
    sessions: [{ id: 's1', questionId: 't1-line', type: '1', skill: 'writing', essay }],
    errors: [{
      id: 'e1', code: 'TA-DATA', text: 'wrong line', resolved: false,
      sourceSessionId: 's1', nextReviewAt: '2020-01-01T00:00:00.000Z',
    }],
  });
  const picked = core.selectWritingQuestion(state, '2', questions, '2026-09-19T00:00:00.000Z');
  assert.ok(picked);
  assert.equal(picked.id, 't1-bar');
  state.errors[0].code = 'CC-ORG';
  const task2 = core.selectWritingQuestion(state, '1', questions, '2026-09-19T00:00:00.000Z');
  assert.ok(task2);
  assert.equal(task2.type, '2');
});

test('B1: speaking selection skips incomplete topics and maps FC to Part 1', () => {
  const topics = [
    { id: 'p1-ok', part: '1', title: 'Hometown', incomplete: false },
    { id: 'p1-bad', part: '1', title: 'Broken', incomplete: true },
    { id: 'p2-ok', part: '2', title: 'Save time', incomplete: false },
  ];
  const state = core.migrateState({
    speakingTopics: topics,
    sessions: [{ id: 'sp1', skill: 'speaking', part: '2', questionId: 'p2-ok', essay: 'talk' }],
    errors: [{
      id: 'e-fc', code: 'FC-HES', text: 'pause', resolved: false,
      sourceSessionId: 'sp1', nextReviewAt: '2020-01-01T00:00:00.000Z',
    }],
  });
  const picked = core.selectSpeakingTopic(state, '2', topics, '2026-09-19T00:00:00.000Z');
  assert.ok(picked);
  assert.equal(picked.id, 'p1-ok');
});

test('B1: rewrite hint uses the first sentence of nextExercise', () => {
  assert.equal(
    core.rewritePlanDescription({ nextExercise: 'Spend 5 minutes on a table. Then write the overview.' }, 'fallback'),
    'Spend 5 minutes on a table.',
  );
  const long = 'Develop each reason in the body paragraphs with a specific example and explain the clearer cause and its effect on housing prices for young families in cities';
  const cut = core.firstSentence(long);
  assert.ok(cut.endsWith('…'));
  assert.ok(cut.length <= 141);
  assert.ok(long.startsWith(`${cut.slice(0, -1)} `));
  assert.equal(core.firstSentence('Short and complete.'), 'Short and complete.');
  assert.equal(core.examPressure({ settings: { examDate: '2026-09-25' } }, '2026-09-19T00:00:00'), true);
  assert.equal(core.examPressure({ settings: { examDate: '2026-10-20' } }, '2026-09-19T00:00:00'), false);
});

test('B2: vocabulary keys share a term across skills and normalize English input', () => {
  const keyFor = core.vocabularyKey as (term: unknown, skill?: string) => string;
  assert.equal(keyFor('account for', 'writing'), keyFor(' Account For ', 'speaking'));
  assert.equal(core.normalizeAnswer(' Overall, sales rose. '), 'overall, sales rose.');
  assert.notEqual(core.normalizeAnswer('Overall, sales rose.'), core.normalizeAnswer('sales fell'));
});

test('B4: study streak counts consecutive scheduled days and resets after a miss', () => {
  const state = core.migrateState({
    settings: { days: [1, 2, 3, 4, 5] },
    sessions: [
      { id: 's1', date: '2026-09-14T10:00:00.000Z', questionId: '1', essay }, // Monday
      { id: 's2', date: '2026-09-15T10:00:00.000Z', questionId: '1', essay }, // Tuesday
    ],
  });
  // Thursday 17 Sep 2026: Wednesday 16 was a study day with no work → 0
  assert.equal(core.studyStreak(state, '2026-09-17T12:00:00.000Z'), 0);
  state.sessions.push({ id: 's3', date: '2026-09-16T10:00:00.000Z', questionId: '1', essay } as Attempt);
  assert.equal(core.studyStreak(state, '2026-09-17T12:00:00.000Z'), 3);
});

test('B4: numeric overalls skip invented pronunciation in criteria averages', () => {
  const state = core.migrateState({
    sessions: [{ id: 's1', questionId: '1342', essay, practiceMode: 'full' }],
    assessments: [
      structuredAssessment({
        id: 'a-old', date: '2026-01-01T00:00:00.000Z', overall: '5.5', skill: 'writing', rawText: 'old-5.5',
      }),
      structuredAssessment({
        id: 'a-new', date: '2026-06-01T00:00:00.000Z', overall: '6.0', skill: 'writing', rawText: 'new-6.0',
        criteria: [
          { name: 'Task Achievement', score: '6', evidence: 'ok' },
          { name: 'Coherence and Cohesion', score: '6', evidence: 'ok' },
        ],
      }),
      {
        id: 'a-speak', date: '2026-07-01T00:00:00.000Z', overall: '6.5', skill: 'speaking', practiceMode: 'full',
        inventedPronunciation: true,
        criteria: [
          { name: 'Fluency and Coherence', score: '6', evidence: 'ok' },
          { name: 'Pronunciation', score: '8', evidence: 'fake' },
        ],
        summary: 'est',
      },
    ],
  });
  const writing = core.numericOveralls(state, 'writing', 8);
  assert.deepEqual(writing.map(item => item.overall), ['5.5', '6.0']);
  const speaking = core.numericOveralls(state, 'speaking', 8);
  assert.equal(speaking[0].estimated, true);
  assert.equal(core.scoredCriteria(state.assessments[2]).length, 1);
});

test('weakest writing criterion is the lowest recent band, and pronunciation is ignored', () => {
  const state = core.migrateState({
    sessions: [{ id: 'w1', essay, practiceMode: 'full' }, { id: 'w2', essay, practiceMode: 'timed' }],
    assessments: [
      {
        id: 'a1', sessionId: 'w1', date: '2026-09-01T00:00:00.000Z', skill: 'writing', rawText: 'band-set-a', practiceMode: 'full',
        criteria: [
          { name: 'Task Achievement', score: '6' },
          { name: 'Coherence and Cohesion', score: '5' },
          { name: 'Lexical Resource', score: '6.5' },
          { name: 'Grammatical Range and Accuracy', score: '6' },
        ],
      },
      {
        id: 'a2', sessionId: 'w2', date: '2026-09-10T00:00:00.000Z', skill: 'writing', rawText: 'band-set-b', practiceMode: 'timed',
        criteria: [
          { name: 'Task Response', score: '7' },
          { name: 'Coherence and Cohesion', score: '5.5' },
          { name: 'Lexical Resource', score: '6' },
          { name: 'Grammatical Range and Accuracy', score: '6' },
          { name: 'Pronunciation', score: '9' },
        ],
      },
    ],
  });
  const weak = core.weakestCriterion(state, 'writing');
  assert.ok(weak);
  assert.equal(weak.key, 'CC');
  assert.equal(weak.score, 5.25);
  assert.equal(core.criterionBands(state, 'writing').bands.TA, 6);
  assert.equal((core.criterionBands(state, 'writing').bands as Record<string, unknown>).Pronunciation, undefined);
  const practice = core.practiceFromWeakness(state, 'writing');
  assert.ok(practice);
  assert.equal(practice.kind, '2');
  assert.equal(practice.deskMode, 'body');
  assert.equal(practice.driver, 'criterion:CC');
  assert.equal(core.weakestCriterion(core.migrateState({}), 'writing'), null);
});

test('speaking weakest criterion skips unscored pronunciation', () => {
  const state = core.migrateState({
    assessments: [{
      id: 's', date: '2026-09-02T00:00:00.000Z', skill: 'speaking', practiceMode: 'full',
      criteria: [
        { name: 'Fluency and Coherence', score: '5' },
        { name: 'Lexical Resource', score: '6' },
        { name: 'Grammatical Range and Accuracy', score: '6.5' },
        { name: 'Pronunciation', score: 'unscored (transcript only)' },
      ],
    }],
  });
  const weakSpeaking = core.weakestCriterion(state, 'speaking');
  assert.ok(weakSpeaking);
  assert.equal(weakSpeaking.key, 'FC');
  const practiceSpeaking = core.practiceFromWeakness(state, 'speaking');
  assert.ok(practiceSpeaking);
  assert.equal(practiceSpeaking.kind, 'speaking-p1');
});

test('today session excludes vocabulary without mode schedules and retains practice then due correction', () => {
  const state = core.migrateState({
    lexicon: [{ id: 'l1', term: 'overall', skill: 'writing', meaning: '总体上', nextReviewAt: '2020-01-01T00:00:00.000Z' }],
    errors: [{ id: 'e1', code: 'GRA-PREP', text: 'Use account for once.', resolved: false, sourceSessionId: 's1', nextReviewAt: '2020-01-01T00:00:00.000Z' }],
    sessions: [{ id: 's1', skill: 'writing', questionId: '1', essay, practiceMode: 'full' }],
    assessments: [{
      id: 'a1', date: '2026-09-01T00:00:00.000Z', skill: 'writing', sessionId: 's1', practiceMode: 'full',
      criteria: [
        { name: 'Task Achievement', score: '7' },
        { name: 'Coherence and Cohesion', score: '6' },
        { name: 'Lexical Resource', score: '6' },
        { name: 'Grammatical Range and Accuracy', score: '5' },
      ],
    }],
  });
  const session = core.todaySession(state, '2026-09-19T00:00:00.000Z', 'writing');
  assert.deepEqual(session.steps.map(step => step.id), ['practice', 'correction']);
  const [practiceStep, correctionStep] = session.steps;
  if (practiceStep.id !== 'practice') throw new Error('Expected practice step');
  assert.equal(practiceStep.driver, 'criterion:GRA');
  if (correctionStep.id !== 'correction') throw new Error('Expected correction step');
  assert.equal(correctionStep.errorId, 'e1');
  assert.match(correctionStep.detail, /GRA-PREP/);
});

test('a failed vocabulary review starts relearning and activates the error state', () => {
  const state = core.migrateState({});
  const added = core.addVocabularyItem(state, { term: 'robust', meaning: 'Strong and able to withstand stress.' }, { now: () => '2026-09-16T00:00:00.000Z' });
  assert.ok(added.item);
  core.recordVocabularyReview(state, { entryId: added.item.id, mode: 'definition', result: 'success', occurredAt: '2026-09-16T00:00:00.000Z' });
  const again = core.recordVocabularyReview(state, { entryId: added.item.id, mode: 'definition', result: 'failure', occurredAt: '2026-09-19T00:00:00.000Z' });
  assert.ok(again.wrong.modes.definition);
  assert.equal(again.wrong.modes.definition.successesSinceFailure, 0);
  assert.equal(again.wrong.active, true);
  assert.ok(again.nextReviewAt);
  assert.ok(Date.parse(again.nextReviewAt) > Date.parse('2026-09-19T00:00:00.000Z'));
});

test('syncPendingPlan rewrites only a pending same-skill plan and keeps driver on migrate', () => {
  const recommendation: Parameters<typeof core.syncPendingPlan>[1] = {
    skill: 'writing', kind: '2', title: 'Task 2 · 主体段', description: '连贯衔接偏低。', deskMode: 'body', driver: 'criterion:CC',
  };
  const done: Partial<StudyPlan> & { id: string; status: StudyPlan['status'] } = { id: 'done', status: 'completed', kind: '1', title: '旧计划', description: 'keep', deskMode: 'full', driver: null };
  assert.equal(core.syncPendingPlan(done, recommendation), false);
  assert.equal(done.title, '旧计划');
  const pending: Partial<StudyPlan> & { id: string; status: StudyPlan['status'] } = { id: 'p', status: 'pending', kind: '1', title: '旧计划', description: 'old', deskMode: 'overview', driver: null, questionId: '99' };
  assert.equal(core.syncPendingPlan(pending, recommendation), true);
  assert.equal(pending.driver, 'criterion:CC');
  assert.equal(pending.kind, '2');
  assert.equal(pending.deskMode, 'body');
  assert.equal(pending.questionId, null);
  assert.equal(core.syncPendingPlan(pending, recommendation), false);
  const speaking: Partial<StudyPlan> & { id: string; status: StudyPlan['status'] } = { id: 'sp', status: 'pending', kind: 'speaking-p2', title: 'Part 2', description: '', deskMode: 'full', driver: null };
  assert.equal(core.syncPendingPlan(speaking, recommendation), false);
  assert.equal(speaking.kind, 'speaking-p2');
  const running: Partial<StudyPlan> & { id: string; status: StudyPlan['status'] } = { id: 'run', status: 'in_progress', kind: '1', title: '进行中', description: 'stay', deskMode: 'full', driver: null };
  assert.equal(core.syncPendingPlan(running, recommendation), false);
  assert.equal(running.title, '进行中');
  const migrated = core.migrateState({ plans: [{ id: 'keep', status: 'completed', driver: 'criterion:CC', title: '留着' }] });
  assert.equal(migrated.schemaVersion, 13);
  assert.equal(migrated.plans[0].driver, 'criterion:CC');
  assert.equal(migrated.plans[0].title, '留着');
});

test('pickTemplate keeps fragments under 60 minutes and promotes timed at 60+', async () => {
  const { pickTemplate, planTemplates } = await import('../../src/lib/planTemplates');
  const templates = planTemplates.balanced;
  const fragment = pickTemplate({
    settings: { dailyMinutes: 30, focus: 'balanced' },
    sequence: 0,
    templates,
    signals: { dueErr: 0, dueLex: 0, unassessed: 0, examSoon: false },
  });
  assert.equal(fragment.deskMode, 'overview');
  assert.equal(fragment.kind, '1');
  const timed = pickTemplate({
    settings: { dailyMinutes: 60, focus: 'balanced' },
    sequence: 0,
    templates,
    signals: { dueErr: 0, dueLex: 0, unassessed: 0, examSoon: false },
  });
  assert.equal(timed.deskMode, 'timed');
  assert.equal(timed.kind, '1');
  const speakingTimed = pickTemplate({
    settings: { dailyMinutes: 60, skillMix: 'speaking' },
    sequence: 0,
    templates: [{ kind: 'speaking-p1', title: 'Part 1 · Short answers', description: 'About 20–30 seconds each.', deskMode: 'full' }],
    signals: { dueErr: 0, dueLex: 0, unassessed: 0, examSoon: false },
  });
  assert.equal(speakingTimed.deskMode, 'timed');
});

test('pickTemplate exam-soon alternates timed and review; completed plans stay put', async () => {
  const { pickTemplate, planTemplates, ensurePlans } = await import('../../src/lib/planTemplates');
  const templates = planTemplates.balanced;
  const day0 = pickTemplate({
    settings: { dailyMinutes: 30, focus: 'balanced' },
    sequence: 0,
    templates,
    signals: { examSoon: true, dueErr: 0, dueLex: 0, unassessed: 0 },
  });
  assert.equal(day0.deskMode, 'timed');
  const day1 = pickTemplate({
    settings: { dailyMinutes: 30, focus: 'balanced' },
    sequence: 1,
    templates,
    signals: { examSoon: true, dueErr: 0, dueLex: 0, unassessed: 0 },
  });
  assert.equal(day1.kind, 'review');
  const day0Due = pickTemplate({
    settings: { dailyMinutes: 30 },
    sequence: 0,
    templates,
    signals: { examSoon: true, dueErr: 2, dueLex: 0, unassessed: 0 },
  });
  assert.equal(day0Due.kind, 'review');
  assert.match(day0Due.description, /2 mistakes/);

  const state = core.migrateState({
    settings: {
      examDate: '2026-09-25',
      dailyMinutes: 30,
      days: [1, 2, 3, 4, 5, 6, 7],
      focus: 'balanced',
      skillMix: 'writing',
    },
    plans: [{
      id: 'plan-done',
      dateKey: '2026-09-18',
      kind: '1',
      title: 'Keep me',
      description: 'already finished',
      deskMode: 'overview',
      status: 'completed',
      driver: null,
    }],
  });
  ensurePlans(state, 'writing');
  const kept = state.plans.find((p) => p.id === 'plan-done');
  assert.ok(kept);
  assert.equal(kept.title, 'Keep me');
  assert.equal(kept.status, 'completed');
});

test('criterionSeries returns per-attempt scores and ignores pronunciation', () => {
  const state = core.migrateState({
    sessions: [{ id: 'w1', essay, practiceMode: 'full' }],
    assessments: [
      {
        id: 'a1', sessionId: 'w1', date: '2026-09-01T00:00:00.000Z', skill: 'writing', overall: '6.0', practiceMode: 'full',
        summary: 'writing score', rawText: 'writing-series-a1',
        criteria: [
          { name: 'Task Achievement', score: '6' },
          { name: 'Coherence and Cohesion', score: '5' },
          { name: 'Lexical Resource', score: '6' },
          { name: 'Grammatical Range and Accuracy', score: '6' },
          { name: 'Pronunciation', score: '9' },
        ],
      },
      {
        id: 'a2', date: '2026-09-10T00:00:00.000Z', skill: 'speaking', overall: '6.5', practiceMode: 'full',
        summary: 'speaking score', rawText: 'speaking-series-a2',
        criteria: [
          { name: 'Fluency and Coherence', score: '6' },
          { name: 'Lexical Resource', score: '6.5' },
          { name: 'Grammatical Range and Accuracy', score: '7' },
          { name: 'Pronunciation', score: 'unscored (transcript only)' },
        ],
      },
    ],
  });
  const writing = core.criterionSeries(state, 'writing', 8);
  assert.equal(writing.length, 1);
  assert.equal(writing[0].scores.TA, 6);
  assert.equal(writing[0].scores.CC, 5);
  assert.equal((writing[0].scores as Record<string, unknown>).Pronunciation, undefined);
  const speaking = core.criterionSeries(state, 'speaking', 8);
  assert.equal(speaking[0].scores.FC, 6);
  assert.equal((speaking[0].scores as Record<string, unknown>).Pronunciation, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(speaking[0].scores, 'Pronunciation'), false);
});

test('writing-mock advances stage on Task 1 and completes on Task 2; speaking-mock walks p1-p3', () => {
  const state = core.migrateState({
    plans: [{ id: 'wm', kind: 'writing-mock', stage: 'task1', status: 'in_progress' }],
    activePlanId: 'wm',
  });
  const task1 = core.createAttempt(state, { questionId: '1', type: '1', essay }, { id: () => 's1' });
  assert.equal(core.planMatchesAttempt(state.plans[0], task1), true);
  assert.ok(core.completePlanIfMatched(state, 'wm', task1));
  assert.equal(state.plans[0].status, 'in_progress');
  assert.equal(state.plans[0].stage, 'task2');
  assert.equal(state.activePlanId, 'wm');
  const task2 = core.createAttempt(state, { questionId: '2', type: '2', essay }, { id: () => 's2' });
  assert.ok(core.completePlanIfMatched(state, 'wm', task2));
  assert.equal(state.plans[0].status, 'completed');
  assert.equal(state.activePlanId, null);

  const speak = core.migrateState({
    plans: [{ id: 'sm', kind: 'speaking-mock', stage: 'p1', status: 'in_progress' }],
    activePlanId: 'sm',
  });
  const p1 = core.createAttempt(speak, { questionId: 't', skill: 'speaking', part: '1', essay: 'hi' }, { id: () => 'sp1' });
  core.completePlanIfMatched(speak, 'sm', p1);
  assert.equal(speak.plans[0].stage, 'p2');
  const p2 = core.createAttempt(speak, { questionId: 't', skill: 'speaking', part: '2', essay: 'long' }, { id: () => 'sp2' });
  core.completePlanIfMatched(speak, 'sm', p2);
  assert.equal(speak.plans[0].stage, 'p3');
  const p3 = core.createAttempt(speak, { questionId: 't', skill: 'speaking', part: '3', essay: 'deep' }, { id: () => 'sp3' });
  core.completePlanIfMatched(speak, 'sm', p3);
  assert.equal(speak.plans[0].status, 'completed');
});

test('assignStoryPlanTarget picks an unused Part 2; planMatchesSkill treats mocks by skill', async () => {
  const { planMatchesSkill } = await import('../../src/lib/planTemplates');
  assert.equal(planMatchesSkill({ kind: 'writing-mock' }, 'writing'), true);
  assert.equal(planMatchesSkill({ kind: 'writing-mock' }, 'speaking'), false);
  assert.equal(planMatchesSkill({ kind: 'speaking-mock' }, 'speaking'), true);
  assert.equal(planMatchesSkill({ kind: 'speaking-mock' }, 'writing'), false);

  const state = core.migrateState({
    stories: [{ id: 'st1', title: 'Library', topicIds: ['used'] }],
    speakingTopics: [
      { id: 'used', part: 2, title: 'Used', incomplete: false },
      { id: 'free', part: 2, title: 'Free', incomplete: false },
      { id: 'p1', part: 1, title: 'Part1', incomplete: false },
    ],
  });
  const unused = core.pickUnusedPart2ForStory(state);
  assert.ok(unused);
  assert.equal(unused.id, 'free');
  const assignment = core.assignStoryPlanTarget(state);
  assert.ok(assignment);
  assert.equal(assignment.storyId, 'st1');
  assert.equal(assignment.questionId, 'free');
  assert.equal(core.assignStoryPlanTarget(core.migrateState({ stories: [] })), null);

  const mock = core.ensureMockPlan(state, 'writing-mock', { now: '2026-09-19T12:00:00.000Z' });
  assert.equal(mock.kind, 'writing-mock');
  assert.equal(mock.stage, 'task1');
  assert.equal(core.ensureMockPlan(state, 'writing-mock', { now: '2026-09-19T12:00:00.000Z' }).id, mock.id);
});

test('mock stage transitions select non-recent tasks, refresh Part 2/3 prompts, and reset completedPromptKeys', () => {
  const topics = [
    { id: 'p1-topic', part: 1, title: 'Hometown', questions: ['Where is your hometown?', 'Do you like it?'], incomplete: false },
    { id: 'p2-topic', part: 2, title: 'A useful book', cueCard: 'Describe a useful book.', bullets: ['Title', 'Why useful'], part3: ['Why do people read?', 'Are e-books popular?'], incomplete: false },
  ];
  const state = core.migrateState({
    questions: [
      { id: 't1-1', type: '1', prompt: 'Chart' },
      { id: 't2-recent', type: '2', prompt: 'Recent essay' },
      { id: 't2-fresh', type: '2', prompt: 'Fresh essay' },
    ],
    sessions: [
      { id: 'prev-t2', skill: 'writing', type: '2', questionId: 't2-recent', date: '2026-10-01T10:00:00Z', essay: 'x' },
    ],
    speakingTopics: topics,
    plans: [
      { id: 'wm', kind: 'writing-mock', stage: 'task1', status: 'in_progress', startedAt: '2026-10-02T09:00:00Z', target: { type: 'question', skill: 'writing', questionId: 't1-1', mode: 'timed' } },
      {
        id: 'sm',
        kind: 'speaking-mock',
        stage: 'p1',
        status: 'in_progress',
        startedAt: '2026-10-02T09:00:00Z',
        questionId: 'p1-topic',
        completedPromptKeys: [speakingPrompts(topics[0], '1')[0].promptKey],
        target: {
          type: 'question',
          skill: 'speaking',
          questionId: 'p1-topic',
          part: '1',
          mode: 'timed',
          prompts: speakingPrompts(topics[0], '1'),
        },
      },
    ],
  });

  const t1Attempt = core.createAttempt(state, { planId: 'wm', questionId: 't1-1', type: '1', practiceMode: 'timed', essay }, { id: () => 's-t1', now: () => '2026-10-02T10:00:00Z' });
  core.completePlanIfMatched(state, 'wm', t1Attempt);
  assert.equal(state.plans[0].stage, 'task2');
  assert.equal(state.plans[0].questionId, 't2-fresh');
  const wmTarget = state.plans[0].target;
  if (wmTarget.type !== 'question') throw new Error('Expected question target');
  assert.equal(wmTarget.questionId, 't2-fresh');

  const p1Prompts = speakingPrompts(topics[0], '1');
  const p1Attempt = core.createAttempt(state, { planId: 'sm', questionId: 'p1-topic', skill: 'speaking', part: '1', practiceMode: 'timed', promptKey: p1Prompts[1].promptKey, essay: 'I like it.' }, { id: () => 's-p1', now: () => '2026-10-02T10:01:00Z' });
  core.completePlanIfMatched(state, 'sm', p1Attempt);
  assert.equal(state.plans[1].stage, 'p2');
  assert.equal(state.plans[1].questionId, 'p2-topic');
  const p2Target = state.plans[1].target;
  if (p2Target.type !== 'question') throw new Error('Expected question target');
  assert.equal(p2Target.part, '2');
  assert.deepEqual(state.plans[1].completedPromptKeys, []);
  assert.ok(p2Target.prompts);
  assert.equal(p2Target.prompts[0].promptKey, speakingPrompts(topics[1], '2')[0].promptKey);

  const p2Prompt = speakingPrompts(topics[1], '2')[0];
  const p2Attempt = core.createAttempt(state, { planId: 'sm', questionId: 'p2-topic', skill: 'speaking', part: '2', practiceMode: 'timed', promptKey: p2Prompt.promptKey, essay: 'A book.' }, { id: () => 's-p2', now: () => '2026-10-02T10:02:00Z' });
  core.completePlanIfMatched(state, 'sm', p2Attempt);
  assert.equal(state.plans[1].stage, 'p3');
  assert.equal(state.plans[1].questionId, 'p2-topic');
  const p3Target = state.plans[1].target;
  if (p3Target.type !== 'question') throw new Error('Expected question target');
  assert.equal(p3Target.part, '3');
  assert.deepEqual(state.plans[1].completedPromptKeys, []);
  assert.ok(p3Target.prompts);
  assert.deepEqual(
    p3Target.prompts.map((p: { promptKey: string }) => p.promptKey),
    speakingPrompts(topics[1], '3').map((p: { promptKey: string }) => p.promptKey),
  );
});

test('studyStreak aggregates studyActivityDates, vocabulary sessions/reviews/activities, and intensive listeningReviews', () => {
  const state = core.migrateState({
    settings: { days: [1, 2, 3, 4, 5, 6, 7] },
    studyActivityDates: ['2026-10-14T09:00:00Z'],
    vocabularySessions: [{ id: 'vs-1', mode: 'dictation', status: 'submitted', submittedAt: '2026-10-13T09:00:00Z', results: [] }],
    vocabularyReviews: [{ id: 'vr-1', entryId: 'e1', mode: 'definition', result: 'success', occurredAt: '2026-10-12T09:00:00Z' }],
    vocabularyActivities: [{ id: 'va-1', entryId: 'e1', kind: 'audio', occurredAt: '2026-10-11T09:00:00Z' }],
    intensiveSessions: [{
      id: 'is-1',
      sectionId: 'sec',
      sentenceId: 'sent',
      stage: 4,
      listeningReviews: [{ reviewedAt: '2026-10-10T09:00:00Z', selfRating: 4, nextReviewAt: '2026-10-11T09:00:00Z' }],
    }],
  });
  assert.equal(core.studyStreak(state, '2026-10-14T12:00:00Z'), 5);
});
