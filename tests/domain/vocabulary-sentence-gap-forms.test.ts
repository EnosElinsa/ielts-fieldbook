import { expect, test } from 'vitest';
import forms from '../../src/domain/vocabulary/sentenceGapForms.json';
import { vocabularyTeaching } from '../../src/domain/vocabulary/runtimeData';
import catalog from '../../scripts/data/vocabulary-catalog.json';
import { learningTask, hasVocabularySenseEdits } from '../../src/domain/vocabulary/content';
import { supplementVocabularySense } from '../../src/domain/vocabulary/readiness';
import { createVocabularySession, evaluateVocabularySessionAnswer, buildVocabularySessionCommit } from '../../src/domain/vocabulary/session';
import { getVocabularyReviewQueue } from '../../src/domain/vocabulary';
import type { VocabularyEntry, VocabularyStore } from '../../src/domain/vocabulary/types';
import { ensureVocabularyTeachingRegistered } from '../helpers/vocabDataCache';

ensureVocabularyTeachingRegistered();
const correctionFor = (row: typeof forms[number]) => {
 const matches = vocabularyTeaching.readiness.corrections.filter(c =>
  c.entryId === row.entryId && c.senseId === row.senseId && c.example === row.example);
 expect(matches, row.term).toHaveLength(1);
 expect(matches[0].originalSense?.id).toBe(row.senseId);
 return matches[0];
};
const select = (row: typeof forms[number]) => {
 const correction = correctionFor(row);
 const sense = supplementVocabularySense(row.entryId, correction.originalSense!, [], hasVocabularySenseEdits);
 const raw = catalog.entries.find(e => e.id === row.entryId)!;
 return { ...raw, senses: [sense] } as VocabularyEntry;
};
const store = (entry: VocabularyEntry) => ({vocabulary:[entry],vocabularyStates:[],vocabularyEvidence:[],vocabularyReviews:[],vocabularyActivities:[],wordbookProgress:[],wordbookEnrollments:[],vocabularyImportBatches:[],vocabularySessions:[]} as VocabularyStore);

test.each(forms)('$term accepts the authored form for the exact selected meaning and rejects the bare headword', row => {
 const entry = select(row), sense = entry.senses[0];
 const task = learningTask(entry, sense, 'cloze');
 expect(task?.prompt).toBe(row.example.replace(row.form, '_____'));
 expect(task?.acceptedAnswers).toEqual([row.form]);
 const cards = getVocabularyReviewQueue(store(entry), {entryId:entry.id,senseId:sense.id,mode:'cloze',dueOnly:false});
 expect(cards).toHaveLength(1);
 expect(evaluateVocabularySessionAnswer(cards[0],row.form).result).toBe('success');
 expect(evaluateVocabularySessionAnswer(cards[0],row.term).result).toBe('failure');
 expect(evaluateVocabularySessionAnswer(cards[0],row.form.toUpperCase()).result).toBe('success');
});

test.each(forms)('$term never lends a form to another identity or edited meaning', row => {
 const entry = select(row), sense = entry.senses[0];
 const notAuthored = (task: ReturnType<typeof learningTask>) => {
  expect(task?.acceptedAnswers).not.toEqual([row.form]);
  expect(task?.prompt).not.toBe(row.example.replace(row.form, '_____'));
 };
 notAuthored(learningTask({...entry,id:'personal:different'},sense,'cloze'));
 notAuthored(learningTask({...entry,term:'different'},sense,'cloze'));
 for(const change of [{id:'personal:different'},{definition:'A personal meaning.'},{pos:sense.pos === 'noun' ? 'verb' : 'noun'},{example:row.example+' A personal continuation.'},{source:'Personal note'}]) {
  const altered = {...sense,...change};
  notAuthored(learningTask({...entry,senses:[altered]},altered,'cloze'));
 }
});

test('a sentence-gap task and accepted form remain frozen when the saved learning notes change', () => {
 const row = forms[0], entry = select(row), state=store(entry);
 const cards = getVocabularyReviewQueue(state,{entryId:row.entryId,senseId:row.senseId,mode:'cloze',dueOnly:false});
 expect(cards).toHaveLength(1);
 const session = createVocabularySession(cards,'cloze',{});
 session.answers[cards[0].id]={response:row.form,answeredAt:'2026-10-18T00:00:00Z',durationMs:1};
 state.vocabulary[0].senses[0]={...entry.senses[0],example:'Our own example.'};
 cards[0].task!.acceptedAnswers=[row.term];
 expect(session.cardSnapshots![0].task?.acceptedAnswers).toEqual([row.form]);
 expect(buildVocabularySessionCommit(state,session,cards).results[0].result).toBe('success');
});

test('each authored form has one scoped reviewed sentence and one exact target', () => {
 expect(forms).toHaveLength(69);
 expect(new Set(forms.map(row=>row.entryId+'|'+row.senseId)).size).toBe(forms.length);
 for(const row of forms){
  const correction = correctionFor(row);
  expect(correction.example).toBe(row.example);
  expect(correction.definition).toBe(row.definition);
  expect(correction.originalSense!.pos).toBe(row.pos);
  expect(correction).not.toHaveProperty('exampleKind');
  expect(row.form).not.toBe(row.term);
  expect(row.example.split(row.form)).toHaveLength(2);
 }
});

test('the 31 released forms and 36 new plural nouns retain their reviewed spellings', () => {
 expect(forms.slice(0,31).map(row=>row.form)).toEqual([
  'evaluates','calculated','predicts','aimed','expecting','mentions','parcels','Powers',
  'bars','briefs','cans','cheeks','cheeks','chops','confines','coordinates','curls','curves',
  'disparates','dues','extensions','flats','fries','funerals','golds','grains','Greys',
  'gums','hours','ignorances','instructions',
 ]);
 const plurals = forms.slice(31).filter(row=>row.pos === 'noun');
 expect(plurals.map(row=>row.form)).toEqual([
  'inwards','irons','knobs','lames','lawns','metals','missions','necessities','ornaments',
  'overalls','payables','personals','piles','pillows','premises','privates','productions',
  'readers','rifles','rooms','salts','sparks','specifics','spots','steamers','steps','stocks',
  'stocks','stripes','sweeps','tails','terraces','touchings','trunks','variables','weirds',
 ]);
 for(const row of forms.slice(31)) {
  expect(correctionFor(row).contentVariant?.scopes).toEqual([{kind:'dictionary-source'}]);
 }
});

test.each([
 {term:'buy out', senseId:'kaikki:86851a1d5a1336febc', form:'buy himself out',
  prompt:'By the time he turned twenty, the recruit had saved enough money to _____ of the army.',
  incomplete:['buy','buy out','buy himself','himself out','buy him out']},
 {term:'pan', senseId:'kaikki:7e05150b643913f676', form:'pan out',
  prompt:'We hoped the new bus route would _____, and within a month every seat was taken.',
  incomplete:['pan','out','panned out']},
])('$term hides the entire verb phrase and grades the complete answer', ({term,senseId,form,prompt,incomplete}) => {
 const row = forms.find(item=>item.senseId === senseId)!;
 expect(row).toMatchObject({term,form,pos:'verb'});
 const entry = select(row);
 const cards = getVocabularyReviewQueue(store(entry), {entryId:entry.id,senseId,mode:'cloze',dueOnly:false});
 expect(cards).toHaveLength(1);
 expect(cards[0].task).toMatchObject({prompt,acceptedAnswers:[form]});
 for(const answer of incomplete) expect(evaluateVocabularySessionAnswer(cards[0],answer).result,answer).toBe('failure');
});

test('stocks in brickwork and shipbuilding requires the matching sentence and sense', () => {
 const stocks = forms.filter(row=>row.term === 'stock' && row.form === 'stocks');
 expect(stocks).toHaveLength(2);
 const [brick,ship] = stocks;
 expect(brick.example).toContain('brickwork');
 expect(ship.example).toContain('hull');
 for(const [row,other] of [[brick,ship],[ship,brick]]) {
  const entry = select(row);
  const altered = {...entry.senses[0],example:other.example};
  expect(learningTask({...entry,senses:[altered]},altered,'cloze')).toBeUndefined();
 }
});
