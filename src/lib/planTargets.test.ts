import { expect, test, vi } from 'vitest';
import { bindStudyPlanTargets, studyPlanTitle, studyTargetSummary, type BindablePlan } from './planTargets';
import { manualStudyTask, mutateStudyPlan } from './planTemplates';
import { emptyState, type StudyState } from '../domain/state';
import { addVocabularyItem } from '../domain/vocabulary';
import { VOCABULARY_CATALOG } from '../domain/vocabulary/catalog';

type PlanTargetSources = Parameters<typeof bindStudyPlanTargets>[1];
type StudyPlanTitleInput = Parameters<typeof studyPlanTitle>[0];
const asSources = (sources: Record<string, unknown>) => sources as unknown as PlanTargetSources;

test('Writing plan labels identify the skill and retain IELTS task numbers without changing custom titles', () => {
  const target = { type: 'question', skill: 'writing', questionId: 'q', mode: 'outline' } as const;
  expect(studyPlanTitle({ title: 'Task 2 - Position and support', target })).toBe('Writing · Task 2 · Position and support');
  expect(studyPlanTitle({ title: 'Task 1 - Chart overview', target })).toBe('Writing · Task 1 · Chart overview');
  expect(studyPlanTitle({ title: 'Task 2 · Timed', target })).toBe('Writing · Task 2 · Timed');
  expect(studyPlanTitle({ title: 'Task 2 - My essay notes', target })).toBe('Task 2 - My essay notes');
  expect(studyPlanTitle({ title: 'My personal writing plan', target })).toBe('My personal writing plan');
});

test('binds whole source sections before starting and preserves protected work',async()=>{
  const state={plans:[
    {id:'write',status:'pending',kind:'1',rotationIndex:0,target:{type:'question',skill:'writing',questionId:null}},
    {id:'read',status:'pending',estimatedMinutes:6,rotationIndex:0,target:{type:'section',skill:'reading',sectionId:null}},
    {id:'running',status:'in_progress',target:{type:'section',skill:'reading',sectionId:'fixed'}},
  ],examAttempts:[]};
  const protectedPlan=structuredClone(state.plans[2]);
  const sources={bank:vi.fn().mockResolvedValue([{id:'q',type:'1',name:'A real chart'}]),catalog:vi.fn().mockResolvedValue({papers:[{id:'paper',title:'Test 1'}],sections:[{id:'section',paperId:'paper',skill:'reading',status:'ready',part:2}]}),section:vi.fn().mockResolvedValue({questions:Array.from({length:10},(_,index)=>({id:`q${index}`,sectionId:'section',number:index+1}))}),vocabulary:vi.fn()};
  await bindStudyPlanTargets(state,asSources(sources));
  expect(state.plans[0]).toMatchObject({questionId:'q',target:{questionId:'q'}});
  expect(state.plans[1]).toMatchObject({quantity:10,target:{sectionId:'section',questionIds:Array.from({length:10},(_,index)=>`q${index}`)}});
  expect(state.plans[2]).toEqual(protectedPlan);
  expect(studyTargetSummary(state.plans[1])).toBe('Test 1 / Passage 2 · 10 questions');
  await bindStudyPlanTargets(state,asSources(sources));expect(sources.section).toHaveBeenCalledTimes(1);
});

test('a fourteen-minute Manatees passage retains questions 1–13 and upgrades untouched legacy subsets', async () => {
  const questions = Array.from({length:13}, (_,index) => ({id:`question:${index < 6 ? 10871 + index : 10864 + index - 6}`,sectionId:'source:1238',number:index+1,type:index < 6 ? 'gap' : 'true-false',points:1}));
  const createPlan = (id: string, extra = {}) => ({id,status:'pending',title:'Reading · Timed passage',estimatedMinutes:14,target:{type:'section',skill:'reading',sectionId:'source:1238',questionIds:questions.slice(0,7).map(row=>row.id)},...extra});
  const state = {plans:[createPlan('legacy'),createPlan('started',{startedAt:'2026-11-12T10:00:00Z'}),createPlan('linked'),createPlan('completed',{status:'completed'})],examAttempts:[{id:'saved',planId:'linked',status:'paused'}]};
  const frozen = structuredClone(state.plans.slice(1));
  const sources = {catalog:vi.fn().mockResolvedValue({papers:[{id:'cambridge:20:2',title:'Cambridge IELTS 20 · Test 2'}],sections:[{id:'source:1238',paperId:'cambridge:20:2',skill:'reading',part:1,status:'ready',questionCount:13}]}),section:vi.fn().mockResolvedValue({questions})};
  await bindStudyPlanTargets(state,asSources(sources));
  expect(state.plans[0]).toMatchObject({title:'Reading · Timed passage',estimatedMinutes:14,quantity:13,target:{questionScope:'full-section',questionIds:questions.map(row=>row.id)}});
  expect(state.plans.slice(1)).toEqual(frozen);
  await bindStudyPlanTargets(state,asSources(sources));
  expect(sources.section).toHaveBeenCalledTimes(1);
});

test('whole listening parts count pooled answer slots without truncating a multiple-choice group', async () => {
  const state = {plans:[{id:'listen',status:'pending',estimatedMinutes:1,target:{type:'section',skill:'listening',sectionId:null}}]};
  const sources = {catalog:async()=>({papers:[],sections:[{id:'part',skill:'listening',status:'ready',part:3,questionCount:4}]}),section:async()=>({questions:[{id:'q21',sectionId:'part',number:21,type:'multiple',points:2},{id:'q23',sectionId:'part',number:23,type:'single',points:1},{id:'q24',sectionId:'part',number:24,type:'single',points:1}]})};
  await bindStudyPlanTargets(state,asSources(sources));
  expect(state.plans[0]).toMatchObject({quantity:4,target:{questionIds:['q21','q23','q24']}});
  expect(studyTargetSummary(state.plans[0])).toContain('4 questions');
});

test('an incomplete fetched section cannot become a bound full-passage task', async () => {
  const state = {plans:[{id:'read',status:'pending',estimatedMinutes:14,target:{type:'section',skill:'reading',sectionId:null}}]};
  const sources = {catalog:async()=>({sections:[{id:'passage',skill:'reading',status:'ready',questionCount:13}]}),section:async()=>({questions:Array.from({length:7},(_,index)=>({id:`q${index}`,sectionId:'passage',number:index+1}))})};
  await expect(bindStudyPlanTargets(state,asSources(sources))).rejects.toThrow(/incomplete/i);
  expect(state.plans[0].target.sectionId).toBeNull();
});

test('unavailable sources fail visibly instead of saving an unbound future task',async()=>{
  const state={plans:[{status:'pending',target:{type:'section',skill:'listening',sectionId:null}}]};
  await expect(bindStudyPlanTargets(state,asSources({catalog:async()=>({sections:[]})}))).rejects.toThrow('question bank is unavailable');
});

test('manual mock replacements bind their first stage before saving',async()=>{
  const state={plans:[
    {kind:'writing-mock',status:'pending',target:{type:'question',skill:'writing',questionId:null}},
    {kind:'speaking-mock',status:'pending',target:{type:'question',skill:'speaking',questionId:null}},
  ]};
  await bindStudyPlanTargets(state,asSources({bank:async(skill:string)=>skill==='writing'?[{id:'task-one',type:'1'}]:[{id:'part-one',part:'1',title:'Home'},{id:'part-two',part:'2',title:'Friend'}]}));
  expect(state.plans[0].target.questionId).toBe('task-one');
  expect(state.plans[1].target).toMatchObject({questionId:'part-one',part:'1'});
});

test('a mock cannot bind its first group before both topics are available', async () => {
  const state = { plans: [{ kind: 'speaking-mock', status: 'pending', target: { type: 'question', skill: 'speaking', questionId: null } }] };
  await expect(bindStudyPlanTargets(state, asSources({ bank: async () => [{ id: 'short', part: '1', title: 'Home' }] }))).rejects.toThrow('Both speaking mock topics');
});

test('first speaking topic binding freezes every prompt and all mock stages', async () => {
  const state: { plans: BindablePlan[] } = { plans: [{ id: 'ordinary', kind: 'speaking-p1', status: 'pending', target: { type: 'question', skill: 'speaking', questionId: null, part: '1' } }, { id: 'mock', kind: 'speaking-mock', status: 'pending', target: { type: 'question', skill: 'speaking', questionId: null } }] };
  const sources = { bank: async () => [{ id: 'short', title: 'Home', part: '1', questions: ['Where?', 'Why?'] }, { id: 'long', title: 'Friend', part: '2', cueCard: 'Describe a friend', part3: ['How?', 'When?'] }] };
  await bindStudyPlanTargets(state, asSources(sources));
  expect(state.plans[0].target!.prompts).toHaveLength(2);
  expect(studyTargetSummary(state.plans[0])).toContain('2 responses');
  expect(state.plans[1].speakingGroups!.p3!.prompts).toHaveLength(2);
  const frozen = structuredClone(state.plans);
  await bindStudyPlanTargets(state, asSources({ bank: async () => [] }));
  expect(state.plans).toEqual(frozen);
});

test('replacing a bound speaking mock removes all frozen scope and progress before binding ordinary Part 2', async () => {
  const state = emptyState();
  state.settings.speakingFocus = 'part2';
  state.speakingTopics = [{ id: 'short', title: 'Home', part: '1', questions: ['Where?', 'Why?'] }, { id: 'long', title: 'Friend', part: '2', cueCard: 'Describe a friend', part3: ['How?', 'When?'] }];
  const plan: BindablePlan & { dateKey?: string; completedPromptKeys?: string[]; stage?: string } = { id: 'replace-mock', dateKey:'2026-10-14', kind: 'speaking-mock', status: 'pending', estimatedMinutes: 15, target: { type: 'question', skill: 'speaking', questionId: null } };
  state.plans = [plan as unknown as StudyState['plans'][number]];
  const sources = { bank: async () => state.speakingTopics };
  await bindStudyPlanTargets(state, asSources(sources));
  expect(plan.speakingGroups!.p1!.prompts).toHaveLength(2);
  plan.completedPromptKeys = ['old-key']; plan.targetPrompt = plan.target!.prompts![0]; plan.stage = 'p1'; plan.linkedSessionId = 'old-attempt';
  mutateStudyPlan(state, plan.id!, { type: 'replace', skill: 'speaking' });
  expect(plan.speakingGroups).toBeUndefined(); expect(plan.completedPromptKeys).toBeUndefined(); expect(plan.targetPrompt).toBeUndefined(); expect(plan.stage).toBeUndefined(); expect(plan.linkedSessionId).toBeNull();
  await bindStudyPlanTargets(state, asSources(sources));
  expect(plan.kind).toBe('speaking-p2');
  expect(plan.target).toMatchObject({ questionId: 'long', part: '2', prompts: [{ part: '2', promptText: 'Describe a friend' }] });
});

test('review summary distinguishes a forecast limit from a bound prompt count',()=>{
 expect(studyTargetSummary({target:{type:'vocabulary',mode:'due-review',binding:'dynamic',cards:[],batchSize:1}})).toBe('Review · Up to 1 prompt');
 expect(studyTargetSummary({target:{type:'vocabulary',mode:'due-review',binding:'dynamic',cards:[],batchSize:2}})).toBe('Review · Up to 2 prompts');
 expect(studyTargetSummary({target:{type:'vocabulary',mode:'due-review',binding:'dynamic',cards:[]}})).toBe('Review · Prompts selected when you start');
 expect(studyTargetSummary({target:{type:'vocabulary',mode:'due-review',binding:'frozen',cards:[{entryId:'word',senseId:'meaning'}]}})).toBe('Review · 1 prompt');
});

test('learning titles use the bound count while prospective batches show a maximum',()=>{
 const target={type:'vocabulary',mode:'learning-batch',batchSize:10,batchIndex:1,cards:[]} as const;
 const plan={title:'Vocabulary - Learn 10 words',target};
 expect(studyPlanTitle({...plan,target:{...target,cards:Array.from({length:7},(_,i)=>({entryId:`word-${i}`,senseId:'meaning'}))}})).toBe('Vocabulary - Learn 7 words');
 expect(studyPlanTitle({...plan,target:{...target,entryIds:['one']}})).toBe('Vocabulary - Learn 1 word');
 expect(studyPlanTitle({...plan,quantity:4})).toBe('Vocabulary - Learn 4 words');
 expect(studyPlanTitle(plan)).toBe('Vocabulary - Learn up to 10 words');
 expect(studyTargetSummary(plan as unknown as BindablePlan)).toBe('Batch 2 · Up to 10 words');
 expect(studyPlanTitle({title:'My review',target:{...target,mode:'due-review'}} as unknown as StudyPlanTitleInput)).toBe('My review');
});

test('binding a short manual learning batch corrects its title without changing the chosen duration',async()=>{
 const state = emptyState();
 const entries=Array.from({length:7},(_,i)=>addVocabularyItem(state,{term:`partialword${i}`,meaning:`Meaning ${i}.`}).item!);
 const group={id:'partial-learning-group',bookId:'partial-learning-book',kind:'group',order:1,entryIds:entries.map(entry=>entry.id)} as unknown as (typeof VOCABULARY_CATALOG.units)[number];
 VOCABULARY_CATALOG.units.push(group);
 try {
  const plan={id:'partial',status:'pending',origin:'manual',title:'Vocabulary - Learn 10 words',estimatedMinutes:30,target:{type:'vocabulary',mode:'learning-batch',bookId:group.bookId,unitId:group.id,batchIndex:0,batchSize:10,assessmentMode:'definition',cards:[] as { entryId: string; senseId: string }[]}};
  state.plans=[plan as unknown as StudyState['plans'][number]];
  await bindStudyPlanTargets(state,asSources({vocabulary:async()=>{}}));
  expect(plan).toMatchObject({title:'Vocabulary - Learn 7 words',estimatedMinutes:30,quantity:7});
  expect(plan.target.cards).toHaveLength(7);
 } finally { VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(group),1); }
});

test('deferred practice gives a selection cue instead of blank labels and invented counts', () => {
  for (const skill of ['reading', 'listening']) {
    expect(studyTargetSummary({ target: { type: 'section', skill, sectionId: null } })).toContain('selected when you start');
    expect(studyTargetSummary({ target: { type: 'section', skill, sectionId: 'a', questionIds: ['q'] }, targetLabel: 'Test 1' })).toBe('Test 1 · 1 question');
  }
  for (const skill of ['writing', 'speaking']) {
    expect(studyTargetSummary({ target: { type: 'question', skill, questionId: null } })).toContain('selected when you start');
  }
});

test('manual directions follow the selected practice independently of the usual writing focus', () => {
  const state = emptyState();
  for (const focus of ['task1', 'task2'] as const) {
    state.settings.focus = focus;
    const instructions = (practice: string) => manualStudyTask(state, { skill: 'writing', practice, estimatedMinutes: 40 }).description;
    expect(instructions('overview')).toContain('overview');
    expect(instructions('compare')).toContain('comparing');
    expect(instructions('outline')).toContain('position');
    expect(instructions('body')).toContain('example');
    expect(instructions('task2-timed')).toContain('Complete the response');
  }
});

test('binding respects an existing attempt visible only in a planning summary', async () => {
  const state = {
    plans: [{ id: 'task', status: 'pending', target: { type: 'section', skill: 'reading', sectionId: 'part', questionIds: ['q1'] } }],
    examAttempts: [],
    planningEvidence: [{ id: 'examAttempts' as const, rows: [{ id: 'attempt', status: 'paused', planId: 'task' }] }],
  };
  const before = structuredClone(state);
  const catalog = vi.fn();
  await bindStudyPlanTargets(state, asSources({ catalog }));
  expect(catalog).not.toHaveBeenCalled();
  expect(state).toEqual(before);
});
