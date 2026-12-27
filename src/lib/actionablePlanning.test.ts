import { expect, test } from 'vitest';
import { createAttempt, emptyState, migrateState, persistShape } from '../domain';
import type { StudyPlan } from '../domain/plans';
import { addVocabularyItem, recordVocabularyReview } from '../domain/vocabulary';
import { ensureUnifiedPlans, mutateStudyPlan, previewBacklogChange, skillTask, speakingPlanTemplates, studyBudget } from './planTemplates';
import { VOCABULARY_CATALOG, type CatalogUnit } from '../domain/vocabulary/catalog';

function vocabTarget(plan: StudyPlan) {
  if (plan.target.type !== 'vocabulary') throw new Error(`Expected vocabulary target, got ${plan.target.type}`);
  return plan.target;
}
function questionTarget(plan: StudyPlan) {
  if (plan.target.type !== 'question') throw new Error(`Expected question target, got ${plan.target.type}`);
  return plan.target;
}
function makeUnit(patch: Partial<CatalogUnit> & { id: string; bookId: string; kind: string; order: number; entryIds: string[] }): CatalogUnit {
  return { parentId: null, title: patch.id, contentStatus: 'complete', ...patch };
}
function makePlan(patch: Partial<StudyPlan> & { id: string }): StudyPlan {
  return {
    dateKey: '2026-10-14',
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
    target: { type: 'question', skill: 'writing', questionId: 'q1', mode: 'timed' },
    completion: { type: 'attempt', description: 'Save.' },
    ...patch,
  };
}
const now = new Date('2026-10-14T12:00:00');
const setup = () => { const state=emptyState(); state.settings.days=[1,2,3,4,5,6,7]; state.settings.dailyMinutes=90; return state; };
test('new 90-minute schedules split into several skills with bounded task sizes and no duplicates',()=>{
  const state=setup(); const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
  expect(studyBudget(state.settings).vocabulary).toBe(18);
  expect(tasks.length).toBeGreaterThan(2); expect(new Set(tasks.map(p=>p.skill)).size).toBeGreaterThan(2);
  expect(tasks.reduce((n,p)=>n+p.estimatedMinutes,0)).toBeLessThanOrEqual(90);
  expect(tasks.every(p=>p.estimatedMinutes<=30)).toBe(true);
  const before=structuredClone(state.plans);ensureUnifiedPlans(state,undefined,now);expect(state.plans).toEqual(before);
});
test('weekday overrides and weights control generation and disabled days remain empty',()=>{
  const state=setup(); state.settings.planning={...state.settings.planning, vocabularyMode:'fixed',vocabularyMinutes:0, weights:{writing:4,speaking:0,reading:1,listening:0},week:{3:{minutes:60,focus:'writing'},4:{minutes:0}}};
  const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
  expect(tasks.reduce((n,p)=>n+p.estimatedMinutes,0)).toBe(60);expect(tasks.every(p=>p.skill==='writing')).toBe(true);
  expect(state.plans.filter(p=>p.dateKey==='2026-10-15')).toHaveLength(0);
});
test('old settings migrate with an explicit ten-minute vocabulary budget',()=>{
  const old=migrateState({settings:{dailyMinutes:90,days:[3]}});
  expect(old.settings.planning).toMatchObject({vocabularyMode:'fixed',vocabularyMinutes:10});expect(studyBudget(old.settings).vocabulary).toBe(10);
});

test('fresh account profiles use the twenty-percent vocabulary default',()=>{
  for (const raw of [{}, {settings:{}}]) {
    expect(migrateState(raw).settings.planning).toMatchObject({vocabularyMode:'ratio',vocabularyPercent:20});
  }
});

test('full-task preference allocates complete writing blocks before the short remainder',()=>{
  const state=setup();state.settings.focus='task2';
  state.settings.planning={...state.settings.planning,vocabularyMode:'fixed',vocabularyMinutes:0,preferFullTasks:true,week:{3:{focus:'writing'}}};
  const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
  expect(tasks.map(p=>p.estimatedMinutes).sort((a,b)=>b-a)).toEqual([40,40,10]);
  expect(tasks.filter(p=>p.deskMode==='timed')).toHaveLength(2);
});
test('longer writing sessions keep other skills evenly split and respect the writing focus',()=>{
  for(const skill of ['speaking','reading','listening']) {
    const state=setup();state.settings.skills=[skill];
    state.settings.planning={...state.settings.planning,vocabularyMinutes:0,vocabularyMode:'fixed',preferFullTasks:true};
    const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
    expect(tasks.map(p=>p.estimatedMinutes)).toEqual([30,30,30]);
    state.settings.dailyMinutes=65;
    expect(ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14').map(p=>p.estimatedMinutes)).toEqual([22,22,21]);
  }
  const state=setup();state.settings.skills=['writing'];state.settings.focus='task1';state.settings.dailyMinutes=50;
  Object.assign(state.settings.planning,{vocabularyMinutes:0,vocabularyMode:'fixed',preferFullTasks:true,blockMinutes:20});
  const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
  expect(tasks.map(p=>p.estimatedMinutes)).toEqual([20,20,10]);
  expect(tasks.filter(p=>p.deskMode==='timed')).toHaveLength(2);
});

test('complete writing responses retain spare minutes instead of adding a trivial drill',()=>{
  const state=setup();state.settings.dailyMinutes=45;state.settings.skills=['writing'];state.settings.focus='task2';
  Object.assign(state.settings.planning,{vocabularyMode:'fixed',vocabularyMinutes:0,preferFullTasks:true});
  const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
  expect(tasks).toHaveLength(1);expect(tasks[0]).toMatchObject({deskMode:'timed',estimatedMinutes:45});
});

test('weakness recommendations respect explicit part choices and complete-writing preference',()=>{
  const state=setup();
  const answer=createAttempt(state,{questionId:'q1',type:'2',essay:'A saved answer.',practiceMode:'timed'},{id:()=>'weak-answer',now:()=> '2026-10-14T08:00:00'});
  state.assessments=[{id:'weak',filename:'weak.md',sessionId:answer.id,questionId:'q1',skill:'writing',date:'2026-10-14T09:00:00',practiceMode:'timed',targetErrorIds:[],overall:'6',contentHash:'weak',missingEssay:false,criteria:[{name:'Task Response',score:'5',evidence:''},{name:'Coherence and Cohesion',score:'7',evidence:''}]}];
  state.settings.focus='task1';
  expect(skillTask(state,'writing',20)).toMatchObject({kind:'1',deskMode:'timed'});
  state.settings.focus='task2';
  expect(skillTask(state,'writing',40)).toMatchObject({kind:'2',deskMode:'outline'});
  state.settings.planning.preferFullTasks=true;
  expect(skillTask(state,'writing',40)).toMatchObject({kind:'2',deskMode:'timed'});
  state.assessments=[{id:'weak-speaking',filename:'weak-speaking.md',sessionId:null,questionId:'sp1',skill:'speaking',date:'2026-10-14T09:00:00',practiceMode:'full',targetErrorIds:[],overall:'6',contentHash:'weak-speaking',missingEssay:false,criteria:[{name:'Fluency and Coherence',score:'5',evidence:''},{name:'Lexical Resource',score:'7',evidence:''}]}];
  state.settings.speakingFocus='part2';
  expect(skillTask(state,'speaking',10)).toMatchObject({kind:'speaking-p2'});
});

test('one focused skill session still allocates the entire new-word goal across exact batches',()=>{
  const state=setup(),unit=makeUnit({id:'focus-batch-group',bookId:'focus-batch-book',kind:'group',order:1,entryIds:Array.from({length:40},(_,i)=>`focus-word-${i}`)});
  state.wordbookEnrollments=[{bookId:unit.bookId,id:'enrolled',updatedAt:''}];state.settings.vocabulary.learningBatchSize=10;
  Object.assign(state.settings.planning,{vocabularyMode:'fixed',vocabularyMinutes:30,newWordsPerDay:25,multipleTasks:false});
  VOCABULARY_CATALOG.units.push(unit);
  try {
    const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
    const vocabulary=tasks.filter(p=>p.target?.type==='vocabulary'&&p.target.mode==='learning-batch');
    expect(vocabulary.map(p=>p.quantity)).toEqual([10,10,5]);
    expect(vocabulary.flatMap(p=>vocabTarget(p).entryIds)).toEqual(unit.entryIds!.slice(0,25));
    expect(vocabulary.map(p=>vocabTarget(p).allocation)).toEqual([
      {batchSize:10,sourceRemaining:40,dailyRemaining:25,minutesRemaining:30},
      {batchSize:10,sourceRemaining:30,dailyRemaining:15,minutesRemaining:20},
      {batchSize:10,sourceRemaining:20,dailyRemaining:5,minutesRemaining:10},
    ]);
    expect(tasks.filter(p=>p.skill!=='vocabulary')).toHaveLength(1);
    expect(tasks.reduce((sum,p)=>sum+p.estimatedMinutes,0)).toBe(90);
    const before=structuredClone(state.plans);ensureUnifiedPlans(state,undefined,now);expect(state.plans).toEqual(before);
  } finally { VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1); }
});

test.each([{source:9,goal:10,time:15},{source:30,goal:9,time:15},{source:30,goal:20,time:9}])('short learning batches record the actual source, goal and time constraints: %j',({source,goal,time})=>{
  const state=setup(),unit=makeUnit({id:'short-group',bookId:'short-book',kind:'group',order:1,entryIds:Array.from({length:source},(_,i)=>`short-word-${i}`)});
  state.wordbookEnrollments=[{bookId:unit.bookId,id:'enrolled',updatedAt:''}];Object.assign(state.settings.planning,{vocabularyMode:'fixed',vocabularyMinutes:time,newWordsPerDay:goal});
  VOCABULARY_CATALOG.units.push(unit);
  try {
    const task=ensureUnifiedPlans(state,undefined,now).find(p=>p.dateKey==='2026-10-14'&&p.target?.type==='vocabulary'&&p.target.mode==='learning-batch')!;
    expect(task.quantity).toBe(9);expect(vocabTarget(task).allocation).toEqual({batchSize:10,sourceRemaining:source,dailyRemaining:goal,minutesRemaining:time});
  } finally {VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);}
});
test('add, resize and duplicate require explicit over-budget confirmation and clear completion bindings',()=>{
  const state=setup(); state.settings.dailyMinutes=30;
  const added=mutateStudyPlan(state,null,{type:'add',dateKey:'2026-10-14',skill:'writing',practice:'outline',estimatedMinutes:20},now);
  expect(added).toMatchObject({origin:'manual',status:'pending',estimatedMinutes:20,target:{mode:'outline'}});
  expect(()=>mutateStudyPlan(state,added.id,{type:'duplicate',dateKey:added.dateKey},now)).toThrow(/budget/i);
  const copy=mutateStudyPlan(state,added.id,{type:'duplicate',dateKey:added.dateKey,allowOverBudget:true},now);
  expect(copy.id).not.toBe(added.id); expect(copy.linkedSessionId).toBeNull();
  expect(()=>mutateStudyPlan(state,added.id,{type:'resize',estimatedMinutes:25},now)).toThrow(/budget/i);
  mutateStudyPlan(state,added.id,{type:'resize',estimatedMinutes:25,allowOverBudget:true},now);
  expect(added.estimatedMinutes).toBe(25);
});
test('manual replacement validates full task duration and preserves explicit question choice',()=>{
  const state=setup(); state.questions=[{id:'q2',type:'2',title:'Specific question'}];
  const p=mutateStudyPlan(state,null,{type:'add',dateKey:'2026-10-14',skill:'writing',practice:'outline',estimatedMinutes:15,questionId:'q2'},now);
  expect(p.target).toMatchObject({questionId:'q2',mode:'outline'});
  expect(()=>mutateStudyPlan(state,p.id,{type:'replace',skill:'writing',practice:'task2-timed',estimatedMinutes:15},now)).toThrow(/40/);
  expect(questionTarget(p).questionId).toBe('q2');
});

test('resize applies the same minimum duration as an explicitly selected practice',()=>{
  const state=setup();
  const task=mutateStudyPlan(state,null,{type:'add',dateKey:'2026-10-14',skill:'writing',practice:'body',estimatedMinutes:10},now);
  expect(()=>mutateStudyPlan(state,task.id,{type:'resize',estimatedMinutes:1},now)).toThrow(/10 minutes/);
  expect(task.estimatedMinutes).toBe(10);
  state.settings.focus='task2';
  const timed=mutateStudyPlan(state,null,{type:'add',dateKey:'2026-10-14',skill:'writing',practice:'recommended',estimatedMinutes:40},now);
  expect(()=>mutateStudyPlan(state,timed.id,{type:'resize',estimatedMinutes:5},now)).toThrow(/40 minutes/);
});

test('a focus day keeps due reviews in its selected module even when multiple tasks are disabled',()=>{
 const state=setup();state.settings.planning={...state.settings.planning,multipleTasks:false,week:{3:{minutes:90,focus:'listening'}}};
 state.sessions=[{id:'source',date:'2026-10-14',planDate:'2026-10-14',questionId:'q1',name:'Question q1',type:'1',words:100,essay:'',focus:'',next:'',attemptKind:'original',parentSessionId:null,assessmentId:null,skill:'writing',part:'',notes:'',practiceMode:'full',targetErrorIds:[]}];state.errors=[{id:'e',code:'REVIEW',sourceSessionId:'source',sourceAssessmentId:null,reviewCount:0,lastReviewedAt:null,nextReviewAt:null,text:'Review writing',resolved:false}];
 const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14');
 expect(tasks.every(p=>p.skill==='listening')).toBe(true);
});
test('large vocabulary allocations split into distinct bounded batches',()=>{
 const state=setup(),unit=makeUnit({id:'large-allocation-group',bookId:'large-allocation-book',kind:'group',order:1,entryIds:Array.from({length:65},(_,i)=>`large-allocation-${i}`)});state.wordbookEnrollments=[{bookId:unit.bookId,id:'enrolled',updatedAt:''}];
 state.settings.planning={...state.settings.planning,vocabularyMode:'fixed',vocabularyMinutes:65,blockMinutes:25,newWordsPerDay:65};
 VOCABULARY_CATALOG.units.push(unit);
 try{
 const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14'&&p.skill==='vocabulary');
 expect(tasks.length).toBeGreaterThan(1);expect(tasks.every(p=>p.estimatedMinutes<=25)).toBe(true);
 expect(new Set(tasks.map(p=>vocabTarget(p).batchIndex)).size).toBe(tasks.length);
 expect(tasks.flatMap(p=>vocabTarget(p).entryIds)).toEqual(unit.entryIds);
 }finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);}
});

test('split due-recall tasks cover each word once and remain stable on refresh',()=>{
 const state=setup();state.settings.vocabulary.mode='definition';
 state.settings.planning={...state.settings.planning,vocabularyMode:'fixed',vocabularyMinutes:65,blockMinutes:25};
 for(let index=0;index<65;index++) {
   const word=addVocabularyItem(state,{term:`recallword${index}`,meaning:'A recalled word.'}).item!;
   recordVocabularyReview(state,{entryId:word.id,senseId:word.senses[0].id,mode:'definition',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
 }
 const tasks=ensureUnifiedPlans(state,undefined,now).filter(p=>p.dateKey==='2026-10-14'&&p.skill==='vocabulary');
 expect(tasks.reduce((sum,plan)=>sum+(vocabTarget(plan).batchSize ?? 0),0)).toBe(65);
 expect(tasks.every(plan=>{const target=vocabTarget(plan);return target.binding==='dynamic'&&target.cards.length===0&&target.assessmentMode==='definition'&&plan.estimatedMinutes===target.batchSize;})).toBe(true);
 const before=structuredClone(state.plans);ensureUnifiedPlans(state,undefined,now);expect(state.plans).toEqual(before);
});
test('rescheduling and restores honor overridden rest-day capacity',()=>{
 const state=setup();state.settings.planning={...state.settings.planning,week:{4:{minutes:0}}};
 const task=mutateStudyPlan(state,null,{type:'add',dateKey:'2026-10-14',skill:'speaking',practice:'speaking-p1',estimatedMinutes:10},now);
 expect(()=>mutateStudyPlan(state,task.id,{type:'reschedule',dateKey:'2026-10-15'},now)).toThrow(/budget/i);
 mutateStudyPlan(state,task.id,{type:'reschedule',dateKey:'2026-10-15',allowOverBudget:true},now);
 mutateStudyPlan(state,task.id,{type:'skip'},now);
 expect(()=>mutateStudyPlan(state,task.id,{type:'restore'},now)).toThrow(/budget/i);
 expect(task.status).toBe('skipped');
});

test('part3 speakingFocus is preserved, scheduled, and persistShape strips studyActivityDates', () => {
  const state = migrateState({
    settings: { dailyMinutes: 60, days: [1, 2, 3, 4, 5, 6, 7], skills: ['speaking'], speakingFocus: 'part3' },
    studyActivityDates: ['2026-10-14T08:00:00Z'],
  });
  expect(state.settings.speakingFocus).toBe('part3');
  expect(speakingPlanTemplates.part3).toBeDefined();
  expect(skillTask(state, 'speaking', 20)).toMatchObject({ kind: 'speaking-p3' });
  const payload = persistShape(state);
  expect((payload as Record<string, unknown>).studyActivityDates).toBeUndefined();
});

test('previewBacklogChange tracks allowOverBudgetDates per destination date without overriding unconfirmed dates', () => {
  const state = setup();
  state.settings.dailyMinutes = 30;
  state.settings.planning = { ...state.settings.planning, vocabularyMode: 'fixed', vocabularyMinutes: 0 };
  state.plans = [
    makePlan({ id: 't1', kind: 'writing', skill: 'writing', status: 'pending', origin: 'manual', dateKey: '2026-10-10', estimatedMinutes: 40, target: { type: 'question', skill: 'writing', questionId: 'q1', mode: 'timed' }, completion: { type: 'attempt', description: 'Save.' } }),
    makePlan({ id: 't2', kind: 'speaking', skill: 'speaking', status: 'pending', origin: 'manual', dateKey: '2026-10-11', estimatedMinutes: 40, target: { type: 'question', skill: 'speaking', questionId: 's1', mode: 'speaking', part: '2' }, completion: { type: 'attempt', description: 'Save.' } }),
    makePlan({ id: 'hold-1', kind: 'writing', skill: 'writing', status: 'pending', onHold: true, origin: 'manual', dateKey: '2026-10-15', estimatedMinutes: 40, target: { type: 'question', skill: 'writing', questionId: 'q2', mode: 'timed' }, completion: { type: 'attempt', description: 'Save.' } }),
    makePlan({ id: 'hold-2', kind: 'speaking', skill: 'speaking', status: 'pending', onHold: true, origin: 'manual', dateKey: '2026-10-16', estimatedMinutes: 40, target: { type: 'question', skill: 'speaking', questionId: 's2', mode: 'speaking', part: '2' }, completion: { type: 'attempt', description: 'Save.' } }),
  ];
  const preview = previewBacklogChange(state, {
    type: 'resume',
    ids: ['hold-1', 'hold-2'],
    allowOverBudgetDates: ['2026-10-15'],
  }, now);
  expect(Boolean(preview.plans.find((p: { id: string }) => p.id === 'hold-1')?.onHold)).toBe(false);
  expect(Boolean(preview.plans.find((p: { id: string }) => p.id === 'hold-2')?.onHold)).toBe(true);
  expect((preview.overBudget ?? []).map((row: { dateKey: string }) => row.dateKey)).toContain('2026-10-16');
});
