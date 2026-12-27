import { expect, test, vi } from 'vitest';
import * as vocabularyPlanning from '../../src/domain/vocabulary/planning';
import { emptyState, persistShape } from '../../src/domain';
import type { StudyState } from '../../src/domain/state';
import { PLANNING_FIELDS, planningEvidenceView } from '../../src/domain/planningEvidence';
import { ensureUnifiedPlans } from '../../src/lib/planTemplates';

type EvidenceTestState = Record<string, unknown> & {
  settings: StudyState['settings'];
  plans: { status?: string; target?: { reviewMode?: string } }[];
  sessions: Record<string, unknown>[];
  assessments: Record<string, unknown>[];
  errors: Record<string, unknown>[];
  examAttempts: Record<string, unknown>[];
  planningEvidence?: { id: string; rows: Record<string, unknown>[] }[];
};

test('automatic review uses only confirmed mistakes, including on a historical snapshot', () => {
  for (const extra of [{ pendingQuestionIds:['q'] }, { questionSnapshot:[{ id:'q', type:'gap', number:1, instructions:'ONE WORD ONLY', answer:'two words' }] }]) {
    for (const confirmed of [true, false]) {
      const state = emptyState() as unknown as EvidenceTestState;
      Object.assign(state.settings,{dailyMinutes:60,days:[1,2,3,4,5,6,7],skills:['reading'],planning:{vocabularyMode:'fixed',vocabularyMinutes:0}});
      state.examAttempts = [{id:'reading',skill:'reading',status:'completed',results:{q:false,other:!confirmed},completedAt:'2026-10-01', ...extra}];
      const before = structuredClone(state.examAttempts);
      const plans = ensureUnifiedPlans(state as unknown as StudyState,undefined,new Date('2026-10-20T12:00:00'));
      expect(plans.some(plan=>plan.target?.type==='exam-review')).toBe(confirmed);
      expect(state.examAttempts).toEqual(before);
    }
  }
});

test('a schedule without vocabulary time does not build unused vocabulary questions',()=>{
 const state=emptyState() as unknown as EvidenceTestState;
 Object.assign(state.settings,{dailyMinutes:60,days:[1,2,3,4,5,6,7],skills:['reading'],planning:{vocabularyMode:'fixed',vocabularyMinutes:0}});
 const candidates=vi.spyOn(vocabularyPlanning,'getVocabularyPlanningCandidates');
 try {
  ensureUnifiedPlans(state as unknown as StudyState,undefined,new Date('2026-10-20T12:00:00'));
  expect(state.plans.length).toBeGreaterThan(0);
  expect(candidates).not.toHaveBeenCalled();
 }finally{candidates.mockRestore();}
});

test('summary-based scheduling matches full evidence without leaking summaries into stored history',()=>{
  const full=emptyState() as unknown as EvidenceTestState;
  Object.assign(full.settings,{dailyMinutes:60,days:[1,2,3,4,5,6,7],skills:['writing','reading','listening','speaking'],planning:{vocabularyPercent:0,newWordsPerDay:0}});
  full.sessions=[{id:'session',skill:'writing',practiceMode:'timed',date:'2026-10-01',questionId:'q1',essay:'Private essay'}];
  full.assessments=[{id:'assessment',sessionId:'session',skill:'writing',practiceMode:'timed',date:'2026-10-01',criteria:[{name:'Grammatical range and accuracy',score:4}],rawText:'Long feedback'}];
  full.errors=[{id:'mistake',code:'GRA',text:'Check agreement',sourceSessionId:'session',sourceAssessmentId:'assessment',resolved:false,nextReviewAt:'2026-10-01'}];
  full.examAttempts=[{id:'reading',skill:'reading',status:'completed',sectionIds:['section'],results:{q:false},startedAt:'2026-10-01',completedAt:'2026-10-01',catalogSnapshot:{large:'resource'}}];
  const partial=structuredClone(full);
  partial.planningEvidence=Object.entries(PLANNING_FIELDS).map(([id,fields])=>({id,rows:(partial[id] as Record<string, unknown>[]).map((row)=>Object.fromEntries(['id',...fields].filter(field=>row[field]!==undefined).map(field=>[field,row[field]])))}));
  for(const key of Object.keys(PLANNING_FIELDS))partial[key]=[];
  const now=new Date('2026-10-20T12:00:00');
  ensureUnifiedPlans(full as unknown as StudyState,undefined,now);ensureUnifiedPlans(partial as unknown as StudyState,undefined,now);
  expect(partial.plans).toEqual(full.plans);
  expect(partial.sessions).toEqual([]);expect(partial.assessments).toEqual([]);
  expect(persistShape(partial as unknown as StudyState & Record<string, unknown>)).not.toHaveProperty('planningEvidence');
  partial.sessions=[{id:'session',skill:'writing',practiceMode:'timed',date:'2026-10-02',questionId:'new'}];
  expect(planningEvidenceView(partial).sessions[0].questionId).toBe('new');
});

test.each([
  ['correct', undefined, false], ['partial', undefined, true], ['wrong', false, false], ['correct', true, true],
])('cold planning respects sentence review choice for %s / %s', (dictationResult, reviewEnabled, expected) => {
  const state = emptyState() as unknown as EvidenceTestState;
  Object.assign(state.settings, { dailyMinutes: 30, days: [1,2,3,4,5,6,7], skills: ['listening'] });
  const row: Record<string, unknown> = { id: 'sentence', sectionId: 'part', sentenceId: 's1', stage: 6, completedAt: '2026-10-01', nextReviewAt: '2026-10-02', dictationResult, reviewEnabled };
  const fields = PLANNING_FIELDS.intensiveSessions;
  state.planningEvidence = [{ id: 'intensiveSessions', rows: [Object.fromEntries(['id', ...fields].map(field => [field, row[field]]))] }];
  const legacyPlan = { id: 'old-reminder', origin: 'automatic', kind: 'listening-intensive', skill: 'listening', dateKey: '2026-10-02', status: 'pending', target: { type: 'intensive', skill: 'listening', sectionId: 'part', sentenceId: 's1', reviewMode: 'listening-check' } };
  state.plans = [legacyPlan];
  ensureUnifiedPlans(state as unknown as StudyState, undefined, new Date('2026-10-20T12:00:00'));
  expect(state.plans.some((plan) => plan.status !== 'skipped' && plan.target?.reviewMode === 'listening-check')).toBe(expected);
  expect(legacyPlan.status).toBe(expected ? 'pending' : 'skipped');
});

test('PLANNING_FIELDS preserves audioAssessed, receptive score/total/answerRevealed, and graduated', () => {
  expect(PLANNING_FIELDS.assessments).toContain('audioAssessed');
  expect(PLANNING_FIELDS.examAttempts).toEqual(expect.arrayContaining(['score', 'total', 'answerRevealed']));
  expect(PLANNING_FIELDS.intensiveSessions).toContain('graduated');
});

test('hold legacy summary-only mistakes until a snapshot can verify the diagnosis', () => {
  for (const source of ['summary', 'disputed', 'confirmed', 'new-summary']) {
    const state = emptyState() as unknown as EvidenceTestState;
    Object.assign(state.settings, { dailyMinutes: 60, days: [1,2,3,4,5,6,7], skills: ['reading'], planning: { vocabularyMode: 'fixed', vocabularyMinutes: 0 } });
    const row = { id: 'old', skill: 'reading', status: 'completed', results: { q: false }, completedAt: '2026-10-01' };
    if (source.endsWith('summary')) {
      state.planningEvidence = [{ id: 'examAttempts', rows: [source === 'summary' ? row : { ...row, questionIds: ['q'], unansweredQuestionIds: [] }] }];
    } else {
      state.examAttempts = [{ ...row, questionSnapshot: [{ id: 'q', number: 1, type: 'gap', instructions: 'ONE WORD ONLY', answer: source === 'disputed' ? 'two words' : 'green' }] }];
    }
    const before = structuredClone([state.examAttempts, state.planningEvidence]);
    const plans = ensureUnifiedPlans(state as unknown as StudyState, undefined, new Date('2026-10-20T12:00:00'));
    expect(plans.some(plan => plan.target?.type === 'exam-review'), source).toBe(['confirmed', 'new-summary'].includes(source));
    expect([state.examAttempts, state.planningEvidence]).toEqual(before);
  }
});
