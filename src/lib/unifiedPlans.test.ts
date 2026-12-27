import { afterEach, expect, test } from 'vitest';
import { createAttempt, emptyState } from '../domain';
import type { StudyPlan } from '../domain/plans';
import type { StudyState } from '../domain/state';
import type { IntensiveSession } from '../domain/exam/types';
import { completePlanIfMatched, completeReview, completeVocabularyPlan, reviewError, startPlan } from '../domain/plans';
import { applyBacklogPreview, ensureUnifiedPlans, nextUnifiedPlan, previewScheduleReview, studyBudget, mutateStudyPlan } from './planTemplates';
import { addVocabularyItem, recordVocabularyReview } from '../domain/vocabulary';
import { VOCABULARY_CATALOG, type CatalogUnit } from '../domain/vocabulary/catalog';
import { normalizeVocabularyPreferences } from '../domain/vocabulary/preferences';
import type { VocabularySessionRecord } from '../domain/vocabulary/session';

const now = new Date('2026-10-13T12:00:00');
// Keep legacy scheduling regressions separate from the new multi-task defaults.
const setup = () => { const state = emptyState(); state.settings.days = [1,2,3,4,5,6,7]; state.settings.planning={...state.settings.planning,vocabularyMode:'fixed',vocabularyMinutes:10,multipleTasks:false,carryoverPercent:100}; return state; };
const fixtureGroups: CatalogUnit[]=[];let fixtureId=0;
function enroll(state: StudyState,count=100){
  const bookId=`unified-plans-fixture-${++fixtureId}`,unit: CatalogUnit={id:`${bookId}-group`,bookId,parentId:null,title:`${bookId} group`,kind:'group',order:1,contentStatus:'complete',entryIds:Array.from({length:count},(_,i)=>`${bookId}-word-${i}`)};
  VOCABULARY_CATALOG.units.push(unit);fixtureGroups.push(unit);state.wordbookEnrollments=[{id:bookId,bookId,updatedAt:''}];return unit;
}
afterEach(()=>{for(const unit of fixtureGroups.splice(0))VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);});

function vocabTarget(plan: StudyPlan) {
  if (plan.target.type !== 'vocabulary') throw new Error(`Expected vocabulary target, got ${plan.target.type}`);
  return plan.target;
}
function questionTarget(plan: StudyPlan) {
  if (plan.target.type !== 'question') throw new Error(`Expected question target, got ${plan.target.type}`);
  return plan.target;
}
function sectionTarget(plan: StudyPlan) {
  if (plan.target.type !== 'section') throw new Error(`Expected section target, got ${plan.target.type}`);
  return plan.target;
}
function makePlan(patch: Partial<StudyPlan> & { id: string }): StudyPlan {
  return {
    dateKey: '2026-10-13',
    skill: 'writing',
    kind: '1',
    title: patch.id,
    description: '',
    estimatedMinutes: 10,
    origin: 'manual',
    status: 'pending',
    schemaVersion: 2,
    generationKey: '',
    startedAt: null,
    completedAt: null,
    target: { type: 'question', skill: 'writing', questionId: 'q1', mode: 'overview' },
    completion: { type: 'attempt', description: '' },
    ...patch,
  };
}
function makeVocabSession(patch: Partial<VocabularySessionRecord>): Partial<VocabularySessionRecord> {
  return {
    preferences: normalizeVocabularyPreferences({}),
    filter: {},
    summary: { total: 1, correct: 1, incorrect: 0, pending: 0 },
    entryIds: [],
    reviewIds: [],
    updatedAt: now.toISOString(),
    ...patch,
  };
}

function sentenceReviewState(multipleTasks = true, dailyMinutes = 60) {
  const state = setup(); state.settings.skills = ['listening']; state.settings.dailyMinutes = dailyMinutes;
  state.settings.planning = { ...state.settings.planning, vocabularyMinutes: 0, multipleTasks, blockMinutes: 30 };
  const intensive: IntensiveSession = { id: 'due', sectionId: 'part', sentenceId: 's1', stage: 6, gist: '', transcriptInput: '', replayCount: 0, listened: true, revealed: true, errorReasons: [], updatedAt: '2026-10-01', speed: 1, loop: false, completedAt: '2026-10-01', nextReviewAt: '2026-10-02', dictationResult: 'partial' };
  state.intensiveSessions = [intensive];
  return state;
}

test('a short sentence review uses five minutes and returns its remaining slot to ordinary practice', () => {
  const state = sentenceReviewState();
  ensureUnifiedPlans(state, undefined, now);
  const today = state.plans.filter(plan => plan.dateKey === '2026-10-13');
  const reviews = today.filter(plan => plan.target?.type === 'intensive' && plan.target.reviewMode === 'listening-check');
  expect(reviews).toHaveLength(1);
  expect(reviews[0].estimatedMinutes).toBe(5);
  expect(today.reduce((sum, plan) => sum + plan.estimatedMinutes, 0)).toBe(60);
  expect(today.filter(plan => plan.target?.type === 'section').reduce((sum, plan) => sum + plan.estimatedMinutes, 0)).toBe(55);
  const before = structuredClone(state.plans); const persist = () => { throw new Error('Unchanged plans must not save again'); };
  ensureUnifiedPlans(state, persist, now);
  expect(state.plans).toEqual(before);
  expect(new Set(state.plans.map(plan => plan.id)).size).toBe(state.plans.length);
});

test.each(['current', 'legacy'])('a running %s short review is not scheduled again after returning to Planning', version => {
  const state=sentenceReviewState(); ensureUnifiedPlans(state,undefined,now);
  const review=state.plans.find(plan=>plan.target?.type==='intensive'&&plan.target.reviewMode==='listening-check')!;
  startPlan(state,review.id,now.toISOString());
  if(version==='legacy'&&review.target.type==='intensive')delete review.target.reviewMode;
  const retained=structuredClone(review);
  ensureUnifiedPlans(state,undefined,now);
  expect(state.plans.find(plan=>plan.id===review.id)).toEqual(retained);
  expect(state.plans.filter(plan=>plan.target?.type==='intensive'&&plan.target.sentenceId==='s1')).toHaveLength(1);
  expect(state.plans.filter(plan=>plan.dateKey===review.dateKey).reduce((sum,plan)=>sum+plan.estimatedMinutes,0)).toBe(60);
  const before=structuredClone(state.plans); ensureUnifiedPlans(state,undefined,now); expect(state.plans).toEqual(before);
});

test('a short review respects a single-task preference and very small daily budgets', () => {
  for (const minutes of [1, 3, 5, 30, 60]) {
    const state = sentenceReviewState(false, minutes); ensureUnifiedPlans(state, undefined, now);
    const today = state.plans.filter(plan => plan.dateKey === '2026-10-13');
    expect(today).toHaveLength(1);
    expect(today[0].estimatedMinutes).toBe(Math.min(5, minutes));
  }
});

test('started and manually resized sentence reviews retain their chosen time and target', () => {
  for (const protect of ['started', 'manual']) {
    const state = sentenceReviewState(); ensureUnifiedPlans(state, undefined, now);
    const review = state.plans.find(plan => plan.target?.type === 'intensive' && plan.target.reviewMode === 'listening-check')!;
    review.estimatedMinutes = 12;
    if (protect === 'started') { review.status = 'in_progress'; review.startedAt = now.toISOString(); }
    else review.manuallyEditedAt = now.toISOString();
    const before = structuredClone(review);
    ensureUnifiedPlans(state, undefined, now);
    expect(state.plans.find(plan => plan.id === review.id)).toEqual(before);
    expect(state.plans.filter(plan => plan.dateKey === review.dateKey).reduce((sum, plan) => sum + plan.estimatedMinutes, 0)).toBeLessThanOrEqual(60);
  }
});

test('a retained remainder task cannot collide with a newly generated review remainder', () => {
  const state = sentenceReviewState(); ensureUnifiedPlans(state, undefined, now);
  const practice = state.plans.find(plan => plan.id.endsWith('-practice'))!;
  practice.status = 'in_progress'; practice.startedAt = now.toISOString(); sectionTarget(practice).sectionId = 'saved-part';
  const before = structuredClone(practice);
  ensureUnifiedPlans(state, undefined, now);
  expect(new Set(state.plans.map(plan => plan.id)).size).toBe(state.plans.length);
  expect(state.plans.find(plan => plan.id === practice.id)).toEqual(before);
  const frozen = structuredClone(state.plans);
  ensureUnifiedPlans(state, undefined, now);
  expect(state.plans).toEqual(frozen);
});

test('seven calendar days rotate all selected skills and are deterministic and idempotent', () => {
  const left = setup(); const right = setup();
  expect(ensureUnifiedPlans(left, undefined, now)).toEqual(ensureUnifiedPlans(right, undefined, now));
  expect(new Set(left.plans.map(plan => plan.skill))).toEqual(new Set(['writing','speaking','reading','listening']));
  const frozen = structuredClone(left.plans);
  ensureUnifiedPlans(left, undefined, now);
  left.settings.activeSkill = 'listening'; left.settings.targetBand = '8';
  ensureUnifiedPlans(left, undefined, now);
  expect(left.plans).toEqual(frozen);
  expect(left.plans).toHaveLength(7);
});

test('vocabulary obeys its allocation and exact new-word batches fit short budgets', () => {
  for (const minutes of [5,15,20,29,30,60]) {
    const state = setup(); state.settings.dailyMinutes = minutes;
    enroll(state);
    state.settings.planning.vocabularyMinutes=Math.min(10,Math.floor(minutes/3));
    const budget = studyBudget(state.settings);
    expect(budget.vocabulary).toBeLessThanOrEqual(Math.floor(minutes/3));
    expect(budget.vocabulary).toBeLessThanOrEqual(10);
    const plans = ensureUnifiedPlans(state, undefined, now);
    for (const day of new Set(plans.map(plan=>plan.dateKey))) expect(plans.filter(plan=>plan.dateKey===day).reduce((sum,plan)=>sum+plan.estimatedMinutes,0)).toBeLessThanOrEqual(minutes);
    const learning=plans.filter(plan=>plan.target?.type==='vocabulary'&&plan.target.mode === 'learning-batch');
    expect(learning.length).toBeGreaterThan(0);
    expect(learning.every(plan=>{const target=vocabTarget(plan);return plan.estimatedMinutes<=budget.vocabulary&&plan.estimatedMinutes===(target.entryIds?.length??0)&&target.selectionPolicy==='exact';})).toBe(true);
    expect(plans.some(plan=>plan.kind==='2'&&plan.deskMode&&['timed','full'].includes(plan.deskMode)&&plan.estimatedMinutes<40)).toBe(false);
  }
});

test('edited past work keeps its chosen date while future running and completed tasks survive regeneration', () => {
  const state = setup(); ensureUnifiedPlans(state, undefined, now);
  const manual = state.plans[0]; mutateStudyPlan(state, manual.id, {type:'reschedule', dateKey:'2026-10-12'});
  const running = state.plans[1]; startPlan(state, running.id, now.toISOString());
  const completed = state.plans[2]; completed.status = 'completed';
  const retained = structuredClone([manual,running,completed]);
  state.settings.dailyMinutes = 60; ensureUnifiedPlans(state, undefined, now);
  expect(retained.slice(1).map(row=>state.plans.find(plan=>plan.id===row.id))).toEqual(retained.slice(1));
  expect(manual.target).toEqual(retained[0].target);
  expect(nextUnifiedPlan(state.plans, now)?.id).toBe(running.id);
  expect(state.plans.find(row=>row.id===manual.id)?.dateKey).toBe('2026-10-12');
});

test('skip and restore are protected from generation', () => {
  const state = setup(); ensureUnifiedPlans(state, undefined, now);
  const plan = state.plans[0]; mutateStudyPlan(state,plan.id,{type:'skip'});
  ensureUnifiedPlans(state,undefined,now); expect(plan.status).toBe('skipped');
  mutateStudyPlan(state,plan.id,{type:'restore'}); expect(plan.status).toBe('pending'); expect(plan.origin).toBe('automatic');expect(plan.manuallyEditedAt).toBeTruthy();
});

test('rolling seven-day extension continues the skill rotation and rescheduling does not duplicate ids',()=>{
  const state=setup();ensureUnifiedPlans(state,undefined,now);
  const nextDay=new Date(now);nextDay.setDate(nextDay.getDate()+1);ensureUnifiedPlans(state,undefined,nextDay);
  const newLast=state.plans.find(plan=>plan.dateKey==='2026-10-20')!;expect(newLast.skill).toBe('listening');
  const first=state.plans[0];mutateStudyPlan(state,first.id,{type:'reschedule',dateKey:'2026-10-25'});ensureUnifiedPlans(state,undefined,now);
  expect(new Set(state.plans.map(plan=>plan.id)).size).toBe(state.plans.length);
});

test('new due evidence previews a cross-module change before replacing the prebuilt task',()=>{
  const state=setup();enroll(state);
  ensureUnifiedPlans(state,undefined,now);
  const planned=structuredClone(state.plans.find(plan=>plan.dateKey==='2026-10-14'&&plan.skill!=='vocabulary')!);
  expect(planned.kind).toBe('speaking-p1');
  state.sessions.push({id:'writing-source',date:'2026-10-14',planDate:'2026-10-14',questionId:'q1',name:'Question q1',type:'1',words:100,essay:'',focus:'',next:'',attemptKind:'original',parentSessionId:null,assessmentId:null,skill:'writing',part:'',notes:'',practiceMode:'full',targetErrorIds:[]});
  state.errors.push({id:'due-writing',code:'REVIEW',sourceSessionId:'writing-source',sourceAssessmentId:null,reviewCount:0,lastReviewedAt:null,text:'Correct the comparison.',resolved:false,nextReviewAt:'2026-10-14T09:00:00'});
  const nextDay=new Date('2026-10-14T12:00:00');state.plans.filter(plan=>plan.dateKey==='2026-10-13').forEach(plan=>{plan.status='completed';});
  ensureUnifiedPlans(state,undefined,nextDay);
  expect(state.plans.find(plan=>plan.id===planned.id)?.skill).toBe('speaking');
  const preview=previewScheduleReview(state,nextDay)!;
  expect(preview).not.toBeNull();
  expect(preview.changes).toEqual([expect.objectContaining({id:planned.id,selected:true,requirementsChanged:true})]);
  const stale=structuredClone(state);
  stale.errors[0].resolved=true;
  expect(()=>applyBacklogPreview(stale,preview,nextDay)).toThrow(/review changed/i);
  applyBacklogPreview(state,preview,nextDay);
  const review=state.plans.find(plan=>plan.id===planned.id)!;
  expect(review).toMatchObject({dateKey:'2026-10-14',skill:'writing',kind:'review',estimatedMinutes:20,rotationIndex:1,target:{type:'error-review',errorIds:['due-writing']}});
  expect(nextUnifiedPlan(state.plans,nextDay)?.id).toBe(review.id);
  expect(state.plans.filter(plan=>plan.target?.type==='error-review')).toHaveLength(1);
  for(const date of new Set(state.plans.map(plan=>plan.dateKey)))expect(state.plans.filter(plan=>plan.dateKey===date).reduce((total,plan)=>total+plan.estimatedMinutes,0)).toBeLessThanOrEqual(30);
  const retained=structuredClone(state.plans);let saved=0;
  ensureUnifiedPlans(state,()=>saved++,nextDay);
  expect(state.plans).toEqual(retained);expect(saved).toBe(0);
});

test('due review previews the next untouched slot while confirmed tasks remain protected',()=>{
  const state=setup();ensureUnifiedPlans(state,undefined,now);
  const manual=state.plans.find(plan=>plan.dateKey==='2026-10-14')!;manual.origin='manual';
  const started=state.plans.find(plan=>plan.dateKey==='2026-10-15')!;startPlan(state,started.id,now.toISOString());
  state.plans.find(plan=>plan.dateKey==='2026-10-16')!.status='completed';
  state.plans.find(plan=>plan.dateKey==='2026-10-17')!.status='skipped';
  const protectedPlans=structuredClone(state.plans.filter(plan=>plan.dateKey>='2026-10-14'&&plan.dateKey<='2026-10-17'));
  state.sessions.push({id:'source',date:'2026-10-14',planDate:'2026-10-14',questionId:'q1',name:'Question q1',type:'1',words:100,essay:'',focus:'',next:'',attemptKind:'original',parentSessionId:null,assessmentId:null,skill:'writing',part:'',notes:'',practiceMode:'full',targetErrorIds:[]});
  state.errors.push({id:'due',code:'REVIEW',sourceSessionId:'source',sourceAssessmentId:null,reviewCount:0,lastReviewedAt:null,text:'Use the correction.',resolved:false,nextReviewAt:'2026-10-14T09:00:00'});
  const nextDay=new Date('2026-10-14T12:00:00');state.plans.filter(plan=>plan.dateKey==='2026-10-13').forEach(plan=>{plan.status='completed';});ensureUnifiedPlans(state,undefined,nextDay);
  expect(protectedPlans.map(plan=>state.plans.find(row=>row.id===plan.id))).toEqual(protectedPlans);
  const preview=previewScheduleReview(state,nextDay)!;
  expect(preview).not.toBeNull();
  expect(preview.changes.find(row=>row.selected)?.to).toBe('2026-10-18');
  applyBacklogPreview(state,preview,nextDay);
  expect(state.plans.find(plan=>plan.dateKey==='2026-10-18')?.target).toEqual({type:'error-review',errorIds:['due']});
  expect(nextUnifiedPlan(state.plans,nextDay)?.id).toBe(started.id);
});

test('new weakness evidence refreshes untouched writing targets and unchanged evidence preserves binding',()=>{
  const state=setup();state.settings.skills=['writing'];ensureUnifiedPlans(state,undefined,now);
  const first=state.plans.find(plan=>plan.dateKey==='2026-10-14')!;
  first.questionId='bound-before';questionTarget(first).questionId='bound-before';
  const answer=createAttempt(state,{questionId:'q1',type:'2',essay:'A saved answer.',practiceMode:'timed'},{id:()=>'weak-answer',now:()=> '2026-10-14T08:00:00'});
  state.assessments.push({id:'weak',filename:'weak.md',sessionId:answer.id,questionId:'q1',skill:'writing',date:'2026-10-14T09:00:00',practiceMode:'timed',targetErrorIds:[],overall:'6',contentHash:'weak',missingEssay:false,criteria:[{name:'Task Response',score:'5',evidence:''},{name:'Coherence and Cohesion',score:'7',evidence:''}]});
  const nextDay=new Date('2026-10-14T12:00:00');state.plans.filter(plan=>plan.dateKey==='2026-10-13').forEach(plan=>{plan.status='completed';});ensureUnifiedPlans(state,undefined,nextDay);
  expect(first).toMatchObject({kind:'2',deskMode:'outline',driver:'criterion:TR',target:{type:'question',skill:'writing',mode:'outline'}});
  first.questionId='bound-after';questionTarget(first).questionId='bound-after';
  const retained=structuredClone(state.plans);let saved=0;ensureUnifiedPlans(state,()=>saved++,nextDay);
  expect(state.plans).toEqual(retained);expect(saved).toBe(0);
});

test('unchanged evidence keeps concrete section targets and object-valued assessment drivers',()=>{
  const state=setup();ensureUnifiedPlans(state,undefined,now);
  const writing=state.plans.find(plan=>plan.skill==='writing')!;writing.driver={type:'assessment',id:'feedback'} as unknown as string;
  const reading=state.plans.find(plan=>plan.skill==='reading')!;reading.sectionId='bound-section';sectionTarget(reading).sectionId='bound-section';sectionTarget(reading).questionIds=['q1','q2'];
  const retained=structuredClone(state.plans);let saved=0;
  ensureUnifiedPlans(state,()=>saved++,now);
  expect(state.plans).toEqual(retained);expect(saved).toBe(0);
});

test('productive completion requires exact plan, target, time and compatible practice mode', () => {
  const state = setup(); ensureUnifiedPlans(state,undefined,now);
  const plan=state.plans.find(row=>row.skill==='writing')!; plan.questionId='q'; questionTarget(plan).questionId='q'; startPlan(state,plan.id,now.toISOString());
  const attempt={id:'a',planId:plan.id,questionId:'q',skill:'writing' as const,type:plan.kind,practiceMode:plan.deskMode,date:new Date(now.getTime()+1000).toISOString()};
  for (const patch of [{planId:'other'},{questionId:'other'},{practiceMode:'outline'},{date:'2026-10-12T12:00:00Z'}]) expect(completePlanIfMatched(state,plan.id,{...attempt,...patch})).toBeNull();
  expect(completePlanIfMatched(state,plan.id,attempt)?.status).toBe('completed');
});

test('vocabulary queue decrease, audio and wrong sessions cannot finish a plan', () => {
  const state=setup(); const cards=[{entryId:'e',senseId:'s'}]; const plan=makePlan({id:'v',skill:'vocabulary',kind:'vocabulary',status:'in_progress',startedAt:now.toISOString(),target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'dictation',bookId:'b',unitId:'u',batchIndex:0,batchSize:10,cards}});
  state.plans=[plan]; state.activePlanId='v';
  expect(completeVocabularyPlan(state,makeVocabSession({mode:'dictation',planId:'v',results:[]}),now.toISOString())).toBeNull();
  const session=makeVocabSession({id:'session',planId:'v',status:'submitted',mode:'dictation',startedAt:now.toISOString(),submittedAt:new Date(now.getTime()+1000).toISOString(),selection:{kind:'learning-batch',bookId:'b',unitId:'u',batchIndex:0,batchSize:10,cards},results:[{cardId:'e:s:dictation',entryId:'e',senseId:'s',term:'e',expectedAnswer:'e',response:'word',result:'failure',definition:'',example:''}]});
  for(const patch of [{planId:'other'},{mode:'audio' as const},{mode:'production' as const},{results:[]},{selection:{kind:'learning-batch' as const,bookId:'b',unitId:'u',batchIndex:1,batchSize:10,cards}},{startedAt:'2026-10-12T10:00:00Z'}]) expect(completeVocabularyPlan(state,{...session,...patch})).toBeNull();
  expect(completeVocabularyPlan(state,session)?.linkedSessionId).toBe('session');
});

test('a bound vocabulary submission completes its original task after switching tasks', () => {
  const state=setup();
  const plan=makePlan({id:'v',skill:'vocabulary',kind:'vocabulary',status:'in_progress',startedAt:now.toISOString(),target:{type:'vocabulary',mode:'due-review',assessmentMode:'definition',cards:[{entryId:'e',senseId:'s'}]}});
  state.plans=[plan,makePlan({id:'other',skill:'reading',kind:'reading-practice',status:'in_progress'})];state.activePlanId='other';
  const session=makeVocabSession({id:'session',planId:'v',status:'submitted',mode:'definition',startedAt:now.toISOString(),submittedAt:new Date(now.getTime()+1000).toISOString(),results:[{cardId:'e:s:definition',entryId:'e',senseId:'s',term:'e',expectedAnswer:'meaning',response:'meaning',result:'success',definition:'',example:''}]});
  expect(completeVocabularyPlan(state,session)?.id).toBe('v');
  expect(state.activePlanId).toBe('other');
  expect(completeVocabularyPlan(state,session)).toBeNull();
});

test('overdue pending tasks stay in planning and are not silently recommended as today work',()=>{
  expect(nextUnifiedPlan([{id:'old',status:'pending',dateKey:'2020-01-01'}],now)).toBeNull();
});

test('due review excludes unlearned words and keeps a supported preferred assessment mode',()=>{
  const state=setup();state.settings.dailyMinutes=15;state.settings.vocabulary.mode='dictation';
  addVocabularyItem(state,{term:'newword',meaning:'An untouched word.'});
  const learned=addVocabularyItem(state,{term:'learnedword',meaning:'A recalled word.'}).item!;
  recordVocabularyReview(state,{entryId:learned.id,senseId:learned.senses[0].id,mode:'dictation',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
  ensureUnifiedPlans(state,undefined,now);
  const plan=state.plans.find(row=>row.kind==='vocabulary')!;expect(vocabTarget(plan).assessmentMode).toBe('dictation');
  expect(plan.target).toMatchObject({binding:'dynamic',cards:[],batchSize:1});expect(plan.estimatedMinutes).toBe(1);
});

test('newly due vocabulary shares the reserved budget after the daily new-word allowance',()=>{
  const state=setup();enroll(state);state.settings.vocabulary.mode='definition';state.settings.vocabulary.learningBatchSize=5;state.settings.planning.newWordsPerDay=5;
  ensureUnifiedPlans(state,undefined,now);
  const nextDay=new Date('2026-10-14T12:00:00');state.plans.filter(plan=>plan.dateKey==='2026-10-13').forEach(plan=>{plan.status='completed';});
  const batch=state.plans.find(plan=>plan.dateKey==='2026-10-14'&&plan.kind==='vocabulary')!;
  expect(vocabTarget(batch).mode).toBe('learning-batch');
  const word=addVocabularyItem(state,{term:'recalledword',meaning:'A learned word.'}).item!;
  recordVocabularyReview(state,{entryId:word.id,senseId:word.senses[0].id,mode:'definition',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
  ensureUnifiedPlans(state,undefined,nextDay);
  const day=state.plans.filter(plan=>plan.dateKey==='2026-10-14');
  expect(day.find(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch')).toMatchObject({estimatedMinutes:5,target:{batchSize:5,selectionPolicy:'exact'}});
  expect(day.find(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='due-review')).toMatchObject({estimatedMinutes:1,target:{type:'vocabulary',mode:'due-review',assessmentMode:'definition',binding:'dynamic',cards:[],batchSize:1}});
  expect(state.plans.filter(plan=>plan.dateKey==='2026-10-14').reduce((total,plan)=>total+plan.estimatedMinutes,0)).toBe(30);
  expect(state.plans.filter(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='due-review')).toHaveLength(2);
  const retained=structuredClone(state.plans);let saved=0;ensureUnifiedPlans(state,()=>saved++,nextDay);
  expect(state.plans).toEqual(retained);expect(saved).toBe(0);
});

test('vocabulary review preserves a started batch and uses remaining automatic vocabulary capacity',()=>{
  const state=setup();enroll(state);state.settings.vocabulary.learningBatchSize=5;state.settings.planning.newWordsPerDay=5;ensureUnifiedPlans(state,undefined,now);
  const batch=state.plans.find(plan=>plan.dateKey==='2026-10-14'&&plan.kind==='vocabulary')!;startPlan(state,batch.id,now.toISOString());
  const retained=structuredClone(batch);
  const word=addVocabularyItem(state,{term:'dueword',meaning:'Due for recall.'}).item!;
  recordVocabularyReview(state,{entryId:word.id,senseId:word.senses[0].id,mode:'dictation',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
  state.plans.filter(plan=>plan.dateKey==='2026-10-13').forEach(plan=>{plan.status='completed';});ensureUnifiedPlans(state,undefined,new Date('2026-10-14T12:00:00'));
  expect(state.plans.find(plan=>plan.id===batch.id)).toEqual(retained);
  expect(state.plans.some(plan=>plan.dateKey==='2026-10-14'&&plan.target?.type==='vocabulary'&&plan.target.mode==='due-review')).toBe(true);
});

test('new learning honors batch-size and mode preferences, while appearance changes preserve plans',()=>{
  const state=setup();enroll(state);state.settings.vocabulary.learningBatchSize=5;state.settings.vocabulary.mode='definition';
  ensureUnifiedPlans(state,undefined,now);const batch=state.plans.find(row=>row.kind==='vocabulary')!;expect(batch.target).toMatchObject({batchSize:5,assessmentMode:'definition'});
  const before=structuredClone(state.plans);state.settings.vocabulary.volume=0.5;ensureUnifiedPlans(state,undefined,now);expect(state.plans).toEqual(before);
});

test('manual mock replacement requires its entire duration in the daily budget',()=>{
  const state=setup();ensureUnifiedPlans(state,undefined,now);const plan=state.plans[0];
  expect(()=>mutateStudyPlan(state,plan.id,{type:'replace',skill:'writing',kind:'writing-mock'})).toThrow(/budget/i);
  state.settings.dailyMinutes=60;mutateStudyPlan(state,plan.id,{type:'replace',skill:'writing',kind:'writing-mock'});
  expect(plan).toMatchObject({kind:'writing-mock',estimatedMinutes:60,origin:'automatic',deskMode:'timed'});expect(plan.manuallyEditedAt).toBeTruthy();
});

test('vocab-only schedule (skills: []) honors vocabularyPercent 100 for full day and respects explicit lower caps', () => {
  const state = setup();
  enroll(state);
  state.settings.skills = [];
  state.settings.dailyMinutes = 30;
  state.settings.vocabulary.learningBatchSize = 15;
  state.settings.planning.newWordsPerDay = 30;
  state.settings.planning.vocabularyMode = 'ratio';
  state.settings.planning.vocabularyPercent = 20;
  expect(studyBudget(state.settings, '2026-10-13').vocabulary).toBe(6);

  state.settings.planning.vocabularyPercent = 100;
  const budget = studyBudget(state.settings, '2026-10-13');
  expect(budget.vocabulary).toBe(30);
  ensureUnifiedPlans(state, undefined, now);
  const firstDayVocab = state.plans.filter(plan => plan.dateKey === '2026-10-13' && plan.skill === 'vocabulary');
  expect(firstDayVocab.reduce((sum, plan) => sum + plan.estimatedMinutes, 0)).toBe(30);
});

test('completeReview requires an exact matching planId when details.planId is supplied', () => {
  const state = setup();
  const plan = makePlan({
    id: 'review-1',
    kind: 'review',
    skill: 'writing',
    status: 'in_progress',
    startedAt: now.toISOString(),
    target: { type: 'error-review', errorIds: ['e1'] },
  });
  state.plans = [plan];
  state.activePlanId = 'review-1';
  state.errors = [{ id: 'e1', code: 'TA', text: 'Clarify trend', sourceSessionId: null, sourceAssessmentId: null, reviewCount: 0, nextReviewAt: null, resolved: true, lastReviewedAt: now.toISOString() }];
  expect(completeReview(state, { planId: 'other-review' })).toBeNull();
  expect(state.plans[0].status).toBe('in_progress');
  expect(state.activePlanId).toBe('review-1');

  expect(completeReview(state, { planId: 'review-1' })?.status).toBe('completed');
  expect(state.activePlanId).toBeNull();
});

test('reviewError resets reviewCount and sets a 1-day interval when active recall does not match', () => {
  const state = setup();
  state.errors = [{
    id: 'e1',
    code: 'LR-COL',
    text: 'do a mistake → make a mistake',
    sourceSessionId: null,
    sourceAssessmentId: null,
    lastReviewedAt: null,
    resolved: false,
    reviewCount: 3,
    nextReviewAt: '2026-10-13T00:00:00.000Z',
  }];
  const reviewedAt = '2026-10-13T12:00:00.000Z';
  const failed = reviewError(state, 'e1', reviewedAt, { matched: false });
  expect(failed?.reviewCount).toBe(0);
  expect(failed?.lastReviewedAt).toBe(reviewedAt);
  expect(Date.parse(failed?.nextReviewAt || '')).toBe(Date.parse('2026-10-14T12:00:00.000Z'));

  const passed = reviewError(state, 'e1', reviewedAt, { matched: true });
  expect(passed?.reviewCount).toBe(1);
  expect(Date.parse(passed?.nextReviewAt || '')).toBe(Date.parse('2026-10-14T12:00:00.000Z'));

  const secondPass = reviewError(state, 'e1', reviewedAt);
  expect(secondPass?.reviewCount).toBe(2);
  expect(Date.parse(secondPass?.nextReviewAt || '')).toBe(Date.parse('2026-10-16T12:00:00.000Z'));
});

test('restoring a skipped task reclaims backfilled automatic slots without displacing manual or started tasks', () => {
  const state = setup();
  enroll(state);
  ensureUnifiedPlans(state, undefined, now);
  const vocab = state.plans.find(plan => plan.dateKey === '2026-10-13' && plan.kind === 'vocabulary')!;
  expect(vocab.estimatedMinutes).toBe(10);

  mutateStudyPlan(state, vocab.id, { type: 'skip' }, now);
  ensureUnifiedPlans(state, undefined, now);
  const backfill = state.plans.find(plan => plan.dateKey === '2026-10-13' && plan.status === 'pending')!;
  expect(backfill.origin).toBe('automatic');
  expect(backfill.estimatedMinutes).toBe(30);

  // Undo / restore should reclaim the backfilled automatic slot rather than failing the daily budget check.
  mutateStudyPlan(state, vocab.id, { type: 'restore' }, now);
  expect(vocab.status).toBe('pending');
  expect(state.plans.some(plan => plan.id === backfill.id)).toBe(false);
  expect(state.plans.filter(plan => plan.dateKey === '2026-10-13' && plan.status !== 'skipped').reduce((sum, plan) => sum + plan.estimatedMinutes, 0)).toBeLessThanOrEqual(30);

  // Started tasks must not be displaced; restore throws unless allowOverBudget is true.
  const startedState = setup();
  enroll(startedState);
  ensureUnifiedPlans(startedState, undefined, now);
  const startedVocab = startedState.plans.find(plan => plan.dateKey === '2026-10-13' && plan.kind === 'vocabulary')!;
  mutateStudyPlan(startedState, startedVocab.id, { type: 'skip' }, now);
  ensureUnifiedPlans(startedState, undefined, now);
  const startedBackfill = startedState.plans.find(plan => plan.dateKey === '2026-10-13' && plan.status === 'pending')!;
  startPlan(startedState, startedBackfill.id, now.toISOString());

  expect(() => mutateStudyPlan(startedState, startedVocab.id, { type: 'restore' }, now)).toThrow(/exceeds the daily budget by 10 minutes/i);
  expect(startedVocab.status).toBe('skipped');
  expect(startedState.plans.find(plan => plan.id === startedBackfill.id)?.status).toBe('in_progress');

  mutateStudyPlan(startedState, startedVocab.id, { type: 'restore', allowOverBudget: true }, now);
  expect(startedVocab.status).toBe('pending');
  expect(startedState.plans.find(plan => plan.id === startedBackfill.id)?.status).toBe('in_progress');

  // Manual tasks must not be displaced either; restore throws unless allowOverBudget is true.
  const manualState = setup();
  manualState.settings.planning.vocabularyMinutes = 0;
  const skippedManual = mutateStudyPlan(manualState, null, { type: 'add', skill: 'reading', estimatedMinutes: 10, dateKey: '2026-10-13' }, now);
  mutateStudyPlan(manualState, skippedManual.id, { type: 'skip' }, now);
  const keepingManual = mutateStudyPlan(manualState, null, { type: 'add', skill: 'listening', estimatedMinutes: 30, dateKey: '2026-10-13' }, now);

  expect(() => mutateStudyPlan(manualState, skippedManual.id, { type: 'restore' }, now)).toThrow(/exceeds the daily budget by 10 minutes/i);
  expect(skippedManual.status).toBe('skipped');
  expect(manualState.plans.some(plan => plan.id === keepingManual.id)).toBe(true);

  mutateStudyPlan(manualState, skippedManual.id, { type: 'restore', allowOverBudget: true }, now);
  expect(skippedManual.status).toBe('pending');
  expect(manualState.plans.some(plan => plan.id === keepingManual.id)).toBe(true);
});
