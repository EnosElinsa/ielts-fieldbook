import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { cloneCollections } from '../../lib/cloneCollections';
import { createExamAttempt, gradeAttempt } from '../../domain/exam';
import type { ExamAsset, ExamAttempt, ExamCatalog, ExamQuestion, ExamSkill } from '../../domain/exam/types';
import { accountId } from '../../storage/remote';
import { accountGeneration } from '../../storage/accountIdentity';
import { readExamRecoveries } from '../../storage/examRecovery';
import { mergeExamSessions, unfinishedExamSession } from '../../domain/exam/sessions';
import { checkpointExamSession, clearSessionCheckpoint } from './sessionRecovery';
import { safeExamReturn, withExamReturn } from '../../lib/examNavigation';
import { usePracticeNavigationGuard } from '../../lib/practiceNavigation';
import { downloadFile } from '../../storage/downloadFile';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';

const PERIODIC_CHECKPOINT_INTERVAL_MS = 12_000;
const CHECKPOINT_DEBOUNCE_MS = 250;
const AUDIO_POSITION_SAVE_INTERVAL_MS = 60_000;


/** Reading mocks last an hour; listening mocks last the recordings plus two minutes to check answers. */
export function mockTimeLimitSeconds(skill: ExamSkill, assets: ExamAsset[]) {
  return skill === 'reading' ? 3600 : Math.ceil(assets.filter(asset => asset.kind === 'audio').reduce((sum, asset) => sum + (asset.duration || 0), 0)) + 120;
}

export function useExamAttempt(skill: ExamSkill, sourceId: string, mode: 'practice' | 'mock', catalog: ExamCatalog, requestedId?: string | null, retryId?: string | null, planId?: string | null, newSession = false) {
  const fb = useCoreFieldbook(); const { stateRef, persistNow, commitExamSectionExpansion } = fb; const navigate = useNavigate(); const owner = accountId();
  const [params] = useSearchParams();
  const returnTo = safeExamReturn(params.get('returnTo'));
  const baseKey = `${skill}:${mode}:${sourceId}${retryId ? `:retry:${retryId}` : ''}`;
  const key = `${baseKey}${planId ? `:plan:${planId}` : ''}`;
  const [attempt, setAttempt] = useState<ExamAttempt | null>(null); const ref = useRef<ExamAttempt | null>(null);
  const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  const clockSecondsRef = useRef(0);
  const clockListeners = useRef(new Set<() => void>());
  const setClockSeconds = useCallback((seconds: number) => {
    if (clockSecondsRef.current === seconds) return;
    clockSecondsRef.current = seconds;
    clockListeners.current.forEach(listener => listener());
  }, []);
  const subscribeClock = useCallback((listener: () => void) => {
    clockListeners.current.add(listener);
    return () => { clockListeners.current.delete(listener); };
  }, []);
  const getClockSeconds = useCallback(() => clockSecondsRef.current, []);
  const lock = useRef(false); const timer = useRef<number | null>(null); const alive = useRef(true); const boundOwner = useRef(owner);
  const practiceTick = useRef(Date.now());
  const saveFeedback = useRef('');
  const scope = `${owner}:${accountGeneration()}:${key}`;
  const editorScope = useRef(scope);
  const scopeRef = useRef(scope); scopeRef.current = scope;
  const saveQueue = useRef<Promise<boolean>>(Promise.resolve(true));
  const pendingCheckpoint = useRef<{ owner: string | null; key: string; attempt: ExamAttempt } | null>(null);
  const checkpointTimer = useRef<number | null>(null);
  const lastCheckpointAt = useRef(0);
  const audioPositionRef = useRef(0);
  const lastAudioCommitAt = useRef(0);
  const autoSubmittedId = useRef('');
  const submitRef = useRef<() => Promise<void>>(async () => {});
  const bypassNavigationGuardRef = useRef(false);
  const withLiveAudio = useCallback((current: ExamAttempt): ExamAttempt => {
    const pos = audioPositionRef.current;
    return (current.audioPosition || 0) === pos ? current : { ...current, audioPosition: pos };
  }, []);
  const flushPendingCheckpoint = useCallback(() => {
    if (checkpointTimer.current !== null) {
      window.clearTimeout(checkpointTimer.current);
      checkpointTimer.current = null;
    }
    const pending = pendingCheckpoint.current;
    if (!pending) return;
    pendingCheckpoint.current = null;
    checkpointExamSession(pending.owner, pending.key, withLiveAudio(pending.attempt));
    lastCheckpointAt.current = Date.now();
  }, [withLiveAudio]);
  const scheduleCheckpoint = useCallback((targetOwner: string | null, targetKey: string, next: ExamAttempt) => {
    pendingCheckpoint.current = { owner: targetOwner, key: targetKey, attempt: next };
    if (checkpointTimer.current !== null) window.clearTimeout(checkpointTimer.current);
    checkpointTimer.current = window.setTimeout(() => {
      checkpointTimer.current = null;
      flushPendingCheckpoint();
    }, CHECKPOINT_DEBOUNCE_MS);
  }, [flushPendingCheckpoint]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => {
    flushPendingCheckpoint();
    const current = ref.current;
    if (mode !== 'practice' || !current || current.status !== 'active' || accountId() !== boundOwner.current) return;
    const paused = { ...withLiveAudio(current), status: 'paused' as const, updatedAt: new Date().toISOString() };
    ref.current = paused;
    pendingCheckpoint.current = null;
    checkpointExamSession(boundOwner.current, key, paused);
    lastCheckpointAt.current = Date.now();
  }, [flushPendingCheckpoint, key, mode, withLiveAudio]);
  const update = useCallback((patch: Partial<ExamAttempt>) => {
    if (accountId() !== boundOwner.current || !ref.current || !unfinishedExamSession(ref.current) || lock.current) return;
    if (patch.audioPosition !== undefined) {
      audioPositionRef.current = patch.audioPosition;
      lastAudioCommitAt.current = Date.now();
    }
    const next = { ...ref.current, audioPosition: audioPositionRef.current, ...patch, updatedAt: new Date().toISOString() };
    ref.current = next;
    setAttempt(next);
    scheduleCheckpoint(boundOwner.current, key, next);
  }, [key, scheduleCheckpoint]);
  const noteAudioPosition = useCallback((value: number) => {
    if (accountId() !== boundOwner.current || !ref.current || !unfinishedExamSession(ref.current) || lock.current) return;
    audioPositionRef.current = value;
    const now = Date.now();
    if (now - lastAudioCommitAt.current >= AUDIO_POSITION_SAVE_INTERVAL_MS && Math.abs(value - (ref.current.audioPosition || 0)) >= 3) {
      update({ audioPosition: value });
    }
  }, [update]);
  const commitAudioPosition = useCallback((value?: number, expectedAttemptId?: string) => {
    if (accountId() !== boundOwner.current || !ref.current || !unfinishedExamSession(ref.current) || lock.current) return;
    if (expectedAttemptId && ref.current.id !== expectedAttemptId) return;
    const target = value !== undefined ? value : audioPositionRef.current;
    audioPositionRef.current = target;
    if (target === (ref.current.audioPosition || 0)) return;
    update({ audioPosition: target });
  }, [update]);
  useEffect(() => {
    flushPendingCheckpoint();
    const previous = editorScope.current === scope ? ref.current : null;
    editorScope.current = scope;
    const sameSessionPos = previous && !newSession && owner === boundOwner.current && previous.sourceId === sourceId && requestedId === previous.id
      ? audioPositionRef.current
      : undefined;
    if (previous?.status === 'active' && mode === 'practice' && owner === boundOwner.current && previous.sourceId === sourceId && (newSession || requestedId && requestedId !== previous.id)) {
      pendingCheckpoint.current = null;
      checkpointExamSession(owner, key, { ...withLiveAudio(previous), status: 'paused', updatedAt: new Date().toISOString() });
      lastCheckpointAt.current = Date.now();
    }
    boundOwner.current = owner; ref.current = null; audioPositionRef.current = 0; lastAudioCommitAt.current = Date.now(); autoSubmittedId.current = ''; bypassNavigationGuardRef.current = false; setAttempt(null); setClockSeconds(0); setError(''); setSaving(false); lock.current = false;
    if (!catalog.sections.length || !sourceId) return;
    const matches = (row: ExamAttempt) => {
      if (row.skill !== skill || row.mode !== mode || row.sourceId !== sourceId || row.retryOfAttemptId !== (retryId || undefined)) return false;
      if (requestedId && row.id !== requestedId) return false;
      if (planId) {
        if (row.planId !== planId) return false;
        const plan = (stateRef.current.plans as import('../../domain/plans').StudyPlan[] || []).find(item => item.id === planId);
        if (plan?.startedAt && !(Date.parse(row.startedAt) >= Date.parse(plan.startedAt))) return false;
        const wanted = catalog.questions.map(question => question.id);
        const recorded = row.questionSnapshot?.map(question => question.id) || row.questionIds || Object.keys(row.questionTypes || {});
        if (JSON.stringify(wanted) !== JSON.stringify(recorded)) return false;
      } else if (!requestedId && row.planId) return false;
      return true;
    };
    const local = readExamRecoveries<ExamAttempt>(owner, baseKey).filter(matches);
    // Canonicalising the URL must work even when the device rejected every
    // checkpoint. Only the exact editor session may carry its live revision.
    if (previous && previous.id === requestedId && matches(previous) && !newSession) local.push(previous);
    const rows = mergeExamSessions((stateRef.current.examAttempts || []).filter(matches), local);
    const recovered = newSession ? undefined : rows.find(row => requestedId || unfinishedExamSession(row) || row.status === 'completed' && local.some(item => item.id === row.id));
    if (requestedId && !newSession && (!recovered || recovered.status === 'discarded')) { setError('This session was discarded or is no longer available. Start a new session from the bank.'); return; }
    if (recovered?.status === 'completed' && !local.some(row => row.id === recovered.id && row.status === 'completed')) { navigate(withExamReturn(`/${skill}/review/${recovered.id}`, returnTo), { replace: true }); return; }
    const next = recovered ? { ...recovered } : (mode === 'practice' ? { ...createExamAttempt(catalog.sections, catalog.questions, mode), sourceId, ...(retryId ? { retryOfAttemptId: retryId } : {}), ...(planId ? { planId, questionSnapshot: structuredClone(catalog.questions) } : {}) } : null);
    if (next) {
      if (mode === 'mock' && next.status === 'paused') next.status = 'active';
      const livePos = sameSessionPos ?? (next.audioPosition || 0);
      audioPositionRef.current = livePos;
      if (sameSessionPos !== undefined && livePos !== (next.audioPosition || 0)) next.audioPosition = livePos;
      lastAudioCommitAt.current = Date.now();
      ref.current = next; setAttempt(next); setClockSeconds(next.elapsedSeconds); practiceTick.current = Date.now();
      pendingCheckpoint.current = null;
      checkpointExamSession(owner, key, next);
      lastCheckpointAt.current = Date.now();
      if (next.status === 'completed') setError('This completed session still needs to be saved. Retry submission.');
    }
  }, [owner, scope, baseKey, key, catalog, requestedId, retryId, sourceId, skill, mode, planId, newSession, stateRef, navigate, returnTo, flushPendingCheckpoint, setClockSeconds, withLiveAudio]);
  const start = () => {
    if (accountId() !== owner) return;
    const next = createExamAttempt(catalog.sections, catalog.questions, mode);
    next.sourceId = sourceId;
    if (retryId) next.retryOfAttemptId = retryId;
    if (planId) { next.planId = planId; next.questionSnapshot = structuredClone(catalog.questions); }
    if (mode === 'mock') { next.timeLimitSeconds = mockTimeLimitSeconds(skill, catalog.assets); next.hintsEnabled = false; }
    audioPositionRef.current = next.audioPosition || 0; lastAudioCommitAt.current = Date.now();
    ref.current = next; autoSubmittedId.current = ''; bypassNavigationGuardRef.current = false; setAttempt(next); setClockSeconds(0); practiceTick.current = Date.now();
    pendingCheckpoint.current = null;
    checkpointExamSession(owner, key, next);
    lastCheckpointAt.current = Date.now();
  };
  const attemptId = attempt?.id;
  const attemptStatus = attempt?.status;
  useEffect(() => {
    if (!attemptId || attemptStatus !== 'active') return;
    const tick = () => {
      if (accountId() !== boundOwner.current || !ref.current || ref.current.status !== 'active') return;
      const now = Date.now();
      const elapsed = mode === 'mock'
        ? Math.max(ref.current.elapsedSeconds, Math.floor((now - Date.parse(ref.current.startedAt)) / 1000))
        : ref.current.elapsedSeconds + Math.max(0, Math.floor((now - practiceTick.current) / 1000));
      if (mode === 'practice') practiceTick.current += Math.max(0, elapsed - ref.current.elapsedSeconds) * 1000;
      else practiceTick.current = now;
      ref.current = { ...ref.current, elapsedSeconds: elapsed };
      setClockSeconds(elapsed);
      if (now - lastCheckpointAt.current >= PERIODIC_CHECKPOINT_INTERVAL_MS) {
        if (checkpointTimer.current !== null) {
          window.clearTimeout(checkpointTimer.current);
          checkpointTimer.current = null;
        }
        pendingCheckpoint.current = null;
        checkpointExamSession(boundOwner.current, key, withLiveAudio(ref.current));
        lastCheckpointAt.current = now;
      }
      // Save & exit may still own the lock when the deadline passes. Retry
      // immediately when it releases instead of consuming the one submission.
      if (!lock.current && ref.current.mode === 'mock' && ref.current.status === 'active' && ref.current.timeLimitSeconds && elapsed >= ref.current.timeLimitSeconds && autoSubmittedId.current !== ref.current.id) {
        autoSubmittedId.current = ref.current.id;
        void submitRef.current();
      }
    };
    tick(); const id = window.setInterval(tick, 1000); return () => window.clearInterval(id);
  }, [attemptId, attemptStatus, mode, key, saving, setClockSeconds, withLiveAudio]);
  const save = useCallback((current: ExamAttempt) => {
    const savingOwner = boundOwner.current;
    const savingScope = scopeRef.current;
    const operation = async () => {
      if (accountId() !== boundOwner.current) return false;
      if (savingScope !== scopeRef.current || savingOwner !== boundOwner.current) return false;
      const draft = cloneCollections(stateRef.current, ['examAttempts', 'plans']);
      const rows = (draft.examAttempts || []) as ExamAttempt[];
      draft.examAttempts = [...rows.filter(row => row.id !== current.id), structuredClone(current)];
      saveFeedback.current = '';
      try {
        const saved = await persistNow(draft, { collections: ['examAttempts', 'plans'], onError: (message: string) => { saveFeedback.current = message; } });
        return saved && accountId() === savingOwner && boundOwner.current === savingOwner && scopeRef.current === savingScope;
      } catch { return false; }
    };
    // Submission/discard follows any pending autosave so an older active revision
    // cannot overwrite the terminal session state on the account server.
    const request = saveQueue.current.then(operation, operation);
    saveQueue.current = request;
    return request;
  }, [persistNow, stateRef]);
  const expandToFullSection = async (questions: ExamQuestion[]) => {
    const previous = ref.current;
    if (lock.current || mode !== 'practice' || retryId || !previous?.planId || !unfinishedExamSession(previous) || accountId() !== boundOwner.current) return;
    const existing = previous.questionSnapshot || catalog.questions;
    const missing = questions.filter(question => previous.sectionIds.includes(question.sectionId) && question.skill === skill && !existing.some(row => row.id === question.id));
    if (!missing.length) return;
    const expanded = [...existing, ...missing].sort((a, b) => a.number - b.number);
    const next = { ...previous, audioPosition: audioPositionRef.current, questionIds: expanded.map(question => question.id), questionSnapshot: structuredClone(expanded), questionTypes: Object.fromEntries(expanded.map(question => [question.id, question.type])), updatedAt: new Date().toISOString() };
    const savingOwner = boundOwner.current;
    const savingScope = scopeRef.current;
    lock.current = true; setSaving(true); setError('');
    if (timer.current) window.clearTimeout(timer.current);
    const saved = await saveQueue.current.then(() => commitExamSectionExpansion(next, {
      expectedQuestionIds: existing.map(question => question.id),
      onError: (message: string) => { saveFeedback.current = message; },
    })).catch(() => false);
    if (!alive.current || accountId() !== savingOwner || boundOwner.current !== savingOwner || scopeRef.current !== savingScope || ref.current?.id !== previous.id) return;
    lock.current = false; setSaving(false);
    if (saved) { const committed = (stateRef.current.examAttempts as ExamAttempt[]).find(row => row.id === next.id) || next; ref.current = committed; setAttempt(committed); checkpointExamSession(savingOwner, key, committed); }
    else setError(`Could not add the missing questions. Your answers and original session are kept. Retry Continue full ${skill === 'reading' ? 'passage' : 'part'} when the connection is available.`);
  };
  useEffect(() => {
    if (!attempt || !unfinishedExamSession(attempt) || saving) return;
    const savingOwner = boundOwner.current;
    const savingId = attempt.id; const savingScope = scopeRef.current;
    timer.current = window.setTimeout(() => { if (ref.current?.id === savingId && accountId() === savingOwner && !lock.current) void save(ref.current).then(saved => { if (alive.current && accountId() === savingOwner && boundOwner.current === savingOwner && scopeRef.current === savingScope && ref.current?.id === savingId && !lock.current) setError(saved ? '' : saveFeedback.current ? `${saveFeedback.current} Your answers remain in this browser.` : 'Autosave failed. Your answers remain in this browser; retry saving before leaving.'); }); }, 1500);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [attempt, save, saving]);
  const submit = useCallback(async () => {
    if (lock.current || !ref.current || ref.current.status === 'discarded' || accountId() !== boundOwner.current) return;
    if (skill === 'reading' && retryId && ref.current.status !== 'completed') {
      const missing = catalog.questions.filter(question => question.skill === 'reading' && ref.current!.sectionIds.includes(question.sectionId) && !ref.current!.evidence[question.id]?.trim());
      if (missing.length) { setError(`Add fresh passage evidence for question${missing.length === 1 ? '' : 's'} ${missing.map(question => question.number).join(', ')} before submitting this retry. Your answers are kept.`); return; }
    }
    const submissionOwner = boundOwner.current;
    lock.current = true; if (timer.current) window.clearTimeout(timer.current); setSaving(true); setError('');
    const current = withLiveAudio(ref.current);
    const completed = current.status === 'completed' ? current : gradeAttempt(current, current.questionSnapshot || catalog.questions);
    if (checkpointTimer.current !== null) { window.clearTimeout(checkpointTimer.current); checkpointTimer.current = null; }
    pendingCheckpoint.current = null;
    ref.current = completed; setAttempt(completed); checkpointExamSession(boundOwner.current, key, completed); lastCheckpointAt.current = Date.now();
    const saved = await save(completed);
    if (alive.current && accountId() === submissionOwner && boundOwner.current === submissionOwner && ref.current?.id === completed.id) { setSaving(false); if (saved) { clearSessionCheckpoint(submissionOwner, key, completed.id); bypassNavigationGuardRef.current = true; navigate(withExamReturn(`/${skill}/review/${completed.id}`, returnTo)); } else setError(`${saveFeedback.current || 'Could not save your completed attempt.'} Your answers are retained. Retry submission.`); lock.current = false; }
  }, [catalog.questions, key, save, navigate, skill, retryId, returnTo, withLiveAudio]);
  submitRef.current = submit;
  const pause = () => {
    if (mode === 'mock' || !ref.current || !unfinishedExamSession(ref.current)) return;
    practiceTick.current = Date.now();
    const next = { ...withLiveAudio(ref.current), status: ref.current.status === 'paused' ? 'active' as const : 'paused' as const, updatedAt: new Date().toISOString() };
    if (checkpointTimer.current !== null) { window.clearTimeout(checkpointTimer.current); checkpointTimer.current = null; }
    pendingCheckpoint.current = null;
    ref.current = next; setAttempt(next);
    checkpointExamSession(boundOwner.current, key, next);
    lastCheckpointAt.current = Date.now();
  };
  const keepSession = async () => {
    if (!ref.current || lock.current || !unfinishedExamSession(ref.current) || accountId() !== boundOwner.current) return false;
    const savingOwner = boundOwner.current;
    const next = { ...withLiveAudio(ref.current), status: mode === 'practice' ? 'paused' as const : 'active' as const, updatedAt: new Date().toISOString() };
    lock.current = true; setSaving(true); setError('');
    if (timer.current) window.clearTimeout(timer.current);
    if (checkpointTimer.current !== null) { window.clearTimeout(checkpointTimer.current); checkpointTimer.current = null; }
    pendingCheckpoint.current = null;
    ref.current = next; setAttempt(next); checkpointExamSession(savingOwner, key, next); lastCheckpointAt.current = Date.now();
    const saved = await save(next);
    if (!alive.current || accountId() !== savingOwner || boundOwner.current !== savingOwner || ref.current?.id !== next.id) return false;
    lock.current = false; setSaving(false);
    if (!saved) setError(`${saveFeedback.current || 'Could not save this session.'} Your answers remain in this browser. Retry saving before leaving.`);
    return saved;
  };
  const saveAndExit = async () => { if (await keepSession()) { bypassNavigationGuardRef.current = true; navigate(returnTo || `/${skill}`); } };
  useEffect(() => {
    const checkpoint = () => {
      flushPendingCheckpoint();
      if (accountId() !== boundOwner.current || !ref.current || !unfinishedExamSession(ref.current)) return;
      const prev = ref.current;
      const current = withLiveAudio(prev);
      const next = mode === 'practice' && current.status === 'active'
        ? { ...current, status: 'paused' as const, elapsedSeconds: current.elapsedSeconds + Math.max(0, Math.floor((Date.now() - practiceTick.current) / 1000)), updatedAt: new Date().toISOString() }
        : current;
      practiceTick.current = Date.now(); setClockSeconds(next.elapsedSeconds);
      pendingCheckpoint.current = null;
      ref.current = next;
      if (prev.audioPosition !== next.audioPosition || prev.status !== next.status || prev.elapsedSeconds !== next.elapsedSeconds) setAttempt(next);
      checkpointExamSession(boundOwner.current, key, next); lastCheckpointAt.current = Date.now();
    };
    const visibility = () => { if (document.visibilityState === 'hidden') checkpoint(); };
    window.addEventListener('beforeunload', checkpoint);
    window.addEventListener('pagehide', checkpoint);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('beforeunload', checkpoint);
      window.removeEventListener('pagehide', checkpoint);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [flushPendingCheckpoint, key, mode, setClockSeconds, withLiveAudio]);
  const discard = async () => {
    if (!ref.current || lock.current || !unfinishedExamSession(ref.current) || accountId() !== boundOwner.current) return;
    const original = withLiveAudio(ref.current); const discardingOwner = boundOwner.current;
    const discarded: ExamAttempt = { ...original, status: 'discarded', discardedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    lock.current = true; setSaving(true); setError('');
    if (timer.current) window.clearTimeout(timer.current);
    if (checkpointTimer.current !== null) { window.clearTimeout(checkpointTimer.current); checkpointTimer.current = null; }
    pendingCheckpoint.current = null;
    ref.current = discarded; setAttempt(discarded); checkpointExamSession(discardingOwner, key, discarded); lastCheckpointAt.current = Date.now();
    const saved = await save(discarded);
    if (!alive.current || accountId() !== discardingOwner || boundOwner.current !== discardingOwner || ref.current?.id !== discarded.id) return;
    lock.current = false; setSaving(false);
    if (saved) { bypassNavigationGuardRef.current = true; navigate(returnTo || `/${skill}`); }
    else {
      const restored = { ...original, updatedAt: new Date(Math.max(Date.now(), Date.parse(discarded.updatedAt) + 1)).toISOString() };
      ref.current = restored; setAttempt(restored); checkpointExamSession(discardingOwner, key, restored); lastCheckpointAt.current = Date.now();
      setError(`${saveFeedback.current || 'Could not discard this session.'} Your answers are kept. Retry discarding when the connection is available.`);
    }
  };
  const retrySave = async () => {
    if (!ref.current || lock.current || accountId() !== boundOwner.current) return;
    const savingOwner = boundOwner.current;
    const savingId = ref.current.id;
    lock.current = true; setSaving(true);
    if (timer.current) window.clearTimeout(timer.current);
    flushPendingCheckpoint();
    const current = withLiveAudio(ref.current);
    ref.current = current;
    const saved = await save(current);
    if (alive.current && accountId() === savingOwner && boundOwner.current === savingOwner && ref.current?.id === savingId) {
      setError(saved ? '' : `${saveFeedback.current || 'Could not save.'} Your answers are retained in this browser.`);
      setSaving(false); lock.current = false;
    }
  };
  const downloadAnswers = () => {
    const row = ref.current;
    if (!row || !owner || accountId() !== owner || boundOwner.current !== owner) return;
    const { skill, id, updatedAt, responses, evidence, keywords, errorReasons } = row;
    try {
      downloadFile('fieldbook-answers.json', JSON.stringify({ skill, id, updatedAt, responses, evidence, keywords, errorReasons }, null, 2), 'application/json');
    } catch { setError('Download failed. Keep this tab open and retry saving.'); }
  };
  const { confirm: confirmLeave, dialog: leaveDialog } = useConfirmationDialog(`${owner}:${key}:leave`);
  const hasUnsavedInputs = Boolean(
    attempt &&
    unfinishedExamSession(attempt) &&
    (
      Object.values(attempt.responses || {}).some(value => Array.isArray(value) ? value.length > 0 : String(value || '').trim() !== '') ||
      Object.values(attempt.evidence || {}).some(value => String(value || '').trim() !== '') ||
      Object.values(attempt.keywords || {}).some(value => String(value || '').trim() !== '') ||
      Object.values(attempt.errorReasons || {}).some(value => String(value || '').trim() !== '')
    )
  );
  usePracticeNavigationGuard({
    active: Boolean(attempt && (attempt.status === 'completed' || unfinishedExamSession(attempt) && (mode === 'mock' || hasUnsavedInputs))),
    bypassRef: bypassNavigationGuardRef,
    message: mode === 'mock'
      ? 'Leave this mock exam? Use Save & exit to keep your current timer and answers.'
      : 'Leave this practice session? Use Save & exit to keep your answers synced to your account.',
    onConfirmLeave: (proceed, destination) => {
      if (lock.current || !ref.current || accountId() !== boundOwner.current) return;
      flushPendingCheckpoint();
      const pending = ref.current.status === 'completed';
      const stored = checkpointExamSession(boundOwner.current, key, withLiveAudio(ref.current));
      if (stored && destination === '/sign-out' && pending) { proceed(); return; }
      if (!stored || pending) {
        if (!stored) setError('Device storage is unavailable. Download your answers or retry saving before leaving.');
        void confirmLeave({
          title: pending ? 'Submission not confirmed' : 'Device storage unavailable',
          description: stored ? 'Your submission is on this device only. Return to this session to retry.'
            : 'Leaving can lose these answers. Cancel to download them or retry saving.',
          confirmLabel: stored ? 'Leave for now' : 'Discard unsaved answers',
          destructive: !stored,
        }).then(accepted => {
          if (accepted && alive.current && !lock.current && accountId() === boundOwner.current) proceed();
        });
        return;
      }
      void confirmLeave({
        title: mode === 'mock' ? 'Leave this mock exam?' : 'Leave this practice session?',
        description: mode === 'mock'
          ? 'The mock timer keeps running while you are away. Use Save & exit to keep your current timer and answers.'
          : 'Use Save & exit to keep your answers synced to your account.',
        confirmLabel: 'Leave practice',
      }).then(accepted => {
        if (accepted && alive.current && accountId() === boundOwner.current) proceed();
      });
    },
  });

  return { attempt, getClockSeconds, subscribeClock, update, noteAudioPosition, commitAudioPosition, start, pause, keepSession, saveAndExit, discard, submit, saving, error, retrySave, downloadAnswers, expandToFullSection, leaveDialog };
}
