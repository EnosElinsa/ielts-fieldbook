import {expect,test} from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import {VOCABULARY_CATALOG, type CatalogMembership, type CatalogUnit} from '../domain/vocabulary/catalog';
import {emptyState} from '../domain';
import type { StudyPlan } from '../domain/plans';
import {addVocabularyItem,recordVocabularyReview} from '../domain/vocabulary';
import type { VocabularyEntry } from '../domain/vocabulary/types';
import { normalizeVocabularyPreferences } from '../domain/vocabulary/preferences';
import type { VocabularySessionRecord } from '../domain/vocabulary/session';
import {ensureUnifiedPlans,previewBacklogChange,applyBacklogPreview,mutateStudyPlan,nextLearningTarget} from './planTemplates';
import {bindStudyPlanTargets} from './planTargets';
import {vocabularyGroupProgress} from '../domain/vocabulary/progress';
import { cloneVocabularyCatalogData, ensureVocabularyTeachingRegistered } from '../../tests/helpers/vocabDataCache';
ensureVocabularyTeachingRegistered();
const now=new Date('2026-10-19T12:00:00');
// These legacy recovery cases opt into full carryover. The default 30% limit
// has its own coverage in unified-learning-planner.test.ts.
const setup=()=>{const s=emptyState();s.settings.days=[1,3];s.settings.dailyMinutes=30;s.settings.skills=['writing'];s.settings.planning={...s.settings.planning,vocabularyMode:'fixed',vocabularyMinutes:10,carryoverPercent:100};return s;};
const task=(id: string,minutes=20,patch: Partial<StudyPlan>={}): StudyPlan=>({id,dateKey:'2026-10-01',status:'pending',skill:'writing',kind:'1',title:id,description:'',estimatedMinutes:minutes,origin:'automatic',schemaVersion:2,generationKey:'',startedAt:null,completedAt:null,target:{type:'question',skill:'writing',questionId:id,mode:'overview'},completion:{type:'attempt',description:''},...patch});
const makeUnit=(patch: Partial<CatalogUnit> & {id: string; bookId: string; kind: string; order: number; entryIds: string[]}): CatalogUnit=>({parentId:null,title:patch.id,contentStatus:'complete',...patch});
const makeMember=(entryId: string, bookId: string, unitId: string, order: number): CatalogMembership=>({id:`${unitId}:${entryId}:${order}`,entryId,bookId,unitId,order,source:'test',verifiedSourceMembership:true});
const vocabTarget=(plan: StudyPlan)=>{if(plan.target.type!=='vocabulary')throw new Error(`Expected vocabulary target, got ${plan.target.type}`);return plan.target;};
const questionTarget=(plan: StudyPlan)=>{if(plan.target.type!=='question')throw new Error(`Expected question target, got ${plan.target.type}`);return plan.target;};
const bindSources=(vocabulary: (bookId: string, unitId: string) => Promise<unknown>)=>({
  bank: async () => [],
  catalog: async () => ({ schemaVersion: 1 as const, papers: [], sections: [], passages: [], questions: [], assets: [] }),
  section: async () => ({ schemaVersion: 1 as const, papers: [], sections: [], passages: [], questions: [], assets: [] }),
  vocabulary,
});
const makeSessionRecord=(patch: Partial<VocabularySessionRecord>): VocabularySessionRecord=>({id:'session',mode:'definition',status:'submitted',startedAt:'2026-10-19T00:00:00Z',submittedAt:'2026-10-19T00:01:00Z',preferences:normalizeVocabularyPreferences({}),filter:{},summary:{total:0,correct:0,incorrect:0,pending:0},results:[],entryIds:[],reviewIds:[],updatedAt:'2026-10-19T00:01:00Z',...patch});

test.each([9,12])('eligible learning members fit a %s minute budget and bind without phantom indexes',async minutes=>{
 const s=setup();s.settings.days=[1];s.settings.skills=[];s.settings.planning.vocabularyMinutes=minutes;s.wordbookEnrollments=[{id:'enrolled',bookId:'eligible-book',updatedAt:''}];
 const entries=Array.from({length:12},(_,index)=>addVocabularyItem(s,{id:`eligible-${index}`,term:`eligible${index}`,meaning:'A meaning.'}).item!);
 entries.slice(0,3).forEach(entry=>entry.tags.push('archived'));
 const unit=makeUnit({id:'eligible-group',bookId:'eligible-book',kind:'group',entryIds:[...entries.map(entry=>entry.id),entries[3].id],order:1});
 const members=unit.entryIds!.map((entryId,order)=>makeMember(entryId,unit.bookId,unit.id,order));
 VOCABULARY_CATALOG.units.push(unit);VOCABULARY_CATALOG.memberships.push(...members);
 try {
  ensureUnifiedPlans(s,undefined,now);
  const batches=s.plans.filter(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch');
  expect(batches).toHaveLength(1);expect(batches[0]).toMatchObject({estimatedMinutes:9,quantity:9,target:{batchIndex:0}});
  s.plans=batches;await bindStudyPlanTargets(s,bindSources(async()=>{}));
  expect(vocabTarget(batches[0]).cards.map(ref=>ref.entryId)).toEqual(entries.slice(3).map(entry=>entry.id));
  s.vocabularySessions=[makeSessionRecord({status:'submitted',mode:'definition',selection:{kind:'learning-batch',bookId:unit.bookId,unitId:unit.id,batchIndex:0,batchSize:10,cards:vocabTarget(batches[0]).cards},results:vocabTarget(batches[0]).cards.map(ref=>({cardId:`${ref.entryId}:${ref.senseId}:definition`,...ref,term:ref.entryId,expectedAnswer:'answer',response:'answer',result:'success',definition:'',example:''}))})];
  expect(vocabularyGroupProgress(s,unit)).toBe('Studied');expect(nextLearningTarget(s)).toBeNull();
 }finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);for(const member of members)VOCABULARY_CATALOG.memberships.splice(VOCABULARY_CATALOG.memberships.indexOf(member),1);}
});

test('metadata-only learning remains prospective until scoped resource loading supplies exact cards',async()=>{
 const s=setup();s.settings.days=[1];s.settings.planning.vocabularyMinutes=9;s.wordbookEnrollments=[{id:'enrolled',bookId:'external-book',updatedAt:''}];
 const unit=makeUnit({id:'external-group',bookId:'external-book',kind:'group',entryIds:Array.from({length:12},(_,i)=>`external-${i}`),archivedEntryIds:['external-0','external-1','external-2'],order:1});
 VOCABULARY_CATALOG.units.push(unit);const members: CatalogMembership[]=[];
 try {
  ensureUnifiedPlans(s,undefined,now);s.plans=s.plans.filter(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch');
  expect(s.plans).toHaveLength(1);expect(s.plans[0]).toMatchObject({estimatedMinutes:9,quantity:9,target:{cards:[],batchIndex:0}});
  await bindStudyPlanTargets(s,bindSources(async()=>{for(let i=0;i<12;i++){const entry=addVocabularyItem(s,{id:`external-${i}`,term:`external${i}`,meaning:'A meaning.'}).item!;if(i<3)entry.tags.push('archived');members.push(makeMember(entry.id,unit.bookId,unit.id,i));}VOCABULARY_CATALOG.memberships.push(...members);}));
  expect(vocabTarget(s.plans[0]).cards).toHaveLength(9);expect(vocabTarget(s.plans[0]).cards[0].entryId).toBe('external-3');
 }finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);for(const member of members)VOCABULARY_CATALOG.memberships.splice(VOCABULARY_CATALOG.memberships.indexOf(member),1);}
});

test('resizing cannot under-budget or truncate an exact frozen review',()=>{
 const s=setup(),target={type:'vocabulary' as const,mode:'due-review' as const,binding:'frozen' as const,assessmentMode:'definition',cards:[{entryId:'word',senseId:'one'},{entryId:'word',senseId:'two'}]};
 s.plans=[task('frozen-resize',2,{dateKey:'2026-10-19',skill:'vocabulary',kind:'vocabulary',target})];const before=structuredClone(s.plans);
 expect(()=>mutateStudyPlan(s,'frozen-resize',{type:'resize',estimatedMinutes:1},now)).toThrow(/prompt|frozen|exact/i);expect(s.plans).toEqual(before);
 mutateStudyPlan(s,'frozen-resize',{type:'resize',estimatedMinutes:3},now);expect(s.plans[0].target).toEqual(target);
});

test('resource loading reconciles provisional automatic batch counts without touching frozen targets',async()=>{
 const s=setup();s.settings.days=[1,3];s.settings.planning.vocabularyMinutes=12;s.wordbookEnrollments=[{id:'enrolled',bookId:'late-book',updatedAt:''}];
 const unit=makeUnit({id:'late-group',bookId:'late-book',kind:'group',entryIds:Array.from({length:12},(_,i)=>`late-${i}`),order:1});
 VOCABULARY_CATALOG.units.push(unit);const members: CatalogMembership[]=[];
 try {
  ensureUnifiedPlans(s,undefined,now);s.plans=s.plans.filter(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch');
  expect(s.plans.map(plan=>vocabTarget(plan).batchIndex)).toEqual([0,1]);
  const frozen=task('keep-exact',2,{dateKey:'2026-10-21',skill:'vocabulary',kind:'vocabulary',target:{type:'vocabulary',mode:'learning-batch',bookId:unit.bookId,unitId:unit.id,batchIndex:0,batchSize:10,assessmentMode:'definition',binding:'frozen',cards:[{entryId:'fixed',senseId:'one'},{entryId:'fixed',senseId:'two'}]}});s.plans.push(frozen);const before=structuredClone(frozen);
  await bindStudyPlanTargets(s,bindSources(async()=>{if(members.length)return;for(let i=0;i<12;i++){const entry=addVocabularyItem(s,{id:`late-${i}`,term:`lateword${i}`,meaning:'A meaning.'}).item!;if(i<3)entry.tags.push('archived');members.push(makeMember(entry.id,unit.bookId,unit.id,i));}VOCABULARY_CATALOG.memberships.push(...members);}));
  const loaded=s.plans.filter(plan=>plan.id!=='keep-exact');
  expect(loaded.map(plan=>plan.quantity)).toEqual([7,2]);
  expect(loaded.flatMap(plan=>vocabTarget(plan).cards.map(ref=>ref.entryId))).toEqual(Array.from({length:9},(_,i)=>`late-${i+3}`));
  expect(loaded.every(plan=>plan.estimatedMinutes===vocabTarget(plan).cards.length)).toBe(true);
  expect(s.plans.find(plan=>plan.id==='keep-exact')).toEqual(before);
 }finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);for(const member of members)VOCABULARY_CATALOG.memberships.splice(VOCABULARY_CATALOG.memberships.indexOf(member),1);}
});

test('count-only metadata defers new learning and preserves existing prospective allocations without inventing cards',async()=>{
 const s=setup();s.settings.days=[1];s.wordbookEnrollments=[{id:'enrolled',bookId:'count-only-book',updatedAt:''}];
 const unit=makeUnit({id:'count-only-group',bookId:'count-only-book',kind:'group',entryIds:[],totalSourceWords:12,order:1});VOCABULARY_CATALOG.units.push(unit);
 try{
  ensureUnifiedPlans(s,undefined,now);s.plans=s.plans.filter(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch');expect(s.plans).toHaveLength(0);
  s.plans=[task('existing-prospective',10,{dateKey:'2026-10-19',skill:'vocabulary',kind:'vocabulary',quantity:10,target:{type:'vocabulary',mode:'learning-batch',bookId:unit.bookId,unitId:unit.id,assessmentMode:'definition',batchIndex:0,batchSize:10,cards:[]}})];
  await bindStudyPlanTargets(s,bindSources(async()=>{}));expect(s.plans[0]).toMatchObject({estimatedMinutes:10,quantity:10,target:{cards:[],batchIndex:0}});
 }
 finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);}
});

test('restoring an older empty no-longer-due target repairs only that skipped dynamic slot',()=>{
 const s=setup();s.plans=[task('old-empty',2,{dateKey:'2026-10-19',status:'skipped',skipReason:'no-longer-due',skill:'vocabulary',kind:'vocabulary',target:{type:'vocabulary',mode:'due-review',binding:'frozen',batchSize:2,assessmentMode:'definition',cards:[]}})];
 mutateStudyPlan(s,'old-empty',{type:'restore'},now);expect(s.plans[0]).toMatchObject({status:'pending',target:{binding:'dynamic',batchSize:2,cards:[]}});
});

test.each(['bogus','audio','production',[]])('manual recall rejects invalid assessed mode %j before mutation',mode=>{
 const s=setup(),before=structuredClone(s.plans);
 expect(()=>mutateStudyPlan(s,null,{type:'add',skill:'vocabulary',practice:'due-review',assessmentMode:mode as string,dateKey:'2026-10-19',estimatedMinutes:5},now)).toThrow(/assessed recall mode/i);expect(s.plans).toEqual(before);
});

test('loading prospective membership rechecks exact frozen learning reservations before binding',async()=>{
 const s=setup();s.settings.days=[1];s.settings.planning.vocabularyMinutes=20;s.settings.vocabulary.learningBatchSize=5;s.settings.vocabulary.mode='definition';s.wordbookEnrollments=[{id:'enrolled',bookId:'late-reserved-book',updatedAt:''}];
 const unit=makeUnit({id:'late-reserved-group',bookId:'late-reserved-book',kind:'group',entryIds:Array.from({length:10},(_,i)=>`reserved-late-${i}`),totalSourceWords:10,order:1});VOCABULARY_CATALOG.units.push(unit);const members: CatalogMembership[]=[];
 const frozen=task('late-reserved',1,{dateKey:'2026-10-19',skill:'vocabulary',kind:'vocabulary',target:{type:'vocabulary',mode:'learning-batch',bookId:unit.bookId,unitId:unit.id,assessmentMode:'definition',batchIndex:0,batchSize:10,cards:[{entryId:'reserved-late-0',senseId:'reserved-sense-0'}]}});const before=structuredClone(frozen);
 try{
  ensureUnifiedPlans(s,undefined,now);s.plans=s.plans.filter(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch');expect(s.plans).toHaveLength(2);s.plans.push(frozen);
  await bindStudyPlanTargets(s,bindSources(async()=>{if(members.length)return;for(let i=0;i<10;i++){const entry=addVocabularyItem(s,{id:`reserved-late-${i}`,term:`reservedlate${i}`,senses:[{id:`reserved-sense-${i}`,definition:'A meaning.',example:'',pos:'noun'}]}).item!;members.push(makeMember(entry.id,unit.bookId,unit.id,i));}VOCABULARY_CATALOG.memberships.push(...members);}));
  expect(s.plans).toHaveLength(3);expect(s.plans.find(plan=>plan.id===frozen.id)).toEqual(before);
  const loaded=s.plans.filter(plan=>plan.id!==frozen.id);expect(loaded.map(plan=>plan.quantity)).toEqual([4,5]);
  expect(loaded.flatMap(plan=>vocabTarget(plan).cards.map(ref=>ref.entryId))).toEqual(Array.from({length:9},(_,i)=>`reserved-late-${i+1}`));
 }finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);for(const member of members)VOCABULARY_CATALOG.memberships.splice(VOCABULARY_CATALOG.memberships.indexOf(member),1);}
});
test('a manual replan stops when exact completion evidence arrives after preview',()=>{
 const s=setup();
 s.plans=[task('started',20,{status:'in_progress',startedAt:'2026-10-18T12:00:00',dateKey:'2026-10-18'})];
 const action={type:'replan',ids:['started'],includeStarted:true};
 const preview=previewBacklogChange(s,action,now);
 const before=structuredClone(s);
 const evidence={sessions:[{id:'response',planId:'started',questionId:'started',date:'2026-10-18T12:10:00',type:'1',practiceMode:'overview',skill:'writing'}]} as const;
 const fresh={sessions:[...evidence.sessions]};
 expect(()=>applyBacklogPreview(s,preview,now,fresh)).toThrow(/practice changed/i);
 expect(s).toEqual(before);
 const updated=previewBacklogChange(s,action,now,fresh);
 applyBacklogPreview(s,updated,now,fresh);
 expect(s.plans.find(plan=>plan.id==='started')).toMatchObject({status:'completed',dateKey:'2026-10-18',linkedSessionId:'response'});
 expect(s.sessions).toEqual([]);
});
test('automatic carryover uses available capacity and started work keeps its date until approved',()=>{
 const s=setup();ensureUnifiedPlans(s,undefined,now);
 const old=task('old'),started=task('started',20,{status:'in_progress',startedAt:'2026-10-18T12:00:00',dateKey:'2026-10-18',draft:{text:'Keep every word'} as unknown as boolean}),large=task('large',21);
 s.plans.push(old,started,large);const content=structuredClone(started.target);ensureUnifiedPlans(s,undefined,now);
 expect(started.dateKey).toBe('2026-10-18');expect(old.dateKey).toBe('2026-10-19');expect(large.dateKey).toBe('2026-10-01');
 const preview=previewBacklogChange(s,{type:'replan',ids:['started'],includeStarted:true},now);
 applyBacklogPreview(s,preview,now);
 const moved=s.plans.find(row=>row.id==='started')!;
 expect(moved.dateKey).toBe('2026-10-21');expect(moved.target).toEqual(content);expect((moved.draft as unknown as {text: string}).text).toBe('Keep every word');expect(moved.originalDateKey).toBe('2026-10-18');expect(moved.rescheduledAt).toBe(now.toISOString());
 const before=structuredClone(s);ensureUnifiedPlans(s,undefined,now);expect(s).toEqual(before);
});
test('pending past review slots merge with history, frozen future and started reviews survive',()=>{
 const s=setup();const target={type:'vocabulary' as const,mode:'due-review' as const,binding:'dynamic' as const,assessmentMode:'definition',cards:[]};
 s.plans=[task('stale',5,{kind:'vocabulary',skill:'vocabulary',target}),task('running',5,{kind:'vocabulary',skill:'vocabulary',target:structuredClone(target),status:'in_progress',startedAt:'2026-10-01'}),task('fixed',5,{dateKey:'2026-10-21',kind:'vocabulary',skill:'vocabulary',target:{...target,binding:'frozen'}})];
 const before=structuredClone(s.plans);ensureUnifiedPlans(s,undefined,now);
 expect(s.plans.find(p=>p.id==='stale')).toMatchObject({...before[0],status:'skipped',skipReason:'merged-review'});
 expect(s.plans.find(p=>p.id==='running')?.target).toEqual(target);expect(s.plans.find(p=>p.id==='fixed')).toEqual(before[2]);
});
test('new review slots count actual prompts, split modes, reserve exact frozen identities, and defer new words',()=>{
 const s=setup();s.settings.days=[1,2,3,4,5,6,7];s.settings.planning.vocabularyMinutes=2;s.wordbookEnrollments=[{id:'enrolled',bookId:'book',updatedAt:''}];
 const word=addVocabularyItem(s,{id:'word',term:'harbor',meaning:'A sheltered port'}).item!;
 word.senses.push({...word.senses[0],id:'second',definition:'Another meaning'});
 for(const sense of word.senses)recordVocabularyReview(s,{entryId:word.id,senseId:sense.id,mode:'dictation',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
 const evidence=structuredClone(s.vocabularyStates);ensureUnifiedPlans(s,undefined,now);
 const vocab=s.plans.filter(p=>p.skill==='vocabulary');expect(vocab.length).toBeGreaterThan(1);
 expect(vocab.every(p=>{const target=vocabTarget(p);return target.binding==='dynamic'&&target.cards.length===0&&p.estimatedMinutes===target.batchSize;})).toBe(true);
 expect(new Set(vocab.map(p=>vocabTarget(p).assessmentMode))).toEqual(new Set(['definition','dictation']));
 expect(s.vocabularyStates).toEqual(evidence);
 const frozen=task('frozen',1,{dateKey:'2026-10-19',skill:'vocabulary',kind:'vocabulary',target:{type:'vocabulary',mode:'due-review',assessmentMode:'dictation',binding:'frozen',cards:[{entryId:'word',senseId:word.senses[0].id}]}});s.plans.push(frozen);ensureUnifiedPlans(s,undefined,now);
 expect(s.plans.filter(p=>p.target?.type==='vocabulary'&&p.target.binding==='dynamic').reduce((n,p)=>n+(vocabTarget(p).batchSize??0),0)).toBe(3);
});
test('bulk preview is pure, excludes started by default, commits exactly once and rejects stale input',()=>{
 const s=setup();s.plans=[task('old'),task('started',20,{status:'in_progress',startedAt:'2026-10-01',draft:'Draft' as unknown as boolean})];const before=structuredClone(s);
 const preview=previewBacklogChange(s,{type:'replan',ids:['old','started']},now);expect(s).toEqual(before);
 expect(preview.plans.find(p=>p.id==='started')).toEqual(before.plans[1]);expect(preview.plans.find(p=>p.id==='old')?.dateKey).toBe('2026-10-19');
 applyBacklogPreview(s,preview,now);expect(s.plans).toEqual(preview.plans);expect(()=>applyBacklogPreview(s,preview,now)).toThrow(/changed|stale/i);
 const stale=previewBacklogChange(before,{type:'skip',ids:['old']},now);before.settings.dailyMinutes=60;expect(()=>applyBacklogPreview(before,stale,now)).toThrow(/changed|stale/i);
});
test('bulk explicit started opt-in supports skip and restore without losing history or evidence',()=>{
 const s=setup();s.plans=[task('started',20,{status:'in_progress',startedAt:'2026-10-01',draft:{text:'draft'} as unknown as boolean,target:{exact:'material'} as unknown as StudyPlan['target']})];
 const before=structuredClone(s);const preview=previewBacklogChange(s,{type:'skip',ids:['started'],includeStarted:true},now);applyBacklogPreview(s,preview,now);
 expect(s.plans[0]).toMatchObject({status:'skipped',previousStatus:'in_progress',skipReason:'bulk-skip',draft:{text:'draft'},target:{exact:'material'}});
 mutateStudyPlan(s,'started',{type:'restore',allowOverBudget:true},now);expect(s.plans[0].status).toBe('in_progress');expect(s.plans[0].skipReason).toBeUndefined();expect(s.vocabularyStates).toEqual(before.vocabularyStates);
});

test('smaller settings reallocate pending automatic carryover without overtime or rewriting material',()=>{
 const s=setup();const old=task('old',20);s.plans=[old];ensureUnifiedPlans(s,undefined,now);expect(old.dateKey).toBe('2026-10-19');
 s.settings.dailyMinutes=25;ensureUnifiedPlans(s,undefined,now);expect(old.dateKey).toBe('2026-10-01');expect(questionTarget(old).questionId).toBe('old');
 for(const day of ['2026-10-19','2026-10-21'])expect(s.plans.filter(p=>p.dateKey===day&&p.status!=='skipped').reduce((n,p)=>n+p.estimatedMinutes,0)).toBeLessThanOrEqual(25);
 const before=structuredClone(s);ensureUnifiedPlans(s,undefined,now);expect(s).toEqual(before);
});

test('no-capacity and rest-day previews keep selected indivisible work waiting',()=>{
 const s=setup();s.settings.days=[];s.plans=[task('old'),task('large',120,{status:'in_progress',startedAt:'2026-10-01'})];
 const preview=previewBacklogChange(s,{type:'replan',ids:['old','large'],includeStarted:true},now);
 expect(preview.changes.every(row=>row.waiting)).toBe(true);
 expect(preview.plans.map(({waitingReason: _waitingReason,...plan})=>plan).sort((a,b)=>a.id.localeCompare(b.id))).toEqual([...s.plans].sort((a,b)=>a.id.localeCompare(b.id)));
 expect(preview.plans.every(plan => typeof plan.waitingReason === 'string' && plan.waitingReason.includes('next seven days'))).toBe(true);
});

test('homogeneous batching never spends capacity on a foundation gap ahead of another due mode',()=>{
 const s=setup();s.settings.days=[1];s.settings.planning.vocabularyMinutes=2;
 for(const id of ['a','b']){addVocabularyItem(s,{id,term:`word-${id}`,meaning:'A meaning'});const learned=s.vocabularyStates.find(row=>row.entryId===id)!;learned.manualStatus='unfamiliar';if(id==='a'){learned.cards.definition=createEmptyCard(new Date('2026-10-01'));learned.cards.dictation=createEmptyCard(new Date('2027-01-01'));}else learned.cards.dictation=createEmptyCard(new Date('2026-10-02'));}
 ensureUnifiedPlans(s,undefined,now);const tasks=s.plans.filter(p=>p.skill==='vocabulary');
 expect(tasks.map(p=>[vocabTarget(p).assessmentMode,vocabTarget(p).batchSize])).toEqual([['definition',1],['dictation',1]]);
});

test('explicitly restored historical reviews stay actionable rather than immediately merging again',()=>{
 const s=setup();s.plans=[task('review',5,{kind:'vocabulary',skill:'vocabulary',target:{type:'vocabulary',mode:'due-review',binding:'dynamic',assessmentMode:'definition',cards:[]}})];
 ensureUnifiedPlans(s,undefined,now);expect(s.plans.find(p=>p.id==='review')?.status).toBe('skipped');
 mutateStudyPlan(s,'review',{type:'restore',dateKey:'2026-10-19',allowOverBudget:true},now);ensureUnifiedPlans(s,undefined,now);
 expect(s.plans.find(p=>p.id==='review')).toMatchObject({status:'pending',dateKey:'2026-10-19',target:{binding:'dynamic',cards:[]}});
});

test('a final short learning batch consumes its actual prompt count in spare vocabulary capacity',()=>{
 const s=setup();s.settings.planning.vocabularyMinutes=5;s.wordbookEnrollments=[{id:'enrolled',bookId:'short-book',updatedAt:''}];
 const unit=makeUnit({id:'short-unit',bookId:'short-book',kind:'unit',entryIds:['one','two','three'],order:1});
 VOCABULARY_CATALOG.units.push(unit);
 try{ensureUnifiedPlans(s,undefined,now);expect(s.plans.find(p=>p.skill==='vocabulary')).toMatchObject({estimatedMinutes:3,quantity:3,target:{batchSize:10,batchIndex:0,unitId:'short-unit'}});}finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);}
});

test.each(['learning-batch','due-review'] as const)('frozen %s identities reserve overlapping learning material after batch-size changes',mode=>{
 const s=setup();s.settings.days=[1,2,3,4,5,6,7];s.settings.vocabulary.mode='definition';s.settings.vocabulary.learningBatchSize=5;s.wordbookEnrollments=[{id:'enrolled',bookId:'reserved-book',updatedAt:''}];
 const entries=Array.from({length:15},(_,index)=>addVocabularyItem(s,{id:`reserve-${index}`,term:`term${index}`,meaning:'A meaning'}).item!);
 const unit=makeUnit({id:'reserved-unit',bookId:'reserved-book',kind:'group',entryIds:entries.map(row=>row.id),order:1});
 const members=entries.map((entry,index)=>makeMember(entry.id,unit.bookId,unit.id,index));
 VOCABULARY_CATALOG.units.push(unit);VOCABULARY_CATALOG.memberships.push(...members);
 const frozen=task('frozen-ten',10,{dateKey:'2026-10-19',skill:'vocabulary',kind:'vocabulary',draft:{answers:'keep'} as unknown as boolean,target:{type:'vocabulary',binding:'frozen',mode,assessmentMode:'definition',bookId:unit.bookId,unitId:unit.id,batchIndex:0,batchSize:10,cards:entries.slice(0,10).map(entry=>({entryId:entry.id,senseId:entry.senses[0].id}))}});s.plans=[frozen];const before=structuredClone(frozen);
 try {
  ensureUnifiedPlans(s,undefined,now);const generated=s.plans.filter(row=>row.id!==frozen.id&&row.target?.type==='vocabulary'&&row.target.mode==='learning-batch');
  expect(generated.length).toBeGreaterThan(0);expect(generated.every(row=>(vocabTarget(row).batchIndex ?? -1)>=2)).toBe(true);expect(frozen).toEqual(before);
  const stable=structuredClone(s.plans);ensureUnifiedPlans(s,undefined,now);expect(s.plans).toEqual(stable);
  const frozenTarget=vocabTarget(frozen);
  const reservedIds=new Set(frozenTarget.cards.map(ref=>ref.entryId));
  frozenTarget.assessmentMode='dictation';ensureUnifiedPlans(s,undefined,now);expect(s.plans.filter(row=>row.id!==frozen.id&&row.target?.type==='vocabulary'&&row.target.mode==='learning-batch').flatMap(row=>vocabTarget(row).entryIds ?? []).some(id=>reservedIds.has(id))).toBe(false);
  frozenTarget.assessmentMode='definition';frozenTarget.cards=frozenTarget.cards.map(ref=>({...ref,senseId:'another-sense'}));ensureUnifiedPlans(s,undefined,now);expect(s.plans.filter(row=>row.id!==frozen.id&&row.target?.type==='vocabulary'&&row.target.mode==='learning-batch').flatMap(row=>vocabTarget(row).entryIds ?? []).some(id=>reservedIds.has(id))).toBe(false);
 }finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);for(const member of members)VOCABULARY_CATALOG.memberships.splice(VOCABULARY_CATALOG.memberships.indexOf(member),1);}
});

test('frozen reservations compare resolved learning batches when archived words shift their boundaries',()=>{
 const s=setup();s.settings.days=[1,2,3,4,5,6,7];s.settings.vocabulary.mode='definition';s.settings.vocabulary.learningBatchSize=5;s.wordbookEnrollments=[{id:'enrolled',bookId:'shift-book',updatedAt:''}];
 const entries=Array.from({length:15},(_,index)=>addVocabularyItem(s,{id:`shift-${index}`,term:`shiftword${index}`,meaning:'A meaning'}).item!);
 entries.slice(0,5).forEach(entry=>entry.tags.push('archived'));
 const unit=makeUnit({id:'shift-unit',bookId:'shift-book',kind:'group',entryIds:entries.map(row=>row.id),order:1}),members=entries.map((entry,order)=>makeMember(entry.id,unit.bookId,unit.id,order));
 VOCABULARY_CATALOG.units.push(unit);VOCABULARY_CATALOG.memberships.push(...members);
 s.plans=[task('frozen-shift',1,{dateKey:'2026-10-19',skill:'vocabulary',kind:'vocabulary',target:{type:'vocabulary',binding:'frozen',mode:'due-review',assessmentMode:'definition',cards:[{entryId:entries[10].id,senseId:entries[10].senses[0].id}]}})];
 try {ensureUnifiedPlans(s,undefined,now);const batches=s.plans.filter(row=>row.target?.type==='vocabulary'&&row.target.mode==='learning-batch');expect(batches.length).toBeGreaterThan(0);expect(batches.flatMap(row=>vocabTarget(row).entryIds ?? [])).toEqual(entries.slice(5).filter(entry=>entry.id!==entries[10].id).map(entry=>entry.id));expect(batches.every(row=>vocabTarget(row).selectionPolicy==='exact')).toBe(true);}
 finally{VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit),1);for(const member of members)VOCABULARY_CATALOG.memberships.splice(VOCABULARY_CATALOG.memberships.indexOf(member),1);}
});

test('placing a waiting task onto a full automatic day reclaims an automatic slot without over-budget warning', () => {
  const s = setup();
  s.settings.skills = ['writing'];
  s.settings.planning.vocabularyMinutes = 0;
  s.plans = [
    task('waiting-task', 20, { dateKey: '2026-10-12', origin: 'manual', status: 'pending', target: { type: 'question', skill: 'writing', questionId: 'w-manual', mode: 'overview' } }),
    task('auto-wednesday', 30, { dateKey: '2026-10-21', origin: 'automatic', status: 'pending', target: { type: 'question', skill: 'writing', questionId: 'w-auto', mode: 'overview' } }),
  ];
  const preview = previewBacklogChange(s, { type: 'reschedule', ids: ['waiting-task'], dateKey: '2026-10-21', allowOverBudget: false }, now);
  expect(preview.overBudget).toEqual([]);
  const wednesday = preview.plans.filter(row => row.dateKey === '2026-10-21' && row.status !== 'skipped' && !row.onHold);
  expect(wednesday.some(row => row.id === 'waiting-task')).toBe(true);
  expect(wednesday.reduce((sum, row) => sum + Number(row.estimatedMinutes || 0), 0)).toBeLessThanOrEqual(30);
});

test('metadata-only planning does not freeze saved account sense IDs before group memberships and teaching load', async () => {
  const released = cloneVocabularyCatalogData();
  const scope = { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-16-group-01' };
  const unitFound = released.units.find((row) => row.bookId === scope.bookId && row.id === scope.unitId);
  const promotionFound = released.entries.find((row) => row.term === 'promotion');
  if (!unitFound || !promotionFound) throw new Error('Missing promotion fixture');
  const unitMeta = structuredClone(unitFound);
  const groupMembers = released.memberships.filter((row) => row.bookId === scope.bookId && row.unitId === scope.unitId);
  const promotion: VocabularyEntry = { createdAt: '', updatedAt: '', ...structuredClone(promotionFound) };
  const batchIds = [promotion.id];
  const metadataUnit = { ...unitMeta, entryIds: batchIds, entryCount: 1, totalSourceWords: 1 };
  const s = setup();
  s.settings.days = [1];
  s.settings.skills = [];
  s.settings.planning.vocabularyMinutes = 10;
  s.wordbookEnrollments = [{ id: 'enroll-ielts', bookId: scope.bookId, updatedAt: '' }];
  // Existing account already holds the un-contextualized dictionary default for promotion.
  s.vocabulary = [{ ...promotion, senses: promotion.senses.map((sense) => ({ ...sense, distinctions: [] })), sources: [{ type: 'wordbook', bookId: scope.bookId, unitId: scope.unitId, id: `${scope.bookId}:${scope.unitId}:${promotion.id}:membership` }] }];

  const priorUnits = VOCABULARY_CATALOG.units.slice();
  const priorMemberships = VOCABULARY_CATALOG.memberships.slice();
  const priorEntries = VOCABULARY_CATALOG.entries.slice();
  VOCABULARY_CATALOG.units = [metadataUnit];
  VOCABULARY_CATALOG.memberships = [];
  VOCABULARY_CATALOG.entries = [];
  try {
    ensureUnifiedPlans(s, undefined, now);
    const learning = s.plans.filter(plan => plan.target?.type === 'vocabulary' && plan.target.mode === 'learning-batch');
    expect(learning).toHaveLength(1);
    // Must stay dynamic with empty cards until group memberships/teaching load, never freezing old career promotion sense.
    expect(learning[0].target).toMatchObject({ binding: 'dynamic', cards: [], selectionPolicy: 'exact', entryIds: [promotion.id] });

    let loadedGroup = 0;
    await bindStudyPlanTargets(s, {
      ...bindSources(async (bookId, unitId) => {
        expect({ bookId, unitId }).toEqual(scope);
        loadedGroup++;
        VOCABULARY_CATALOG.entries = [promotion];
        VOCABULARY_CATALOG.memberships = groupMembers.filter((row) => row.entryId === promotion.id);
      }),
    });
    expect(loadedGroup).toBe(1);
    expect(learning[0].target).toMatchObject({
      binding: 'frozen',
      cards: [{ entryId: promotion.id, senseId: 'kaikki:544fbdc31eaa6d1e4f' }],
    });
  } finally {
    VOCABULARY_CATALOG.units = priorUnits;
    VOCABULARY_CATALOG.memberships = priorMemberships;
    VOCABULARY_CATALOG.entries = priorEntries;
  }
});

test('bulk rescheduling cannot displace another selected task already on the destination day', () => {
  const s = setup();
  const date = '2026-10-21';
  s.plans = [task('incoming', 20), task('selected-slot', 30, { dateKey: date })];
  const preview = previewBacklogChange(s, {
    type: 'reschedule', ids: ['incoming', 'selected-slot'], dateKey: date,
  }, now);
  expect(preview.plans.map(row => row.id)).toEqual(['incoming', 'selected-slot']);
  expect(preview.plans[0].dateKey).toBe('2026-10-01');
  expect(preview.overBudget).toEqual([{ dateKey: date, minutes: 20 }]);
  const confirmed = previewBacklogChange(s, {
    type: 'reschedule', ids: ['incoming', 'selected-slot'], dateKey: date, allowOverBudget: true,
  }, now);
  expect(confirmed.plans.map(row => row.dateKey)).toEqual([date, date]);
  expect(confirmed.overBudget).toEqual([{ dateKey: date, minutes: 20 }]);
});
