import { expect, test } from 'vitest';
import { criterionBands, criterionSeries, importAssessmentText, migrateState, numericOveralls } from '../../src/domain';

function sample() {
  const source = {
    id: 'source', type: '2', skill: 'writing', practiceMode: 'full', questionId: 'public-art',
    essay: 'Murals help residents. A landmark gives visitors directions.',
  };
  return migrateState({
    sessions: [source, { ...source, id: 'child', parentSessionId: 'source', essay: 'Murals help visitors find the station.' }],
    plans: [{ id: 'manual', kind: '2', questionId: 'public-art', status: 'pending', target: { type: 'question', questionId: 'public-art', mode: 'timed' } }],
    drafts: { 'public-art': { text: 'Unrelated work.' } },
  });
}

const marked = `review_contract_version: writing3
session_id: source
question_id: public-art
skill: writing
task: Task 2
practice_mode: full
target_error_ids:
overall: 6

## Candidate response

Murals help residents. A landmark gives visitors directions.

## Summary

Identify the beneficiaries.

## Edits

| Original issue | Revised | Reason | Error tag |
|---|---|---|---|
| Absent quotation. | Unrelated. | Unknown. | TR-DEV |
| Murals help residents. | Murals help visitors find the station. | Keep the same audience. | TR-DEV |`;

test.each([
  ['changed script', 'Murals help residents. A landmark', 'Public services matter. A landmark'],
  ['changed prompt', 'question_id: public-art', 'question_id: home'],
  ['missing session', 'session_id: source', 'session_id: unknown'],
  ['different task', 'task: Task 2', 'task: Task 1'],
  ['different mode', 'practice_mode: full', 'practice_mode: overview'],
  ['wrong skill', 'skill: writing', 'skill: speaking'],
  ['version mismatch', 'session_id: source', 'session_id: child'],
  ['no candidate', '## Candidate response', '## Another section'],
  ['no prompt id', 'question_id: public-art', ''],
  ['no mode', 'practice_mode: full', ''],
  ['conflicting requests', 'session_id: source', 'session_id: source\nsession_id: child'],
  ['missing task', 'task: Task 2', ''],
  ['unknown contract', 'writing3', 'writing4'],
  ['empty contract', 'writing3', ''],
])('rejects %s without changing the workspace', (_label, before, after) => {
  const state = sample();
  const snapshot = structuredClone(state);
  expect(importAssessmentText(state, marked.replace(before, after)).invalid).toBe(true);
  expect(state).toEqual(snapshot);
});

test('legacy feedback needs one exact source and cannot reuse a conflicting attempt id', () => {
  const state = sample();
  const withoutVersion = marked.replace('review_contract_version: writing3', '');
  const withoutId = withoutVersion.replace('session_id: source', '');
  state.sessions[1].essay = state.sessions[0].essay;
  const snapshot = structuredClone(state);
  for (const file of [withoutId, withoutVersion.replace('session_id: source', 'session_id: missing'), withoutVersion.replace('A landmark', 'A bridge')]) {
    expect(importAssessmentText(state, file).invalid).toBe(true);
    expect(state).toEqual(snapshot);
  }
  state.sessions.pop();
  expect(importAssessmentText(state, withoutId).session?.id).toBe('source');
});

test('unbound and contradictory historical feedback stays readable outside writing trends', () => {
  const state = sample();
  const result = importAssessmentText(state, marked, 'saved.md', { id: () => 'verified' });
  const report = result.assessment!;
  state.assessments.push(
    { ...report, id: 'missing', sessionId: 'absent' },
    { ...report, id: 'unlinked', sessionId: null },
    { ...report, id: 'mismatch', candidateResponse: 'Wrong script.' },
    { ...report, id: 'unverified', missingEssay: true },
  );
  expect(numericOveralls(state, 'writing').map(row => row.id)).toEqual(['verified']);
  expect(criterionSeries(state, 'writing').map(row => row.id)).toEqual(['verified']);
  expect(criterionBands(state, 'writing').count).toEqual(1);
  expect(state.assessments).toHaveLength(5);
});

test('only the saved attempt supplies targets, and CRLF delivery preserves exact excerpt matching', () => {
  const state = sample();
  state.sessions[0].targetErrorIds = ['saved-target'];
  const file = marked.replace('target_error_ids:', 'target_error_ids: foreign').replaceAll('\n', '\r\n');
  const result = importAssessmentText(state, file);
  expect(result.assessment?.targetErrorIds).toEqual(['saved-target']);
  expect(state.errors).toHaveLength(1);
});

test('replaying an older file retains the newer review and only creates errors from actual excerpts', () => {
  const state = sample();
  const source = structuredClone(state.sessions[0]);
  const child = structuredClone(state.sessions[1]);
  const plans = structuredClone(state.plans);
  const drafts = structuredClone(state.drafts);
  const first = importAssessmentText(state, marked, 'old.md', { id: () => 'first' });
  expect(first.assessment?.sessionId).toBe(source.id);
  expect(state.sessions[0].essay).toBe(source.essay);
  expect(state.sessions[1]).toEqual(child);
  expect(state.errors).toMatchObject([{ id: 'first-error-1', sourceSessionId: 'source', sourceAssessmentId: 'first' }]);
  expect(state.plans).toEqual(plans);
  expect(state.drafts).toEqual(drafts);
  const newer = marked.replace('Identify the beneficiaries.', 'Make the conclusion consistent.');
  importAssessmentText(state, newer, 'new.md', { id: () => 'new' });
  expect(state.sessions[0].assessmentId).toBe('new');
  const snapshot = structuredClone(state);
  expect(importAssessmentText(state, marked).duplicate).toBe(true);
  expect(importAssessmentText(state, marked.replaceAll('\n', '\r\n') + '\r\n', 'pasted.md').duplicate).toBe(true);
  expect(state).toEqual(snapshot);
});

test('a current full review without a source cannot create an attempt, band or correction', () => {
  const state = sample();
  state.sessions = [];
  expect(importAssessmentText(state, marked).invalid).toBe(true);
  expect(importAssessmentText(state, marked.replace('writing3', 'writing-3')).invalid).toBe(true);
  expect(state.sessions).toEqual([]);
  expect(numericOveralls(state, 'writing')).toEqual([]);
  expect(state.errors).toEqual([]);
});

test('incomplete quoted edits stay in the report without generating placeholders in the review queue', () => {
  const state = sample();
  const file = marked.replace(' | Murals help visitors find the station. | Keep the same audience.', ' |  | ');
  const result = importAssessmentText(state, file);
  expect(result.assessment?.editRows).toHaveLength(2);
  expect(state.errors).toHaveLength(0);
});

test('current unknown-mode reports are qualitative, even if the marker supplied numeric bands', () => {
  const state = sample();
  state.sessions[0].practiceMode = 'unknown';
  const file = marked.replace('practice_mode: full', 'practice_mode: unknown') + '\n\n## Criteria\n| Task Response | 8.0 | Some feedback. |';
  const result = importAssessmentText(state, file);
  expect(result.assessment?.overall).toContain('unscored');
  expect(result.assessment?.criteria).toMatchObject([{ score: 'Focused feedback', evidence: 'Some feedback.' }]);
  expect(result.assessment?.rawText).toBe(file);
  expect(result).not.toHaveProperty('recommendation');
});
