import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { emptyState, normalizeDraft } from '../domain';
import type { StudyPlan } from '../domain/plans';
import type { Attempt, Draft, StudyState } from '../domain/state';
import type { ExamAttempt, ExamQuestion, IntensiveSession } from '../domain/exam/types';
import { addVocabularyItem, getVocabularyReviewQueue, recordVocabularyReview } from '../domain/vocabulary';
import type { VocabularyEntry } from '../domain/vocabulary/types';
import { normalizeVocabularyPreferences } from '../domain/vocabulary/preferences';
import type { VocabularySessionRecord } from '../domain/vocabulary/session';
import { IDBFactory } from 'fake-indexeddb';
import { readDraftRecovery, writeDraftRecovery } from '../storage/recovery';
import { ensureUnifiedPlans, previewBacklogChange, studyBudget } from '../lib/planTemplates';
import * as planning from '../lib/planTemplates';
import { VOCABULARY_CATALOG, type CatalogMembership, type CatalogUnit } from '../domain/vocabulary/catalog';
import { TodayPage } from '../features/today/TodayPage';
import { PlanningPage } from '../features/planning/PlanningPage';
import { VocabularyPracticePage } from '../features/vocabulary/VocabularyPracticePage';
import '@testing-library/jest-dom/vitest';
import { FieldbookProvider, useFieldbook } from './FieldbookContext';
import { speakingPrompts } from '../domain/speaking';
import { ACCOUNT_MODULES, emptyCollectionStatuses, type CollectionStatus } from '../storage/accountModules';
import { cloneVocabularyCatalogData, ensureVocabularyTeachingRegistered, getDictionaryEntryData, getDictionaryIndexData, getVocabularyTeachingPayload } from '../../tests/helpers/vocabDataCache';

ensureVocabularyTeachingRegistered();

type SaveStateOptions = {
  collections?: string[];
  onDraftsCommitted?: (keys: string[]) => void;
  onErrorDetail?: (detail: { code?: string; message?: string }) => void;
};
type ModuleReadResult = { data: Record<string, unknown>; statuses: Record<string, CollectionStatus> };
type CatalogPayload = { books: unknown[]; units: unknown[]; entries: unknown[]; memberships: unknown[] };

const mocks = vi.hoisted(() => ({
  initial: {} as StudyState,
  statuses: null as Record<string, CollectionStatus> | null,
  hydrateRead: vi.fn((..._args: unknown[]) => Promise.resolve({} as StudyState)),
  planningRead: vi.fn((..._args: unknown[]) => Promise.resolve(null as unknown)),
  historyRead: vi.fn((..._args: unknown[]) => Promise.resolve({ rows: [] as unknown[], plans: [] as StudyPlan[], total: 0, offset: 0, ids: [] as string[] })),
  planRowsRead: vi.fn((..._args: unknown[]) => Promise.resolve({ rows: [] as unknown[], plans: [] as StudyPlan[] })),
  moduleRead: vi.fn((..._args: unknown[]) => Promise.resolve<ModuleReadResult>({ data: {}, statuses: {} })),
  completeRead: vi.fn((..._args: unknown[]) => Promise.resolve({} as StudyState)),
  releasedRead: vi.fn((..._args: unknown[]) => Promise.resolve<CatalogPayload>({ books: [], units: [], entries: [], memberships: [] })),
  teachingRead: vi.fn((_options?: { entryIds?: string[]; allowMissingEntryIds?: boolean; force?: boolean }) => Promise.resolve<CatalogPayload>({ books: [], units: [], entries: [], memberships: [] })),
  saveState: vi.fn((_next: StudyState, _onError?: (message: string) => void, _options?: SaveStateOptions) => Promise.resolve(true)),
  saveVocabularyImport: vi.fn((..._args: unknown[]) => Promise.resolve(true)),
  saveVocabularySession: vi.fn((..._args: unknown[]) => Promise.resolve(true)),
  catalogRead: vi.fn((_options?: { unitId?: string }) => Promise.resolve({ entries: [] as unknown[], books: [] as unknown[], units: [] as unknown[], memberships: [] as unknown[], nextOffset: null as number | null })),
  examCatalogRead: vi.fn((..._args: unknown[]) => Promise.resolve<{ papers?: unknown[]; sections: unknown[] }>({ papers: [], sections: [] })),
  examSectionsRead: vi.fn((..._args: unknown[]) => Promise.resolve({ sections: [] as unknown[], questions: [] as unknown[] })),
  downloadFile: vi.fn((..._args: unknown[]) => undefined),
  owner: 'account-1',
}));
vi.mock('../storage/examCatalog',()=>({loadExamCatalog:(...args: unknown[])=>mocks.examCatalogRead(...args),loadExamSections:(...args: unknown[])=>mocks.examSectionsRead(...args)}));
vi.mock('../storage', () => ({
  loadState: () => structuredClone(mocks.initial),
  hydrateState: (...args: unknown[]) => mocks.hydrateRead(...args),
  saveState: (next: StudyState, onError?: (message: string) => void, options?: SaveStateOptions) => mocks.saveState(next, onError, options),
  saveVocabularyImport: (...args: unknown[]) => mocks.saveVocabularyImport(...args),
  saveVocabularySession: (...args: unknown[]) => mocks.saveVocabularySession(...args),
  loadVocabularyCatalog: (options?: { unitId?: string }) => mocks.catalogRead(options),
  downloadFile: (...args: unknown[]) => mocks.downloadFile(...args),
  getCollectionStatuses: () => mocks.statuses,
  ensureAccountModule: (...args: unknown[]) => mocks.moduleRead(...args),
  ensureCompleteAccount: (...args: unknown[]) => mocks.completeRead(...args),
  ensureQuestionBank: async (skill: string) => structuredClone(skill === 'writing' ? mocks.initial.questions : mocks.initial.speakingTopics),
  ensureSpeakingSample: async () => null,
  subscribeQuestionBank: () => () => {},
}));
vi.mock('../storage/vocabularyCatalog', () => ({
  loadReleasedVocabulary: (...args: unknown[]) => mocks.releasedRead(...args),
  loadReleasedVocabularyTeaching: (options?: { entryIds?: string[]; allowMissingEntryIds?: boolean; force?: boolean }) => mocks.teachingRead(options),
  VocabularyScopeUnavailableError: class extends Error {},
}));
vi.mock('../storage/remote', () => ({ accountId: () => mocks.owner, refreshPlanningState:(...args: unknown[])=>mocks.planningRead(...args),loadVocabularySession:async()=>null,loadVocabularyHistoryPage:async()=>({rows:[],total:0}),rememberPlanningRows:()=>{},loadPlanningRows:(...args: unknown[])=>mocks.planRowsRead(...args),loadPlanningHistoryPage:(...args: unknown[])=>mocks.historyRead(...args) }));

type FieldbookValue = ReturnType<typeof useFieldbook>;
let fieldbook: FieldbookValue = null!;
function makePlan(patch: Partial<StudyPlan> & { id: string }): StudyPlan {
  return {
    dateKey: '2026-10-12',
    skill: 'writing',
    kind: '1',
    title: patch.id,
    description: '',
    estimatedMinutes: 10,
    origin: undefined as unknown as StudyPlan['origin'],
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
function makeAttempt(patch: Partial<Attempt> & { id: string }): Attempt {
  return {
    date: '2026-10-12',
    planDate: '2026-10-12',
    questionId: 'q1',
    name: 'Draft',
    type: '1',
    words: 0,
    essay: '',
    focus: '',
    next: '',
    attemptKind: 'targeted',
    parentSessionId: null,
    assessmentId: null,
    skill: 'writing',
    part: '',
    notes: '',
    practiceMode: 'full',
    targetErrorIds: [],
    ...patch,
  };
}
function recoveredDraft(owner: string, id: string) {
  return readDraftRecovery(owner)?.drafts[id] as Draft | undefined;
}
function addWord(state: StudyState, input: Parameters<typeof addVocabularyItem>[1]): VocabularyEntry {
  const item = addVocabularyItem(state, input).item;
  if (!item) throw new Error('Expected vocabulary item');
  return item;
}
function makeExamQuestion(patch: Partial<ExamQuestion> & { id: string }): ExamQuestion {
  return {
    paperId: 'paper',
    sectionId: 'section',
    skill: 'reading',
    number: 1,
    type: 'gap',
    prompt: '',
    answer: '',
    provenance: { sourceUrl: '', sourceVersion: '', fetchedAt: '', contentHash: '', authorization: '' },
    ...patch,
  };
}
function makeExamAttempt(patch: Partial<ExamAttempt> & { id: string }): ExamAttempt {
  return {
    skill: 'reading',
    sourceId: 'section',
    sectionIds: ['section'],
    mode: 'practice',
    status: 'paused',
    startedAt: '2026-10-12T10:00:00Z',
    updatedAt: '2026-10-12T10:00:00Z',
    elapsedSeconds: 0,
    hintsEnabled: true,
    responses: {},
    evidence: {},
    keywords: {},
    errorReasons: {},
    ...patch,
  };
}
function makeIntensive(patch: Partial<IntensiveSession> & { id: string }): IntensiveSession {
  return {
    sectionId: 'part',
    sentenceId: 'sentence',
    stage: 6,
    gist: '',
    transcriptInput: '',
    replayCount: 0,
    listened: true,
    revealed: true,
    dictationResult: 'partial',
    errorReasons: [],
    updatedAt: '2026-10-01',
    speed: 1,
    loop: false,
    ...patch,
  };
}
function makeVocabSession(patch: Partial<VocabularySessionRecord> & { id: string }): VocabularySessionRecord {
  return {
    mode: 'dictation',
    status: 'submitted',
    startedAt: '2026-10-20T01:01:00Z',
    submittedAt: '2026-10-20T01:10:00Z',
    preferences: normalizeVocabularyPreferences({}),
    filter: {},
    summary: { total: 0, correct: 0, incorrect: 0, pending: 0 },
    results: [],
    entryIds: [],
    reviewIds: [],
    updatedAt: '2026-10-20T01:10:00Z',
    ...patch,
  };
}
function vocabTarget(plan: StudyPlan) {
  if (plan.target.type !== 'vocabulary') throw new Error(`Expected vocabulary target, got ${plan.target.type}`);
  return plan.target;
}
function sectionTarget(plan: StudyPlan) {
  if (plan.target.type !== 'section') throw new Error(`Expected section target, got ${plan.target.type}`);
  return plan.target;
}
function questionTarget(plan: StudyPlan) {
  if (plan.target.type !== 'question') throw new Error(`Expected question target, got ${plan.target.type}`);
  return plan.target;
}
function intensiveTarget(plan: StudyPlan) {
  if (plan.target.type !== 'intensive') throw new Error(`Expected intensive target, got ${plan.target.type}`);
  return plan.target;
}
test('cold planning commits recovered completion before carryover without writing summary histories or unsaved drafts', async () => {
  mocks.statuses={profile:'ready',plans:'ready',drafts:'ready',sessions:'unloaded',intensiveSessions:'unloaded',examAttempts:'unloaded'};
  const startedAt='2026-10-12T10:00:00Z', completedAt='2026-10-12T10:15:00Z';
  mocks.initial.plans=[makePlan({id:'saved-listening',kind:'listening-intensive',skill:'listening',origin:'manual',dateKey:'2026-10-12',estimatedMinutes:10,status:'in_progress',startedAt,
    target:{type:'intensive',skill:'listening',sectionId:'section',sentenceId:'sentence',reviewMode:'listening-check'}})];
  mocks.initial.planningEvidence=[{id:'intensiveSessions',rows:[{id:'saved-sentence',sectionId:'section',sentenceId:'sentence',stage:6,completedAt:'2026-10-01T10:00:00Z',reviewEnabled:false,
    listeningReviews:[{planId:'saved-listening',reviewedAt:completedAt,selfRating:5,reviewEnabled:false}]}]}];
  await mount('/planning');
  await act(async()=>{fieldbook.setWritingDraft('q1','Keep newer unsaved writing');});
  mocks.saveState.mockClear();
  await act(async()=>{expect(await fieldbook.ensureUnifiedPlans()).toBe(true);});
  expect(fieldbook.state.plans.find(plan=>plan.id==='saved-listening')).toMatchObject({status:'completed',dateKey:'2026-10-12',completedAt,linkedSessionId:'saved-sentence'});
  expect(fieldbook.state.intensiveSessions).toEqual([]);
  expect(fieldbook.draftSaveStatus('q1')).toBe('unsaved');
  expect(mocks.saveState.mock.calls.at(-1)?.[2]?.collections?.every(key=>['profile','plans'].includes(key))).toBe(true);
  expect((fieldbook.state.planningEvidence![0].rows[0] as {completedAt: string}).completedAt).toBe('2026-10-01T10:00:00Z');
});

test('an acknowledged draft save cannot discard recovery for text edited during the request', async () => {
  await mount('/write');
  const pending = defer(); mocks.saveState.mockReturnValueOnce(pending.promise);
  let saving!: Promise<boolean | undefined>;
  await act(async () => { fieldbook.setWritingDraft('q1', 'First version'); saving = fieldbook.persistNow(undefined, { collections: ['drafts'] }); });
  await act(async () => { fieldbook.setWritingDraft('q1', 'Newer unsaved version'); });
  await act(async () => { pending.resolve(true); await saving; });
  expect(recoveredDraft(mocks.owner, 'q1')?.text).toBe('Newer unsaved version');
  expect(fieldbook.draftSaveStatus('q1')).toBe('unsaved');
});

test('global save failures keep server feedback in one banner without a duplicate toast', async () => {
  await mount('/write');
  mocks.saveState.mockImplementation(async (_next, onError) => { onError?.('The account server took too long to save. Retry saving.'); return false; });
  await act(async () => { await fieldbook.persistNow(); });
  expect(fieldbook.saveFailed).toBe(true);
  expect(fieldbook.saveFailureMessage).toContain('server took too long');
  expect(fieldbook.toastVisible).toBe(false);
});

test('targeted vocabulary saves exclude unrelated unsaved drafts and have one error owner', async () => {
  await mount('/vocabulary');
  const onError = vi.fn();
  await act(async () => { fieldbook.setWritingDraft('q1', 'Unsaved writing'); });
  mocks.saveState.mockClear();
  mocks.saveState.mockImplementationOnce(async (_next, feedback) => { feedback?.('Server timeout'); return false; });
  await act(async () => { expect(await fieldbook.saveVocabularyEntry({ term: 'harbor', meaning: 'A sheltered port.' }, { onError })).toBe(false); });
  expect(mocks.saveState.mock.calls.at(-1)?.[2]?.collections).toEqual(['vocabulary', 'vocabularyStates']);
  expect(onError).toHaveBeenCalledWith('Server timeout');
  expect(fieldbook.saveFailed).toBe(false);
  expect(fieldbook.draftSaveStatus('q1')).toBe('unsaved');
});

test('plan edit failures use their local handler without a global error or toast', async () => {
  await mount('/planning');
  await act(async () => { await fieldbook.ensureUnifiedPlans(); });
  const plan = fieldbook.state.plans.find(row => row.status === 'pending')!;
  expect(plan).toBeTruthy();
  const onError = vi.fn();
  mocks.saveState.mockImplementationOnce(async (_next, feedback) => { feedback?.('Server timeout'); return false; });
  await act(async () => { expect(await fieldbook.changePlan(plan.id, { type: 'skip' }, { onError })).toBe(false); });
  expect(onError).toHaveBeenCalledWith('Server timeout');
  expect(fieldbook.saveFailed).toBe(false);
  expect(fieldbook.state.plans.find(row => row.id === plan.id)?.status).toBe('pending');
});

test('a locally handled exam save excludes vocabulary migrations and has one error owner', async () => {
  await mount('/reading');
  mocks.saveState.mockClear();
  mocks.saveState.mockImplementation(async (_next, onError) => { onError?.('The account server took too long to save. Retry.'); return false; });
  const onError = vi.fn();
  await act(async () => {
    const draft = structuredClone(fieldbook.stateRef.current);
    draft.examAttempts = [makeExamAttempt({ id: 'attempt', status: 'paused' })];
    expect(await fieldbook.persistNow(draft, { collections: ['examAttempts', 'plans'], onError })).toBe(false);
  });
  expect(mocks.saveState.mock.calls.at(-1)?.[2]?.collections).toEqual(['examAttempts', 'plans']);
  expect(onError).toHaveBeenCalledWith('The account server took too long to save. Retry.');
  expect(fieldbook.saveFailed).toBe(false);
});
test('only a confirmed exam submission appears in progress, even during a pending write', async () => {
  await mount('/reading');
  let finish!: (value: boolean) => void;
  mocks.saveState.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const draft = structuredClone(fieldbook.stateRef.current);
  draft.examAttempts = [makeExamAttempt({ id: 'pending-paper', status: 'completed', score: 40, total: 40 })];
  let saving!: Promise<boolean>;
  await act(async () => { saving = fieldbook.persistNow(draft, { collections: ['examAttempts', 'plans'] }); });
  expect(fieldbook.state.examAttempts.find(row => row.id === 'pending-paper')).toBeUndefined();
  await act(async () => { finish(false); expect(await saving).toBe(false); });
  expect(fieldbook.stateRef.current.examAttempts.find(row => row.id === 'pending-paper')).toBeUndefined();
  mocks.saveState.mockResolvedValueOnce(true);
  await act(async () => { expect(await fieldbook.persistNow(draft, { collections: ['examAttempts', 'plans'] })).toBe(true); });
  expect(fieldbook.state.examAttempts.find(row => row.id === 'pending-paper')).toMatchObject({ status: 'completed', score: 40 });
});

let currentPath = '';
test('a successful scoped exam save keeps recovery for unrelated unsaved writing', async () => {
  await mount('/reading');
  await act(async () => {
    fieldbook.setWritingDraft('q1', 'New unsaved writing');
    const draft = structuredClone(fieldbook.stateRef.current);
    draft.examAttempts = [makeExamAttempt({ id: 'attempt', status: 'paused' })];
    expect(await fieldbook.persistNow(draft, { collections: ['examAttempts', 'plans'] })).toBe(true);
  });
  expect(recoveredDraft(mocks.owner, 'q1')?.text).toBe('New unsaved writing');
});

function examExpansionFixture() {
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2026-11-12T12:00:00Z'));
  const questions=Array.from({length:13},(_,index)=>makeExamQuestion({id:`expansion-q${index+1}`,sectionId:'expansion-section',skill:'reading',number:index+1,type:'gap',points:1}));
  const original=makeExamAttempt({id:'expansion-attempt',planId:'expansion-plan',skill:'reading',sourceId:'expansion-section',sectionIds:['expansion-section'],mode:'practice',status:'paused',startedAt:'2026-11-12T10:00:00Z',updatedAt:'2026-11-12T10:01:00Z',elapsedSeconds:25,hintsEnabled:true,responses:{'expansion-q1':'original answer'},evidence:{'expansion-q1':'original evidence'},keywords:{},errorReasons:{},questionSnapshot:questions.slice(0,7),questionTypes:Object.fromEntries(questions.slice(0,7).map(question=>[question.id,question.type]))});
  const expanded={...structuredClone(original),updatedAt:'2026-11-12T10:02:00Z',questionSnapshot:questions,questionTypes:Object.fromEntries(questions.map(question=>[question.id,question.type]))};
  const plan=makePlan({id:'expansion-plan',dateKey:'2026-11-12',skill:'reading',kind:'reading-practice',status:'in_progress',quantity:7,target:{type:'section',skill:'reading',sectionId:'expansion-section',mode:'practice',questionIds:questions.slice(0,7).map(question=>question.id)}});
  mocks.initial.examAttempts=[original];mocks.initial.plans=[plan];
  return {original,expanded,plan,expectedQuestionIds:questions.slice(0,7).map(question=>question.id)};
}

test('failed exam expansion never exposes the expanded session or task before acknowledgement',async()=>{
  const {original,expanded,plan,expectedQuestionIds}=examExpansionFixture();
  await mount('/reading');
  const pending=defer(),onError=vi.fn();mocks.saveState.mockImplementationOnce(async(_next,feedback)=>{const saved=await pending.promise;if(!saved)feedback?.('Server timeout');return saved;});
  let saving!: Promise<boolean | undefined>;await act(async()=>{saving=fieldbook.commitExamSectionExpansion(expanded,{expectedQuestionIds,onError});});
  expect(fieldbook.state.examAttempts[0]).toEqual(original);
  expect(fieldbook.state.plans[0]).toEqual(plan);
  await act(async()=>{pending.resolve(false);expect(await saving).toBe(false);});
  expect(fieldbook.state.examAttempts[0]).toEqual(original);
  expect(fieldbook.state.plans[0]).toEqual(plan);
  expect(onError).toHaveBeenCalledWith('Server timeout');expect(fieldbook.saveFailed).toBe(false);
  expect(mocks.saveState.mock.calls.at(-1)?.[2]?.collections).toEqual(['examAttempts','plans']);
});

test('acknowledged exam expansion preserves live answers and survives an older queued save',async()=>{
  const {original,expanded,expectedQuestionIds}=examExpansionFixture();
  expanded.responses['expansion-q1']='latest local answer';
  await mount('/reading');
  const pending=defer();mocks.saveState.mockReturnValueOnce(pending.promise);
  let expanding!: Promise<boolean>,autosave!: Promise<boolean>;
  await act(async()=>{expanding=fieldbook.commitExamSectionExpansion(expanded,{expectedQuestionIds});});
  expect(fieldbook.state.examAttempts[0]).toEqual(original);
  await act(async()=>{autosave=fieldbook.persist(draft=>{draft.examAttempts[0].responses['expansion-q1']='newer answer while saving';draft.examAttempts[0].evidence['expansion-q2']='new evidence';draft.plans[0].order=9;draft.drafts.q1.text='keep unrelated writing';});});
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
  await act(async()=>{pending.resolve(true);expect(await expanding).toBe(true);expect(await autosave).toBe(true);});
  const stored=mocks.saveState.mock.calls.at(-1)![0];
  for(const state of [fieldbook.state,stored]){
    expect(state.examAttempts[0].questionSnapshot).toHaveLength(13);
    expect(state.examAttempts[0].responses['expansion-q1']).toBe('newer answer while saving');
    expect(state.examAttempts[0].evidence['expansion-q2']).toBe('new evidence');
    expect(state.plans[0]).toMatchObject({order:9,quantity:13,target:{questionScope:'full-section'}});
    expect(sectionTarget(state.plans[0]).questionIds).toHaveLength(13);
    expect(state.drafts.q1.text).toBe('keep unrelated writing');
  }
});

test('stale exam scope cannot expand a different current session',async()=>{
  const {original,expanded}=examExpansionFixture();
  await mount('/reading');mocks.saveState.mockClear();
  const onError=vi.fn();
  await act(async()=>{expect(await fieldbook.commitExamSectionExpansion(expanded,{expectedQuestionIds:['another-question'],onError})).toBe(false);});
  expect(mocks.saveState).not.toHaveBeenCalled();expect(fieldbook.state.examAttempts[0]).toEqual(original);expect(onError).toHaveBeenCalled();
});

test('an exam expansion acknowledgement cannot publish into a replacement account',async()=>{
  const {original,expanded,expectedQuestionIds}=examExpansionFixture();
  await mount('/reading');const pending=defer();mocks.saveState.mockReturnValueOnce(pending.promise);
  let saving!: Promise<boolean | undefined>;await act(async()=>{saving=fieldbook.commitExamSectionExpansion(expanded,{expectedQuestionIds});});
  mocks.owner='account-2';
  await act(async()=>{pending.resolve(true);expect(await saving).toBe(false);});
  expect(fieldbook.state.examAttempts[0]).toEqual(original);
  expect(sectionTarget(fieldbook.state.plans[0]).questionScope).toBeUndefined();
});

test('an unpersisted recovered session expands only after the targeted write succeeds',async()=>{
  const {expanded,expectedQuestionIds}=examExpansionFixture();mocks.initial.examAttempts=[];
  await mount('/reading');const pending=defer();mocks.saveState.mockReturnValueOnce(pending.promise);
  let saving!: Promise<boolean | undefined>;await act(async()=>{saving=fieldbook.commitExamSectionExpansion(expanded,{expectedQuestionIds});});
  expect(fieldbook.state.examAttempts).toEqual([]);
  await act(async()=>{pending.resolve(true);expect(await saving).toBe(true);});
  expect(fieldbook.state.examAttempts[0]).toEqual(expanded);
  expect(sectionTarget(fieldbook.state.plans[0]).questionIds).toHaveLength(13);
});

test('a successful exam expansion commits answers that had only been checkpointed locally',async()=>{
  const {expanded,expectedQuestionIds}=examExpansionFixture();
  expanded.responses['expansion-q1']='latest checkpointed answer';expanded.evidence['expansion-q2']='checkpointed evidence';
  expanded.checkedQuestionIds=['expansion-q1'];expanded.hintsEnabled=false;expanded.audioPosition=8;
  await mount('/reading');
  await act(async()=>{expect(await fieldbook.commitExamSectionExpansion(expanded,{expectedQuestionIds})).toBe(true);});
  expect(fieldbook.state.examAttempts[0].responses['expansion-q1']).toBe('latest checkpointed answer');
  expect(fieldbook.state.examAttempts[0].evidence['expansion-q2']).toBe('checkpointed evidence');
  expect(fieldbook.state.examAttempts[0].questionSnapshot).toHaveLength(13);
  expect(fieldbook.state.examAttempts[0]).toMatchObject({checkedQuestionIds:['expansion-q1'],hintsEnabled:false,audioPosition:8});
});
function Probe() { fieldbook = useFieldbook(); currentPath = useLocation().pathname + useLocation().search; return null; }
async function mount(path = '/') {
  render(<MemoryRouter initialEntries={[path]}><FieldbookProvider><Probe /></FieldbookProvider></MemoryRouter>);
  await waitFor(() => expect(fieldbook.booted).toBe(true));
}
function defer<T = boolean>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
async function prepareCompletion(skill: 'writing' | 'speaking' = 'writing') {
  const question = skill === 'speaking' ? mocks.initial.speakingTopics[0] : mocks.initial.questions[0];
  await act(async () => {
    fieldbook.setPendingAttempt({ id: 'attempt-1', question, essay: 'A response that must survive.', skill, part: skill === 'speaking' ? '2' : '', practiceMode: 'full', targetErrorIds: ['target-1'] });
    fieldbook.openModal('save');
  });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB',new IDBFactory());
  localStorage.clear();
  mocks.owner = 'account-1';
  mocks.statuses = null;
  mocks.hydrateRead.mockReset().mockImplementation(async () => structuredClone(mocks.initial));
  mocks.moduleRead.mockReset().mockImplementation(async () => ({data: {}, statuses: {}}));
  mocks.completeRead.mockReset().mockImplementation(async () => structuredClone(mocks.initial));
  mocks.releasedRead.mockReset().mockRejectedValue(new Error('Static resource unavailable'));
  mocks.teachingRead.mockReset().mockResolvedValue({books:[], units:[], entries:[], memberships:[]});
  mocks.saveState.mockReset().mockResolvedValue(true);
  mocks.planningRead.mockReset();
  mocks.planRowsRead.mockReset().mockImplementation(async (ids: unknown) => ({ rows: [], plans: (fieldbook?.state || mocks.initial).plans.filter(plan => (ids as string[]).includes(plan.id)) }));
  mocks.historyRead.mockReset().mockImplementation(async (options: unknown) => {
    const opts = options as { allIds?: boolean; offset?: number };
    const all = (fieldbook?.state || mocks.initial).plans.filter(plan => ['completed', 'skipped'].includes(plan.status));
    return { rows: [], plans: opts.allIds ? [] : all.slice(opts.offset || 0, (opts.offset || 0) + 20), total: all.length, offset: opts.offset || 0, ids: all.map(plan => plan.id) };
  });
  mocks.downloadFile.mockReset();
  mocks.saveVocabularyImport.mockReset().mockResolvedValue(true);
  mocks.saveVocabularySession.mockReset().mockResolvedValue(true);
  mocks.catalogRead.mockReset().mockResolvedValue({ entries: [], books: [], units: [], memberships: [], nextOffset: null });
  mocks.examCatalogRead.mockReset().mockImplementation(async (skill: unknown) => ({ sections: [{ id: 'part', skill, status: 'ready' }] }));
  mocks.examSectionsRead.mockReset().mockResolvedValue({sections:[{id:'part',skill:'reading',status:'ready',sentences:[{id:'sentence'}]}],questions:[{id:'q',sectionId:'part'}]});
  mocks.initial = emptyState();
  mocks.initial.questions = [{ id: 'q1', type: '1', name: 'Chart', prompt: 'Describe the chart.' },{id:'q2',type:'2',name:'Education',prompt:'Discuss education.'}];
  mocks.initial.speakingTopics = [{ id: 'sp1', part: '2', title: 'A trip', cueCard: 'Describe a trip.' },{id:'sp2',part:'1',title:'Home'}];
  mocks.initial.drafts = { q1: normalizeDraft({ text: 'A response that must survive.', practiceMode: 'full' }), sp1: normalizeDraft({ transcript: 'A response that must survive.', practiceMode: 'full' }) };
});
afterEach(() => { cleanup(); vi.useRealTimers(); fieldbook = null!; });

test.each(['history page','selected rows','full backup'])('%s hydration serializes saves and preserves newly loaded plans in older queued snapshots',async method=>{
  await mount();
  const pending=defer<unknown>(),writes: StudyState[]=[];
  const historical=makePlan({id:'late-history',dateKey:'2000-01-01',status:'skipped',skill:'vocabulary',kind:'vocabulary',title:'Preserved historical task'});
  const read=method==='history page'?mocks.historyRead:method==='selected rows'?mocks.planRowsRead:mocks.completeRead;
  if(method==='history page') mocks.historyRead.mockReturnValueOnce(pending.promise as ReturnType<typeof mocks.historyRead>);
  else if(method==='selected rows') mocks.planRowsRead.mockReturnValueOnce(pending.promise as ReturnType<typeof mocks.planRowsRead>);
  else mocks.completeRead.mockReturnValueOnce(pending.promise as ReturnType<typeof mocks.completeRead>);
  mocks.saveState.mockImplementation(async snapshot=>{writes.push(structuredClone(snapshot));return true;});
  let loading!: Promise<unknown>,first!: Promise<boolean>,second!: Promise<boolean>;
  await act(async()=>{loading=method==='history page'?fieldbook.loadPlanningHistoryPage({}):method==='selected rows'?fieldbook.ensurePlanningRows(['late-history']):fieldbook.ensureCompleteAccount();});
  await waitFor(()=>expect(read).toHaveBeenCalled());
  await act(async()=>{first=fieldbook.persist(draft=>{draft.settings.dailyMinutes=41;});second=fieldbook.persist(draft=>{draft.settings.dailyMinutes=42;});});
  const writesBeforeHydration=writes.length;
  await act(async()=>{pending.resolve(method==='full backup'?{...mocks.initial,plans:[historical],planningRows:[]}:{rows:[],plans:[historical],total:1,offset:0,ids:[historical.id]});await loading;await first;await second;});
  expect(writesBeforeHydration).toBe(0);
  expect(writes).toHaveLength(2);
  expect(writes.every(snapshot=>snapshot.plans.some(plan=>plan.id===historical.id))).toBe(true);
  expect(fieldbook.state.plans.some(plan=>plan.id===historical.id)).toBe(true);
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=draft.plans.filter(plan=>plan.id!==historical.id);});});
  expect(writes.at(-1)!.plans.some(plan=>plan.id===historical.id)).toBe(false);
});

test('reloading historical rows after a scoped refresh still rebases older queued snapshots',async()=>{
  await mount();
  const historical=makePlan({id:'returned-history',dateKey:'2000-01-01',status:'skipped',skill:'vocabulary',kind:'vocabulary',title:'Returned history'});
  mocks.historyRead.mockResolvedValueOnce({rows:[],plans:[historical],total:1,offset:0,ids:[historical.id]});
  await act(async()=>{await fieldbook.loadPlanningHistoryPage({});});
  mocks.planningRead.mockResolvedValueOnce({settings:fieldbook.state.settings,plans:[],activePlanId:null});
  await act(async()=>{await fieldbook.refreshPlanningState();});
  expect(fieldbook.state.plans).toEqual([]);
  const pending=defer<{rows:unknown[];plans:StudyPlan[];total:number;offset:number;ids:string[]}>();mocks.historyRead.mockReturnValueOnce(pending.promise);
  let loading!: Promise<unknown>,saving!: Promise<boolean>;
  await act(async()=>{loading=fieldbook.loadPlanningHistoryPage({});});
  await waitFor(()=>expect(mocks.historyRead).toHaveBeenCalledTimes(2));
  await act(async()=>{saving=fieldbook.persist(draft=>{draft.settings.dailyMinutes=45;});});
  await act(async()=>{pending.resolve({rows:[],plans:[historical],total:1,offset:0,ids:[historical.id]});await loading;await saving;});
  expect(mocks.saveState.mock.calls.at(-1)![0].plans.map(plan=>plan.id)).toContain(historical.id);
});

test('a snapshot frozen during refresh cannot overwrite the freshly loaded planning baseline',async()=>{
  await mount();const pending=defer<{settings:StudyState['settings'];plans:StudyPlan[];activePlanId:string|null}>();mocks.planningRead.mockReturnValueOnce(pending.promise);
  const error=vi.fn();let refreshing!: Promise<unknown>,saving!: Promise<boolean>;
  await act(async()=>{refreshing=fieldbook.refreshPlanningState();});
  await waitFor(()=>expect(mocks.planningRead).toHaveBeenCalled());
  await act(async()=>{const draft=structuredClone(fieldbook.state);draft.settings.dailyMinutes=45;saving=fieldbook.persistNow(draft,{onError:error});});
  const latest={settings:{...fieldbook.state.settings,dailyMinutes:85},plans:[],activePlanId:null};
  await act(async()=>{pending.resolve(latest);await refreshing;expect(await saving).toBe(false);});
  expect(mocks.saveState).not.toHaveBeenCalled();expect(fieldbook.state.settings.dailyMinutes).toBe(85);
  expect(error).toHaveBeenCalledWith(expect.stringMatching(/schedule was refreshed/));
});

test('speaking draft status distinguishes unsaved, debounce and queue waiting, transport, failure and retry', async () => {
  await mount(); vi.useFakeTimers();
  const [prompt] = speakingPrompts(mocks.initial.speakingTopics[0], '2');
  const blocker = defer(); const transport = defer();
  mocks.saveState.mockReturnValueOnce(blocker.promise).mockReturnValueOnce(transport.promise);
  let unrelated!: Promise<boolean>;
  await act(async () => { unrelated = fieldbook.persist(draft => { draft.settings.dailyMinutes = 75; }); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Current answer' }); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('unsaved');
  await act(async () => { fieldbook.scheduleDraftPersist(); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('pending');
  await act(async () => { await vi.advanceTimersByTimeAsync(1499); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('pending');
  await act(async () => { blocker.resolve(true); await unrelated; await Promise.resolve(); });
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saving');
  await act(async () => { transport.resolve(false); await Promise.resolve(); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('failed');
  await act(async () => { expect(await fieldbook.persistNow()).toBe(true); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
  const count = mocks.saveState.mock.calls.length;
  await act(async () => {
    expect(fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Current answer' })).toBe(false);
    fieldbook.scheduleDraftPersist(); await vi.advanceTimersByTimeAsync(1500);
  });
  expect(mocks.saveState).toHaveBeenCalledTimes(count);
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
});

test('an old speaking acknowledgement cannot report a newer edit saved or change another prompt status', async () => {
  const topic = { id: 'sp1', part: '1', title: 'Home', questions: ['Where?', 'Why?'] };
  mocks.initial.speakingTopics[0] = topic;
  await mount(); vi.useFakeTimers();
  const [first, second] = speakingPrompts(topic, '1');
  const old = defer(); const current = defer();
  mocks.saveState.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  let oldSave!: Promise<boolean>;
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { ...first, transcript: 'First version' }); oldSave = fieldbook.persistNow(); });
  expect(fieldbook.draftSaveStatus('sp1', first.promptKey)).toBe('saving');
  expect(fieldbook.draftSaveStatus('sp1', second.promptKey)).toBe('saved');
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { ...first, transcript: 'Latest version' }); });
  expect(fieldbook.draftSaveStatus('sp1', first.promptKey)).toBe('unsaved');
  await act(async () => { fieldbook.scheduleDraftPersist(); });
  expect(fieldbook.draftSaveStatus('sp1', first.promptKey)).toBe('pending');
  await act(async () => { old.resolve(true); await oldSave; });
  expect(fieldbook.draftSaveStatus('sp1', first.promptKey)).toBe('pending');
  expect(fieldbook.draftSaveStatus('sp1', second.promptKey)).toBe('saved');
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(fieldbook.draftSaveStatus('sp1', first.promptKey)).toBe('saving');
  expect(mocks.saveState.mock.calls[1][0].drafts.sp1.responses![first.promptKey].transcript).toBe('Latest version');
  await act(async () => { current.resolve(true); await Promise.resolve(); });
  expect(fieldbook.draftSaveStatus('sp1', first.promptKey)).toBe('saved');
});

test('speaking debounce waits 1500ms and an unchanged edit neither restarts it nor creates another request', async () => {
  await mount(); vi.useFakeTimers();
  const [prompt] = speakingPrompts(mocks.initial.speakingTopics[0], '2');
  const transport = defer(); mocks.saveState.mockReturnValueOnce(transport.promise);
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Debounced answer' }); fieldbook.scheduleDraftPersist(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('pending');
  await act(async () => {
    expect(fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Debounced answer' })).toBe(false);
    fieldbook.scheduleDraftPersist(); await vi.advanceTimersByTimeAsync(499);
  });
  expect(mocks.saveState).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saving');
  await act(async () => { transport.resolve(true); await Promise.resolve(); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
  await act(async () => { fieldbook.scheduleDraftPersist(); await vi.advanceTimersByTimeAsync(1500); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
});

test('a repeated answer still waits for acknowledgement of its latest edit generation', async () => {
  await mount(); vi.useFakeTimers();
  const [prompt] = speakingPrompts(mocks.initial.speakingTopics[0], '2');
  const old = defer(); const latest = defer();
  mocks.saveState.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
  let oldSave!: Promise<boolean>;
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Repeated answer' }); oldSave = fieldbook.persistNow(); });
  await act(async () => {
    fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Intermediate answer' });
    fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Repeated answer' });
    fieldbook.scheduleDraftPersist();
  });
  await act(async () => { old.resolve(true); await oldSave; });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('pending');
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saving');
  await act(async () => { latest.resolve(true); await Promise.resolve(); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
});

test('a manual save consumes the scheduled draft without a second unchanged autosave', async () => {
  await mount(); vi.useFakeTimers();
  const [prompt] = speakingPrompts(mocks.initial.speakingTopics[0], '2');
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Save this now' }); fieldbook.scheduleDraftPersist(); });
  await act(async () => { expect(await fieldbook.persistNow()).toBe(true); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
});

test('a scheduled timer does not duplicate a manual draft already waiting in the save queue', async () => {
  await mount(); vi.useFakeTimers();
  const [prompt] = speakingPrompts(mocks.initial.speakingTopics[0], '2');
  const blocker = defer(); mocks.saveState.mockReturnValueOnce(blocker.promise);
  let first!: Promise<boolean>; let manual!: Promise<boolean>;
  await act(async () => { first = fieldbook.persistNow(); });
  await act(async () => {
    fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'Queued manual answer' });
    fieldbook.scheduleDraftPersist(); manual = fieldbook.persistNow();
  });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('pending');
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  await act(async () => { blocker.resolve(true); await first; await manual; await Promise.resolve(); });
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
});

test('no-op speaking edits neither dirty their scope nor delay an acknowledged save', async () => {
  await mount();
  const prompt = speakingPrompts(mocks.initial.speakingTopics[0], '2')[0];
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'isolated answer' }); await fieldbook.persistNow(); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
  const before = fieldbook.state.drafts.sp1;
  await act(async () => { expect(fieldbook.setSpeakingDraft('sp1', { ...prompt, transcript: 'isolated answer' })).toBe(false); });
  expect(fieldbook.state.drafts.sp1).toBe(before);
  const pending = defer(); mocks.saveState.mockReturnValueOnce(pending.promise);
  let saving!: Promise<boolean | undefined>; await act(async () => { saving = fieldbook.persist(draft => { draft.settings.dailyMinutes = 75; }); });
  expect(fieldbook.draftSaveStatus('sp1', prompt.promptKey)).toBe('saved');
  await act(async () => { pending.resolve(true); await saving; });
});

test('saving one speaking prompt keeps legacy and sibling drafts and advances to the unsaved prompt', async () => {
  const topic = { id: 'sp2', part: '1', title: 'Home', questions: ['Where do you live?', 'What do you like?'] };
  mocks.initial.speakingTopics[1] = topic;
  const prompts = speakingPrompts(topic, '1');
  mocks.initial.drafts.sp2 = normalizeDraft({ transcript: 'legacy retained', responses: { [prompts[0].promptKey]: { ...prompts[0], transcript: 'first' }, [prompts[1].promptKey]: { ...prompts[1], transcript: 'second' } } });
  await mount();
  await act(async () => { fieldbook.startSpeakingPractice('sp2', '1'); fieldbook.setPendingAttempt({ id: 'prompt-attempt', question: topic, essay: 'first', skill: 'speaking', ...prompts[0] }); });
  await act(async () => { await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); });
  expect(fieldbook.state.drafts.sp2.transcript).toBe('legacy retained');
  expect(fieldbook.speakingDraft('sp2', prompts[1].promptKey).transcript).toBe('second');
  expect(fieldbook.speakingDraft('sp2', prompts[0].promptKey).transcript).toBe('');
  expect(fieldbook.state.sessions[0]).toMatchObject({ ...prompts[0], questionId: 'sp2' });
  expect(currentPath).toBe('/speak'); expect(fieldbook.questionIndex).toBe(1);
});

test('keyed targeted speaking practice narrows completion to its saved prompt snapshot', async () => {
  const topic = { id: 'sp2', part: '1', title: 'Home', questions: ['Where?', 'Why?'] };
  mocks.initial.speakingTopics[1] = topic;
  const prompt = speakingPrompts(topic, '1')[1];
  await mount();
  await act(async () => { expect(await fieldbook.startTargetedPractice(makeAttempt({ id: 'earlier', questionId: 'sp2', skill: 'speaking', essay: 'Focused response', ...prompt }))).toBe(true); });
  expect(fieldbook.state.drafts.sp2.targetPrompt).toEqual(prompt);
  expect(fieldbook.speakingDraft('sp2', prompt.promptKey)).toMatchObject({ transcript: 'Focused response', parentSessionId: 'earlier', ...prompt });
  await act(async () => { fieldbook.setPendingAttempt({ id: 'targeted', question: topic, essay: 'Focused response', skill: 'speaking', ...prompt }); });
  await act(async () => { await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); });
  expect(currentPath).toBe('/review?skill=speaking');
  await act(async () => { fieldbook.startSpeakingPractice('sp2', '1'); });
  expect(fieldbook.state.drafts.sp2.targetPrompt).toBeUndefined();
});

test('a completed plan for another topic cannot advance the speaking question selector', async () => {
  const topic = { id: 'sp2', part: '1', title: 'Home', questions: ['Where?', 'Why?'] };
  mocks.initial.speakingTopics[1] = topic;
  const prompts = speakingPrompts(topic, '1');
  mocks.initial.plans = [makePlan({ id: 'other', skill: 'speaking', kind: 'speaking-p1', status: 'in_progress', startedAt: '2026-10-14T00:00:00Z', target: { type: 'question', skill: 'speaking', questionId: 'missing', mode: 'full', part: '1', prompts } })];
  await mount();
  await act(async () => { fieldbook.startSpeakingPractice('sp2', '1'); fieldbook.setPendingAttempt({ id: 'different-topic', question: topic, essay: 'answer', skill: 'speaking', planId: 'other', practiceMode: 'full', ...prompts[0] }); });
  await act(async () => { await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); });
  expect(fieldbook.state.plans[0].completedPromptKeys).toBeUndefined();
  expect(fieldbook.selectedTopic?.id).toBe('sp2'); expect(fieldbook.questionIndex).toBe(1);
});

test('speaking mock starts with frozen three-stage prompts and progresses only when each group is saved', async () => {
  const short = { id: 'sp2', part: '1', title: 'Home', questions: ['Where?', 'Why?'] };
  const long = { id: 'sp1', part: '2', title: 'Trip', cueCard: 'Describe a trip', part3: ['How?', 'When?'] };
  mocks.initial.speakingTopics = [long, short];
  mocks.initial.plans = [makePlan({ id: 'mock', kind: 'speaking-mock', status: 'pending', skill: 'speaking', target: { type: 'question', skill: 'speaking', questionId: 'sp2', mode: 'timed', part: '1' } })];
  await mount(); await act(async () => { await fieldbook.startPlan('mock'); });
  const plan = () => {
    const found = fieldbook.state.plans.find(row => row.id === 'mock');
    if (!found) throw new Error('missing mock');
    return found;
  };
  expect(plan().speakingGroups?.p3?.prompts).toHaveLength(2);
  const firstGroup = structuredClone(questionTarget(plan()).prompts!);
  const save = async (question: typeof short | typeof long, prompt: (typeof firstGroup)[number]) => {
    await act(async () => { fieldbook.setPendingAttempt({ id: crypto.randomUUID(), question, ...prompt, essay: 'Answer', skill: 'speaking', planId: 'mock', practiceMode: 'timed' }); });
    await act(async () => { await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); });
  };
  await save(short, firstGroup[0]); expect(plan().stage || 'p1').toBe('p1'); expect(fieldbook.questionIndex).toBe(1);
  await save(short, firstGroup[1]); expect(plan().stage).toBe('p2'); expect(fieldbook.deskPart).toBe('2');
  await save(long, questionTarget(plan()).prompts![0]); expect(plan().stage).toBe('p3'); expect(fieldbook.deskPart).toBe('3');
  const thirdGroup = structuredClone(questionTarget(plan()).prompts!);
  await save(long, thirdGroup[0]); expect(plan().status).toBe('in_progress');
  await save(long, thirdGroup[1]); expect(plan().status).toBe('completed'); expect(currentPath).toBe('/review?skill=speaking&completedPlan=mock');
});

test('targeted practice protects an existing draft when replacement is declined', async () => {
  await mount();
  const before = structuredClone(fieldbook.state.drafts.q1);
  let operation!: Promise<boolean>;
  await act(async () => { operation = fieldbook.startTargetedPractice(makeAttempt({ id: 'original', skill: 'writing', questionId: 'q1', essay: 'Original answer', practiceMode: 'timed' })); });
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await act(async () => { expect(await operation).toBe(false); });
  expect(fieldbook.state.drafts.q1).toEqual(before);
  expect(currentPath).toBe('/');
});

test('declining practice departure prevents any targeted draft mutation or save', async () => {
  await mount();
  const before = structuredClone(fieldbook.state.drafts.q1);
  const guard = (event: Event) => event.preventDefault();
  document.addEventListener('fieldbook:before-navigate', guard);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    await act(async () => {
      expect(await fieldbook.startTargetedPractice(makeAttempt({ id: 'original', skill: 'writing', questionId: 'q1', essay: 'Original answer' }))).toBe(false);
    });
    expect(fieldbook.state.drafts.q1).toEqual(before);
    expect(mocks.saveState).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  } finally { document.removeEventListener('fieldbook:before-navigate', guard); confirm.mockRestore(); }
});

test('a deferred departure starts targeted practice only after the guard proceeds', async () => {
  mocks.initial.drafts = {};
  await mount();
  let proceed!: () => void;
  const guard = (event: Event) => { event.preventDefault(); proceed = (event as CustomEvent<{ proceed: () => void }>).detail.proceed; };
  document.addEventListener('fieldbook:before-navigate', guard);
  try {
    await act(async () => {
      expect(await fieldbook.startTargetedPractice(makeAttempt({ id: 'original', skill: 'writing', questionId: 'q1', essay: 'Original answer' }))).toBe(false);
    });
    expect(mocks.saveState).not.toHaveBeenCalled();
    await act(async () => { proceed(); });
    await waitFor(() => expect(currentPath).toBe('/write'));
    expect(fieldbook.state.drafts.q1.parentSessionId).toBe('original');
  } finally { document.removeEventListener('fieldbook:before-navigate', guard); }
});

test('a timed original stays immutable while its targeted correction retries as untimed full writing', async () => {
  const original = makeAttempt({ id: 'original', skill: 'writing', questionId: 'q1', essay: 'Original answer', practiceMode: 'timed' });
  mocks.initial.sessions = [original];
  mocks.initial.errors = [{ id: 'mistake', code: 'TA', text: 'State trend', sourceSessionId: 'original', sourceAssessmentId: null, reviewCount: 0, lastReviewedAt: null, nextReviewAt: null, resolved: false }];
  await mount();
  mocks.saveState.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  let operation!: Promise<boolean>;
  await act(async () => { operation = fieldbook.startTargetedPractice(original, 'mistake'); });
  fireEvent.click(await screen.findByRole('button', { name: 'Replace draft' }));
  await act(async () => { expect(await operation).toBe(false); });
  expect(currentPath).toBe('/');
  expect(recoveredDraft(mocks.owner, 'q1')).toMatchObject({ text: 'Original answer', practiceMode: 'full', parentSessionId: 'original', targetErrorIds: ['mistake'] });
  await act(async () => { expect(await fieldbook.startTargetedPractice(original, 'mistake')).toBe(true); });
  expect(currentPath).toBe('/write');
  expect(fieldbook.currentDeskMode()).toBe('full');
  expect(fieldbook.state.sessions.find(session => session.id === 'original')?.practiceMode).toBe('timed');
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('historical paragraph practice remains editable in its original mode', async () => {
  mocks.initial.drafts = {};
  await mount();
  await act(async () => { await fieldbook.startTargetedPractice(makeAttempt({ id: 'original', skill: 'writing', questionId: 'q1', essay: 'My practice paragraph.', practiceMode: 'body' })); });
  expect(fieldbook.state.drafts.q1.sections?.paragraph).toBe('My practice paragraph.');
  expect(fieldbook.currentDeskMode()).toBe('body');
});

test('replacing identical draft text with different targets requires consent and rechecks provenance', async () => {
  const source = makeAttempt({ id: 'original', essay: 'Same text.' });
  mocks.initial.sessions = [source];
  mocks.initial.drafts.q1 = normalizeDraft({ text: source.essay, practiceMode: 'full', parentSessionId: 'other' });
  await mount();
  let operation!: Promise<boolean>;
  await act(async () => { operation = fieldbook.startTargetedPractice(source); });
  const confirm = await screen.findByRole('button', { name: 'Replace draft' });
  await act(async () => { fieldbook.setWritingDraft('q1', source.essay, { parentSessionId: 'concurrent' }); });
  fireEvent.click(confirm);
  await act(async () => { expect(await operation).toBe(false); });
  expect(fieldbook.state.drafts.q1.parentSessionId).toBe('concurrent');
  expect(currentPath).toBe('/');
});

test('an unverified edit cannot seed a targeted writing draft', async () => {
  const source = makeAttempt({ id: 'original', essay: 'Saved response.' });
  mocks.initial.sessions = [source];
  mocks.initial.errors = [{ id: 'missing-error-0', code: 'TR', text: 'Different essay.', sourceSessionId: 'original', sourceAssessmentId: 'missing', reviewCount: 0, lastReviewedAt: null, nextReviewAt: null, resolved: false }];
  await mount();
  const before = structuredClone(fieldbook.state.drafts);
  await act(async () => { expect(await fieldbook.startTargetedPractice(source, 'missing-error-0')).toBe(false); });
  expect(fieldbook.state.drafts).toEqual(before);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test.each([
  ['another question', 'q2', 'Updated answer.', 'parent'],
  ['unrelated submission', 'q1', 'Updated answer.', null],
  ['unchanged copy', 'q1', 'Original answer.', 'parent'],
] as const)('a stale correction on %s cannot complete its review plan', async (_label, questionId, essay, parentSessionId) => {
  const error = 'old-mistake';
  mocks.initial.sessions = [makeAttempt({ id: 'parent', questionId, essay: 'Original answer.' })];
  mocks.initial.errors = [{ id: error, code: 'TR', text: 'Explain the cause.', sourceSessionId: 'parent', sourceAssessmentId: null, reviewCount: 0, lastReviewedAt: null, nextReviewAt: null, resolved: false }];
  mocks.initial.plans = [makePlan({ id: 'review', kind: 'review', skill: 'writing', status: 'in_progress', startedAt: '2026-10-20T09:00:00Z', target: { type: 'error-review', errorIds: [error] } })];
  mocks.initial.activePlanId = 'review';
  mocks.statuses = { plans: 'ready', profile: 'ready', drafts: 'ready', sessions: 'ready', errors: 'ready' };
  await mount('/write');
  await act(async () => {
    fieldbook.setPendingAttempt({ id: 'copy', skill: 'writing', essay, question: mocks.initial.questions[0], practiceMode: 'full', parentSessionId, targetErrorIds: [error], reviewErrorId: error });
  });
  await act(async () => { await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); });
  expect(fieldbook.state.errors[0].reviewCount).toBe(0);
  expect(fieldbook.state.plans[0].status).toBe('in_progress');
  if (questionId === 'q2' || !parentSessionId) expect(fieldbook.state.sessions[1]).toMatchObject({ parentSessionId: null, targetErrorIds: [] });
});

test('feedback import cannot mutate a new account after a delayed complete-account read', async () => {
  await mount();
  const pending = defer<StudyState>(); mocks.completeRead.mockImplementationOnce(() => pending.promise);
  let operation!: Promise<{ saved: boolean }>;
  await act(async () => { operation = fieldbook.importFeedback('overall: 6.5\n\n## Candidate response\nAn old account response.', 'feedback.md'); });
  await waitFor(() => expect(mocks.completeRead).toHaveBeenCalled());
  mocks.owner = 'account-2';
  await act(async () => { pending.resolve(mocks.initial); expect((await operation).saved).toBe(false); });
  expect(mocks.saveState).not.toHaveBeenCalled();
  expect(fieldbook.state.assessments).toHaveLength(0);
});

const drillFile = `review_contract_version: writing3
skill: writing
session_id: drill
question_id: q1
task: Task 1
practice_mode: overview
overall: unscored

## Candidate response
Sales rose.

## Summary
Include the other group.

## Edits
| Sales rose. | Sales rose while costs fell. | Compare the groups. | TA |
`;

test('failed feedback import can retry the same atomic correction and plan change without publishing unsaved data', async () => {
  mocks.initial.sessions = [makeAttempt({ id: 'drill', essay: 'Sales rose.', practiceMode: 'overview' })];
  mocks.initial.plans = [makePlan({ id: 'pending', dateKey: '2099-10-12', title: 'Pending', kind: '2', target: undefined as unknown as StudyPlan['target'] })];
  mocks.statuses = { plans: 'ready', profile: 'ready', drafts: 'ready', sessions: 'ready', errors: 'ready', assessments: 'ready' };
  await mount('/review');
  const before = structuredClone(fieldbook.state.plans);
  mocks.saveState.mockClear().mockResolvedValueOnce(false);
  await act(async () => { expect((await fieldbook.importFeedback(drillFile, 'drill.md')).saved).toBe(false); });
  expect(fieldbook.state.plans).toEqual(before);
  expect(fieldbook.state.assessments).toHaveLength(0);
  expect(fieldbook.state.errors).toHaveLength(0);
  expect(fieldbook.state.sessions[0].assessmentId).toBeNull();
  const pending = defer();
  mocks.saveState.mockReturnValueOnce(pending.promise);
  let retry!: Promise<{ saved: boolean }>;
  await act(async () => { retry = fieldbook.importFeedback(drillFile, 'drill.md'); });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(2));
  await act(async () => { fieldbook.setWritingDraft('q1', 'A concurrent edit.'); });
  expect(fieldbook.state.assessments).toHaveLength(0);
  await act(async () => { pending.resolve(true); expect((await retry).saved).toBe(true); });
  expect(fieldbook.state.plans[0]).toMatchObject({ deskMode: 'overview', kind: '1' });
  expect(fieldbook.state.errors).toHaveLength(1);
  expect(fieldbook.state.assessments).toHaveLength(1);
  expect(fieldbook.state.drafts.q1.text).toBe('A concurrent edit.');
  const [first, second] = mocks.saveState.mock.calls;
  expect(first[0].assessments).toEqual(second[0].assessments);
  for (const call of [first, second]) {
    expect(call[2]?.collections).toContain('plans');
    expect(call[2]?.collections).not.toContain('drafts');
  }
  await act(async () => { expect((await fieldbook.importFeedback(drillFile, 'again.md')).saved).toBe(true); });
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
});

test('a delayed import acknowledgement cannot publish a report to a new account', async () => {
  mocks.initial.sessions = [makeAttempt({ id: 'drill', essay: 'Sales rose.', practiceMode: 'overview' })];
  await mount('/review');
  const pending = defer();
  mocks.saveState.mockClear().mockReturnValueOnce(pending.promise);
  let importing!: Promise<{ saved: boolean }>;
  await act(async () => { importing = fieldbook.importFeedback(drillFile, 'drill.md'); });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(1));
  mocks.owner = 'account-2';
  await act(async () => { pending.resolve(true); expect((await importing).saved).toBe(false); });
  expect(fieldbook.state.assessments).toHaveLength(0);
  expect(fieldbook.state.errors).toHaveLength(0);
});

test('fresh speaking practice follows the selected topic part and preserves an explicit Part 3', async () => {
  mocks.initial.speakingTopics.reverse();
  await mount();
  expect(fieldbook.selectedTopic?.id).toBe('sp2');
  expect(fieldbook.deskPart).toBe('1');
  await act(async () => { fieldbook.setSelectedTopicId('sp1'); fieldbook.setDeskPart('3'); });
  expect(fieldbook.deskPart).toBe('3');
  await act(async () => { fieldbook.setSpeakingDraft('sp1', { transcript: 'New answer.' }); });
  expect(fieldbook.deskPart).toBe('3');
});

test('base hydration opens workspace without loading account modules and later module load keeps live settings', async () => {
  mocks.statuses = { profile: 'ready', plans: 'ready', drafts: 'ready', sessions: 'unloaded', vocabulary: 'unloaded', examAttempts: 'unloaded' };
  const pending = defer<ModuleReadResult>();
  mocks.moduleRead.mockImplementation(() => pending.promise);
  await mount();
  expect(mocks.moduleRead).not.toHaveBeenCalled();
  let request!: Promise<StudyState>;
  await act(async () => { request = fieldbook.ensureAccountModule('productive'); });
  await act(async () => { fieldbook.persist(draft => { draft.settings.dailyMinutes = 75; }); });
  await act(async () => { pending.resolve({ data: { sessions: [makeAttempt({id:'late', essay:'Loaded history'})], assessments: [], errors: [], stories: [] }, statuses: {} }); await request; });
  expect(fieldbook.state.settings.dailyMinutes).toBe(75);
  expect(fieldbook.state.sessions[0].id).toBe('late');
  expect(fieldbook.moduleStatus.productive).toBe('ready');
});

test('productive draft hydration merges saved drafts without replacing edits made while loading', async () => {
  mocks.initial.drafts = {};
  mocks.statuses = {profile:'ready',plans:'ready',drafts:'unloaded',sessions:'unloaded'};
  const pending = defer<ModuleReadResult>();
  mocks.moduleRead.mockImplementationOnce(() => pending.promise);
  await mount();
  let request!: Promise<StudyState>;
  await act(async () => { request = fieldbook.ensureAccountModule('productive'); });
  await act(async () => { fieldbook.setWritingDraft('q1', 'Live local answer'); });
  await act(async () => {
    pending.resolve({data:{sessions:[],assessments:[],errors:[],stories:[],drafts:{q1:normalizeDraft({text:'Older remote answer'}),q2:normalizeDraft({text:'Saved second answer'})}},statuses:{}});
    await request;
  });
  expect(fieldbook.state.drafts.q1.text).toBe('Live local answer');
  expect(fieldbook.state.drafts.q2.text).toBe('Saved second answer');
  expect(fieldbook.draftSaveStatus('q1')).toBe('unsaved');
  expect(fieldbook.draftSaveStatus('q2')).toBe('saved');
});

test('a settings save before productive hydration preserves local recovery and defers its comparison', async () => {
  mocks.initial.drafts = {};
  mocks.statuses = {profile:'ready',plans:'ready',drafts:'unloaded',sessions:'unloaded'};
  const recovery = {q1:normalizeDraft({text:'Recovered local answer'})};
  writeDraftRecovery(mocks.owner, recovery);
  await mount('/settings/schedule');
  expect(fieldbook.recoveryDrafts).toBeNull();
  await act(async () => { await fieldbook.persist(draft => { draft.settings.dailyMinutes = 45; }); });
  expect(readDraftRecovery(mocks.owner)?.drafts).toEqual(recovery);
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections).not.toContain('drafts');
  mocks.moduleRead.mockResolvedValueOnce({data:{sessions:[],assessments:[],errors:[],stories:[],drafts:{q1:normalizeDraft({text:'Older cloud answer'})}},statuses:{}});
  await act(async () => { await fieldbook.ensureAccountModule('productive'); });
  expect(fieldbook.state.drafts.q1.text).toBe('Older cloud answer');
  expect(fieldbook.recoveryDrafts).toEqual(recovery);
});

test('delayed writing hydration keeps untouched saved sections while preserving a local section edit', async () => {
  mocks.initial.drafts = {};
  mocks.statuses = {profile:'ready',plans:'ready',drafts:'unloaded',sessions:'unloaded'};
  const pending = defer<ModuleReadResult>(); mocks.moduleRead.mockImplementationOnce(() => pending.promise);
  await mount(); let request!: Promise<StudyState>;
  await act(async () => { request = fieldbook.ensureAccountModule('productive'); });
  await act(async () => { fieldbook.setWritingDraft('q1', 'New overview', {sections:{overview:'New overview'}}); });
  const cloud = normalizeDraft({text:'Saved introduction',sections:{intro:'Saved introduction',overview:'Old overview'}});
  await act(async () => { pending.resolve({data:{sessions:[],assessments:[],errors:[],stories:[],drafts:{q1:cloud}},statuses:{}}); await request; });
  expect(fieldbook.state.drafts.q1.sections?.intro).toBe('Saved introduction');
  expect(fieldbook.state.drafts.q1.sections?.overview).toBe('New overview');
  expect(fieldbook.state.drafts.q1.text).toBe('New overview');
});

test('delayed productive drafts preserve a saved speaking sibling while keeping the edited response', async () => {
  mocks.initial.drafts = {};
  mocks.statuses = {profile:'ready',plans:'ready',drafts:'unloaded',sessions:'unloaded'};
  const [first, second] = speakingPrompts({id:'home',part:'1',title:'Home',questions:['Where do you live?','What do you like about it?']}, '1');
  const pending = defer<ModuleReadResult>();
  mocks.moduleRead.mockImplementationOnce(() => pending.promise);
  await mount(); let request!: Promise<StudyState>;
  await act(async () => { request = fieldbook.ensureAccountModule('productive'); });
  await act(async () => { fieldbook.setSpeakingDraft('sp1', {...first,transcript:'New first answer'}); });
  const cloud = normalizeDraft({responses:{[first.promptKey]:{...first,transcript:'Old first answer'},[second.promptKey]:{...second,transcript:'Saved second answer'}}});
  await act(async () => { pending.resolve({data:{sessions:[],assessments:[],errors:[],stories:[],drafts:{sp1:cloud}},statuses:{}}); await request; });
  expect(fieldbook.speakingDraft('sp1',first.promptKey).transcript).toBe('New first answer');
  expect(fieldbook.speakingDraft('sp1',second.promptKey).transcript).toBe('Saved second answer');
});

test('pending module results cannot merge into a different account', async () => {
  mocks.statuses = { sessions: 'unloaded', vocabulary: 'unloaded', examAttempts: 'unloaded' };
  const pending = defer<ModuleReadResult>(); mocks.moduleRead.mockImplementation(() => pending.promise);
  await mount(); let request!: Promise<boolean | StudyState>;
  await act(async () => { request = fieldbook.ensureAccountModule('productive').catch(() => false); });
  mocks.owner = 'account-2';
  await act(async () => { pending.resolve({data:{sessions:[makeAttempt({id:'account-1-only'})]},statuses:{}}); await request; });
  expect(fieldbook.state.sessions.some(row=>row.id==='account-1-only')).toBe(false);
});

test('an old account read cannot prepare teaching identities for its replacement account', async () => {
  mocks.statuses = emptyCollectionStatuses();
  const saved = structuredClone(VOCABULARY_CATALOG.entries.slice(0, 1));
  const pending = defer<ModuleReadResult>(); mocks.moduleRead.mockImplementationOnce(() => pending.promise);
  await mount(); let request!: Promise<boolean | StudyState>;
  await act(async () => { request = fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[0].id]}).catch(() => false); });
  mocks.owner = 'account-2';
  await act(async () => { pending.resolve({data:{vocabulary:saved},statuses:{}}); await request; });
  expect(mocks.teachingRead).not.toHaveBeenCalled();
  mocks.moduleRead.mockResolvedValueOnce({data:{vocabulary:saved},statuses:{}});
  await act(async () => { await fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[0].id]}); });
  expect(mocks.teachingRead).toHaveBeenCalledWith({entryIds:[saved[0].id],allowMissingEntryIds:true});
  expect(fieldbook.state.vocabulary).toHaveLength(1);
});

test('reading and due listening plans open their own workspaces and save linked completion', async () => {
  mocks.initial.plans = [makePlan({ id: 'reading-plan', skill: 'reading', kind: 'reading-practice', status: 'pending', target: { type: 'section', skill: 'reading', sectionId: 'part', mode: 'practice' } }), makePlan({ id: 'listening-plan', skill: 'listening', kind: 'listening-intensive', status: 'pending', target: { type: 'intensive', skill: 'listening', sectionId: 'part', sentenceId: 'sentence' } })];
  await mount();
  await act(async () => { await fieldbook.startPlan('reading-plan'); });
  const readingPath = currentPath;
  const readingUrl = new URL(currentPath, 'https://fieldbook.local');
  expect(readingUrl.pathname).toBe('/reading/part');
  expect(readingUrl.searchParams.get('planId')).toBe('reading-plan');
  expect(readingUrl.searchParams.get('questions')).toBe('["q"]');
  expect(readingUrl.searchParams.get('returnTo')).toBe('/#task-reading-plan');
  expect(fieldbook.state.settings.activeSkill).toBe('reading');
  const now = new Date().toISOString();
  await act(async () => {
    const draft = structuredClone(fieldbook.stateRef.current);
    draft.examAttempts.push(makeExamAttempt({ id: 'exam', planId:'reading-plan', skill: 'reading', mode:'practice', status: 'completed', startedAt: now, completedAt: now, sectionIds: ['part'],responses:{q:'answer'},questionSnapshot:[makeExamQuestion({id:'q'})] }));
    // A real submission also has a grade or an explicit pending-key entry.
    draft.examAttempts.at(-1)!.results = { q: false };
    await fieldbook.persistNow(draft);
  });
  expect(fieldbook.state.plans.find(plan => plan.id === 'reading-plan')).toMatchObject({ status: 'completed', linkedSessionId: 'exam' });
  expect(fieldbook.state.activePlanId).toBeNull();
  mocks.examSectionsRead.mockResolvedValue({sections:[{id:'part',skill:'listening',status:'ready',sentences:[{id:'sentence'}]}],questions:[{id:'q',sectionId:'part'}]});
  await act(async () => { await fieldbook.startPlan('listening-plan'); });
  const listeningUrl = new URL(currentPath, 'https://fieldbook.local');
  expect(listeningUrl.pathname).toBe('/listening/intensive/part');
  expect(listeningUrl.searchParams.get('sentence')).toBe('sentence');
  expect(listeningUrl.searchParams.get('planId')).toBe('listening-plan');
  expect(listeningUrl.searchParams.get('returnTo')).toBe(readingPath);
  expect(fieldbook.state.settings.activeSkill).toBe('listening');
  await act(async () => {
    const draft = structuredClone(fieldbook.stateRef.current);
    draft.intensiveSessions.push(makeIntensive({ id: 'intensive', planId:'listening-plan', sectionId: 'part', sentenceId: 'sentence', completedAt: new Date().toISOString(), stage: 6 }));
    await fieldbook.persistNow(draft);
  });
  expect(fieldbook.state.plans.find(plan => plan.id === 'listening-plan')).toMatchObject({ status: 'completed', linkedSessionId: 'intensive' });
});

test.each(['current', 'legacy'])('starting a %s due sentence task retains short-review completion and its identity', async version => {
  vi.useFakeTimers({toFake:['Date']}); vi.setSystemTime(new Date('2026-10-13T12:00:00'));
  mocks.initial.settings.days=[1,2,3,4,5,6,7]; mocks.initial.settings.skills=['listening'];
  mocks.initial.intensiveSessions=[makeIntensive({id:'due',sectionId:'part',sentenceId:'sentence',stage:6,completedAt:'2026-10-01',nextReviewAt:'2026-10-02',dictationResult:'partial'})];
  ensureUnifiedPlans(mocks.initial,undefined,new Date());
  const planned=mocks.initial.plans.find(plan=>plan.target.type==='intensive'&&plan.target.reviewMode==='listening-check')!;
  if(version==='legacy') { delete intensiveTarget(planned).reviewMode; planned.status='in_progress'; planned.startedAt=new Date().toISOString(); }
  mocks.examSectionsRead.mockResolvedValue({sections:[{id:'part',skill:'listening',status:'ready',sentences:[{id:'sentence'}]}],questions:[{id:'q',sectionId:'part'}]});
  await mount('/planning');
  await act(async()=>{expect(await fieldbook.startPlan(planned.id)).toBe(true);});
  expect(intensiveTarget(fieldbook.state.plans.find(plan=>plan.id===planned.id)!).reviewMode).toBe('listening-check');
  await act(async()=>{await fieldbook.ensureUnifiedPlans();});
  expect(fieldbook.state.plans.filter(plan=>plan.target.type==='intensive'&&plan.target.sectionId==='part'&&plan.target.sentenceId==='sentence')).toHaveLength(1);
  await act(async()=>{
    const draft=structuredClone(fieldbook.stateRef.current);
    draft.intensiveSessions[0].listeningReviews=[{reviewedAt:new Date(Date.now()+1000).toISOString(),planId:planned.id,selfRating:4}];
    await fieldbook.persistNow(draft);
  });
  expect(fieldbook.state.plans.find(plan=>plan.id===planned.id)).toMatchObject({status:'completed',linkedSessionId:'due'});
});

test.each(['reading','listening'] as const)('starting a %s plan keeps the Planning view and task anchor in its return URL', async skill => {
  const id = `${skill}-planned-origin`;
  mocks.initial.plans = [makePlan({ id, kind: `${skill}-practice`, skill, status: 'pending', target: { type: 'section', skill, sectionId: 'part', mode: 'practice' } })];
  mocks.examSectionsRead.mockResolvedValue({sections:[{id:'part',skill,status:'ready'}],questions:[{id:'q',sectionId:'part'}]});
  await mount('/planning?view=waiting');
  await act(async () => { await fieldbook.startPlan(id); });
  const destination = new URL(currentPath, 'https://fieldbook.local');
  expect(destination.pathname).toBe(`/${skill}/part`);
  expect(destination.searchParams.get('returnTo')).toBe(`/planning?view=waiting#task-${id}`);
});

test('opening a completed Listening plan retains Planning as its results return destination', async () => {
  mocks.initial.plans = [makePlan({ id:'done-listening', kind:'listening-practice', skill:'listening', status:'completed', linkedSessionId:'saved-attempt', target: { type: 'section', skill: 'listening', sectionId: 'part', mode: 'practice' } })];
  await mount('/planning?view=history');
  await act(async () => { await fieldbook.startPlan('done-listening'); });
  const destination = new URL(currentPath, 'https://fieldbook.local');
  expect(destination.pathname).toBe('/listening/review/saved-attempt');
  expect(destination.searchParams.get('planId')).toBe('done-listening');
  expect(destination.searchParams.get('returnTo')).toBe('/planning?view=history#task-done-listening');
});

test('vocabulary module corrections save only learning states and retain live drafts', async () => {
  mocks.statuses = { profile: 'ready', plans: 'ready', drafts: 'ready', vocabulary: 'unloaded', vocabularyStates: 'unloaded' };
  const remote = emptyState();
  const entry = addWord(remote, { term: 'colour' });
  recordVocabularyReview(remote, { entryId: entry.id, mode: 'dictation', result: 'failure', response: 'color' });
  const pending = defer<ModuleReadResult>();
  mocks.moduleRead.mockImplementationOnce(() => pending.promise);
  await mount();
  let request!: Promise<StudyState>;
  await act(async () => { request = fieldbook.ensureAccountModule('vocabularyCore', { entryIds: [] }); });
  await act(async () => { fieldbook.setWritingDraft('q1', 'Draft in progress'); });
  await act(async () => {
    mocks.statuses = { ...mocks.statuses, vocabulary: 'ready', vocabularyStates: 'ready' };
    const { vocabulary, vocabularyStates, vocabularyReviews } = remote;
    pending.resolve({ data: { vocabulary, vocabularyStates, vocabularyReviews }, statuses: {} });
    await request;
  });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(1));
  expect(mocks.saveState.mock.calls[0][2]?.collections).toEqual(['vocabularyStates']);
  expect(fieldbook.state.drafts.q1.text).toBe('Draft in progress');
  expect(recoveredDraft('account-1', 'q1')?.text).toBe('Draft in progress');
  expect(fieldbook.state.vocabularyStates[0].wrong.active).toBe(false);
  expect(fieldbook.state.vocabularyReviews).toEqual(remote.vocabularyReviews);
});

test('hydration persists proven regional wrong corrections and keeps failed-save recovery', async () => {
  const entry = addWord(mocks.initial, { term: 'colour' });
  recordVocabularyReview(mocks.initial, { entryId: entry.id, mode: 'dictation', result: 'failure', response: 'color' });
  const originalReviews = JSON.stringify(mocks.initial.vocabularyReviews);
  mocks.saveState.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await mount();
  await waitFor(() => expect(fieldbook.saveFailed).toBe(true));
  expect(fieldbook.state.vocabularyStates[0].wrong.active).toBe(false);
  expect(JSON.stringify(fieldbook.state.vocabularyReviews)).toBe(originalReviews);
  await act(async () => { expect(await fieldbook.persistNow()).toBe(true); });
  expect(fieldbook.saveFailed).toBe(false);
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
});

test('failed completion preserves the modal, live draft, and recovery, and retries stable error ids', async () => {
  await mount();
  await prepareCompletion();
  mocks.saveState.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const fields = { focus: 'Data', next: 'Try again', errors: 'TA-DATA incorrect figure; GRA-PREP wrong preposition' };
  await act(async () => { expect(await fieldbook.saveAttempt(true, fields)).toBe(false); });
  const first = mocks.saveState.mock.calls[0][0];
  expect(fieldbook.modal).toBe('save');
  expect(fieldbook.pendingAttempt?.id).toBe('attempt-1');
  expect(fieldbook.state.sessions).toHaveLength(0);
  expect(fieldbook.state.drafts.q1.text).toBe('A response that must survive.');
  expect(recoveredDraft('account-1', 'q1')?.text).toBe('A response that must survive.');
  expect(mocks.downloadFile).not.toHaveBeenCalled();
  await act(async () => { await fieldbook.saveAttempt(true, fields); });
  const second = mocks.saveState.mock.calls[1][0];
  expect(second.errors.map(error => error.id)).toEqual(first.errors.map(error => error.id));
  expect(second.errors.map(error => error.text)).toEqual(['incorrect figure', 'wrong preposition']);
  expect(fieldbook.state.sessions).toHaveLength(1);
  expect(fieldbook.state.sessions[0]).toMatchObject({ id: 'attempt-1', practiceMode: 'full', targetErrorIds: [] });
  expect(fieldbook.state.errors).toHaveLength(2);
  expect(fieldbook.modal).toBeNull();
  expect(fieldbook.pendingAttempt).toBeNull();
  expect(readDraftRecovery('account-1')).toBeNull();
  expect(mocks.downloadFile).toHaveBeenCalledTimes(1);
});

test('delayed speaking completion cancels scheduled autosave and retains recovery until commit', async () => {
  await mount();
  vi.useFakeTimers();
  await act(async () => {
    fieldbook.setSpeakingDraft('sp1', { transcript: 'A response that must survive.', practiceMode: 'full' });
    fieldbook.scheduleDraftPersist();
  });
  await prepareCompletion('speaking');
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  let completion!: Promise<boolean | undefined>;
  await act(async () => { completion = fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); await Promise.resolve(); });
  expect(recoveredDraft('account-1', 'sp1')?.transcript).toBe('A response that must survive.');
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
  expect(fieldbook.state.sessions).toHaveLength(0);
  await act(async () => { pending.resolve(true); await completion; });
  expect(fieldbook.state.sessions).toHaveLength(1);
  expect(fieldbook.state.sessions[0].id).toBe('attempt-1');
  expect(fieldbook.state.drafts.sp1.transcript).toBe('');
  expect(readDraftRecovery('account-1')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
});

test('starting a targeted plan seeds the chosen draft with its mode and all target errors', async () => {
  mocks.initial.plans = [makePlan({ id: 'target-plan', kind: '1', dateKey: '2099-01-01', origin: 'manual', status: 'pending', questionId: 'q1', deskMode: 'overview', targetErrorIds: ['error-a', 'error-b'] })];
  await mount(); vi.useFakeTimers();
  await act(async () => { fieldbook.startPlan('target-plan'); });
  expect(fieldbook.state.drafts.q1).toMatchObject({ text: 'A response that must survive.', practiceMode: 'overview', targetErrorIds: ['error-a', 'error-b'] });
  expect(fieldbook.state.activePlanId).toBe('target-plan');
  expect(fieldbook.draftSaveStatus('q1')).toBe('pending');
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(fieldbook.draftSaveStatus('q1')).toBe('saved');
  expect(mocks.saveState.mock.lastCall?.[2]).toMatchObject({ collections: ['drafts'] });
});

test('a newer draft edit survives a delayed completion snapshot', async () => {
  await mount();
  await prepareCompletion();
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  let completion!: Promise<boolean | undefined>;
  await act(async () => { completion = fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); await Promise.resolve(); });
  await act(async () => {
    fieldbook.closeModal();
    fieldbook.setSpeakingDraft('sp1', { transcript: 'Newer work on another practice.' });
  });
  expect(recoveredDraft('account-1', 'sp1')?.transcript).toBe('Newer work on another practice.');
  await act(async () => { pending.resolve(true); await completion; });
  expect(fieldbook.state.sessions).toHaveLength(1);
  expect(fieldbook.state.drafts.sp1.transcript).toBe('Newer work on another practice.');
});

test('edits during every completion merge stay live and recoverable until their own acknowledgement', async () => {
  const topic = { id: 'sp2', part: '1', title: 'Home', questions: ['Where?', 'Why?'] };
  mocks.initial.speakingTopics[1] = topic;
  const prompts = speakingPrompts(topic, '1');
  mocks.initial.drafts.sp2 = normalizeDraft({ responses: { [prompts[0].promptKey]: { ...prompts[0], transcript: 'first answer' }, [prompts[1].promptKey]: { ...prompts[1], transcript: 'sibling answer' } } });
  await mount();
  await act(async () => { fieldbook.setPendingAttempt({ id: 'merged-attempt', question: topic, essay: 'first answer', skill: 'speaking', ...prompts[0] }); });
  const first = defer(); const second = defer(); const third = defer();
  mocks.saveState.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
  let completion!: Promise<boolean | undefined>;
  await act(async () => { completion = fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' }); });
  await act(async () => { fieldbook.closeModal(); fieldbook.setSpeakingDraft(topic.id, { ...prompts[1], transcript: 'edit during first save' }); });
  await act(async () => { first.resolve(true); });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(2));
  await act(async () => { fieldbook.setSpeakingDraft(topic.id, { ...prompts[1], transcript: 'latest edit during merge save' }); });
  await act(async () => { second.resolve(true); });
  expect(fieldbook.speakingDraft(topic.id, prompts[1].promptKey).transcript).toBe('latest edit during merge save');
  expect(recoveredDraft('account-1', 'sp2')?.responses?.[prompts[1].promptKey]?.transcript).toBe('latest edit during merge save');
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(3));
  expect(mocks.saveState.mock.calls[2][0].drafts.sp2.responses![prompts[1].promptKey].transcript).toBe('latest edit during merge save');
  await act(async () => { third.resolve(true); await completion; });
  expect(fieldbook.speakingDraft(topic.id, prompts[0].promptKey).transcript).toBe('');
  expect(fieldbook.speakingDraft(topic.id, prompts[1].promptKey).transcript).toBe('latest edit during merge save');
  expect(fieldbook.state.sessions.filter(session => session.id === 'merged-attempt')).toHaveLength(1);
  expect(readDraftRecovery('account-1')).toBeNull();
});

test('queued saves keep account A work from executing after ownership changes to B', async () => {
  await mount();
  const first = defer();
  mocks.saveState.mockImplementationOnce(() => first.promise).mockResolvedValue(true);
  await act(async () => { fieldbook.persist((draft) => { draft.drafts.q1.text = 'Account A'; }); await Promise.resolve(); });
  mocks.owner = 'account-2';
  await act(async () => { fieldbook.persist((draft) => { draft.drafts.q1.text = 'Account B'; }); await Promise.resolve(); });
  await act(async () => { first.resolve(true); await Promise.resolve(); });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(2));
  expect(mocks.saveState.mock.calls[0][0].drafts.q1.text).toBe('Account A');
  expect(mocks.saveState.mock.calls[1][0].drafts.q1.text).toBe('Account B');
  expect(fieldbook.saveStatus).not.toBe('failed');
});

test('restoring a recovery draft increments the visible draft revision signal', async () => {
  writeRecovery('account-1', { q1: normalizeDraft({ text: 'Restored answer.', practiceMode: 'overview' }) });
  await mount();
  expect((fieldbook.recoveryDrafts?.q1 as Draft | undefined)?.text).toBe('Restored answer.');
  const before = fieldbook.draftRevision;
  await act(async () => { fieldbook.resolveDraftRecovery(true); });
  expect(fieldbook.draftRevision).toBe(before + 1);
  expect(fieldbook.state.drafts.q1.text).toBe('Restored answer.');
});

test('an acknowledged new edit preserves both unresolved offers across a reload and explicit choices', async () => {
  const older = normalizeDraft({ text: 'Older unresolved version.' });
  const latest = normalizeDraft({ text: 'Newer unresolved version.' });
  writeRecovery('account-1', { q1: older });
  localStorage.setItem('fieldbook-draft-entry-v1:account-1:q1', JSON.stringify({
    draft: latest, savedAt: '2026-11-20T00:00:00Z', revision: 'old-branch',
  }));
  await mount();
  expect(fieldbook.recoveryDrafts).toEqual({ q1: latest });
  mocks.saveState.mockImplementationOnce(async (_state, _feedback, options) => {
    options?.onDraftsCommitted?.(['q1']);
    return true;
  });
  await act(async () => {
    fieldbook.setWritingDraft('q1', 'Save a separate version.');
    expect(await fieldbook.persistNow()).toBe(true);
  });
  expect(recoveredDraft('account-1', 'q1')).toEqual(latest);
  expect(readDraftRecovery('account-2')).toBeNull();
  mocks.initial.drafts.q1 = normalizeDraft({ text: 'Save a separate version.' });
  cleanup();
  await mount();
  expect(fieldbook.recoveryDrafts).toEqual({ q1: latest });
  await act(async () => { expect(await fieldbook.resolveDraftRecovery(false)).toBe(true); });
  expect(fieldbook.recoveryDrafts).toEqual({ q1: older });
  await act(async () => { expect(await fieldbook.resolveDraftRecovery(true)).toBe(true); });
  expect(fieldbook.state.drafts.q1.text).toBe(older.text);
  expect(readDraftRecovery('account-1')).toBeNull();
});

test('keeping cloud drafts discards only the recovery shown before another tab edited', async () => {
  const shown = normalizeDraft({ text: 'Draft shown when the workspace loaded.' });
  const newer = normalizeDraft({ text: 'Draft edited later in another tab.' });
  writeRecovery('account-1', { q1: shown });
  await mount();
  expect(fieldbook.recoveryDrafts).toEqual({ q1: shown });

  const entry = 'fieldbook-draft-entry-v1:account-1:q1';
  localStorage.setItem(entry, JSON.stringify({ draft: newer, savedAt: new Date().toISOString() }));
  await act(async () => { fieldbook.resolveDraftRecovery(false); });

  expect(localStorage.getItem('fieldbook-drafts-v1:account-1')).toBeNull();
  expect(JSON.parse(localStorage.getItem(entry) || 'null')?.draft).toEqual(newer);
  expect(fieldbook.recoveryDrafts).toEqual({ q1: newer });
  expect(fieldbook.state.drafts.q1.text).toBe('A response that must survive.');

  await act(async () => { fieldbook.resolveDraftRecovery(false); });
  expect(localStorage.getItem(entry)).toBeNull();
  expect(fieldbook.recoveryDrafts).toBeNull();
});

function writeRecovery(owner: string, drafts: Record<string, Draft>) {
  localStorage.setItem(`fieldbook-drafts-v1:${owner}`, JSON.stringify({ drafts, savedAt: new Date().toISOString() }));
}

test('a save with no draft commit leaves the local edit recoverable', async () => {
  await mount();
  await act(async () => {
    fieldbook.setWritingDraft('q1', 'Intermediate revision');
    fieldbook.setWritingDraft('q1', mocks.initial.drafts.q1.text);
    expect(await fieldbook.persistNow()).toBe(true);
  });
  expect(recoveredDraft('account-1', 'q1')).toMatchObject({ text: mocks.initial.drafts.q1.text });
});

test('a delayed commit cannot clear a later recovery revision with identical content', async () => {
  await mount();
  const pending = defer();
  mocks.saveState.mockImplementationOnce(async (_state, _feedback, options) => {
    const saved = await pending.promise;
    if (saved) options?.onDraftsCommitted?.(['q1']);
    return saved;
  });
  let saving!: Promise<boolean | undefined>;
  await act(async () => {
    fieldbook.setWritingDraft('q1', 'Text used in both revisions');
    saving = fieldbook.persistNow();
  });
  expect(mocks.saveState).toHaveBeenCalledOnce();
  const entry = Object.keys(localStorage).find(key => key.startsWith('fieldbook-draft-editor-v1:account-1:') && key.endsWith(':q1'))!;
  const recovered = JSON.parse(localStorage.getItem(entry) || 'null');
  expect(recovered.draft.text).toBe('Text used in both revisions');
  const newer = { ...recovered, revision: 'another-tab', savedAt: '2026-11-20T00:00:00.000Z' };
  localStorage.setItem(entry, JSON.stringify(newer));
  await act(async () => { pending.resolve(true); await saving; });
  expect(JSON.parse(localStorage.getItem(entry) || 'null')).toEqual(newer);
});

test('study settings failure keeps live settings and pending plans unchanged', async () => {
  mocks.initial.plans = [makePlan({ id: 'old-pending', status: 'pending', kind: '1' }), makePlan({ id: 'started', status: 'in_progress', kind: '2' })];
  await mount();
  const original = structuredClone(fieldbook.state.settings);
  const originalPlans = structuredClone(fieldbook.state.plans);
  mocks.saveState.mockResolvedValueOnce(false);
  await act(async () => { expect(await fieldbook.saveStudySettings({ dailyMinutes: 45, vocabulary: { accent: 'us' } })).toBe(false); });
  expect(fieldbook.state.settings).toEqual(original);
  expect(fieldbook.state.plans).toEqual(originalPlans);
});

test('queued study edits merge current preferences and preserve untouched settings', async () => {
  await mount();
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  let preferenceSave!: Promise<boolean>;
  let studySave!: Promise<boolean>;
  await act(async () => {
    preferenceSave = fieldbook.saveVocabularyPreferences({ accent: 'us' });
    await Promise.resolve();
    studySave = fieldbook.saveStudySettings({ dailyMinutes: 45 });
  });
  await act(async () => { pending.resolve(true); await preferenceSave; await studySave; });
  expect(mocks.saveState.mock.calls.at(-1)![0].settings).toMatchObject({ dailyMinutes: 45, vocabulary: { accent: 'us' } });
  expect(fieldbook.state.settings.vocabulary.accent).toBe('us');
});

test('combined settings commit survives a queued writing autosave and preserves live drafts', async () => {
  await mount();
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  let settingsSave!: Promise<boolean>;
  let draftSave!: Promise<boolean>;
  await act(async () => { settingsSave = fieldbook.saveStudySettings({ dailyMinutes: 45, vocabulary: { accent: 'us' } }); await Promise.resolve(); });
  await act(async () => { draftSave = fieldbook.persist((draft) => { draft.drafts.q1.text = 'Written during settings save.'; }); await Promise.resolve(); });
  await act(async () => { pending.resolve(true); await settingsSave; await draftSave; });
  expect(mocks.saveState.mock.calls.at(-1)![0].settings).toMatchObject({ dailyMinutes: 45, vocabulary: { accent: 'us' } });
  expect(fieldbook.state.settings).toMatchObject({ dailyMinutes: 45, vocabulary: { accent: 'us' } });
  expect(fieldbook.state.drafts.q1.text).toBe('Written during settings save.');
});

test('later edits to rebuilt pending plans survive settings replay and reload', async () => {
  await mount();
  await act(async () => { expect(await fieldbook.saveStudySettings({ dailyMinutes: 45 })).toBe(true); });
  const planId = fieldbook.state.plans.find(plan => plan.status === 'pending')!.id;
  await act(async () => {
    const next = structuredClone(fieldbook.stateRef.current);
    const plan = next.plans.find(row => row.id === planId)!;
    plan.title = 'Updated after assessment';
    plan.driver = { type: 'assessment', id: 'feedback-1' } as unknown as string;
    expect(await fieldbook.persistNow(next)).toBe(true);
  });
  const saved = mocks.saveState.mock.calls.at(-1)![0];
  expect(saved.plans.find(plan => plan.id === planId)).toMatchObject({ title: 'Updated after assessment', driver: { type: 'assessment', id: 'feedback-1' } });
  mocks.initial = structuredClone(saved);
  cleanup();
  await mount();
  expect(fieldbook.state.plans.find(plan => plan.id === planId)).toMatchObject({ title: 'Updated after assessment', driver: { type: 'assessment', id: 'feedback-1' } });
});

test('same-id plans started while settings save is pending retain their progress', async () => {
  await mount();
  const planId = fieldbook.state.plans.find(plan => plan.status === 'pending')!.id;
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  let settingsSave!: Promise<boolean>;
  await act(async () => { settingsSave = fieldbook.saveStudySettings({ dailyMinutes: 45 }); await Promise.resolve(); });
  await act(async () => { fieldbook.persist(draft => { const plan = draft.plans.find(row => row.id === planId)!; plan.status = 'in_progress'; plan.title = 'Started task'; draft.activePlanId = planId; }); await Promise.resolve(); });
  await act(async () => { pending.resolve(true); await settingsSave; });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(2));
  expect(mocks.saveState.mock.calls.at(-1)![0].plans.find(plan => plan.id === planId)).toMatchObject({ status: 'in_progress', title: 'Started task' });
  expect(fieldbook.state.activePlanId).toBe(planId);
});

test('settings save finishing after account change cannot commit or report success', async () => {
  await mount();
  const original = structuredClone(fieldbook.state.settings);
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  let settingsSave!: Promise<boolean>;
  await act(async () => { settingsSave = fieldbook.saveStudySettings({ dailyMinutes: 45 }); await Promise.resolve(); });
  mocks.owner = 'account-2';
  await act(async () => { pending.resolve(true); expect(await settingsSave).toBe(false); });
  expect(fieldbook.state.settings).toEqual(original);
});

test('vocabulary settings save finishing after account change cannot report success', async () => {
  await mount();
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  let preferenceSave!: Promise<boolean>;
  await act(async () => { preferenceSave = fieldbook.saveVocabularyPreferences({ accent: 'us' }); await Promise.resolve(); });
  mocks.owner = 'account-2';
  await act(async () => { pending.resolve(true); expect(await preferenceSave).toBe(false); });
});

test('a delayed vocabulary import preserves concurrent drafts and queued saves', async () => {
  await mount();
  const pending = defer();
  mocks.saveVocabularyImport.mockImplementationOnce(() => pending.promise);
  const imported = structuredClone(fieldbook.stateRef.current);
  imported.vocabularyImportBatches.push({ id: 'import-1', importedAt: '2026-10-20T00:00:00Z', fileName: 'import.json', itemIds: ['word-1'], count: 1 });
  imported.vocabulary.push({ id: 'word-1', term: 'mitigate', category: 'word', meaning: '', example: '', tags: [], senses: [], sources: [], createdAt: '', updatedAt: '' });
  let completion!: Promise<boolean>;
  await act(async () => { completion = fieldbook.persistVocabularyImport(imported, 'import-1'); await Promise.resolve(); });
  await act(async () => { fieldbook.persist(draft => { draft.drafts.q1.text = 'Work written during import.'; }); await Promise.resolve(); });
  await act(async () => { pending.resolve(true); await completion; });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalled());
  expect(fieldbook.state.drafts.q1.text).toBe('Work written during import.');
  expect(mocks.saveState.mock.calls.at(-1)![0].vocabulary[0].term).toBe('mitigate');
});

test('a failed session commit keeps live learning unchanged and can retry the prepared batch',async()=>{
  await mount();
  const draft=structuredClone(fieldbook.stateRef.current);
  draft.vocabularySessions.push(makeVocabSession({id:'session-batch',status:'submitted'}));
  mocks.saveVocabularySession.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async()=>{expect(await fieldbook.persistVocabularySession(draft,'session-batch')).toBe(false)});
  expect(fieldbook.state.vocabularySessions).toHaveLength(0);
  await act(async()=>{expect(await fieldbook.persistVocabularySession(draft,'session-batch')).toBe(true)});
  expect(fieldbook.state.vocabularySessions).toHaveLength(1);
  expect(mocks.saveVocabularySession.mock.calls[0][1]).toBe(mocks.saveVocabularySession.mock.calls[1][1]);
});

test('a planned review waits for task completion, reports a failed task save and retries without duplicating the session', async () => {
  const refs = Array.from({length:30}, (_, index) => ({entryId:`word-${index}`, senseId:`sense-${index}`}));
  mocks.initial.plans = [makePlan({id:'review-plan',skill:'vocabulary',kind:'vocabulary',status:'in_progress',startedAt:'2026-10-20T01:00:00Z',target:{type:'vocabulary',mode:'due-review',assessmentMode:'dictation',cards:refs}})];
  mocks.initial.activePlanId = 'review-plan';
  mocks.statuses = {plans:'ready',profile:'ready'};
  await mount('/vocabulary/review');
  const draft = structuredClone(fieldbook.stateRef.current);
  draft.vocabularySessions.push(makeVocabSession({id:'submitted-30',planId:'review-plan',status:'submitted',mode:'dictation',startedAt:'2026-10-20T01:01:00Z',submittedAt:'2026-10-20T01:10:00Z',results:refs.map((ref,index)=>({...ref,cardId:`${ref.entryId}:${ref.senseId}`,term:ref.entryId,expectedAnswer:ref.entryId,definition:'',example:'',response:`answer-${index}`,result:index<24?'success':'failure'}))}));
  const pending = defer();
  mocks.saveState.mockClear();
  mocks.saveState.mockImplementationOnce(() => pending.promise);
  const onError = vi.fn();
  let settled = false, completion!: Promise<boolean>;
  await act(async () => { completion = fieldbook.persistVocabularySession(draft,'submitted-30',{onError}).then(result=>{settled=true;return result;}); });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(1));
  expect(settled).toBe(false);
  await act(async () => { pending.resolve(false); expect(await completion).toBe(false); });
  expect(onError).toHaveBeenCalledWith(expect.stringMatching(/review is saved.*task/i));
  expect(fieldbook.state.plans[0].status).toBe('in_progress');
  expect(fieldbook.state.vocabularySessions).toHaveLength(1);
  await act(async () => { expect(await fieldbook.persistVocabularySession(draft,'submitted-30',{onError})).toBe(true); });
  expect(fieldbook.state.plans[0]).toMatchObject({status:'completed',linkedSessionId:'submitted-30'});
  expect(fieldbook.state.vocabularySessions).toHaveLength(1);
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections?.slice().sort()).toEqual(['plans','profile']);
});

test('a task completed on another device is refreshed after a submission conflict without replacing its completion', async () => {
  const refs = [{entryId:'word',senseId:'sense'}];
  mocks.initial.plans = [makePlan({id:'review-plan',skill:'vocabulary',kind:'vocabulary',status:'in_progress',startedAt:'2026-10-20T01:00:00Z',target:{type:'vocabulary',mode:'due-review',assessmentMode:'dictation',cards:refs}})];
  mocks.initial.activePlanId='review-plan';
  mocks.statuses={plans:'ready',profile:'ready'};
  await mount('/vocabulary/review');
  const draft=structuredClone(fieldbook.stateRef.current);
  draft.vocabularySessions.push(makeVocabSession({id:'our-session',planId:'review-plan',status:'submitted',mode:'dictation',startedAt:'2026-10-20T01:01:00Z',submittedAt:'2026-10-20T01:10:00Z',results:refs.map(ref=>({...ref,cardId:`${ref.entryId}:${ref.senseId}`,term:ref.entryId,expectedAnswer:ref.entryId,definition:'',example:'',response:'wrong answer',result:'failure'}))}));
  mocks.saveState.mockImplementationOnce(async (_next,onError)=>{onError?.('Your plan changed on another device. Refresh the preview before saving.');return false;});
  mocks.planningRead.mockResolvedValue({settings:fieldbook.state.settings,activePlanId:null,plans:[{...draft.plans[0],status:'completed',linkedSessionId:'other-session'}]});
  const onResult=vi.fn();
  await act(async()=>{expect(await fieldbook.persistVocabularySession(draft,'our-session',{onResult})).toBe(true);});
  expect(mocks.planningRead).toHaveBeenCalledTimes(1);
  expect(onResult).toHaveBeenLastCalledWith(expect.objectContaining({learningSaved:true,taskStatus:'already-completed'}));
  expect(fieldbook.state.plans[0].linkedSessionId).toBe('other-session');
  expect(fieldbook.state.vocabularySessions).toHaveLength(1);
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
});

test('vocabulary browsing commits only after save and preserves assessment updates queued during saving', async () => {
  mocks.initial.wordbookProgress=[{id:'progress',bookId:'book',unitId:'group',completedEntryIds:[],status:'in_progress',updatedAt:'2026-10-12'}];
  await mount();
  const learning={viewedEntryIds:['one'],currentEntryId:'two',updatedAt:'2026-10-12T10:00:00Z'};
  mocks.saveState.mockResolvedValueOnce(false);
  await act(async()=>{expect(await fieldbook.saveVocabularyLearning('book','group',learning)).toBe(false);});
  expect(fieldbook.state.wordbookProgress[0].learning).toBeUndefined();
  const pending=defer();mocks.saveState.mockImplementationOnce(()=>pending.promise);
  let completion!: Promise<boolean>;
  await act(async()=>{completion=fieldbook.saveVocabularyLearning('book','group',learning);await Promise.resolve();});
  expect(fieldbook.state.wordbookProgress[0].learning).toBeUndefined();
  await act(async()=>{fieldbook.persist(draft=>{draft.wordbookProgress[0].completedEntryIds=['assessed'];});await Promise.resolve();});
  await act(async()=>{pending.resolve(true);await completion;});
  await waitFor(()=>expect(mocks.saveState).toHaveBeenCalledTimes(3));
  expect(fieldbook.state.wordbookProgress[0]).toMatchObject({completedEntryIds:['assessed'],learning});
  expect(mocks.saveState.mock.calls.at(-1)![0].wordbookProgress[0]).toMatchObject({completedEntryIds:['assessed'],learning});
});

test('manual mastery changes and dictionary additions stay unchanged on failed durable save', async () => {
  const entry=addWord(mocks.initial,{term:'field',meaning:'An open area.'});
  await mount();
  mocks.saveState.mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await act(async()=>{expect(await fieldbook.saveVocabularyStatus(entry.id,entry.senses[0].id,'mastered')).toBe(false);});
  expect(fieldbook.state.vocabularyStates[0].manualStatus).toBe('new');
  await act(async()=>{expect(await fieldbook.saveVocabularyStatus(entry.id,entry.senses[0].id,'mastered')).toBe(true);});
  expect(fieldbook.state.vocabularyStates[0]).toMatchObject({manualStatus:'mastered',statusSource:'manual'});
  await act(async()=>{expect(await fieldbook.saveVocabularyEntry({...entry,senses:[{...entry.senses[0],id:'other',definition:'A subject of study.'}]})).toBe(false);});
  expect(fieldbook.state.vocabulary[0].senses).toHaveLength(1);
});

test('vocabulary learning save completion cannot update a different account', async()=>{
  await mount();const pending=defer();mocks.saveState.mockImplementationOnce(()=>pending.promise);let completion!: Promise<boolean>;
  await act(async()=>{completion=fieldbook.saveVocabularyLearning('book','group',{viewedEntryIds:['one'],updatedAt:'2026-10-12'});await Promise.resolve();});
  mocks.owner='account-2';
  await act(async()=>{pending.resolve(true);expect(await completion).toBe(false);});
  expect(fieldbook.state.wordbookProgress).toHaveLength(0);
});

test('first browsing save merges with a concurrently created assessment progress row', async()=>{
  await mount();const pending=defer();mocks.saveState.mockImplementationOnce(()=>pending.promise);let completion!: Promise<boolean>;
  const learning={viewedEntryIds:['one'],updatedAt:'2026-10-12'};
  await act(async()=>{completion=fieldbook.saveVocabularyLearning('book','group',learning);await Promise.resolve();});
  await act(async()=>{fieldbook.persist(draft=>draft.wordbookProgress.push({id:'wp-assessment',bookId:'book',unitId:'group',completedEntryIds:['one'],status:'completed',updatedAt:'2026-10-12'}));await Promise.resolve();});
  await act(async()=>{pending.resolve(true);await completion;});
  await waitFor(()=>expect(mocks.saveState).toHaveBeenCalledTimes(2));
  expect(fieldbook.state.wordbookProgress).toHaveLength(1);
  expect(fieldbook.state.wordbookProgress[0]).toMatchObject({id:'wp-assessment',completedEntryIds:['one'],learning});
  expect(mocks.saveState.mock.calls.at(-1)![0].wordbookProgress).toHaveLength(1);
});

test('dictionary sense additions survive a delayed save without overwriting later edits to another sense',async()=>{
  const entry=addWord(mocks.initial,{term:'field',meaning:'An open area.'});
  await mount();const pending=defer();mocks.saveState.mockImplementationOnce(()=>pending.promise);let completion!: Promise<boolean>;
  await act(async()=>{completion=fieldbook.saveVocabularyEntry({...entry,senses:[{id:'study',definition:'A subject of study.',example:'',pos:'noun'}],sources:[{type:'personal',id:'dictionary:study',senseId:'study'}]});await Promise.resolve();});
  await act(async()=>{fieldbook.persist(draft=>{draft.vocabulary[0].senses[0].definition='My updated note.';});await Promise.resolve();});
  await act(async()=>{pending.resolve(true);await completion;});
  await waitFor(()=>expect(mocks.saveState).toHaveBeenCalledTimes(2));
  expect(fieldbook.state.vocabulary[0].senses.map(s=>s.definition)).toEqual(['My updated note.','A subject of study.']);
  expect(mocks.saveState.mock.calls.at(-1)![0].vocabulary[0].senses).toHaveLength(2);
});

test('provider preserves same-word exam occurrences after sequential collection and a later full persist', async () => {
  await mount();
  const input = (paragraphId: string) => ({ term: 'riverbank', senses: [{ id: 'river', definition: 'Land beside a river.', example: '', pos: 'noun' }], sources: [{ type: 'reading' as const, id: 'part', senseId: 'river', exam: { sectionId: 'part', paragraphId, blockId: `passage:p:${paragraphId}`, quote: 'riverbank', start: 2, end: 11 } }] });
  await act(async () => { expect(await fieldbook.saveVocabularyEntry(input('A'))).toBe(true); });
  await act(async () => { expect(await fieldbook.saveVocabularyEntry(input('B'))).toBe(true); });
  expect(fieldbook.state.vocabulary[0].sources.map(source => source.exam?.paragraphId)).toEqual(['A', 'B']);
  await act(async () => { expect(await fieldbook.persistNow()).toBe(true); });
  expect(mocks.saveState.mock.calls.at(-1)![0].vocabulary[0].sources.map(source => source.exam?.paragraphId)).toEqual(['A', 'B']);
  expect(fieldbook.state.vocabularyStates[0]).toMatchObject({ reviewCount: 0, cards: {} });
  expect(fieldbook.state.vocabularyEvidence).toEqual([]);
});

test('linked collection is durable, retryable and preserves personal meanings and learning evidence', async () => {
  const sense = { id: 'storage', definition: 'My personal meaning.', example: '', pos: 'noun' };
  const entry = addWord(mocks.initial, { id: 'locker', term: 'locker', senses: [sense], tags: ['archived'] });
  mocks.initial.vocabularyStates[0].reviewCount = 4;
  const previousLearning = structuredClone(mocks.initial.vocabularyStates);
  await mount('/listening');
  const choice = { term: 'locker', entry, sense: { ...sense, definition: 'Public definition.', example: 'Public example.' }, sources: [{ type: 'listening' as const, id: 'part', exam: { sectionId: 'part', sentenceId: 'one', quote: 'lockers', start: 0, end: 7 } }] };
  mocks.saveState.mockResolvedValueOnce(false);
  const onError = vi.fn();
  await act(async () => { expect(await fieldbook.collectVocabularyEntry(choice, { onError })).toBe(false); });
  expect(fieldbook.state.vocabulary[0].tags).toContain('archived');
  expect(fieldbook.state.vocabulary[0].sources).toHaveLength(1);
  await act(async () => { expect(await fieldbook.collectVocabularyEntry(choice)).toBe(true); });
  expect(fieldbook.state.vocabulary[0].senses).toEqual([expect.objectContaining(sense)]);
  expect(fieldbook.state.vocabulary[0].tags).not.toContain('archived');
  expect(fieldbook.state.vocabulary[0].sources).toContainEqual(expect.objectContaining({ senseId: sense.id, exam: choice.sources[0].exam }));
  expect(fieldbook.state.vocabularyStates).toEqual(previousLearning);
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections).toEqual(['vocabulary']);
  await act(async () => { expect(await fieldbook.persistNow()).toBe(true); });
  expect(mocks.saveState.mock.calls.at(-1)![0].vocabulary[0].sources).toHaveLength(2);
  expect(fieldbook.state.vocabularyEvidence).toEqual([]);
});

test('a delayed linked collection preserves edits and assessment updates made during saving', async () => {
  const entry = addWord(mocks.initial, { term: 'locker', meaning: 'An original meaning.' });
  await mount();
  const pending = defer(); mocks.saveState.mockReturnValueOnce(pending.promise);
  let saving!: Promise<boolean | undefined>;
  await act(async () => { saving = fieldbook.collectVocabularyEntry({ term: 'locker', entry, sense: { id: 'ship', definition: 'A compartment on a ship.', example: '', pos: 'noun' }, sources: [{ type: 'listening', id: 'part' }] }); await Promise.resolve(); });
  await act(async () => { fieldbook.persist(draft => { draft.vocabulary[0].senses[0].definition = 'A newer personal note.'; draft.vocabularyStates[0].reviewCount = 5; }); await Promise.resolve(); });
  await act(async () => { pending.resolve(true); expect(await saving).toBe(true); });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(2));
  expect(fieldbook.state.vocabulary[0].senses.map(row => row.definition)).toEqual(['A newer personal note.', 'A compartment on a ship.']);
  expect(fieldbook.state.vocabularyStates[0].reviewCount).toBe(5);
  expect(mocks.saveState.mock.calls.at(-1)![0].vocabulary[0].senses).toHaveLength(2);
});

test('a linked definition becomes the primary meaning of a pending word through save and replay', async () => {
  const entry = addWord(mocks.initial, { term: 'locker' });
  await mount();
  const sense = { id: 'public-storage', definition: 'A lockable compartment.', example: 'Use a locker.', pos: 'noun' };
  await act(async () => { expect(await fieldbook.collectVocabularyEntry({ term: entry.term, sense, sources: [{ type: 'personal', id: 'manual' }] })).toBe(true); });
  expect(fieldbook.state.vocabulary[0].senses[0]).toMatchObject(sense);
  await act(async () => { expect(await fieldbook.persistNow()).toBe(true); });
  expect(mocks.saveState.mock.calls.at(-1)![0].vocabulary[0].senses[0]).toMatchObject(sense);
});

test('a real dictionary hull sense stays reviewable from its exact Part after provider save and replay', async () => {
  getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('hull');
  await mount();
  const input = { term: 'hull', senses: [dictionary.senses[0]], sources: Array.from({ length: 10 }, (_, position) => ({ type: 'reading' as const, id: 'source:1004', skill: 'reading' as const, senseId: dictionary.senses[0].id, exam: { sectionId: 'source:1004', attemptId: 'attempt', blockId: 'passage:p:A', paragraphId: 'A', quote: 'hull', start: position * 10, end: position * 10 + 4 } })) };
  await act(async () => { expect(await fieldbook.saveVocabularyEntry(input)).toBe(true); });
  const filter = { sourceType: 'reading' as const, sourceId: 'source:1004', mode: 'definition' as const, dueOnly: false };
  const queue = getVocabularyReviewQueue(fieldbook.state, filter);
  expect(queue).toHaveLength(1);
  expect(queue[0].senseId).toBe(dictionary.senses[0].id);
  expect(queue[0].sources).toHaveLength(10);
  expect(queue[0].entry.senses.find(sense => sense.id === queue[0].senseId)?.definition).toBe('The outer covering of a fruit or seed.');
  await act(async () => { expect(await fieldbook.persistNow()).toBe(true); });
  expect(getVocabularyReviewQueue(mocks.saveState.mock.calls.at(-1)![0], filter)).toHaveLength(1);
});

function receptiveCollectionStatuses() {
  const statuses = emptyCollectionStatuses() as Record<string, CollectionStatus>;
  ['profile', 'plans', 'drafts', ...ACCOUNT_MODULES.receptive].forEach(key => { statuses[key] = 'ready'; });
  return statuses as ReturnType<typeof emptyCollectionStatuses>;
}

function vocabularyModuleData(vocabulary: VocabularyEntry[] = []) {
  return Object.fromEntries(ACCOUNT_MODULES.vocabulary.map(key => [key, key === 'vocabulary' ? vocabulary : []]));
}

test('exam collection waits for unloaded vocabulary and durably preserves the chosen hull sense and remote words', async () => {
  mocks.statuses = receptiveCollectionStatuses();
  const pending = defer<ModuleReadResult>();
  mocks.moduleRead.mockImplementationOnce(() => pending.promise.then(result => {
    ACCOUNT_MODULES.vocabulary.forEach(key => { mocks.statuses![key] = 'ready'; });
    return result;
  }));
  const remote = addWord(emptyState(), { term: 'remote', meaning: 'Already saved elsewhere.' });
  getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('hull');
  const input = { term: 'hull', senses: [dictionary.senses[0]], sources: [{ type: 'reading' as const, id: 'source:1004', senseId: dictionary.senses[0].id, exam: { sectionId: 'source:1004', blockId: 'passage:p:A', quote: 'hull', start: 0, end: 4 } }] };
  await mount('/reading/review/attempt');
  let saving!: Promise<boolean | undefined>;
  await act(async () => { saving = fieldbook.saveVocabularyEntry(input); await Promise.resolve(); });
  expect(mocks.moduleRead).toHaveBeenCalledWith('vocabulary');
  expect(mocks.saveState).not.toHaveBeenCalled();
  expect(fieldbook.state.vocabulary).toHaveLength(0);
  await act(async () => { pending.resolve({ data: vocabularyModuleData([remote]), statuses: mocks.statuses! }); expect(await saving).toBe(true); });
  const saved = mocks.saveState.mock.calls.at(-1)!;
  expect(saved[2]?.collections).toEqual(expect.arrayContaining(['vocabulary', 'vocabularyStates']));
  expect(saved[0].vocabulary.map(entry => entry.term)).toEqual(['remote', 'hull']);
  const filter = { sourceType: 'reading' as const, sourceId: 'source:1004', mode: 'definition' as const, dueOnly: false };
  expect(getVocabularyReviewQueue(saved[0], filter)).toHaveLength(1);
  expect(getVocabularyReviewQueue(saved[0], filter)[0].senseId).toBe(dictionary.senses[0].id);
  await act(async () => { await fieldbook.ensureAccountModule('vocabulary'); await fieldbook.persistNow(); });
  expect(getVocabularyReviewQueue(mocks.saveState.mock.calls.at(-1)![0], filter)).toHaveLength(1);
  expect(fieldbook.state.vocabularyEvidence).toEqual([]);
});

test('exam collection returns failure without mutation when vocabulary hydration fails and can retry', async () => {
  mocks.statuses = receptiveCollectionStatuses();
  mocks.moduleRead.mockRejectedValueOnce(new Error('Offline')).mockImplementationOnce(async () => {
    ACCOUNT_MODULES.vocabulary.forEach(key => { mocks.statuses![key] = 'ready'; });
    return { data: vocabularyModuleData(), statuses: mocks.statuses! };
  });
  await mount('/reading/review/attempt');
  const input = { term: 'harbor', meaning: 'A sheltered port.', sources: [{ type: 'reading' as const, id: 'part' }] };
  await act(async () => { expect(await fieldbook.saveVocabularyEntry(input)).toBe(false); });
  expect(mocks.saveState).not.toHaveBeenCalled();
  expect(fieldbook.state.vocabulary).toEqual([]);
  expect(fieldbook.saveStatus).toBe('failed');
  await act(async () => { expect(await fieldbook.saveVocabularyEntry(input)).toBe(true); });
  expect(mocks.moduleRead).toHaveBeenCalledTimes(2);
  expect(fieldbook.state.vocabulary[0].term).toBe('harbor');
});

test('exam collection does not write or merge when the account changes during vocabulary hydration', async () => {
  mocks.statuses = receptiveCollectionStatuses();
  const pending = defer<ModuleReadResult>(); mocks.moduleRead.mockImplementationOnce(() => pending.promise);
  await mount('/reading/review/attempt');
  let saving!: Promise<boolean | undefined>;
  await act(async () => { saving = fieldbook.saveVocabularyEntry({ term: 'old-owner-word', meaning: 'Private to account one.' }); await Promise.resolve(); });
  expect(mocks.moduleRead).toHaveBeenCalledWith('vocabulary');
  mocks.owner = 'account-2';
  await act(async () => { fieldbook.retryLoad(); });
  await waitFor(() => expect(fieldbook.booted).toBe(true));
  await act(async () => { pending.resolve({ data: vocabularyModuleData([addWord(emptyState(), { id: 'private-old-entry', term: 'private' })]), statuses: mocks.statuses! }); expect(await saving).toBe(false); });
  expect(mocks.saveState).not.toHaveBeenCalled();
  expect(fieldbook.state.vocabulary).toEqual([]);
});

test('manual status resolves canonical legacy entry and sense when a catalog source uses different ids',async()=>{
  const legacy=addWord(mocks.initial,{id:'legacy-field',term:'field',senses:[{id:'legacy-sense',definition:'An open area.',example:'',pos:'noun'}]});
  await mount();
  const source={...legacy,id:'catalog-field',senses:[{...legacy.senses[0],id:'catalog-sense'}]};
  await act(async()=>{expect(await fieldbook.saveVocabularyStatus(source.id,'catalog-sense','familiar',source)).toBe(true);});
  expect(fieldbook.state.vocabulary).toHaveLength(1);
  expect(fieldbook.state.vocabularyStates.find(row=>row.entryId===legacy.id && row.senseId===legacy.senses[0].id)).toMatchObject({manualStatus:'familiar',statusSource:'manual'});
});

test('practice preference save retains an in-progress writing draft and pending plans',async()=>{
  await mount();const pending=structuredClone(fieldbook.state.plans);
  await act(async()=>{expect(await fieldbook.saveVocabularyPreferences({layout:'cards',volume:0.6})).toBe(true)});
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections).toEqual(['profile']);
  expect(fieldbook.state.settings.vocabulary.layout).toBe('cards');
  expect(fieldbook.state.settings.vocabulary.volume).toBe(0.6);
  expect(fieldbook.state.drafts.q1.text).toBe('A response that must survive.');
  expect(fieldbook.state.plans).toEqual(pending);
});

test('settings save feedback resets between study and vocabulary retries',async()=>{
  await mount();
  mocks.saveState.mockImplementationOnce(async(_state,feedback)=>{feedback?.('Check your connection and retry.');return false;});
  await act(async()=>{expect(await fieldbook.saveStudySettings({targetBand:'7'})).toBe(false);});
  expect(fieldbook.getStudySettingsError()).toContain('connection');
  expect(fieldbook.saveFailed).toBe(false);
  expect(fieldbook.toastVisible).toBe(false);
  mocks.saveState.mockImplementationOnce(async(_state,feedback)=>{feedback?.('Sign in again to save.');return false;});
  await act(async()=>{expect(await fieldbook.saveVocabularyPreferences({accent:'us'})).toBe(false);});
  expect(fieldbook.getStudySettingsError()).toContain('Sign in again');
  expect(fieldbook.saveFailed).toBe(false);
  await act(async()=>{expect(await fieldbook.saveVocabularyPreferences({accent:'us'})).toBe(true);});
  expect(fieldbook.getStudySettingsError()).toBe('');
});

test('queued writing autosave retains newly committed practice preferences', async () => {
  await mount();
  const pending = defer();
  mocks.saveState.mockImplementationOnce(() => pending.promise).mockResolvedValue(true);
  let saving!: Promise<boolean | undefined>;
  await act(async () => { saving = fieldbook.saveVocabularyPreferences({ accent: 'us' }); await Promise.resolve(); });
  await act(async () => { fieldbook.persist(draft => { draft.drafts.q1.text = 'Written during settings save.'; }); await Promise.resolve(); });
  await act(async () => { pending.resolve(true); await saving; });
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(2));
  expect(mocks.saveState.mock.calls[1][0].settings.vocabulary.accent).toBe('us');
  expect(mocks.saveState.mock.calls[1][0].drafts.q1.text).toBe('Written during settings save.');
});

test('an explicit preference change can restore the original accent', async () => {
  await mount();
  await act(async () => { await fieldbook.saveVocabularyPreferences({ accent: 'us' }); });
  await act(async () => { await fieldbook.saveVocabularyPreferences({ accent: 'uk' }); });
  expect(mocks.saveState.mock.calls.at(-1)![0].settings.vocabulary.accent).toBe('uk');
});

test('metadata catalog loads complete group identities without entries or database traversal',async()=>{
const snapshot=structuredClone(VOCABULARY_CATALOG);
mocks.releasedRead.mockResolvedValue({books:[{id:'metadata-book',title:'Book',contentStatus:'complete'}],units:[{id:'group',bookId:'metadata-book',title:'Group',kind:'group',entryIds:['metadata-one','metadata-two'],entryCount:2}],memberships:[],entries:[]});
try{await mount();await act(async()=>{await fieldbook.loadVocabularyCatalog();});expect(VOCABULARY_CATALOG.units.find(row=>row.bookId==='metadata-book')?.entryIds).toHaveLength(2);expect(VOCABULARY_CATALOG.entries.find(row=>row.id==='metadata-one')).toBeUndefined();expect(mocks.catalogRead).not.toHaveBeenCalled();}finally{Object.assign(VOCABULARY_CATALOG,snapshot);}
});

test('legacy released metadata merges into neutral books and removes obsolete starter memberships',async()=>{
  const snapshot=structuredClone(VOCABULARY_CATALOG);
  const neutral='ielts-vocabulary';
  mocks.releasedRead.mockResolvedValue({books:[{id:'guixue:10174',title:'Legacy book',contentStatus:'complete'}],units:[{id:'21795',bookId:'guixue:10174',kind:'group',parentId:'21810',entryIds:[],entryCount:0}],memberships:[],entries:[]});
  try {
    expect(VOCABULARY_CATALOG.memberships.some(row=>row.bookId===neutral&&row.unitId.endsWith('-editorial-starter'))).toBe(true);
    await mount();await act(async()=>{await fieldbook.loadVocabularyCatalog();});
    expect(VOCABULARY_CATALOG.books.filter(row=>row.id===neutral)).toHaveLength(1);
    expect(VOCABULARY_CATALOG.books.some(row=>row.id==='guixue:10174')).toBe(false);
    expect(VOCABULARY_CATALOG.units.some(row=>row.id==='ielts-vocabulary-chapter-01-group-01')).toBe(true);
    expect(VOCABULARY_CATALOG.memberships.some(row=>row.bookId===neutral&&row.unitId.endsWith('-editorial-starter'))).toBe(false);
  } finally {Object.assign(VOCABULARY_CATALOG,snapshot);}
});

test('queued automatic drafts collapse to the latest version behind a manual save', async () => {
  await mount(); vi.useFakeTimers();
  const blocked = defer(); mocks.saveState.mockImplementationOnce(()=>blocked.promise);
  let manual!: Promise<boolean>;
  await act(async()=>{manual=fieldbook.persistNow();});
  await act(async()=>{fieldbook.setWritingDraft('q1','Earlier');fieldbook.scheduleDraftPersist();await vi.advanceTimersByTimeAsync(1501);});
  await act(async()=>{fieldbook.setWritingDraft('q1','Latest');fieldbook.scheduleDraftPersist();await vi.advanceTimersByTimeAsync(1501);});
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
  await act(async()=>{blocked.resolve(true);await manual;await Promise.resolve();});
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
  expect(mocks.saveState.mock.calls[1][0].drafts.q1.text).toBe('Latest');
});

test('automatic draft coalescing cannot cross an explicit save', async () => {
  await mount(); vi.useFakeTimers();
  const blocked = defer(); mocks.saveState.mockImplementationOnce(() => blocked.promise);
  let first!: Promise<boolean>;
  await act(async () => { first = fieldbook.persistNow(); });
  await act(async () => { fieldbook.setWritingDraft('q1','Auto A'); fieldbook.scheduleDraftPersist(); await vi.advanceTimersByTimeAsync(1501); });
  await act(async () => { fieldbook.setWritingDraft('q1','Manual B'); void fieldbook.persistNow(); });
  await act(async () => { fieldbook.setWritingDraft('q1','Auto C'); fieldbook.scheduleDraftPersist(); await vi.advanceTimersByTimeAsync(1501); });
  await act(async () => { blocked.resolve(true); await first; await Promise.resolve(); });
  expect(mocks.saveState.mock.calls.slice(1).map(call => call[0].drafts.q1.text)).toEqual(['Auto A','Manual B','Auto C']);
});

test('catalog timeout clears shared read for retry and ignores the expired response', async () => {
  const snapshot = structuredClone(VOCABULARY_CATALOG);
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false } as Response);
  try {
    await mount();
    vi.useFakeTimers();
    const pending = defer<{ entries: unknown[]; books: unknown[]; units: unknown[]; memberships: unknown[]; nextOffset: number | null }>();
    const fresh = {entries: [], books: [], units: [], memberships: [], nextOffset: null};
    mocks.catalogRead.mockImplementationOnce(() => pending.promise).mockResolvedValueOnce(fresh);
    let failed!: Promise<unknown>;
    await act(async () => {
      failed = fieldbook.loadVocabularyCatalog('timeout-book').catch(error => error as Error);
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(((await failed) as Error).message).toMatch(/too long/);
    await act(async () => { expect(await fieldbook.loadVocabularyCatalog('timeout-book')).toBe(true); });
    expect(mocks.catalogRead).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending.resolve({...fresh, entries: [{id: 'expired-catalog-entry'}]});
      await Promise.resolve();
    });
    expect(VOCABULARY_CATALOG.entries.some(row => row.id === 'expired-catalog-entry')).toBe(false);
  } finally {
    Object.assign(VOCABULARY_CATALOG, snapshot);
    fetchMock.mockRestore();
  }
});

test('hydrated receptive baselines survive a scoped base save and complete the first review edit', async () => {
  mocks.statuses = { profile: 'ready', plans: 'ready', drafts: 'ready', examAttempts: 'unloaded', intensiveSessions: 'unloaded' };
  mocks.initial.activePlanId = 'review-plan';
  mocks.initial.plans = [makePlan({id:'review-plan', kind:'reading-review', skill:'reading', status:'in_progress', startedAt:'2026-10-01T00:00:00Z', attemptId:'exam', target:undefined as unknown as StudyPlan['target']})];
  const attempt = makeExamAttempt({id:'exam', skill:'reading', status:'completed', results:{q:false}, errorReasons:{}, evidence:{}, keywords:{}, completedAt:'2026-10-01T01:00:00Z'});
  mocks.moduleRead.mockImplementation(async () => {
    mocks.statuses!.examAttempts = mocks.statuses!.intensiveSessions = 'ready';
    return {data:{examAttempts:[attempt], intensiveSessions:[]}, statuses:mocks.statuses!};
  });
  await mount();
  const blocked = defer(); mocks.saveState.mockImplementationOnce(() => blocked.promise);
  let baseSave!: Promise<boolean>;
  await act(async () => { baseSave = fieldbook.persist(draft => { draft.drafts.q1.text = 'Before module hydration'; }); await Promise.resolve(); });
  await act(async () => { await fieldbook.ensureAccountModule('receptive'); });
  await act(async () => { blocked.resolve(true); await baseSave; });
  await act(async () => {
    await fieldbook.persist(draft => {
      draft.examAttempts[0].errorReasons.q = 'Missed the paraphrase';
      draft.examAttempts[0].evidence.q = 'The corresponding passage sentence';
    });
  });
  expect(fieldbook.state.plans[0].status).toBe('completed');
  expect(mocks.saveState.mock.calls[0][2]?.collections).not.toContain('examAttempts');
});

test('same-owner reload rejects both an old in-flight acknowledgement and an old queued save', async () => {
  await mount();
  const blocked = defer(); mocks.saveState.mockImplementationOnce(() => blocked.promise);
  let first!: Promise<boolean>, queued!: Promise<boolean>;
  await act(async () => { first = fieldbook.persistNow(); await Promise.resolve(); });
  await act(async () => { queued = fieldbook.persist(draft => { draft.drafts.q1.text = 'Stale queued edit'; }); });
  mocks.initial.drafts.q1.text = 'Fresh account load';
  await act(async () => { fieldbook.retryLoad(); });
  await waitFor(() => expect(fieldbook.state.drafts.q1.text).toBe('Fresh account load'));
  await act(async () => { blocked.resolve(true); expect(await first).toBe(false); expect(await queued).toBe(false); });
  expect(mocks.saveState).toHaveBeenCalledTimes(1);
  expect(fieldbook.state.drafts.q1.text).toBe('Fresh account load');
});

test('preferences and drafts exclude fetched vocabulary until its teaching metadata and state merge finish', async () => {
  mocks.statuses = {profile:'ready', drafts:'ready', plans:'ready', vocabulary:'unloaded'};
  mocks.moduleRead.mockImplementation(async () => {
    mocks.statuses!.vocabulary = 'ready';
    return {data:{vocabulary:[{id:'remote-word', term:'adapt', category:'word', meaning:'', example:'', tags:[], senses:[], sources:[], createdAt:'', updatedAt:''}]}, statuses:mocks.statuses!};
  });
  const teaching = defer<CatalogPayload>(); mocks.teachingRead.mockImplementationOnce(() => teaching.promise);
  await mount();
  let loading!: Promise<StudyState>;
  await act(async () => { loading = fieldbook.ensureAccountModule('vocabulary'); await Promise.resolve(); });
  expect(fieldbook.state.vocabulary).toHaveLength(0);
  await act(async () => { await fieldbook.saveVocabularyPreferences({accent:'us'}); });
  await act(async () => { await fieldbook.persist(draft => { draft.drafts.q1.text = 'While metadata loads'; }); });
  expect(mocks.saveState.mock.calls.every(call => !call[2]?.collections?.includes('vocabulary'))).toBe(true);
  await act(async () => { teaching.resolve({books:[], units:[], entries:[], memberships:[]}); await loading; });
  await act(async () => { await fieldbook.persistNow(); });
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections).toContain('vocabulary');
  expect(mocks.saveState.mock.calls.at(-1)![0].vocabulary[0].id).toBe('remote-word');
});

test('a cold exact-word route prepares only its teaching while retaining every saved account entry', async () => {
  mocks.statuses = emptyCollectionStatuses();
  const saved = cloneVocabularyCatalogData().entries.slice(0, 200);
  expect(saved).toHaveLength(200);
  mocks.moduleRead.mockImplementation(async () => {
    ACCOUNT_MODULES.vocabulary.forEach(key => { mocks.statuses![key] = 'ready'; });
    return {data:{vocabulary:saved}, statuses:mocks.statuses!};
  });
  const teaching = defer<CatalogPayload>(); mocks.teachingRead.mockImplementationOnce(() => teaching.promise);
  await mount('/vocabulary/entry/' + saved[0].id);
  let loading!: Promise<StudyState>;
  await act(async () => {
    loading = fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[0].id]});
    await Promise.resolve();
  });
  expect(mocks.teachingRead).toHaveBeenCalledWith({entryIds:[saved[0].id], allowMissingEntryIds:true});
  expect(fieldbook.state.vocabulary).toHaveLength(0);
  await act(async () => { teaching.resolve({books:[],units:[],entries:[],memberships:[]}); await loading; });
  expect(fieldbook.state.vocabulary).toHaveLength(200);
  expect(fieldbook.state.vocabulary[199]).toEqual(saved[199]);
});

test('opening all words after a scoped load prepares missing teaching without remerging an old account snapshot over personal edits', async () => {
  mocks.statuses = emptyCollectionStatuses();
  const saved = structuredClone(VOCABULARY_CATALOG.entries.slice(0, 3));
  mocks.moduleRead.mockImplementation(async () => {
    ACCOUNT_MODULES.vocabulary.forEach(key => { mocks.statuses![key] = 'ready'; });
    return {data:{vocabulary:structuredClone(saved)},statuses:mocks.statuses!};
  });
  await mount('/vocabulary/entry/' + saved[0].id);
  await act(async () => { await fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[0].id]}); });
  mocks.teachingRead.mockClear();
  const teaching = defer<CatalogPayload>(); mocks.teachingRead.mockImplementationOnce(() => teaching.promise);
  let full!: Promise<StudyState>;
  await act(async () => {
    full = fieldbook.ensureAccountModule('vocabulary');
    await Promise.resolve();
  });
  expect(mocks.teachingRead).toHaveBeenCalledWith({entryIds:saved.slice(1).map(e=>e.id).sort(),allowMissingEntryIds:true});
  await act(async () => { await fieldbook.persist(draft => {
    draft.vocabulary[1].senses[0].definition = 'My own meaning edited while the list prepares.';
  }); });
  await act(async () => { teaching.resolve({books:[],units:[],entries:[],memberships:[]}); await full; });
  expect(mocks.moduleRead).toHaveBeenCalledTimes(1);
  expect(fieldbook.state.vocabulary[1].senses[0].definition).toBe('My own meaning edited while the list prepares.');
  mocks.teachingRead.mockClear();
  await act(async () => { await fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[2].id]}); });
  expect(mocks.teachingRead).not.toHaveBeenCalled();
});

test('a failed additional teaching scope retries without discarding already merged vocabulary or loading all words', async () => {
  mocks.statuses = emptyCollectionStatuses();
  const saved = structuredClone(VOCABULARY_CATALOG.entries.slice(0, 2));
  mocks.moduleRead.mockImplementation(async () => {
    ACCOUNT_MODULES.vocabulary.forEach(key => { mocks.statuses![key] = 'ready'; });
    return {data:{vocabulary:saved},statuses:mocks.statuses!};
  });
  await mount();
  await act(async () => { await fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[0].id]}); });
  const before = structuredClone(fieldbook.state.vocabulary);
  mocks.teachingRead.mockClear().mockRejectedValueOnce(new Error('Second scope unavailable'));
  await act(async () => {
    await expect(fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[1].id]})).rejects.toThrow('Second scope unavailable');
  });
  expect(fieldbook.state.vocabulary).toEqual(before);
  await act(async () => { await fieldbook.ensureAccountModule('vocabulary', {entryIds:[saved[1].id]}); });
  expect(mocks.teachingRead).toHaveBeenCalledTimes(2);
  for(const [options] of mocks.teachingRead.mock.calls) expect(options?.entryIds).toEqual([saved[1].id]);
  expect(mocks.moduleRead).toHaveBeenCalledTimes(1);
});

test('forcing a prepared teaching scope refreshes its resources and merges memberships without replaying account rows', async () => {
  mocks.statuses=emptyCollectionStatuses();
  const saved=structuredClone(VOCABULARY_CATALOG.entries.slice(0,2));
  mocks.moduleRead.mockImplementation(async()=>{
    ACCOUNT_MODULES.vocabularyCore.forEach(key=>{mocks.statuses![key]='ready';});
    return {data:{vocabulary:structuredClone(saved)},statuses:mocks.statuses!};
  });
  const memberships=VOCABULARY_CATALOG.memberships;
  try {
    await mount();
    await act(async()=>{await fieldbook.ensureAccountModule('vocabularyCore',{entryIds:[]});});
    const member={id:'scoped-teaching-member',entryId:saved[0].id,bookId:'test-book',unitId:'test-unit',order:1} as CatalogMembership;
    mocks.teachingRead.mockResolvedValue({books:[],units:[],entries:[],memberships:[member]});
    await act(async()=>{await fieldbook.ensureAccountModule('vocabularyCore',{entryIds:[saved[0].id]});});
    expect(VOCABULARY_CATALOG.memberships).toContainEqual(member);
    await act(async()=>{await fieldbook.persist(draft=>{draft.vocabulary[0].senses[0].example='My own saved sentence.';});});
    mocks.teachingRead.mockClear();
    await act(async()=>{await fieldbook.ensureAccountModule('vocabularyCore',{entryIds:[saved[0].id],force:true});});
    expect(mocks.teachingRead).toHaveBeenCalledWith({entryIds:[saved[0].id],allowMissingEntryIds:true,force:true});
    expect(mocks.moduleRead).toHaveBeenCalledTimes(1);
    expect(fieldbook.state.vocabulary[0].senses[0].example).toBe('My own saved sentence.');
  } finally {VOCABULARY_CATALOG.memberships=memberships;}
});

test('plan edits commit after durable save and exclude unloaded collections',async()=>{
  mocks.initial.plans=[makePlan({id:'manual',kind:'1',skill:'writing',status:'pending',dateKey:'2026-10-13',estimatedMinutes:20})];
  mocks.statuses={profile:'ready',plans:'ready',drafts:'ready',sessions:'unloaded',vocabulary:'unloaded',examAttempts:'unloaded'};
  await mount();const before=structuredClone(fieldbook.state.plans);
  mocks.saveState.mockResolvedValueOnce(false);
  await act(async()=>{expect(await fieldbook.changePlan('manual',{type:'skip'})).toBe(false);});
  expect(fieldbook.state.plans).toEqual(before);
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections?.slice().sort()).toEqual(['plans','profile']);
  await act(async()=>{expect(await fieldbook.changePlan('manual',{type:'skip'})).toBe(true);});
  expect(fieldbook.state.plans[0]).toMatchObject({status:'skipped',manuallyEditedAt:expect.any(String)});
});

test('committed plan edits survive an older queued draft and do not restore a completed active pointer',async()=>{
  mocks.initial.plans=[makePlan({id:'plan',kind:'1',skill:'writing',status:'pending',dateKey:'2026-10-13',estimatedMinutes:20})];
  await mount();const delayed=defer();mocks.saveState.mockImplementationOnce(()=>delayed.promise);
  let edit!: Promise<boolean>,autosave!: Promise<boolean>;
  await act(async()=>{edit=fieldbook.changePlan('plan',{type:'skip'});await Promise.resolve();});
  await act(async()=>{autosave=fieldbook.persist(draft=>{draft.drafts.q1.text='Written during edit';});});
  await act(async()=>{delayed.resolve(true);await edit;await autosave;});
  expect(mocks.saveState.mock.calls.at(-1)![0].plans[0].status).toBe('skipped');
  expect(fieldbook.state.drafts.q1.text).toBe('Written during edit');
  await act(async()=>{await fieldbook.changePlan('plan',{type:'restore'});await fieldbook.startPlan('plan');});
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans[0].status='completed';draft.activePlanId=null;});});
  expect(mocks.saveState.mock.calls.at(-1)![0].activePlanId).toBeNull();
});

test('unavailable content and failed start save leave the task pending',async()=>{
  mocks.initial.plans=[makePlan({id:'reading',skill:'reading',kind:'reading-practice',status:'pending',dateKey:'2026-10-13',target:{type:'section',skill:'reading',sectionId:'part',mode:'practice'}})];
  await mount();mocks.examSectionsRead.mockRejectedValueOnce(new Error('Unavailable section'));
  await act(async()=>{await expect(fieldbook.startPlan('reading')).rejects.toThrow('Unavailable section');});
  expect(fieldbook.state.plans[0].status).toBe('pending');expect(fieldbook.state.activePlanId).toBeNull();
  mocks.saveState.mockResolvedValueOnce(false);
  await act(async()=>{expect(await fieldbook.startPlan('reading')).toBe(false);});
  expect(fieldbook.state.plans[0].status).toBe('pending');expect(fieldbook.state.activePlanId).toBeNull();
});

test('schedule refresh copies plan edits without deep-copying unrelated study records',async()=>{
  await mount('/planning');
  await act(async()=>{await fieldbook.ensureUnifiedPlans();});
  const current=fieldbook.stateRef.current;
  const clone=vi.spyOn(globalThis,'structuredClone');
  try {
    await act(async()=>{expect(await fieldbook.ensureUnifiedPlans()).toBe(true);});
    expect(clone.mock.calls.filter(([value])=>(value as StudyState | undefined)?.drafts===current.drafts&&(value as StudyState | undefined)?.vocabulary===current.vocabulary)).toHaveLength(0);
    expect(fieldbook.stateRef.current.drafts).toBe(current.drafts);
    expect(fieldbook.stateRef.current.vocabulary).toBe(current.vocabulary);
  }finally{clone.mockRestore();}
});

test('a yielded schedule refresh rebases an intervening settings edit before saving',async()=>{
  await mount('/planning');
  const pending=defer<void>(),original=planning.ensureUnifiedPlansAsync;
  const scan=vi.spyOn(planning,'ensureUnifiedPlansAsync').mockImplementationOnce(async draft=>{await pending.promise;return original(draft);});
  let operation!: Promise<boolean>;
  try {
    await act(async()=>{operation=fieldbook.ensureUnifiedPlans();await Promise.resolve();});
    await waitFor(()=>expect(scan).toHaveBeenCalledTimes(1));
    const live={...fieldbook.stateRef.current,settings:{...fieldbook.stateRef.current.settings,dailyMinutes:80}};
    fieldbook.stateRef.current=live;
    await act(async()=>{pending.resolve();expect(await operation).toBe(true);});
    expect(scan).toHaveBeenCalledTimes(2);
    expect(fieldbook.state.settings.dailyMinutes).toBe(80);
    expect(mocks.saveState.mock.calls.at(-1)![0].settings.dailyMinutes).toBe(80);
  }finally{scan.mockRestore();}
});

test('an account switch during a yielded schedule scan discards its proposals',async()=>{
  await mount('/planning');
  const pending=defer<void>(),original=planning.ensureUnifiedPlansAsync;
  const scan=vi.spyOn(planning,'ensureUnifiedPlansAsync').mockImplementationOnce(async draft=>{await pending.promise;return original(draft);});
  let operation!: Promise<boolean>;
  try {
    await act(async()=>{operation=fieldbook.ensureUnifiedPlans();await Promise.resolve();});
    await waitFor(()=>expect(scan).toHaveBeenCalledTimes(1));
    mocks.owner='account-2';
    await act(async()=>{pending.resolve();expect(await operation).toBe(false);});
    expect(mocks.saveState).not.toHaveBeenCalled();
  }finally{scan.mockRestore();}
});

test('unrelated profile changes keep manual pending and running tasks',async()=>{
  mocks.initial.plans=[makePlan({id:'manual',kind:'1',status:'pending',origin:'manual',dateKey:'2026-10-13',target:undefined as unknown as StudyPlan['target']}),makePlan({id:'run',kind:'2',status:'in_progress',startedAt:'2026-10-12T12:00:00Z',dateKey:'2026-10-12',target:undefined as unknown as StudyPlan['target']})];
  await mount();const before=structuredClone(fieldbook.state.plans);
  await act(async()=>{await fieldbook.saveStudySettings({examDate:'2026-12-01',targetBand:'8'});});
  expect(fieldbook.state.plans).toEqual(before);
  await act(async()=>{await fieldbook.saveStudySettings({dailyMinutes:60});});
  expect(fieldbook.state.plans.filter(row=>['manual','run'].includes(row.id))).toEqual(before.filter(row=>['manual','run'].includes(row.id)));
});

test('direct settings saves load released vocabulary metadata before generating new batch targets',async()=>{
  const catalog=structuredClone(VOCABULARY_CATALOG);
  const bookId='ielts-vocabulary';
  mocks.initial.wordbookEnrollments=[{id:'enrolled',bookId,updatedAt:''}];
  mocks.initial.settings.days=[1,2,3,4,5,6,7];
  const released={books:[{id:bookId,contentStatus:'complete'}],units:[],memberships:[],entries:[]};
  mocks.releasedRead.mockResolvedValue(released);
  mocks.catalogRead.mockImplementation(async(options)=>{
    const unitId=options?.unitId;
    if(unitId && !VOCABULARY_CATALOG.units.some(unit=>unit.id===unitId))throw new Error('Removed starter group');
    return {entries:[],books:[],units:[],memberships:[],nextOffset:null};
  });
  try{
    await mount();
    let saved!: boolean;
    await act(async()=>{saved=await fieldbook.saveStudySettings({dailyMinutes:60});});
    expect(saved,fieldbook.getStudySettingsError()).toBe(true);
    expect(mocks.saveState).toHaveBeenCalled();
    const options=mocks.saveState.mock.calls.at(-1)![2];
    expect(options?.collections).toEqual(['profile','plans']);
    expect(fieldbook.state.plans.every(plan=>plan.target.type==='vocabulary'?!plan.target.unitId?.includes('editorial-starter'):true)).toBe(true);
  }finally{Object.assign(VOCABULARY_CATALOG,catalog);}
});

test('an account switch during asynchronous plan binding prevents saving the old account snapshot',async()=>{
  await mount();const pending=defer<void>();let operation!: Promise<boolean>;
  await act(async()=>{operation=fieldbook.mutatePlans(async draft=>{await pending.promise;draft.plans.push(makePlan({id:'account-a-only'}));});await Promise.resolve();});
  mocks.owner='account-2';
  await act(async()=>{pending.resolve();expect(await operation).toBe(false);});
  expect(mocks.saveState).not.toHaveBeenCalled();
});

test('an account switch while settings targets load prevents saving profile changes',async()=>{
  await mount();const pending=defer<{sections:unknown[];questions:unknown[]}>();mocks.examSectionsRead.mockImplementationOnce(()=>pending.promise);let operation!: Promise<boolean>;
  await act(async()=>{operation=fieldbook.saveStudySettings({dailyMinutes:45});await Promise.resolve();});
  await waitFor(()=>expect(mocks.examSectionsRead).toHaveBeenCalled());
  mocks.owner='account-2';
  await act(async()=>{pending.resolve({sections:[],questions:[{id:'q',sectionId:'part'}]});expect(await operation).toBe(false);});
  expect(mocks.saveState).not.toHaveBeenCalled();
});

test('dynamic vocabulary starts freeze current candidates durably and retain Planning origin',async()=>{
  const entry=addWord(mocks.initial,{term:'persistent',meaning:'Continuing over time.'});
  mocks.initial.vocabularyStates.find(row=>row.entryId===entry.id)!.manualStatus='unfamiliar';
  mocks.initial.plans=[makePlan({id:'dynamic-review',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:1,target:{type:'vocabulary',mode:'due-review',binding:'dynamic',assessmentMode:'dictation',cards:[]}})];
  await mount('/planning?week=next#task-dynamic-review');
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=draft.plans.filter(row=>row.id==='dynamic-review');});});
  await act(async()=>{expect(await fieldbook.startPlan('dynamic-review')).toBe(true);});
  expect(fieldbook.state.plans[0]).toMatchObject({status:'in_progress',target:{binding:'frozen',cards:[{entryId:entry.id,senseId:entry.senses[0].id}]}});
  expect(new URLSearchParams(currentPath.split('?')[1]).get('returnTo')).toBe('/planning?week=next&view=schedule#task-dynamic-review');
  expect(vocabTarget(mocks.saveState.mock.calls.at(-1)![0].plans[0]).binding).toBe('frozen');
});

test('empty dynamic vocabulary skips as no-longer-due without completion or navigation',async()=>{
  mocks.initial.plans=[makePlan({id:'empty-review',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:10,target:{type:'vocabulary',mode:'due-review',binding:'dynamic',assessmentMode:'definition',cards:[]}})];
  await mount('/');
  await act(async()=>{expect(await fieldbook.startPlan('empty-review')).toBe(true);});
  const plan=fieldbook.state.plans.find(row=>row.id==='empty-review')!;
  expect(plan).toMatchObject({status:'skipped',skipReason:'no-longer-due'});
  expect(plan.completedAt).toBeFalsy();
  expect(currentPath).toBe('/');
});

test.each(['add','replace'] as const)('manual due review %s persists a numeric capacity and starts the requested mode',async type=>{
  const entry=addWord(mocks.initial,{id:'manual-review-word',term:'persistent',meaning:'Continuing over time.'});
  recordVocabularyReview(mocks.initial,{entryId:entry.id,senseId:entry.senses[0].id,mode:'definition',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
  await mount('/planning');
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=type==='replace'?[makePlan({id:'replace-me',dateKey:'2099-01-01',status:'pending',estimatedMinutes:5})]:[];});});
  await act(async()=>{expect(await fieldbook.changePlan(type==='replace'?'replace-me':null,{type,skill:'vocabulary',practice:'due-review',assessmentMode:'definition',estimatedMinutes:5,dateKey:'2099-01-01',allowOverBudget:true})).toBe(true);});
  const plan=fieldbook.state.plans[0];
  expect(plan).toMatchObject({estimatedMinutes:5,quantity:5,target:{assessmentMode:'definition',batchSize:5,binding:'dynamic'}});
  await act(async()=>{expect(await fieldbook.startPlan(plan.id)).toBe(true);});
  expect(vocabTarget(fieldbook.state.plans[0]).cards).toEqual([{entryId:entry.id,senseId:entry.senses[0].id}]);
});

test('manual specialist recall remains startable when deliberately selected',async()=>{
  const entry=addWord(mocks.initial,{id:'specialist-word',term:'reliable',meaning:'Able to be trusted.',example:'The railway provides a reliable service.',synonyms:['dependable']} as Parameters<typeof addVocabularyItem>[1]);
  recordVocabularyReview(mocks.initial,{entryId:entry.id,senseId:entry.senses[0].id,mode:'cloze',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
  await mount('/planning');
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=[];});});
  await act(async()=>{expect(await fieldbook.changePlan(null,{type:'add',skill:'vocabulary',practice:'due-review',assessmentMode:'cloze',estimatedMinutes:5,dateKey:'2099-01-01',allowOverBudget:true})).toBe(true);});
  const id=fieldbook.state.plans[0].id;
  await act(async()=>{expect(await fieldbook.startPlan(id)).toBe(true);});
  expect(fieldbook.state.plans[0]).toMatchObject({status:'in_progress',target:{assessmentMode:'cloze',cards:[{entryId:entry.id,senseId:entry.senses[0].id}]}});
});

test('dynamic start takes distinct words before applying capacity and retains priority',async()=>{
  const first=addWord(mocks.initial,{id:'a',term:'harbor',senses:[{id:'one',definition:'A sheltered port.',example:'',pos:'noun'},{id:'two',definition:'To shelter something.',example:'',pos:'verb'}]});
  const second=addWord(mocks.initial,{id:'b',term:'beacon',meaning:'A guiding light.'});
  for(const entry of [first,second])for(const sense of entry.senses)recordVocabularyReview(mocks.initial,{entryId:entry.id,senseId:sense.id,mode:'definition',response:'wrong',result:'failure',occurredAt:'2020-01-01T00:00:00Z'});
  const plan=makePlan({id:'distinct',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:2,target:{type:'vocabulary',mode:'due-review',binding:'dynamic',assessmentMode:'definition',batchSize:2,cards:[]}});
  await mount('/planning');
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=[plan];});});
  await act(async()=>{expect(await fieldbook.startPlan(plan.id)).toBe(true);});
  expect(vocabTarget(fieldbook.state.plans[0]).cards).toEqual([{entryId:'a',senseId:'one'},{entryId:'b',senseId:second.senses[0].id}]);
});

test('resizing a dynamic review updates prompt capacity, charged budgets, and actual start count',async()=>{
  for(let i=0;i<10;i++){addVocabularyItem(mocks.initial,{id:`resize-${i}`,term:`word${i}`,meaning:'A meaning.'});}
  for(const state of mocks.initial.vocabularyStates)state.manualStatus='unfamiliar';
  await mount('/planning');
  await act(async()=>{await fieldbook.persist(draft=>{draft.settings.days=[1,2,3,4,5,6,7];draft.settings.dailyMinutes=12;draft.settings.planning.vocabularyMode='fixed';draft.settings.planning.vocabularyMinutes=2;draft.plans=[makePlan({id:'resize',dateKey:'2099-01-01',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:10,quantity:10,target:{type:'vocabulary',mode:'due-review',binding:'dynamic',assessmentMode:'definition',batchSize:10,cards:[]}})];});});
  await act(async()=>{expect(await fieldbook.changePlan('resize',{type:'resize',estimatedMinutes:2})).toBe(true);});
  expect(fieldbook.state.plans[0]).toMatchObject({estimatedMinutes:2,quantity:2,target:{batchSize:2}});
  const budget=studyBudget(fieldbook.state.settings,'2099-01-01');
  expect(fieldbook.state.plans.reduce((sum,row)=>sum+row.estimatedMinutes,0)).toBeLessThanOrEqual(budget.daily);
  expect(fieldbook.state.plans.filter(row=>row.skill==='vocabulary').reduce((sum,row)=>sum+row.estimatedMinutes,0)).toBe(budget.vocabulary);
  await act(async()=>{expect(await fieldbook.startPlan('resize')).toBe(true);});
  expect(vocabTarget(fieldbook.state.plans[0]).cards).toHaveLength(2);
});

test('empty review save failure and restore retain dynamic semantics for newly eligible words',async()=>{
  const plan=makePlan({id:'empty-restorable',dateKey:'2099-01-01',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:2,target:{type:'vocabulary',mode:'due-review',binding:'dynamic',assessmentMode:'definition',batchSize:2,cards:[]}});
  await mount('/planning');
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=[plan];});});
  mocks.saveState.mockResolvedValueOnce(false);
  await act(async()=>{expect(await fieldbook.startPlan(plan.id)).toBe(false);});
  expect(fieldbook.state.plans[0]).toEqual(plan);
  await act(async()=>{expect(await fieldbook.startPlan(plan.id)).toBe(true);});
  expect(fieldbook.state.plans[0]).toMatchObject({status:'skipped',skipReason:'no-longer-due',target:{binding:'dynamic',cards:[]}});
  await act(async()=>{expect(await fieldbook.changePlan(plan.id,{type:'restore',allowOverBudget:true})).toBe(true);await fieldbook.persist(draft=>{const entry=addWord(draft,{id:'newly-due',term:'beacon',meaning:'A guiding light.'});draft.vocabularyStates.find(row=>row.entryId===entry.id)!.manualStatus='unfamiliar';});});
  await act(async()=>{expect(await fieldbook.startPlan(plan.id)).toBe(true);});
  expect(fieldbook.state.plans[0]).toMatchObject({status:'in_progress',target:{binding:'frozen',cards:[{entryId:'newly-due'}]}});
});

test('Planning opens a correctable travel batch with its original targets when one former sense is missing', async () => {
  const released = cloneVocabularyCatalogData();
  const curriculum = getVocabularyTeachingPayload().curriculum.topics;
  const bookId = 'ielts-vocabulary';
  const unitId = 'ielts-vocabulary-chapter-14-group-01';
  const flight = released.entries.find(entry => entry.term === 'flight')!;
  const teaching = curriculum.find(row => row.entryId === flight.id && row.bookId === bookId && row.unitId === unitId)!.sense;
  const target = { type: 'vocabulary' as const, mode: 'learning-batch' as const, selectionPolicy: 'exact' as const, assessmentMode: 'definition' as const, bookId, unitId, batchIndex: 0, batchSize: 10, cards: [{ entryId: flight.id, senseId: flight.senses[0].id }] };
  mocks.releasedRead.mockResolvedValue({
    books: released.books.filter(book => book.id === bookId),
    units: released.units.filter(unit => unit.id === unitId),
    memberships: released.memberships.filter(member => member.unitId === unitId && member.entryId === flight.id),
    entries: [{ ...flight, senses: [teaching] }],
  });
  await mount('/planning');
  await act(async () => { await fieldbook.persist(draft => { draft.plans = [makePlan({ id: 'legacy-flight', kind: 'vocabulary', skill: 'vocabulary', status: 'pending', target })]; }); });
  await act(async () => { expect(await fieldbook.startPlan('legacy-flight')).toBe(true); });
  const destination = new URL(currentPath, 'https://fieldbook.local');
  expect(destination.pathname).toBe(`/vocabulary/wordbooks/${bookId}/groups/${unitId}/learn`);
  expect(destination.searchParams.get('planId')).toBe('legacy-flight');
  expect(fieldbook.state.plans[0].target).toEqual(target);
});

test('starting a frozen learning batch will not replace its unavailable assessment mode', async () => {
  const bookId = 'fixed-mode-book', unitId = 'fixed-mode-group';
  const entry = addWord(mocks.initial, { term: 'constraint', meaning: 'A limit or restriction.' });
  const target = { type: 'vocabulary' as const, mode: 'learning-batch' as const, bookId, unitId, assessmentMode: 'cloze' as const,
    batchIndex: 0, batchSize: 1, cards: [{ entryId: entry.id, senseId: entry.senses[0].id }] };
  VOCABULARY_CATALOG.units.push({ id: unitId, bookId, kind: 'group', entryIds: [entry.id] } as CatalogUnit);
  VOCABULARY_CATALOG.memberships.push({ id: unitId, bookId, unitId, entryId: entry.id, order: 0 } as CatalogMembership);
  try {
    await mount('/planning');
    await act(async () => { await fieldbook.persist(draft => { draft.plans = [makePlan({ id: 'fixed-mode-plan', kind: 'vocabulary', skill: 'vocabulary', status: 'pending', target })]; }); });
    await act(async () => { await expect(fieldbook.startPlan('fixed-mode-plan')).rejects.toThrow(/assessment mode/); });
    expect(fieldbook.state.plans[0]).toMatchObject({ status: 'pending', target });
  } finally {
    VOCABULARY_CATALOG.units = VOCABULARY_CATALOG.units.filter(unit => unit.id !== unitId);
    VOCABULARY_CATALOG.memberships = VOCABULARY_CATALOG.memberships.filter(member => member.unitId !== unitId);
  }
});

test('a prospective book-wide learning ordinal resolves across eligible group batches',async()=>{
  const groups=[{id:'ordinal-first',bookId:'ordinal-book',kind:'group',order:1,entryIds:[] as string[]} as CatalogUnit,{id:'ordinal-second',bookId:'ordinal-book',kind:'group',order:2,entryIds:[] as string[]} as CatalogUnit];
  const members: CatalogMembership[]=[];
  for(let i=0;i<13;i++){const entry=addWord(mocks.initial,{id:`ordinal-${i}`,term:`ordinal${i}`,meaning:'A meaning.'});if(i<3)entry.tags.push('archived');const group=groups[i<12?0:1];group.entryIds!.push(entry.id);members.push({id:`ordinal-member-${i}`,entryId:entry.id,bookId:group.bookId,unitId:group.id,order:i} as CatalogMembership);}
  VOCABULARY_CATALOG.units.push(...groups);VOCABULARY_CATALOG.memberships.push(...members);
  try {
    await mount('/planning');
    await act(async()=>{await fieldbook.persist(draft=>{draft.plans=[makePlan({id:'ordinal-plan',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:10,target:{type:'vocabulary',mode:'learning-batch',bookId:'ordinal-book',assessmentMode:'definition',batchIndex:1,batchSize:10,cards:[]}})];});});
    await act(async()=>{expect(await fieldbook.startPlan('ordinal-plan')).toBe(true);});
    expect(fieldbook.state.plans[0]).toMatchObject({status:'in_progress',target:{unitId:'ordinal-second',batchIndex:0,cards:[{entryId:'ordinal-12'}]}});
  }finally{VOCABULARY_CATALOG.units=VOCABULARY_CATALOG.units.filter(group=>group.bookId!=='ordinal-book');VOCABULARY_CATALOG.memberships=VOCABULARY_CATALOG.memberships.filter(member=>member.bookId!=='ordinal-book');}
});

test('frozen legacy reviews load requested resources and remain retryable after failure',async()=>{
  const entry=addWord(mocks.initial,{term:'persistent',meaning:'Continuing over time.'});
  mocks.initial.plans=[makePlan({id:'legacy-review',kind:'vocabulary',skill:'vocabulary',status:'pending',target:{type:'vocabulary',mode:'due-review',assessmentMode:'definition',cards:[{entryId:entry.id,senseId:entry.senses[0].id}]}})];
  await mount('/');
  mocks.releasedRead.mockRejectedValueOnce(new Error('Offline'));
  mocks.teachingRead.mockRejectedValueOnce(new Error('Offline'));
  await act(async()=>{await expect(fieldbook.startPlan('legacy-review')).rejects.toThrow('Offline');});
  expect(fieldbook.state.plans[0].status).toBe('pending');
  await act(async()=>{expect(await fieldbook.startPlan('legacy-review',{force:true})).toBe(true);});
  expect(mocks.releasedRead).toHaveBeenCalledWith(expect.objectContaining({entryIds:[entry.id],force:true}));
});

test.each(['due-review','learning-batch'] as const)('dynamic reviews reserve exact pairs by mode without changing existing frozen %s targets',async reservedMode=>{
  const first=addWord(mocks.initial,{id:'first',term:'first',meaning:'The first meaning.'});
  const second=addWord(mocks.initial,{id:'second',term:'second',meaning:'The second meaning.'});
  for(const learning of mocks.initial.vocabularyStates)learning.manualStatus='unfamiliar';
  const frozen=makePlan({id:'reserved',kind:'vocabulary',skill:'vocabulary',status:'pending',target:{type:'vocabulary',mode:reservedMode,assessmentMode:'dictation',cards:[{entryId:first.id,senseId:first.senses[0].id}]}});
  const dynamic=makePlan({id:'dynamic',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:10,target:{type:'vocabulary',mode:'due-review',binding:'dynamic',batchSize:1,assessmentMode:'dictation',cards:[]}});
  mocks.initial.plans=[frozen,dynamic];await mount('/planning');
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=[structuredClone(frozen),structuredClone(dynamic)];});});
  await act(async()=>{expect(await fieldbook.startPlan('dynamic')).toBe(true);});
  expect(fieldbook.state.plans[0]).toEqual(frozen);
  expect(vocabTarget(fieldbook.state.plans[1]).cards).toEqual([{entryId:second.id,senseId:second.senses[0].id}]);
});

test.each(['invalid',0,-1,10001,Infinity])('invalid dynamic review capacity %s remains retryable instead of being skipped',async(batchSize)=>{
  mocks.initial.plans=[makePlan({id:'bad-capacity',kind:'vocabulary',skill:'vocabulary',status:'pending',target:{type:'vocabulary',mode:'due-review',binding:'dynamic',batchSize:batchSize as number,assessmentMode:'definition',cards:[]}})];
  await mount('/planning');
  await act(async()=>{await expect(fieldbook.startPlan('bad-capacity')).rejects.toThrow(/capacity|size/i);});
  expect(fieldbook.state.plans.find(plan=>plan.id==='bad-capacity')!.status).toBe('pending');
});

test('concurrent dynamic review starts reserve different pairs at durable save time',async()=>{
  addVocabularyItem(mocks.initial,{id:'first',term:'first',meaning:'The first meaning.'});
  addVocabularyItem(mocks.initial,{id:'second',term:'second',meaning:'The second meaning.'});
  for(const learning of mocks.initial.vocabularyStates)learning.manualStatus='unfamiliar';
  const plans=['one','two'].map(id=>makePlan({id,kind:'vocabulary',skill:'vocabulary',status:'pending',target:{type:'vocabulary',mode:'due-review',binding:'dynamic',batchSize:1,assessmentMode:'dictation',cards:[]}}));
  mocks.initial.plans=structuredClone(plans);await mount('/planning');
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=structuredClone(plans);});});
  await act(async()=>{expect(await Promise.all([fieldbook.startPlan('one'),fieldbook.startPlan('two')])).toEqual([true,true]);});
  const targets=fieldbook.state.plans.map(plan=>vocabTarget(plan));
  expect(targets).toHaveLength(2);
  expect(targets.every(target=>target.binding==='frozen' && target.cards!.length===1)).toBe(true);
  expect(targets[0].cards).not.toEqual(targets[1].cards);
});

test('bulk backlog saves are atomic, preserve drafts on failure and reject stale previews',async()=>{
 await mount('/planning');
 await act(async()=>{await fieldbook.mutatePlans(draft=>{draft.plans=[makePlan({id:'a',dateKey:'2020-01-01',status:'pending',estimatedMinutes:10}),makePlan({id:'b',dateKey:'2020-01-02',status:'in_progress',startedAt:'2020-01-02',estimatedMinutes:10})];});fieldbook.setWritingDraft('q1','Keep unsaved writing');});
 const preview=previewBacklogChange(fieldbook.state,{type:'skip',ids:['a','b'],includeStarted:true});
 mocks.saveState.mockClear();mocks.saveState.mockResolvedValueOnce(false);
 await act(async()=>{expect(await fieldbook.saveBacklogPreview(preview)).toBe(false);});
 expect(fieldbook.state.plans.map(plan=>plan.status)).toEqual(['pending','in_progress']);expect(fieldbook.draftSaveStatus('q1')).toBe('unsaved');
 await act(async()=>{expect(await fieldbook.saveBacklogPreview(preview)).toBe(true);});
 expect(fieldbook.state.plans.map(plan=>plan.status)).toEqual(['skipped','skipped']);expect(mocks.saveState).toHaveBeenCalledTimes(2);
 await act(async()=>{await expect(fieldbook.saveBacklogPreview(preview)).rejects.toThrow(/schedule changed/i);});expect(mocks.saveState).toHaveBeenCalledTimes(2);
});

function ReturnHistoryControls(){const location=useLocation(),navigate=useNavigate();return <><output aria-label="Owned history location">{location.pathname+location.search+location.hash}</output><button onClick={()=>navigate(-1)}>Browser back</button><button onClick={()=>navigate(1)}>Browser forward</button></>;}
test.each(['/today?view=overdue','/planning?view=overdue#planning-backlog'])('actual task completion returns through owned history to the focused task from %s',async source=>{
 const scroll=vi.spyOn(window,'scrollTo').mockImplementation(()=>{});sessionStorage.clear();window.history.replaceState({idx:0},'','/sentinel');window.history.pushState({idx:1},'',source);
 mocks.initial.settings.days=[];mocks.initial.settings.vocabulary.autoPlay=false;
 const entry=addWord(mocks.initial,{id:'return-word',term:'persistent',meaning:'Continuing over time.'});
 mocks.initial.plans=[makePlan({id:'return-old',dateKey:'2020-01-01',kind:'vocabulary',skill:'vocabulary',status:'in_progress',startedAt:'2020-01-01T00:00:00Z',title:'Historical review',estimatedMinutes:120,target:{type:'vocabulary',mode:'due-review',binding:'frozen',assessmentMode:'dictation',cards:[{entryId:entry.id,senseId:entry.senses[0].id}]}})];
 const view=render(<BrowserRouter><FieldbookProvider><Probe/><Routes><Route path="/sentinel" element={<p>Before source</p>}/><Route path="/today" element={<TodayPage/>}/><Route path="/planning" element={<PlanningPage/>}/><Route path="/vocabulary/review" element={<VocabularyPracticePage/>}/><Route path="/vocabulary/history/:sessionId" element={<VocabularyPracticePage/>}/></Routes><ReturnHistoryControls/></FieldbookProvider></BrowserRouter>);
 try {
  await waitFor(()=>expect(fieldbook.booted).toBe(true));
  if(source.startsWith('/planning')&&screen.queryByRole('button',{name:/Waiting ·/})?.getAttribute('aria-pressed')!=='true')fireEvent.click(await screen.findByRole('button',{name:/Waiting ·/}));
  fireEvent.click(await screen.findByRole('button',{name:'Resume'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Start session'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Start session'}));
  fireEvent.change(await screen.findByRole('textbox',{name:'Answer 1'}),{target:{value:'persistent'}});fireEvent.click(screen.getByRole('button',{name:'Submit session'}));
  await waitFor(()=>expect(fieldbook.state.plans.find(plan=>plan.id==='return-old')?.status).toBe('completed'));
  const destination=(source.startsWith('/planning')?'/planning?view=waiting':source.split('#')[0])+'#task-return-old';
  const back=await screen.findByRole('link',{name:source.startsWith('/today')?'Back to Today':'Back to Planning'});
  expect(back).toHaveAttribute('href',destination);fireEvent.click(back);
  await waitFor(()=>expect(screen.getByLabelText('Owned history location')).toHaveTextContent(destination));
  if(!source.startsWith('/planning'))await waitFor(()=>expect(view.container.querySelector('#task-return-old')).toHaveFocus());
  if(source.startsWith('/planning')){
   expect(await screen.findByRole('button',{name:/Waiting ·/})).toHaveAttribute('aria-pressed','true');
   expect(view.container.querySelector('#task-return-old')).not.toBeInTheDocument();
  }else expect(view.container.querySelector('#task-return-old')).toHaveTextContent('Completed');
  fireEvent.click(screen.getByRole('button',{name:'Browser back'}));expect(await screen.findByText('Before source')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Browser forward'}));await waitFor(()=>expect(screen.getByLabelText('Owned history location')).toHaveTextContent(destination));
 }finally{view.unmount();scroll.mockRestore();window.history.replaceState({},'','/');}
});

function DelayedStartNavigation(){const navigate=useNavigate();return <><ReturnHistoryControls/><button onClick={()=>navigate('/planning?view=intervening',{state:{keep:'intervening'}})}>Open intervening Planning</button></>;}
test.each(['catalog','save'])('a delayed %s task start preserves an intervening browser entry and its history',async delay=>{
 const scroll=vi.spyOn(window,'scrollTo').mockImplementation(()=>{});sessionStorage.clear();window.history.replaceState({idx:0},'','/sentinel');window.history.pushState({idx:1},'','/today?view=source');
 mocks.initial.settings.days=[];
 const entry=addWord(mocks.initial,{id:'delayed-word',term:'persistent',meaning:'Continuing over time.'});
 const target={type:'vocabulary' as const,mode:'due-review' as const,binding:'frozen' as const,assessmentMode:'dictation' as const,cards:[{entryId:entry.id,senseId:entry.senses[0].id}]};
 mocks.initial.plans=[makePlan({id:'delayed-task',dateKey:'2099-01-01',kind:'vocabulary',skill:'vocabulary',status:'pending',estimatedMinutes:120,target})];
 const view=render(<BrowserRouter><FieldbookProvider><Probe/><DelayedStartNavigation/></FieldbookProvider></BrowserRouter>);
 try {
  await waitFor(()=>expect(fieldbook.booted).toBe(true));await act(async()=>{fieldbook.setWritingDraft('q1','Keep this live draft');});
  const blocked=defer<unknown>();mocks.teachingRead.mockClear();mocks.saveState.mockClear();
  if(delay==='catalog')mocks.teachingRead.mockReturnValueOnce(blocked.promise as ReturnType<typeof mocks.teachingRead>);else mocks.saveState.mockReturnValueOnce(blocked.promise as ReturnType<typeof mocks.saveState>);
  let starting!: Promise<boolean>;await act(async()=>{starting=fieldbook.startPlan('delayed-task');});
  await waitFor(()=>expect(delay==='catalog'?mocks.teachingRead:mocks.saveState).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button',{name:'Open intervening Planning'}));
  expect(screen.getByLabelText('Owned history location')).toHaveTextContent('/planning?view=intervening');
  const intervening=structuredClone(window.history.state);
  await act(async()=>{blocked.resolve(delay==='catalog'?{books:[],units:[],entries:[],memberships:[]}:true);await starting;});
  expect(screen.getByLabelText('Owned history location')).toHaveTextContent('/planning?view=intervening');expect(window.history.state).toEqual(intervening);
  expect(fieldbook.state.plans.find(plan=>plan.id==='delayed-task')).toMatchObject({status:'in_progress',target});
  expect(fieldbook.state.drafts.q1.text).toBe('Keep this live draft');expect(fieldbook.state.vocabularySessions).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'Browser back'}));await waitFor(()=>expect(screen.getByLabelText('Owned history location')).toHaveTextContent('/today?view=source'));expect(window.location.hash).toBe('');
  fireEvent.click(screen.getByRole('button',{name:'Browser back'}));await waitFor(()=>expect(screen.getByLabelText('Owned history location')).toHaveTextContent('/sentinel'));
  fireEvent.click(screen.getByRole('button',{name:'Browser forward'}));await waitFor(()=>expect(screen.getByLabelText('Owned history location')).toHaveTextContent('/today?view=source'));
  fireEvent.click(screen.getByRole('button',{name:'Browser forward'}));await waitFor(()=>expect(screen.getByLabelText('Owned history location')).toHaveTextContent('/planning?view=intervening'));expect(window.history.state).toEqual(intervening);
 }finally{view.unmount();scroll.mockRestore();window.history.replaceState({},'','/');}
});


test.each(['due-review','learning-batch'] as const)('settings save uses canonical regeneration and preserves frozen %s targets through queued replay',async mode=>{
  mocks.initial.settings.days=[1,2,3,4,5,6,7];mocks.initial.settings.skills=['writing'];
  await mount();
  const frozen=makePlan({id:'settings-frozen',dateKey:'2099-01-01',origin:'automatic',status:'pending',kind:'vocabulary',skill:'vocabulary',estimatedMinutes:1,target:{type:'vocabulary',binding:'frozen',mode,assessmentMode:'definition',cards:[{entryId:'word',senseId:'sense'}]},draft:{answer:'Keep the frozen answer'} as unknown as boolean});
  const carry=makePlan({id:'settings-carry',dateKey:'2000-01-01',origin:'automatic',status:'pending',kind:'1',skill:'writing',estimatedMinutes:10,target:{type:'question',skill:'writing',questionId:'q1',mode:'overview'}});
  const started={...carry,id:'settings-started',dateKey:'2099-01-01',status:'in_progress' as const,startedAt:'2026-10-01T00:00:00Z',draft:{text:'Keep started work'} as unknown as boolean};
  const staleReview={...frozen,id:'settings-stale',dateKey:'2000-01-01',draft:undefined,target:{...vocabTarget(frozen),mode:'due-review' as const,binding:'dynamic' as const,cards:[]}};
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans.push(frozen,carry,staleReview,started);draft.activePlanId=staleReview.id;});});
  const before=structuredClone(fieldbook.state),expected=structuredClone(before);expected.settings.dailyMinutes=60;ensureUnifiedPlans(expected);
  mocks.saveState.mockResolvedValueOnce(false);
  await act(async()=>{expect(await fieldbook.saveStudySettings({dailyMinutes:60})).toBe(false);});
  expect(fieldbook.state).toEqual(before);
  mocks.saveState.mockClear();const pending=defer();mocks.saveState.mockReturnValueOnce(pending.promise);
  let saving!: Promise<boolean>,autosave!: Promise<boolean>;await act(async()=>{saving=fieldbook.saveStudySettings({dailyMinutes:60});});
  await waitFor(()=>expect(mocks.saveState).toHaveBeenCalledTimes(1));
  await act(async()=>{autosave=fieldbook.persist(draft=>{draft.drafts.q1.text='Typed while settings saved';});});
  await act(async()=>{pending.resolve(true);expect(await saving).toBe(true);await autosave;});
  const saved=mocks.saveState.mock.calls.at(-1)![0];
  expect(saved.plans.find(plan=>plan.id===frozen.id)).toEqual(frozen);
  expect(fieldbook.state.plans.find(plan=>plan.id===frozen.id)).toEqual(frozen);
  expect(saved.plans.find(plan=>plan.id===started.id)).toEqual(started);
  expect(fieldbook.state.plans.find(plan=>plan.id===started.id)).toEqual(started);
  expect(fieldbook.state.plans.find(plan=>plan.id===carry.id)).toMatchObject({originalDateKey:carry.dateKey,target:carry.target});
  // Target binding adds resource details after generation; rotation and schedule must remain identical.
  const schedule=(plans: StudyPlan[])=>plans.map(({id,dateKey,kind,skill,rotationIndex,estimatedMinutes})=>({id,dateKey,kind,skill,rotationIndex,estimatedMinutes})).sort((a,b)=>a.id.localeCompare(b.id));
  expect(schedule(saved.plans)).toEqual(schedule(expected.plans));
  expect(schedule(fieldbook.state.plans)).toEqual(schedule(expected.plans));
  expect(fieldbook.state.drafts.q1.text).toBe('Typed while settings saved');
  expect(saved.activePlanId).toBeNull();expect(fieldbook.state.activePlanId).toBeNull();
  expect(fieldbook.state.plans.find(plan=>plan.id===staleReview.id)).toMatchObject({status:'skipped',skipReason:'merged-review',target:staleReview.target});
});


test('a vocabulary-only settings rebuild commits newly generated tasks when every existing task is protected',async()=>{
  mocks.initial.settings.days=[1,2,3,4,5,6,7];mocks.initial.settings.skills=['writing'];
  await mount();
  const frozen=makePlan({id:'only-frozen',dateKey:'2099-01-01',origin:'automatic',status:'pending',kind:'vocabulary',skill:'vocabulary',estimatedMinutes:1,target:{type:'vocabulary',binding:'frozen',mode:'due-review',assessmentMode:'dictation',cards:[{entryId:'word',senseId:'sense'}]}});
  await act(async()=>{await fieldbook.persist(draft=>{draft.plans=[frozen];});});
  mocks.saveState.mockClear();
  await act(async()=>{expect(await fieldbook.saveStudySettings({vocabulary:{mode:'definition'}})).toBe(true);});
  const saved=mocks.saveState.mock.calls.at(-1)![0];
  expect(saved.plans.length).toBeGreaterThan(1);
  expect(fieldbook.state.plans).toEqual(saved.plans);
  expect(fieldbook.state.plans.find(plan=>plan.id===frozen.id)).toEqual(frozen);
  expect(fieldbook.state.settings.vocabulary.mode).toBe('definition');
});

test('schedule refresh keeps exercise resources deferred until a task starts',async()=>{
  mocks.initial.settings.days=[1,2,3,4,5,6,7];
  mocks.initial.settings.skills=['reading'];
  mocks.initial.settings.dailyMinutes=14;
  mocks.initial.settings.planning.newWordsPerDay=0;
  const days=Array.from({length:7},(_,index)=>{const at=new Date();at.setDate(at.getDate()+index);return `${at.getFullYear()}-${String(at.getMonth()+1).padStart(2,'0')}-${String(at.getDate()).padStart(2,'0')}`;});
  mocks.examCatalogRead.mockResolvedValue({papers:[],sections:days.map((_,index)=>({id:`section-${index}`,skill:'reading',status:'ready',part:1,questionCount:13}))});
  mocks.examSectionsRead.mockImplementation(async (rawIds)=>{const ids=rawIds as string[];return {sections:ids.map(id=>({id,skill:'reading',status:'ready',sentences:[]})),questions:ids.flatMap(id=>Array.from({length:13},(_,index)=>({id:`${id}-q${index+1}`,sectionId:id,number:index+1})))};});
  await mount('/planning');
  await act(async()=>{expect(await fieldbook.ensureUnifiedPlans()).toBe(true);});
  expect(mocks.examSectionsRead).not.toHaveBeenCalled();
  const current=fieldbook.state.plans.find(plan=>plan.dateKey===days[0])!;
  expect(sectionTarget(current).questionIds?.length || 0).toBe(0);
  const future=fieldbook.state.plans.filter(plan=>plan.dateKey>days[0]);
  expect(future).toHaveLength(6);
  expect(future.every(plan=>!sectionTarget(plan).questionIds?.length)).toBe(true);
});

test.each([false,true])('starting a fourteen-minute passage binds all thirteen questions while an existing session keeps its scope (started: %s)',async started=>{
  const questions=Array.from({length:13},(_,index)=>({id:`q${index+1}`,sectionId:'source:1238',number:index+1,type:index<6?'gap':'true-false',points:1}));
  mocks.initial.settings.days=[];
  mocks.initial.plans=[makePlan({id:'manatees',kind:'reading-practice',skill:'reading',status:started?'in_progress':'pending',startedAt:started?'2026-11-12T10:00:00Z':null,estimatedMinutes:14,target:{type:'section',skill:'reading',sectionId:'source:1238',mode:'practice',questionIds:questions.slice(0,7).map(question=>question.id)}})];
  mocks.examSectionsRead.mockResolvedValue({sections:[{id:'source:1238',skill:'reading',status:'ready',questionCount:13}],questions});
  await mount('/planning');
  await act(async()=>{expect(await fieldbook.startPlan('manatees')).toBe(true);});
  const expected=questions.slice(0,started?7:13).map(question=>question.id);
  expect(sectionTarget(fieldbook.state.plans.find(plan=>plan.id==='manatees')!).questionIds).toEqual(expected);
  expect(new URL(currentPath,'https://fieldbook.local').searchParams.get('questions')).toBe(JSON.stringify(expected));
});

test('persistNow rolls back optimistic receptive completion on failure and retries once on planning conflict', async () => {
  const startedAt = '2026-10-12T10:00:00Z';
  const completedAt = '2026-10-12T10:15:00Z';
  const plan = makePlan({
    id: 'read-1',
    kind: 'reading-practice',
    skill: 'reading',
    origin: 'manual',
    dateKey: '2026-10-12',
    estimatedMinutes: 20,
    status: 'in_progress',
    startedAt,
    target: { type: 'section', skill: 'reading', sectionId: 'sec-1', mode: 'practice', questionIds: ['q1'] },
  });
  const attempt = makeExamAttempt({
    id: 'att-1',
    planId: 'read-1',
    skill: 'reading',
    mode: 'practice',
    status: 'completed',
    sectionIds: ['sec-1'],
    startedAt,
    completedAt,
    updatedAt: completedAt,
    responses: { q1: 'yes' },
    results: { q1: true },
    questionSnapshot: [makeExamQuestion({ id: 'q1' })],
  });
  mocks.statuses = { plans: 'ready', profile: 'ready', examAttempts: 'ready' };
  mocks.initial.plans = [structuredClone(plan)];
  mocks.initial.activePlanId = 'read-1';
  await mount('/reading');

  mocks.saveState.mockImplementationOnce(async (_next, onError) => { onError?.('Network failure'); return false; });
  const draft1 = structuredClone(fieldbook.stateRef.current);
  draft1.examAttempts = [structuredClone(attempt)];
  await act(async () => { expect(await fieldbook.persistNow(draft1, { collections: ['examAttempts', 'plans'] })).toBe(false); });
  expect(fieldbook.state.plans[0].status).toBe('in_progress');
  expect(fieldbook.state.activePlanId).toBe('read-1');

  mocks.planningRead.mockResolvedValueOnce({ settings: fieldbook.state.settings, activePlanId: 'read-1', plans: [structuredClone(plan)] });
  mocks.saveState
    .mockImplementationOnce(async (_next, onError) => { onError?.('Your plan changed on another device.'); return false; })
    .mockResolvedValueOnce(true);
  const draft2 = structuredClone(fieldbook.stateRef.current);
  draft2.examAttempts = [structuredClone(attempt)];
  await act(async () => { expect(await fieldbook.persistNow(draft2, { collections: ['examAttempts', 'plans'] })).toBe(true); });
  expect(mocks.planningRead).toHaveBeenCalledTimes(1);
  expect(fieldbook.state.plans[0]).toMatchObject({ status: 'completed', linkedSessionId: 'att-1' });
  expect(fieldbook.state.activePlanId).toBeNull();
});

test('persistVocabularySession refreshes conflict and completes open bound task on latest schedule', async () => {
  const refs = [{ entryId: 'word', senseId: 'sense' }];
  mocks.initial.plans = [makePlan({
    id: 'vocab-plan',
    kind: 'vocabulary',
    skill: 'vocabulary',
    status: 'in_progress',
    startedAt: '2026-10-20T01:00:00Z',
    target: { type: 'vocabulary', mode: 'due-review', assessmentMode: 'dictation', cards: refs },
  })];
  mocks.initial.activePlanId = 'vocab-plan';
  mocks.statuses = { plans: 'ready', profile: 'ready' };
  await mount('/vocabulary/review');
  const draft = structuredClone(fieldbook.stateRef.current);
  draft.vocabularySessions.push(makeVocabSession({
    id: 'vocab-sess',
    planId: 'vocab-plan',
    status: 'submitted',
    mode: 'dictation',
    startedAt: '2026-10-20T01:01:00Z',
    submittedAt: '2026-10-20T01:10:00Z',
    results: [{ ...refs[0], cardId: `${refs[0].entryId}:${refs[0].senseId}`, term: refs[0].entryId, expectedAnswer: refs[0].entryId, definition: '', example: '', response: 'correct', result: 'success' }],
  }));
  mocks.saveState.mockClear();
  mocks.saveState
    .mockImplementationOnce(async (_next, onError) => { onError?.('Your plan changed on another device.'); return false; })
    .mockResolvedValueOnce(true);
  mocks.planningRead.mockResolvedValueOnce({
    settings: fieldbook.state.settings,
    activePlanId: 'vocab-plan',
    plans: [structuredClone(draft.plans[0]), makePlan({ id: 'unrelated-plan', kind: 'writing', status: 'pending', dateKey: '2026-10-25' })],
  });
  const onResult = vi.fn();
  await act(async () => { expect(await fieldbook.persistVocabularySession(draft, 'vocab-sess', { onResult })).toBe(true); });
  expect(mocks.planningRead).toHaveBeenCalledTimes(1);
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
  expect(fieldbook.state.plans.find(row => row.id === 'vocab-plan')).toMatchObject({ status: 'completed', linkedSessionId: 'vocab-sess' });
  expect(fieldbook.state.activePlanId).toBeNull();
});

test('saveAttempt freezes submittedAt on retry, completes bound error-review, and retries on planning conflict', async () => {
  const errId = 'err-bound';
  const startedAt = '2026-10-20T09:00:00Z';
  mocks.initial.sessions = [makeAttempt({ id: 's0', essay: 'First answer' })];
  mocks.initial.drafts.q1 = normalizeDraft({ text: 'Completed writing essay', parentSessionId: 's0', targetErrorIds: [errId] });
  mocks.initial.errors = [{ id: errId, date: '2026-10-19', code: 'TA', text: 'State trend', next: 'Fix', sourceSessionId: 's0', sourceAssessmentId: null, reviewCount: 0, lastReviewedAt: null, nextReviewAt: '2026-10-19', resolved: false }];
  mocks.initial.plans = [makePlan({
    id: 'err-rev-plan',
    kind: 'review',
    skill: 'writing',
    origin: 'manual',
    status: 'in_progress',
    startedAt,
    dateKey: '2026-10-20',
    target: { type: 'error-review', errorIds: [errId] },
  })];
  mocks.initial.activePlanId = 'err-rev-plan';
  mocks.statuses = { plans: 'ready', profile: 'ready', drafts: 'ready', sessions: 'ready', errors: 'ready' };
  await mount('/write');
  await act(async () => {
    fieldbook.setPendingAttempt({
      id: 'attempt-frozen',
      question: mocks.initial.questions[0],
      essay: 'Completed writing essay',
      skill: 'writing',
      practiceMode: 'full',
      parentSessionId: 's0',
      targetErrorIds: [errId],
      reviewErrorId: errId,
    });
  });

  mocks.saveState.mockClear();
  mocks.saveState
    .mockImplementationOnce(async (_next, onError) => { onError?.('Your plan changed on another device.'); return false; })
    .mockResolvedValueOnce(true);
  mocks.planningRead.mockResolvedValueOnce({
    settings: fieldbook.state.settings,
    activePlanId: 'err-rev-plan',
    plans: structuredClone(mocks.initial.plans),
  });

  await act(async () => {
    await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' });
  });
  expect(mocks.planningRead).toHaveBeenCalledTimes(1);
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
  const firstSessionDate = mocks.saveState.mock.calls[0][0].sessions[1].date;
  const secondSessionDate = mocks.saveState.mock.calls[1][0].sessions[1].date;
  expect(secondSessionDate).toBe(firstSessionDate);
  expect(fieldbook.state.sessions[1]).toMatchObject({ parentSessionId: 's0', targetErrorIds: [errId] });
  expect(fieldbook.state.drafts.q1).toMatchObject({ parentSessionId: null, targetErrorIds: [] });
  expect(fieldbook.state.plans[0].status).toBe('completed');
  expect(fieldbook.state.activePlanId).toBeNull();
});

test('/speak hydrates selectedTopic and deskPart from an in-progress active speaking plan', async () => {
  mocks.initial.speakingTopics = [
    { id: 'sp-first', part: 2, title: 'First topic', cueCard: 'First' },
    { id: 'sp-target', part: 1, title: 'Planned Part 1 topic', questions: ['Where do you work?'] },
  ];
  mocks.initial.plans = [makePlan({
    id: 'speak-plan',
    kind: 'speaking-p1',
    skill: 'speaking',
    origin: 'manual',
    status: 'in_progress',
    startedAt: '2026-10-20T10:00:00Z',
    dateKey: '2026-10-20',
    questionId: 'sp-target',
    target: { type: 'question', skill: 'speaking', questionId: 'sp-target', part: '1', mode: 'full' },
  })];
  mocks.initial.activePlanId = 'speak-plan';
  await mount('/speak');
  expect(fieldbook.selectedTopic?.id).toBe('sp-target');
  expect(fieldbook.deskPart).toBe('1');
});

test('Phase 1D: fallback question uses English format, drafts clone immutably, toggleFavorite scopes profile, and startSpeakingPractice enforces Part 2 stories', async () => {
  mocks.initial.questions = [];
  mocks.initial.speakingTopics = [
    { id: 'p1', part: 1, title: 'Hometown', questions: ['Where do you live?'] },
    { id: 'p2', part: 2, title: 'A trip', cueCard: 'Describe a trip.', bullets: ['Where'], part3: ['Why travel?'] },
  ];
  mocks.initial.stories = [{ id: 'st-1', title: 'Train ride', people: '', place: '', time: '', event: 'Took a train.', feeling: '', tags: [], topicIds: [], createdAt: '', updatedAt: '' }];
  await mount('/write');
  expect(fieldbook.selectedQuestion?.format).toBe('line graph');
  expect(/[\u4e00-\u9fff]/.test(fieldbook.selectedQuestion?.format ?? '')).toBe(false);

  const draftsBefore = fieldbook.stateRef.current.drafts;
  await act(async () => {
    fieldbook.setWritingDraft('1342', 'Immutable draft');
  });
  expect(draftsBefore['1342']).toBeUndefined();
  expect(fieldbook.stateRef.current.drafts['1342'].text).toBe('Immutable draft');

  const speakingDraftsBefore = fieldbook.stateRef.current.drafts;
  await act(async () => {
    fieldbook.setSpeakingDraft('p2', { notes: 'Immutable notes', part: '2' });
  });
  expect(speakingDraftsBefore['p2']).toBeUndefined();

  mocks.saveState.mockClear();
  await act(async () => {
    await fieldbook.toggleFavorite('1342', 'writing');
  });
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections).toEqual(['profile']);

  // Part 1 topic must NOT attach a story when startSpeakingPractice is called with storyId.
  const storiesBeforeP1 = fieldbook.stateRef.current.stories;
  mocks.saveState.mockClear();
  await act(async () => {
    fieldbook.startSpeakingPractice('p1', '1', 'st-1');
  });
  expect(storiesBeforeP1[0].topicIds).toEqual([]);
  expect(fieldbook.stateRef.current.stories[0].topicIds).toEqual([]);

  // Part 2 topic attaches the story immutably and aligns promptKey with resolved Part 2.
  const storiesBeforeP2 = fieldbook.stateRef.current.stories;
  await act(async () => {
    fieldbook.startSpeakingPractice('p2', '2', 'st-1');
  });
  expect(storiesBeforeP2[0].topicIds).toEqual([]);
  expect(fieldbook.stateRef.current.stories[0].topicIds).toEqual(['p2']);
  const p2PromptKey = speakingPrompts(mocks.initial.speakingTopics[1], '2')[0].promptKey;
  expect(fieldbook.speakingDraft('p2', p2PromptKey).notes).toContain('Title: Train ride');
  expect(mocks.saveState.mock.calls.at(-1)![2]?.collections).toEqual(['stories', 'drafts']);
});

test('Phase 4: tracks reactive online state and auto-flushes queued failed saves on reconnect', async () => {
  await mount();
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(fieldbook.online).toBe(false);

  mocks.saveState.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => {
    expect(await fieldbook.persistNow()).toBe(false);
  });
  expect(fieldbook.saveFailed).toBe(true);
  expect(mocks.saveState).toHaveBeenCalledTimes(1);

  act(() => { window.dispatchEvent(new Event('online')); });
  expect(fieldbook.online).toBe(true);
  await waitFor(() => expect(mocks.saveState).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(fieldbook.saveFailed).toBe(false));
});

test('Phase 4: per-draft and per-promptKey resolveDraftRecovery waits for confirmed persistence before clearing recovery', async () => {
  const topic = { id: 'sp2', part: '1', title: 'Home', questions: ['Where?', 'Why?'] };
  mocks.initial.speakingTopics = [topic];
  const prompts = speakingPrompts(topic, '1');
  mocks.initial.drafts.sp2 = normalizeDraft({
    responses: {
      [prompts[0].promptKey]: { ...prompts[0], transcript: 'Cloud prompt 1' },
      [prompts[1].promptKey]: { ...prompts[1], transcript: 'Cloud prompt 2' },
    },
  });
  writeRecovery('account-1', {
    q1: normalizeDraft({ text: 'Local essay' }),
    sp2: normalizeDraft({
      responses: {
        [prompts[0].promptKey]: { ...prompts[0], transcript: 'Local prompt 1' },
        [prompts[1].promptKey]: { ...prompts[1], transcript: 'Local prompt 2' },
      },
    }),
  });

  await mount();
  const beforeRev = fieldbook.draftRevision;
  mocks.saveState.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

  let ok = true;
  await act(async () => {
    ok = await fieldbook.resolveDraftRecovery({
      q1: 'local',
      [`sp2::${prompts[0].promptKey}`]: 'local',
      [`sp2::${prompts[1].promptKey}`]: 'cloud',
    });
  });

  // Synchronous state apply & revision bump, while failed persist keeps recovery intact
  expect(ok).toBe(false);
  expect(fieldbook.draftRevision).toBe(beforeRev + 1);
  expect(fieldbook.state.drafts.q1.text).toBe('Local essay');
  expect(fieldbook.speakingDraft('sp2', prompts[0].promptKey).transcript).toBe('Local prompt 1');
  expect(fieldbook.speakingDraft('sp2', prompts[1].promptKey).transcript).toBe('Cloud prompt 2');
  expect(fieldbook.recoveryDrafts).not.toBeNull();
  expect(readDraftRecovery('account-1')).not.toBeNull();

  // Retrying with confirmed persistence clears resolved recovery entries
  await act(async () => {
    ok = await fieldbook.resolveDraftRecovery({
      q1: 'local',
      [`sp2::${prompts[0].promptKey}`]: 'local',
      [`sp2::${prompts[1].promptKey}`]: 'cloud',
    });
  });
  expect(ok).toBe(true);
  expect(fieldbook.recoveryDrafts).toBeNull();
  expect(readDraftRecovery('account-1')).toBeNull();
});

test('Phase 4: exposes typed SaveErrorCode for settings and planning conflicts without breaking saveState boolean return', async () => {
  await mount();
  mocks.saveState.mockImplementationOnce(async (_state, _feedback, options) => {
    options?.onErrorDetail?.({ code: 'PLANNING_CONFLICT', message: 'Schedule changed on another device.' });
    return false;
  });
  await act(async () => {
    expect(await fieldbook.saveStudySettings({ dailyMinutes: 45 })).toBe(false);
  });
  expect(fieldbook.getStudySettingsErrorCode()).toBe('SETTINGS_CONFLICT');

  mocks.saveState.mockImplementationOnce(async (_state, _feedback, options) => {
    options?.onErrorDetail?.({ code: 'OFFLINE', message: 'Offline.' });
    return false;
  });
  await act(async () => {
    expect(await fieldbook.saveStudySettings({ dailyMinutes: 50 })).toBe(false);
  });
  expect(fieldbook.getStudySettingsErrorCode()).toBe('OFFLINE');
});

test('Phase 4: Task 1 saveAttempt downloads only the Markdown request without auto-downloading chart image', async () => {
  mocks.initial.questions[0].image = 'question-assets/sample.png';
  await mount();
  await prepareCompletion();
  mocks.downloadFile.mockClear();
  await act(async () => {
    expect(await fieldbook.saveAttempt(true, { focus: '', next: '', errors: '' })).toBe(true);
  });
  expect(mocks.downloadFile).toHaveBeenCalledTimes(1);
  expect(mocks.downloadFile.mock.calls[0][0]).toMatch(/\.md$/);
});

test('Phase 4 boundary: resolveDraftRecovery preserves per-promptKey local choice when whole-draft key is cloud', async () => {
  const topic = { id: 'sp2', part: '2', title: 'Journey', cueCard: 'Describe a trip' };
  mocks.initial.speakingTopics = [topic];
  const prompts = speakingPrompts(topic, '2');
  mocks.initial.drafts.sp2 = normalizeDraft({
    notes: 'Cloud general note',
    responses: {
      [prompts[0].promptKey]: { ...prompts[0], transcript: 'Cloud prompt 1' },
    },
  });
  writeRecovery('account-1', {
    sp2: normalizeDraft({
      notes: 'Local general note',
      responses: {
        [prompts[0].promptKey]: { ...prompts[0], transcript: 'Local prompt 1' },
      },
    }),
  });

  await mount();
  let ok = false;
  await act(async () => {
    ok = await fieldbook.resolveDraftRecovery({
      [`sp2::${prompts[0].promptKey}`]: 'local',
      sp2: 'cloud',
    });
  });

  expect(ok).toBe(true);
  expect(fieldbook.speakingDraft('sp2', prompts[0].promptKey).transcript).toBe('Local prompt 1');
  expect(fieldbook.speakingDraft('sp2').notes).toBe('Cloud general note');
});

test('Phase 4 boundary: failed resolveDraftRecovery with mixed cloud/local choices keeps localStorage recovery intact for retry and clears cleanly on retry', async () => {
  const topic = { id: 'sp2', part: '1', title: 'Home', questions: ['Where?', 'Why?'] };
  mocks.initial.speakingTopics = [topic];
  const prompts = speakingPrompts(topic, '1');
  mocks.initial.drafts.q1 = normalizeDraft({ text: 'Cloud q1' });
  mocks.initial.drafts.sp2 = normalizeDraft({
    notes: 'Cloud note',
    responses: {
      [prompts[0].promptKey]: { ...prompts[0], transcript: 'Cloud p1' },
      [prompts[1].promptKey]: { ...prompts[1], transcript: 'Cloud p2' },
    },
  });
  writeRecovery('account-1', {
    q1: normalizeDraft({ text: 'Local q1' }),
    sp2: normalizeDraft({
      notes: 'Local note',
      responses: {
        [prompts[0].promptKey]: { ...prompts[0], transcript: 'Local p1' },
        [prompts[1].promptKey]: { ...prompts[1], transcript: 'Local p2' },
      },
    }),
  });

  await mount();
  mocks.saveState.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const choices = {
    q1: 'cloud' as const,
    [`sp2::${prompts[0].promptKey}`]: 'local' as const,
    [`sp2::${prompts[1].promptKey}`]: 'cloud' as const,
    sp2: 'cloud' as const,
  };

  let ok = true;
  await act(async () => {
    ok = await fieldbook.resolveDraftRecovery(choices);
  });

  expect(ok).toBe(false);
  expect(fieldbook.recoveryDrafts?.q1).toBeDefined();
  expect(fieldbook.recoveryDrafts?.sp2).toBeDefined();
  expect(readDraftRecovery('account-1')?.drafts.q1).toBeDefined();
  expect(readDraftRecovery('account-1')?.drafts.sp2).toBeDefined();

  // Retry succeeds and cleans both q1 (cloud) and sp2 (mixed local/cloud) atomically
  await act(async () => {
    ok = await fieldbook.resolveDraftRecovery(choices);
  });

  expect(ok).toBe(true);
  expect(fieldbook.recoveryDrafts).toBeNull();
  expect(readDraftRecovery('account-1')).toBeNull();
  expect(fieldbook.state.drafts.q1.text).toBe('Cloud q1');
  expect(fieldbook.speakingDraft('sp2', prompts[0].promptKey).transcript).toBe('Local p1');
  expect(fieldbook.speakingDraft('sp2', prompts[1].promptKey).transcript).toBe('Cloud p2');
  expect(fieldbook.speakingDraft('sp2').notes).toBe('Cloud note');
});

test('M4: resolveDraftRecovery treats unchanged and empty speaking prompt responses as resolved instead of trapping banner', async () => {
  const topic = { id: 'sp2', part: '1', title: 'Home', questions: ['Where?', 'Why?', 'How long?'] };
  mocks.initial.speakingTopics = [topic];
  const prompts = speakingPrompts(topic, '1');
  mocks.initial.drafts.sp2 = normalizeDraft({
    responses: {
      [prompts[0].promptKey]: { ...prompts[0], transcript: 'Cloud p1' },
      [prompts[1].promptKey]: { ...prompts[1], transcript: '' },
      [prompts[2].promptKey]: { ...prompts[2], transcript: 'Same p3' },
    },
  });
  writeRecovery('account-1', {
    sp2: normalizeDraft({
      responses: {
        [prompts[0].promptKey]: { ...prompts[0], transcript: 'Local p1' },
        [prompts[1].promptKey]: { ...prompts[1], transcript: '   ' },
        [prompts[2].promptKey]: { ...prompts[2], transcript: 'Same p3' },
      },
    }),
  });

  await mount();
  expect(fieldbook.recoveryDrafts?.sp2).toBeDefined();

  let ok = false;
  await act(async () => {
    ok = await fieldbook.resolveDraftRecovery({
      [`sp2::${prompts[0].promptKey}`]: 'local',
    });
  });

  expect(ok).toBe(true);
  expect(fieldbook.recoveryDrafts).toBeNull();
  expect(readDraftRecovery('account-1')).toBeNull();
  expect(fieldbook.speakingDraft('sp2', prompts[0].promptKey).transcript).toBe('Local p1');
  expect(fieldbook.speakingDraft('sp2', prompts[2].promptKey).transcript).toBe('Same p3');
});

test.each([
  { label: 'PT409', error: { code: 'PT409', message: 'Conflict' } },
  { label: 'HTTP 409', error: { status: 409, message: 'Conflict' } },
])('M4: saveAttempt classifies $label conflict, updates matchedPlan on rebuild, and reads activePlan/questions from committed', async ({ error }) => {
  const startedAt = '2026-10-20T09:00:00Z';
  const task1Question = mocks.initial.questions[0];
  const task2Question = mocks.initial.questions[1];
  // Start with pending status locally so initial matchedPlan is null before conflict refresh
  mocks.initial.plans = [makePlan({
    id: 'wmock',
    kind: 'writing-mock',
    skill: 'writing',
    origin: 'manual',
    status: 'pending',
    stage: 'task1',
    dateKey: '2026-10-20',
    target: { type: 'question', skill: 'writing', questionId: task1Question.id, mode: 'timed' },
  })];
  mocks.statuses = { plans: 'ready', profile: 'ready', drafts: 'ready', sessions: 'ready', errors: 'ready' };
  await mount('/write');
  await act(async () => {
    fieldbook.setPendingAttempt({
      id: 'attempt-mock-1',
      question: task1Question,
      essay: 'Task 1 chart summary',
      skill: 'writing',
      planId: 'wmock',
      practiceMode: 'timed',
    });
  });

  mocks.saveState.mockClear();
  mocks.saveState
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce(true);
  mocks.planningRead.mockResolvedValueOnce({
    settings: fieldbook.state.settings,
    activePlanId: 'wmock',
    plans: [makePlan({
      id: 'wmock',
      kind: 'writing-mock',
      skill: 'writing',
      origin: 'manual',
      status: 'in_progress',
      stage: 'task1',
      startedAt,
      dateKey: '2026-10-20',
      target: { type: 'question', skill: 'writing', questionId: task1Question.id, mode: 'timed' },
    })],
  });

  await act(async () => {
    await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' });
  });

  expect(mocks.planningRead).toHaveBeenCalledTimes(1);
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
  expect(fieldbook.state.plans[0]).toMatchObject({ id: 'wmock', status: 'in_progress', stage: 'task2' });
  expect(fieldbook.selectedQuestion?.id).toBe(task2Question.id);
  expect(currentPath).toBe('/write');
  expect(fieldbook.toastMessage).toBe('Task 1 is saved. Task 2 is next, 40 minutes.');
});

test('M4: saveAttempt aborts cleanly when loadEpoch changes while awaiting ensureAccountModule', async () => {
  mocks.statuses = {
    ...emptyCollectionStatuses(),
    profile: 'ready',
    plans: 'ready',
    drafts: 'ready',
    sessions: 'unloaded',
    assessments: 'unloaded',
    errors: 'unloaded',
    stories: 'unloaded',
    vocabulary: 'ready',
    vocabularyStates: 'ready',
    vocabularyEvidence: 'ready',
    vocabularyReviews: 'ready',
    vocabularyActivities: 'ready',
    vocabularySessions: 'ready',
    vocabularyImportBatches: 'ready',
  };
  await mount('/write');
  await act(async () => {
    fieldbook.setPendingAttempt({
      id: 'attempt-epoch',
      question: mocks.initial.questions[0],
      essay: 'Epoch test essay',
      skill: 'writing',
      practiceMode: 'full',
    });
  });

  const pendingModule = defer<ModuleReadResult>();
  mocks.moduleRead.mockReturnValueOnce(pendingModule.promise);
  mocks.saveState.mockClear();

  let saving!: Promise<boolean | undefined>;
  await act(async () => {
    saving = fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' });
  });
  await waitFor(() => expect(mocks.moduleRead).toHaveBeenCalledTimes(2));

  // Trigger workspace reload, bumping loadEpoch.current while ensureAccountModule is in-flight
  await act(async () => {
    fieldbook.retryLoad();
  });

  await act(async () => {
    pendingModule.resolve({ data: {}, statuses: {} });
    await saving;
  });

  expect(mocks.saveState).not.toHaveBeenCalled();
  expect(fieldbook.state.sessions).toHaveLength(0);
});

test('M4: saveAttempt reads activePlan from committed rather than pre-conflict draft when plan was already completed on conflict', async () => {
  const startedAt = '2026-10-20T09:00:00Z';
  const task1Question = mocks.initial.questions[0];
  mocks.initial.plans = [makePlan({
    id: 'wmock-done',
    kind: 'writing-mock',
    skill: 'writing',
    origin: 'manual',
    status: 'in_progress',
    stage: 'task1',
    startedAt,
    dateKey: '2026-10-20',
    target: { type: 'question', skill: 'writing', questionId: task1Question.id, mode: 'timed' },
  })];
  mocks.initial.activePlanId = 'wmock-done';
  mocks.statuses = { plans: 'ready', profile: 'ready', drafts: 'ready', sessions: 'ready', errors: 'ready' };
  await mount('/write');
  await act(async () => {
    fieldbook.setPendingAttempt({
      id: 'attempt-mock-done',
      question: task1Question,
      essay: 'Task 1 essay',
      skill: 'writing',
      planId: 'wmock-done',
      practiceMode: 'timed',
    });
  });

  mocks.saveState.mockClear();
  mocks.saveState
    .mockRejectedValueOnce({ code: 'PT409', message: 'Conflict' })
    .mockResolvedValueOnce(true);
  mocks.planningRead.mockResolvedValueOnce({
    settings: fieldbook.state.settings,
    activePlanId: null,
    plans: [makePlan({
      id: 'wmock-done',
      kind: 'writing-mock',
      skill: 'writing',
      origin: 'manual',
      status: 'completed',
      stage: 'task2',
      startedAt,
      completedAt: '2026-10-20T09:30:00Z',
      dateKey: '2026-10-20',
      target: { type: 'question', skill: 'writing', questionId: task1Question.id, mode: 'timed' },
    })],
  });

  await act(async () => {
    await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' });
  });

  expect(mocks.planningRead).toHaveBeenCalledTimes(1);
  expect(mocks.saveState).toHaveBeenCalledTimes(2);
  expect(fieldbook.state.plans[0].status).toBe('completed');
  expect(currentPath).toBe('/review?skill=writing');
});

test('completing a writing plan in saveAttempt navigates with skill=writing and completedPlan param', async () => {
  const task2Question = mocks.initial.questions.find(q => String(q.type) === '2') || mocks.initial.questions[0];
  mocks.initial.plans = [makePlan({
    id: 'w-plan-1',
    kind: String(task2Question.type || '2'),
    skill: 'writing',
    origin: 'manual',
    status: 'in_progress',
    startedAt: '2026-10-20T09:00:00Z',
    dateKey: '2026-10-20',
    target: { type: 'question', skill: 'writing', questionId: task2Question.id, mode: 'full' },
  })];
  mocks.initial.activePlanId = 'w-plan-1';
  mocks.statuses = { plans: 'ready', profile: 'ready', drafts: 'ready', sessions: 'ready', errors: 'ready' };
  await mount('/write');
  await act(async () => {
    fieldbook.setPendingAttempt({
      id: 'attempt-w-plan-1',
      question: task2Question,
      essay: 'Completed writing essay',
      skill: 'writing',
      planId: 'w-plan-1',
      practiceMode: 'full',
    });
  });
  await act(async () => {
    await fieldbook.saveAttempt(false, { focus: '', next: '', errors: '' });
  });
  expect(fieldbook.state.plans[0].status).toBe('completed');
  expect(currentPath).toBe('/review?skill=writing&completedPlan=w-plan-1');
});

test('starting a legacy review plan without target navigates cleanly to /review without throwing', async () => {
  mocks.initial.errors = [{ id: 'err-rev-1', code: 'GRA-TNS', text: 'Use past tense', date: '2026-10-19T12:00:00Z', next: '', sourceSessionId: 's0', sourceAssessmentId: null, reviewCount: 0, lastReviewedAt: null, nextReviewAt: '2026-10-19', resolved: false }];
  mocks.initial.plans = [makePlan({
    id: 'legacy-review-1',
    kind: 'review',
    skill: 'writing',
    origin: 'manual',
    status: 'pending',
    dateKey: '2026-10-20',
    title: 'Review saved mistakes',
    targetErrorIds: ['err-rev-1'],
    target: undefined as unknown as StudyPlan['target'],
  })];
  mocks.statuses = { plans: 'ready', profile: 'ready', drafts: 'ready', sessions: 'ready', errors: 'ready' };
  await mount('/today');
  await act(async () => {
    await fieldbook.startPlan('legacy-review-1');
  });
  expect(fieldbook.state.plans[0].status).toBe('in_progress');
  expect(currentPath).toBe('/review');
});

test('Phase 4 M4: scoped cloning preserves untouched large arrays by reference across routine mutations', async () => {
  const evidence = [{ id: 'ev-1', entryId: 'w-1', senseId: 's-1', result: 'success', occurredAt: '2026-10-14T00:00:00Z' }] as unknown as StudyState['vocabularyEvidence'];
  const reviews = [{ id: 'rev-1', entryId: 'w-1', senseId: 's-1', mode: 'dictation' as const, result: 'success' as const, occurredAt: '2026-10-14T00:00:00Z', expectedAnswer: '', response: '', updatedAt: '2026-10-14T00:00:00Z' }];
  const annotations = [{ id: 'ann-1', sectionId: 'part', range: [0, 5], note: 'Keep ref' }] as unknown as StudyState['examAnnotations'];
  mocks.initial.vocabularyEvidence = evidence;
  mocks.initial.vocabularyReviews = reviews;
  mocks.initial.examAnnotations = annotations;
  const entry = addWord(mocks.initial, { id: 'scoped-word', term: 'mitigate', meaning: 'Make less severe.' });
  mocks.initial.plans = [makePlan({ id: 'p-1', kind: '1', skill: 'writing', status: 'pending', dateKey: '2026-10-20', estimatedMinutes: 20 })];
  await mount('/planning');

  const cloneSpy = vi.spyOn(globalThis, 'structuredClone');
  try {
    let refBefore = fieldbook.stateRef.current;
    cloneSpy.mockClear();
    await act(async () => { await fieldbook.saveVocabularyPreferences({ accent: 'us' }); });
    expect(fieldbook.stateRef.current.vocabularyEvidence).toBe(refBefore.vocabularyEvidence);
    expect(fieldbook.stateRef.current.vocabularyReviews).toBe(refBefore.vocabularyReviews);
    expect(fieldbook.stateRef.current.examAnnotations).toBe(refBefore.examAnnotations);
    expect(cloneSpy.mock.calls.filter(([arg]) => arg === refBefore || (arg as StudyState | undefined)?.vocabularyEvidence === refBefore.vocabularyEvidence)).toHaveLength(0);

    refBefore = fieldbook.stateRef.current;
    cloneSpy.mockClear();
    await act(async () => { await fieldbook.saveStudySettings({ dailyMinutes: 45 }); });
    expect(fieldbook.stateRef.current.vocabularyEvidence).toBe(refBefore.vocabularyEvidence);
    expect(fieldbook.stateRef.current.examAnnotations).toBe(refBefore.examAnnotations);
    expect(cloneSpy.mock.calls.filter(([arg]) => arg === refBefore || (arg as StudyState | undefined)?.vocabularyEvidence === refBefore.vocabularyEvidence)).toHaveLength(0);

    refBefore = fieldbook.stateRef.current;
    cloneSpy.mockClear();
    await act(async () => { await fieldbook.mutatePlans(draft => { draft.plans.push(makePlan({ id: 'p-2', kind: '2', skill: 'writing', status: 'pending', dateKey: '2026-10-21', estimatedMinutes: 20 })); }); });
    expect(fieldbook.stateRef.current.vocabularyEvidence).toBe(refBefore.vocabularyEvidence);
    expect(fieldbook.stateRef.current.examAnnotations).toBe(refBefore.examAnnotations);
    expect(cloneSpy.mock.calls.filter(([arg]) => arg === refBefore || (arg as StudyState | undefined)?.vocabularyEvidence === refBefore.vocabularyEvidence)).toHaveLength(0);

    refBefore = fieldbook.stateRef.current;
    cloneSpy.mockClear();
    await act(async () => { await fieldbook.saveVocabularyStatus(entry.id, entry.senses[0].id, 'mastered'); });
    expect(fieldbook.stateRef.current.vocabularyEvidence).toBe(refBefore.vocabularyEvidence);
    expect(fieldbook.stateRef.current.examAnnotations).toBe(refBefore.examAnnotations);
    expect(cloneSpy.mock.calls.filter(([arg]) => arg === refBefore || (arg as StudyState | undefined)?.vocabularyEvidence === refBefore.vocabularyEvidence)).toHaveLength(0);

    refBefore = fieldbook.stateRef.current;
    cloneSpy.mockClear();
    await act(async () => { fieldbook.setSkill('speaking'); });
    await waitFor(() => expect(fieldbook.activeSkill).toBe('speaking'));
    expect(fieldbook.stateRef.current.vocabularyEvidence).toBe(refBefore.vocabularyEvidence);
    expect(fieldbook.stateRef.current.examAnnotations).toBe(refBefore.examAnnotations);
    expect(cloneSpy.mock.calls.filter(([arg]) => arg === refBefore || (arg as StudyState | undefined)?.vocabularyEvidence === refBefore.vocabularyEvidence)).toHaveLength(0);
  } finally {
    cloneSpy.mockRestore();
  }
});

test('Phase 4 M4: committed refs are pruned after settled saves and cleared on reload', async () => {
  await mount('/settings');
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await fieldbook.saveVocabularyPreferences({ accent: i % 2 === 0 ? 'us' : 'uk' });
    });
  }
  const cloneSpy = vi.spyOn(globalThis, 'structuredClone');
  try {
    cloneSpy.mockClear();
    await act(async () => {
      await fieldbook.persist(draft => { draft.settings.dailyMinutes = 50; }, { collections: ['profile'] });
    });
    // Settled committedVocabularyPreferences must have been pruned and not re-cloned on subsequent saves.
    const vocabPrefClones = cloneSpy.mock.calls.filter(([arg]) => arg && typeof arg === 'object' && 'accent' in arg && 'mode' in arg);
    expect(vocabPrefClones).toHaveLength(0);
  } finally {
    cloneSpy.mockRestore();
  }

  // Reloading clears committed refs so stale commits from the prior epoch cannot replay.
  const entry = addWord(mocks.initial, { id: 'reload-word', term: 'vivid', meaning: 'Clear and detailed.' });
  await act(async () => {
    await fieldbook.saveVocabularyStatus(entry.id, entry.senses[0].id, 'mastered');
  });
  mocks.initial.vocabularyStates = [];
  await act(async () => {
    fieldbook.retryLoad();
  });
  await waitFor(() => expect(fieldbook.booted).toBe(true));
  await act(async () => {
    await fieldbook.persist(draft => { draft.settings.dailyMinutes = 55; }, { collections: ['profile'] });
  });
  expect(fieldbook.stateRef.current.vocabularyStates).toHaveLength(0);
});

test('Phase 4 M4: queueSave skips writeDraftRecovery when drafts is excluded from collections', async () => {
  const recoveryMod = await import('../storage/recovery');
  const writeSpy = vi.spyOn(recoveryMod, 'writeDraftRecovery');
  try {
    await mount('/reading');
    await act(async () => {
      fieldbook.setWritingDraft('q1', 'Existing unsaved draft');
    });
    writeSpy.mockClear();
    await act(async () => {
      const draft = {
        ...fieldbook.stateRef.current,
        examAttempts: [makeExamAttempt({ id: 'attempt-skip-recovery', status: 'paused' })],
      };
      expect(await fieldbook.persistNow(draft, { collections: ['examAttempts', 'plans'] })).toBe(true);
    });
    expect(writeSpy).not.toHaveBeenCalled();
  } finally {
    writeSpy.mockRestore();
  }
});

test('Phase 4 M4: startPlan resolves prospective book-wide ordinal from manifest metadata without downloading skipped unit packs', async () => {
  const groups = [
    { id: 'manifest-g1', bookId: 'manifest-book', kind: 'group', order: 1, entryCount: 12, archivedEntryIds: ['m-0', 'm-1', 'm-2'], entryIds: Array.from({ length: 12 }, (_, i) => `m-${i}`) } as unknown as CatalogUnit,
    { id: 'manifest-g2', bookId: 'manifest-book', kind: 'group', order: 2, entryCount: 3, archivedEntryIds: [], entryIds: ['m-12', 'm-13', 'm-14'] } as unknown as CatalogUnit,
  ];
  for (let i = 0; i < 15; i += 1) {
    const entry = addWord(mocks.initial, { id: `m-${i}`, term: `manifestword${i}`, meaning: `Meaning ${i}.` });
    if (i < 3) entry.tags.push('archived');
  }
  VOCABULARY_CATALOG.units.push(...groups);
  const requestedUnits: string[] = [];
  mocks.releasedRead.mockImplementation(async (rawParams: unknown) => {
    const params = rawParams as { unitId?: string } | undefined;
    if (params?.unitId) {
      requestedUnits.push(params.unitId);
      const unit = groups.find(g => g.id === params.unitId);
      if (unit) {
        return {
          books: [{ id: 'manifest-book', title: 'Manifest Book', contentStatus: 'complete' }],
          units: [unit],
          memberships: unit.entryIds!.map((entryId, order) => ({ id: `${unit.id}-${entryId}`, bookId: 'manifest-book', unitId: unit.id, entryId, order })),
          entries: [],
        };
      }
    }
    return {
      books: [{ id: 'manifest-book', title: 'Manifest Book', contentStatus: 'complete' }],
      units: groups,
      memberships: [],
      entries: [],
    };
  });
  try {
    await mount('/planning');
    await act(async () => {
      await fieldbook.persist(draft => {
        draft.plans = [makePlan({
          id: 'manifest-ordinal-plan',
          kind: 'vocabulary',
          skill: 'vocabulary',
          status: 'pending',
          estimatedMinutes: 10,
          target: { type: 'vocabulary', mode: 'learning-batch', bookId: 'manifest-book', assessmentMode: 'definition', batchIndex: 1, batchSize: 10, cards: [] },
        })];
      });
    });
    requestedUnits.length = 0;
    await act(async () => {
      expect(await fieldbook.startPlan('manifest-ordinal-plan')).toBe(true);
    });
    expect(requestedUnits).toEqual(['manifest-g2']);
    expect(fieldbook.state.plans[0]).toMatchObject({
      status: 'in_progress',
      target: { unitId: 'manifest-g2', batchIndex: 0, cards: [{ entryId: 'm-12' }, { entryId: 'm-13' }, { entryId: 'm-14' }] },
    });
  } finally {
    VOCABULARY_CATALOG.units = VOCABULARY_CATALOG.units.filter(u => u.bookId !== 'manifest-book');
    VOCABULARY_CATALOG.memberships = VOCABULARY_CATALOG.memberships.filter(m => m.bookId !== 'manifest-book');
  }
});

test.each(['/', '/today', '/planning', '/settings'])('Phase 4 M4: hydrateState prefetches planning and vocabularyCore on %s', async (route) => {
  mocks.hydrateRead.mockClear();
  await mount(route);
  expect(mocks.hydrateRead).toHaveBeenCalledWith(
    expect.objectContaining({
      prefetchModules: ['planning', 'vocabularyCore'],
    }),
  );
});

test('Phase 4 M4: ensurePlansForSkill aborts without mutating or saving after account switch', async () => {
  await mount('/write');
  mocks.saveState.mockClear();
  const initialPlans = fieldbook.stateRef.current.plans;
  act(() => {
    fieldbook.ensurePlansForSkill();
    mocks.owner = 'other-account';
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  expect(fieldbook.stateRef.current.plans).toBe(initialPlans);
  expect(mocks.saveState).not.toHaveBeenCalled();
});

test.each(['writing','speaking'] as const)('a delayed %s plan preserves intervening navigation and drafts',async skill=>{
 const speaking=skill==='speaking';
 mocks.initial.settings.days=[];
 mocks.initial.plans=[makePlan({id:'delayed-task',dateKey:'2099-01-01',kind:speaking?'speaking-p2':'1',skill,deskMode:'timed',status:'pending',origin:'manual',target:{type:'question',skill,questionId:speaking?'sp1':'q1',mode:'timed',...(speaking?{part:'2'}:{})}})];
 render(<MemoryRouter initialEntries={['/today']}><FieldbookProvider><Probe/><DelayedStartNavigation/></FieldbookProvider></MemoryRouter>);
 await waitFor(()=>expect(fieldbook.booted).toBe(true));
 const blocked=defer(); mocks.saveState.mockClear();mocks.saveState.mockReturnValueOnce(blocked.promise);
 let starting!: Promise<boolean>; await act(async()=>{starting=fieldbook.startPlan('delayed-task');});
 await waitFor(()=>expect(mocks.saveState).toHaveBeenCalled());
 fireEvent.click(screen.getByRole('button',{name:'Open intervening Planning'}));
 const drafts=structuredClone(fieldbook.state.drafts);
 expect(currentPath).toBe('/planning?view=intervening');
 await act(async()=>{blocked.resolve(true); expect(await starting).toBe(true);});
 expect(fieldbook.state.plans.find(plan=>plan.id==='delayed-task')).toMatchObject({status:'in_progress'});
 expect(currentPath).toBe('/planning?view=intervening');
 expect(fieldbook.state.drafts).toEqual(drafts);
});

test.each(['writing', 'speaking'] as const)('viewing a completed %s task opens its own review even when Reading is selected', async skill => {
  mocks.initial.settings.activeSkill = 'reading';
  mocks.initial.plans = [makePlan({
    id: 'finished', kind: skill === 'writing' ? '1' : 'speaking-p2', skill, status: 'completed',
    target: { type: 'question', skill, questionId: skill === 'writing' ? 'q1' : 'sp1', mode: 'full' },
  })];
  await mount('/planning');
  await act(async () => { expect(await fieldbook.startPlan('finished')).toBe(true); });
  expect(currentPath).toBe(`/review?skill=${skill}&completedPlan=finished`);
  expect(fieldbook.state.settings.activeSkill).toBe('reading');
});
