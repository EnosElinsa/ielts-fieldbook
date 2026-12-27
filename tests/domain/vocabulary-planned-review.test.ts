import { emptyState, mergeBackup, validateBackup, completeVocabularyPlan } from '../../src/domain';
import { expect, test } from 'vitest';
import { resolveVocabularyRetry } from '../../src/domain/vocabulary/retry';
import { isVocabularySessionSelection } from '../../src/domain/vocabulary/selection';
import { createVocabularySession, buildVocabularySessionCommit } from '../../src/domain/vocabulary/session';
import { readVocabularyDraft, writeVocabularyDraft } from '../../src/storage/vocabularyDrafts';
import type { ReviewCard, VocabularyEntry, VocabularyStore } from '../../src/domain/vocabulary/types';
import type { VocabularySessionRecord } from '../../src/domain/vocabulary/session';

function fixture() {
  const entry: VocabularyEntry = { id:'word',term:'record',category:'word' as const,tags:[],sources:[],meaning:'Meaning',example:'Example',createdAt:'2020-01-01',updatedAt:'2020-01-01',senses:Array.from({length:60},(_,i)=>({id:`sense-${i}`,pos:'noun',definition:`Meaning ${i}`,example:'Example'})) };
  const cards: ReviewCard[] = entry.senses.map(sense=>({id:`word:${sense.id}:dictation`,entryId:entry.id,senseId:sense.id,entry,mode:'dictation' as const,dimension:'spelling' as const,dueAt:'2020-01-01',sources:[]}));
  const selection={kind:'planned-review' as const,planId:'plan',cards:cards.map(({entryId,senseId})=>({entryId,senseId})).reverse()};
  const state: VocabularyStore = {vocabulary:[entry],vocabularyStates:[],vocabularyReviews:[],vocabularyEvidence:[],vocabularyActivities:[],vocabularySessions:[],wordbookProgress:[],wordbookEnrollments:[],vocabularyImportBatches:[]};
  return {cards,selection,state};
}
test('planned reviews preserve 60 exact senses and frozen order through draft and commit',()=>{
  const {cards,selection,state}=fixture();
  expect(isVocabularySessionSelection(selection)).toBe(true);
  const session=createVocabularySession(cards,'dictation',{sessionSize:5,order:'random'}, {}, selection);
  expect(session.cardIds.map(({entryId,senseId})=>({entryId,senseId}))).toEqual(selection.cards);
  expect(session.planId).toBe('plan');
  expect(writeVocabularyDraft('planned-owner',session)).toBe(true);
  expect(readVocabularyDraft('planned-owner')?.selection).toEqual(selection);
  expect(buildVocabularySessionCommit(state,session,cards).sessionRecord.selection).toEqual(selection);
});
test('retry keeps every failed sense of the same planned word across draft recovery and a new submission', () => {
  const { cards, selection, state } = fixture();
  const target = { ...selection, cards: selection.cards.slice(0, 3) };
  const original = createVocabularySession(cards, 'dictation', { sessionSize: 1, order: 'source' }, {}, target);
  original.cardIds.forEach(({ id }, index) => {
    original.answers[id] = { response: index === 1 ? 'record' : 'misspelt', answeredAt: original.startedAt, durationMs: 1000 };
  });
  const first = buildVocabularySessionCommit(state, original, cards);
  const before = structuredClone(first.sessionRecord);
  const retry = resolveVocabularyRetry(first.state, first.sessionRecord);
  expect(retry.unavailable).toEqual([]);
  const expected = [original.cardIds[0], original.cardIds[2]];
  expect(retry.cards.map(card => card.id)).toEqual(expected.map(card => card.id));
  const session = createVocabularySession(retry.cards, 'dictation', original.preferences, {}, { kind: 'retry' });
  session.parentSessionId = first.sessionRecord.id;
  expect(session.cardIds).toEqual(expected);
  expect(session.planId).toBeUndefined();
  expect(writeVocabularyDraft('retry-owner', session)).toBe(true);
  const resumed = readVocabularyDraft('retry-owner')!;
  expect(resumed.cardIds).toEqual(expected);
  for (const { id } of expected) {
    resumed.answers[id] = { response: 'record', answeredAt: resumed.startedAt, durationMs: 1000 };
  }
  const next = buildVocabularySessionCommit(first.state, resumed, retry.cards);
  expect(next.summary).toMatchObject({ total: 2, correct: 2 });
  expect(next.results.map(row => row.senseId)).toEqual(expected.map(card => card.senseId));
  expect(next.sessionRecord.parentSessionId).toBe(before.id);
  expect(next.state.vocabularySessions![0]).toEqual(before);
  expect(first.sessionRecord).toEqual(before);
});

test('planned reviews reject duplicate pairs and mismatched draft or submitted cards',()=>{
  const {cards,selection,state}=fixture();
  expect(isVocabularySessionSelection({...selection,cards:[selection.cards[0],selection.cards[0]]})).toBe(false);
  const session=createVocabularySession(cards,'dictation',{}, {}, selection);
  const changed={...session,cardIds:session.cardIds.slice(1)};
  expect(writeVocabularyDraft('planned-owner',changed)).toBe(false);
  expect(()=>buildVocabularySessionCommit(state,changed,cards)).toThrow(/planned|selection/i);
  expect(()=>buildVocabularySessionCommit(state,{...session,planId:'other'},cards)).toThrow(/planned|selection/i);
});

test('backup import and history retain all exact legacy planned senses',()=>{
  const {cards,selection,state}=fixture();
  const session=createVocabularySession(cards,'dictation',{sessionSize:5}, {}, selection);
  const committed=buildVocabularySessionCommit(state,session,cards).state;
  const backup={...emptyState(),...committed};
  expect(validateBackup(backup).valid).toBe(true);
  const restored=mergeBackup(emptyState(),backup);
  expect(restored.vocabularySessions[0].selection).toEqual(selection);
  expect(restored.vocabularySessions[0].results.map(({entryId,senseId})=>({entryId,senseId}))).toEqual(selection.cards);
  expect(restored.vocabularySessions[0].cardSnapshots).toHaveLength(60);
});

test('planned completion distinguishes exact entry and sense pairs even with colon identifiers',()=>{
  const plan={id:'plan',kind:'vocabulary',status:'in_progress',startedAt:'2020-01-01',target:{type:'vocabulary',mode:'due-review',assessmentMode:'definition',cards:[{entryId:'a:b',senseId:'c'}]}};
  const session={id:'session',planId:'plan',mode:'definition' as const,status:'submitted' as const,startedAt:'2020-01-02',submittedAt:'2020-01-03',results:[{entryId:'a',senseId:'b:c',response:'word',result:'success' as const}]};
  const state={plans:[plan as never],activePlanId:'plan'};
  expect(completeVocabularyPlan(state,session as unknown as Partial<VocabularySessionRecord>)).toBeNull();
  expect(plan.status).toBe('in_progress');
});
