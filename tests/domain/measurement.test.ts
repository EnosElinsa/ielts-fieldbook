import { expect, test } from 'vitest';
import { computeIeltsReadiness as select } from '../../src/domain/readiness';
import { createAttempt, emptyState } from '../../src/domain/state';
import { fullMock, measurement } from './measurement';

test('the latest eligible evidence survives a retry, a section, answer exposure and reload', () => {
  const state = measurement();
  const retry = { ...fullMock('reading','retry',1,3), retryOfAttemptId: 'reading-1', total: 1 };
  const part = { ...fullMock('reading','section',8,4), total: 13 };
  const supported = { ...retry, id: 'shown', answerRevealed: true };
  for (const extra of [[],[retry],[part],[supported],[retry, part, supported, ...state.examAttempts]]) {
    const input = { ...state, examAttempts: [...extra,...state.examAttempts].reverse() };
    const before = JSON.stringify(input);
    const result = select(input);
    expect(result.overallBand).toBe(7);
    expect(result.gap).toBe(-0.5);
    expect(result.skills.reading.band).toBe(7);
    expect(JSON.stringify(input)).toBe(before);
  }
  for (const input of [{ ...state, examAttempts: [supported] }, { ...state, sessions: state.sessions.slice(2) }]) {
    expect(select(input)).toMatchObject({ overallBand: null, gap: null });
  }
  const fresh = fullMock('reading', 'new', 35, 5);
  state.examAttempts.unshift(fresh);
  expect(select(state)).toMatchObject({ overallBand: 7.5, gap: 0, skills: { reading: { band: 8 } } });
  state.settings.examTrack = 'general-training';
  expect(select(state).overallBand).toBeNull();
});

test('versions, score ledger, source novelty and prompt coverage cannot be guessed', () => {
  const state = measurement();
  for (const patch of [{contentVersion:''},{answerRevealed:undefined},{hintsEnabled:true},{status:'paused'},
    {checkedQuestionIds:['1']},{pendingQuestionIds:['1']},{score:31},{sectionIds:['x','y','z']},{examTrack:undefined},
    {questionSnapshot:state.examAttempts[0].questionSnapshot.slice(1)}]) {
    expect(select({...state,examAttempts:[{...state.examAttempts[0],...patch}]}).skills.reading.band).toBeNull();
  }
  const repeat = {...fullMock('reading','reading-1',40,6), id:'later'};
  expect(select({...state, examAttempts:[repeat,...state.examAttempts]}).skills.reading.band).toBe(7);
  const same = fullMock('reading','same',35);
  expect(select({...state,examAttempts:[same,...state.examAttempts]})).toEqual(select({...state,examAttempts:[...state.examAttempts,same]}));
  for (const patch of [{audioAssessed:false},{criteria:[]},{part:'1'},{candidateResponse:'Another version'}]) {
    expect(select({...state, assessments:[...state.assessments.slice(0,-1), {...state.assessments[4],...patch}]}).skills.speaking.band).toBeNull();
  }
  state.assessments.push({...state.assessments[0], id:'conflict',overall:'9'});
  expect(select(state).skills.writing.band).toBeNull();
});

test('ties on the same sections, contradictory marks and reused feedback IDs are ambiguous', () => {
  const state = measurement();
  const other = {...fullMock('reading','reading-1',40), id:'other'};
  for (const rows of [[other,...state.examAttempts],[...state.examAttempts,other]]) {
    expect(select({...state, examAttempts:rows}).overallBand).toBeNull();
  }
  const row = state.examAttempts[0];
  expect(select({...state,examAttempts:[{...row,results:{...row.results,'reading-1-0':false}}]}).skills.reading.band).toBeNull();
  state.assessments[0].id = state.assessments[1].id;
  state.sessions[0].assessmentId = state.assessments[1].id;
  expect(select(state).skills.writing.band).toBeNull();
  state.assessments[4].criteria[0].name = 'No pronunciation available';
  expect(select(state).skills.speaking.band).toBeNull();
});

test('attempt creation records only a timed, active, source-bound stage', () => {
  const state = emptyState();
  const target = {type:'question',skill:'writing', mode:'timed',questionId:'42'};
  state.plans.push({id:'plan',kind:'writing-mock',status:'in_progress',stage:'task2',startedAt:'2026-01-01',target} as typeof state.plans[number]);
  const input = {planId:'plan',questionId:'42',type:'2',practiceMode:'timed',essay:'A response'};
  state.questions.push({id:'42',type:'2',format:'essay'});
  expect(createAttempt(state,input).mockEvidence).toBeUndefined();
  state.questions.at(-1)!.source='https://www.ieltscb.com/WriteQuestion/getPartWriteInfo?chapters_id=42';
  expect(createAttempt(state,input).mockEvidence).toEqual({stage:'2',track:'academic'});
  expect(createAttempt(state,{...input,parentSessionId:'other'}).mockEvidence).toBeUndefined();
  expect(createAttempt(state,{...input,questionId:'other'}).mockEvidence).toBeUndefined();
});

test('an extended break separates timed stages even on the same plan', () => {
  const state = measurement();
  state.sessions[1].date = '2026-09-01T12:59:00Z';
  expect(select(state).skills.writing.band).toBeNull();
  state.sessions[1].date = '2026-09-01T17:00:00Z';
  expect(select(state).skills.writing.band).toBe(7);
  state.sessions[1].date = '2026-09-01T17:00:01Z';
  expect(select(state).skills.writing.band).toBeNull();
});

test('the evidence for one sitting cannot contain conflicting pronunciation or recycled tasks', () => {
  for (const patch of [{criteria:'N/A'},{practiceMode:'guided'},{audioAssessed:'false'},
    {criteria:[{name:'Pronunciation',score:7},{name:'Pronunciation',score:'unscored (transcript only)'}]}]) {
    const state = measurement();
    Object.assign(state.assessments[4],patch);
    expect(select(state).overallBand).toBeNull();
  }
  const state = measurement();
  state.sessions[1].questionId = state.assessments[1].questionId = state.sessions[0].questionId;
  expect(select(state).overallBand).toBeNull();
});
