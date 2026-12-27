import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, RotateCcw, ArrowRight } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { describeScheduleChanges, planningSettingsKey, upcomingReviewTime } from '../../lib/planTemplates';
import { dateKey } from '../../domain/utils';
import type { StudyPlan } from '../../domain/plans';
import { planningEvidenceView } from '../../domain/planningEvidence';
import { intensiveReviewEnabled } from '../../domain/exam/intensive';
import { accountSignal } from '../../storage/accountIdentity';
import { ScheduleChangeList } from './ScheduleChanges';

type ScheduleChangesList = ReturnType<typeof describeScheduleChanges>;

const FOREGROUND_COOLDOWN_MS = 30_000;
const minuteBucket = (date: Date) => `${dateKey(date)}:${date.getHours()}:${date.getMinutes()}`;

export const staleSchedule = (code?: string | null) => code === 'PLANNING_CONFLICT' || code === 'SETTINGS_CONFLICT';

export function useStudySchedule() {
  const fb = useCoreFieldbook();
  const latest = useRef(fb);
  latest.current = fb;
  const stale = useRef(false);
  const [serverUpdates, setServerUpdates] = useState<{ settings: boolean; changes: ScheduleChangesList } | null>(null);
  const [saving, setSaving] = useState(true);
  const [error, setError] = useState('');
  const [clock, setClock] = useState(() => new Date());
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const [changes, setChanges] = useState<ScheduleChangesList>([]);
  const now = clock;
  const settingsKey = useMemo(() => planningSettingsKey(fb.state.settings), [fb.state.settings]);
  const today = dateKey(now);
  const nextReviewAt = useMemo(() => {
    const current = clock;
    return Math.min(
      Infinity,
      ...((fb.state.plans || []) as StudyPlan[])
        .filter(plan => !plan.onHold && !plan.archivedAt && plan.dateKey <= today)
        .map(plan => upcomingReviewTime(plan, current)?.getTime() ?? Infinity),
    );
  }, [fb.state.plans, today, clock]);
  const nextCardAt = useMemo(() => {
    let next = Infinity;
    for (const item of fb.state.vocabularyStates || []) {
      for (const card of Object.values(item.cards || {})) {
        if (!card?.due) continue;
        const at = card.due instanceof Date ? card.due.getTime() : Date.parse(String(card.due));
        if (at > clock.getTime()) next = Math.min(next, at);
      }
    }
    return next;
  }, [fb.state.vocabularyStates, clock]);
  const nextEvidenceReviewAt = useMemo(() => {
    const evidence = planningEvidenceView(fb.state);
    let next = Infinity;
    const consider = (value?: string | null) => {
      if (!value) return;
      const at = Date.parse(value);
      if (at > clock.getTime()) next = Math.min(next, at);
    };
    for (const row of evidence.errors || []) if (!row.resolved) consider(row.nextReviewAt);
    for (const row of evidence.intensiveSessions || []) {
      if (row.completedAt && intensiveReviewEnabled(row)) consider(row.nextReviewAt);
    }
    return next;
  }, [fb.state, clock]);
  const inFlight = useRef<Promise<void> | null>(null);
  const rerun = useRef(false);
  const lastForegroundAt = useRef(0);
  const [revision, setRevision] = useState(0);
  const activityKey = useMemo(() => JSON.stringify([
    (fb.state.vocabularySessions || []).filter((row: { status?: string }) => row.status === 'submitted').map((row: { id: string; submittedAt?: string }) => [row.id, row.submittedAt]),
    (fb.state.sessions || []).map((row: { id: string; date?: string }) => [row.id, row.date]),
    (fb.state.examAttempts || []).filter((row: { status?: string }) => row.status === 'completed').map((row: { id: string; completedAt?: string }) => [row.id, row.completedAt]),
    (fb.state.intensiveSessions || []).map((row: { id: string; completedAt?: string; nextReviewAt?: string; dictationResult?: string; reviewEnabled?: boolean }) => [row.id, row.completedAt, row.nextReviewAt, row.dictationResult, row.reviewEnabled]),
    (fb.state.assessments || []).map((row: { id: string; date?: string }) => [row.id, row.date]),
    (fb.state.errors || []).map((row: { id: string; resolved?: boolean; nextReviewAt?: string | null }) => [row.id, row.resolved, row.nextReviewAt]),
    // Edited, held and archived automatic tasks change what the planner may rebuild, so they are tracked too.
    ((fb.state.plans || []) as StudyPlan[])
      .filter(row => row.origin === 'manual' || row.manuallyEditedAt || row.onHold || row.archivedAt || ['completed', 'skipped'].includes(row.status))
      .map(row => [row.id, row.status, row.dateKey, row.manuallyEditedAt, row.estimatedMinutes, Boolean(row.onHold), Boolean(row.archivedAt)]),
  ]), [fb.state.vocabularySessions, fb.state.sessions, fb.state.examAttempts, fb.state.intensiveSessions, fb.state.assessments, fb.state.errors, fb.state.plans]);
  const { ensureUnifiedPlans } = fb;
  const refresh = useCallback((reconcile = false, automatic = false) => {
    if (automatic && stale.current) return Promise.resolve();
    if (inFlight.current) { if (reconcile) rerun.current = true; return inFlight.current; }
    const scope = accountSignal();
    const operation = Promise.resolve().then(async () => {
      if (scope.aborted) return;
      setSaving(true); setError(''); let feedback = '';
      let succeeded = false;
      try {
        if (stale.current) {
          const before = latest.current.state;
          const fresh = await latest.current.refreshPlanningState();
          if (scope.aborted) return;
          const differences = describeScheduleChanges(before.plans, fresh.plans)
            .filter(change => change.changeType !== 'unchanged')
            .map(change => ({ ...change, reason: `Saved status · ${change.status || 'removed'}${change.requirementsChanged ? ' · Requirements changed' : ''}` }));
          setServerUpdates({ settings: planningSettingsKey(before.settings) !== planningSettingsKey(fresh.settings), changes: differences });
          stale.current = false;
        }
        succeeded = await ensureUnifiedPlans({
          onError: (message: string) => { feedback = message; },
          onChanges: changes => { if (!scope.aborted) setChanges(changes); },
        });
        if (!succeeded && !scope.aborted) {
          stale.current = staleSchedule(latest.current.getPlanningErrorCode?.());
          setError(feedback || 'Your plan could not be saved. Retry to keep these tasks.');
        }
      } catch (cause) {
        if (!scope.aborted) {
          setError(stale.current ? 'Refresh failed. Retry to load the latest tasks before saving.' :
            cause instanceof Error ? cause.message : 'Your plan could not load. Retry shortly.');
        }
      } finally {
        if (!scope.aborted) setSaving(false);
        inFlight.current = null;
        if (rerun.current && succeeded && !scope.aborted) setRevision(value => value + 1);
        rerun.current = false;
      }
    });
    inFlight.current = operation;
    return operation;
  }, [ensureUnifiedPlans]);
  useEffect(() => { void refresh(true, true); }, [refresh, settingsKey, today, activityKey, revision]);
  useEffect(() => {
    const at = new Date(), midnight = new Date(at); midnight.setHours(24, 0, 0, 0);
    const wakeAt = Math.min(nextReviewAt, nextEvidenceReviewAt, nextCardAt, midnight.getTime());
    const timer = setTimeout(() => {
      const current = new Date();
      setClock(current);
      if (nextEvidenceReviewAt <= current.getTime() && dateKey(current) === today) void refresh(true, true);
    }, Math.max(1, wakeAt - at.getTime()));
    const foreground = () => {
      if (document.visibilityState === 'hidden') return;
      const nowMs = Date.now();
      const current = new Date(nowMs);
      const dayChanged = dateKey(current) !== today;
      const reviewBoundaryCrossed =
        (nextCardAt <= nowMs && nextCardAt > lastForegroundAt.current) ||
        (nextReviewAt <= nowMs && nextReviewAt > lastForegroundAt.current) ||
        (nextEvidenceReviewAt <= nowMs && nextEvidenceReviewAt > lastForegroundAt.current);
      if (!dayChanged && !reviewBoundaryCrossed && nowMs - lastForegroundAt.current < FOREGROUND_COOLDOWN_MS) return;
      lastForegroundAt.current = nowMs;
      if (dayChanged || reviewBoundaryCrossed || minuteBucket(current) !== minuteBucket(clockRef.current)) {
        setClock(current);
      }
      if (!dayChanged) void refresh(nextEvidenceReviewAt <= nowMs, true);
    };
    window.addEventListener('focus', foreground); document.addEventListener('visibilitychange', foreground);
    return () => { clearTimeout(timer); window.removeEventListener('focus', foreground); document.removeEventListener('visibilitychange', foreground); };
  }, [refresh, today, nextReviewAt, nextEvidenceReviewAt, nextCardAt]);
  return { saving, error, refresh, changes, now, clock, stale: stale.current, serverUpdates };
}

export function ScheduleRecovery({ schedule, planning = false }: { schedule: ReturnType<typeof useStudySchedule>; planning?: boolean }) {
  const { error, saving, stale, refresh, serverUpdates } = schedule;
  return <>
    {error && <div className="study-alert" role="alert">
      <span>{error}</span>
      {planning && stale && <button type="button" className="btn line" disabled={saving} onClick={() => void refresh()}>Refresh plan</button>}
      <button type="button" className="btn line" disabled={saving} onClick={() => void refresh()}>Retry plan</button>
    </div>}
    {serverUpdates && <div className="study-schedule-changes">
      <p role="status">Latest plan loaded. {serverUpdates.settings && 'Study settings changed.'}</p>
      {serverUpdates.changes.length > 0 && <details>
        <summary>Changes from another device ({serverUpdates.changes.length})</summary>
        <ScheduleChangeList changes={serverUpdates.changes}/>
      </details>}
    </div>}
  </>;
}

export function TaskStartButton({
  plan,
  emphasis = true,
  taskLabel = undefined,
  now = new Date(),
}: {
  plan: StudyPlan;
  emphasis?: boolean;
  taskLabel?: string;
  now?: Date;
}) {
  const fb = useCoreFieldbook();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  useEffect(() => { setError(''); setStale(false); }, [plan.id]);
  async function start() {
    if (starting) return;
    const scope = accountSignal();
    setStarting(true); setError('');
    let feedback = '';
    try {
      if (stale) {
        await fb.refreshPlanningState();
        if (!scope.aborted) setStale(false);
        return;
      }
      if (!await fb.startPlan(plan.id, { force: Boolean(error), onError: (message: string) => { feedback = message; } }) && !scope.aborted) {
        setStale(staleSchedule(fb.getPlanningErrorCode?.()));
        setError(feedback || 'Your task could not be saved. Retry to start.');
      }
    } catch (cause) {
      if (!scope.aborted) setError(stale ? 'Refresh failed. Retry to load the latest task.' :
        cause instanceof Error ? cause.message : 'The selected task could not load. Retry shortly.');
    } finally {
      if (!scope.aborted) setStarting(false);
    }
  }
  const action = plan.status === 'completed' ? 'View' : plan.status === 'in_progress' ? 'Resume' : 'Start';
  const label = stale ? (starting ? 'Refreshing…' : 'Refresh plan') : starting ? 'Opening...' : error ? 'Retry task' : action;
  const accessibleLabel = taskLabel ? `${stale ? label : starting ? 'Opening' : error ? 'Retry' : action} ${taskLabel}` : undefined;
  const available = upcomingReviewTime(plan, now);
  if (available) {
    const time = available.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const day = dateKey(available) === dateKey(now) ? '' : `${available.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, `;
    return <time className="study-task-availability" dateTime={available.toISOString()}>Available at {day}{time}</time>;
  }
  return (
    <div className="study-start-action">
      {error && <p className="study-alert" role="alert">{error}</p>}
      <button type="button" aria-label={accessibleLabel} className={`btn ${plan.status === 'completed' || !emphasis ? 'line' : 'primary'}`} disabled={starting || plan.status === 'skipped'} onClick={() => void start()}>
        {error ? <RotateCcw size={16} aria-hidden="true" /> : plan.status === 'completed' ? <ArrowRight size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />} {label}
      </button>
    </div>
  );
}
