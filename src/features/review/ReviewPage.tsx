import { useWorkspacePageState } from '../../lib/workspacePageState';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Copy, Download, FileInput, ArrowRight, RotateCcw, MoreHorizontal, FileText, Check } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import '../../styles/review.css';
import '../../styles/assessment.css';
import { accountId } from '../../storage/remote';
import { isBandScore, reviewError as domainReviewError } from '../../domain';
import { focusedWriting, linkedFeedback, writingErrorMatchesSource } from '../../domain/writingFeedback';
import { completePlan, errorReviewSatisfied, pendingErrorReviewIds } from '../../domain/plans';
import type { AssessmentRecord, Attempt, ErrorItem, StudyState } from '../../domain/state';
import { attemptLabel, displayName, formatDate, plural, sessionSkill } from '../../lib/format';
import { cloneCollections } from '../../lib/cloneCollections';
import { studyPlanTitle } from '../../lib/planTargets';
import { BankPagination } from '../../components/BankPagination';
import { Empty, FilterMenu } from '../../components/ui';
import { exportAttemptRequest } from './assessmentRequest';

const PAGE_SIZE = 20;
const VALID_FILTERS = ['all', 'pending', 'assessed', 'rewrite'];
const parsePositivePage = (raw: string | null) => {
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 ? value : 1;
};
const byNewest = (a: { date?: string }, b: { date?: string }) => (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0);
const expectedCorrectionFor = (error?: Pick<ErrorItem, 'next' | 'text'> | null) => {
  const next = String(error?.next || '').trim();
  if (next) return next;
  const parts = String(error?.text || '').split(/→|->/);
  if (parts.length > 1) return parts[1].split(':')[0].trim();
  return String(error?.text || '').trim();
};
const maskRecallErrorText = (error?: Pick<ErrorItem, 'next' | 'text'> | null) => {
  const raw = String(error?.text || '');
  const arrowMatch = raw.match(/^(.*?)\s*(?:→|->)\s*(.*)$/);
  if (arrowMatch) {
    const [, before, after] = arrowMatch;
    const colonIdx = after.indexOf(':');
    const suffix = colonIdx >= 0 ? after.slice(colonIdx) : '';
    return `${before} → ••••${suffix}`;
  }
  const next = String(error?.next || '').trim();
  if (next && raw.includes(next)) {
    return raw.split(next).join('••••');
  }
  if (!next) {
    return '•••• (recall from memory)';
  }
  return raw;
};
const normalizeRecall = (value: string) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><button type="button" className="btn line review-more" aria-label={label}><MoreHorizontal size={18} aria-hidden="true" /></button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content review-actions-menu" align="end" sideOffset={6} collisionPadding={12}>{children}</DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

export function ReviewPage() {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const { openModal, setViewedSession } = useModal();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedSkill = params.get('skill');
  const reviewSkill = requestedSkill && ['writing', 'speaking', 'reading', 'listening'].includes(requestedSkill) ? requestedSkill : fb.activeSkill;
  const completedPlanId = params.get('completedPlan') || '';
  const [storedFilter, setStoredFilter] = useWorkspacePageState(`review:${reviewSkill}:filter`, 'all', (value): value is string => typeof value === 'string' && VALID_FILTERS.includes(value));
  const [storedSearch, setStoredSearch] = useWorkspacePageState(`review:${reviewSkill}:search`, '');
  const [storedAttemptsPage, setStoredAttemptsPage] = useWorkspacePageState(
    `review:${reviewSkill}:attemptsPage`,
    1,
    (value): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1,
  );
  const [storedErrorsPage, setStoredErrorsPage] = useWorkspacePageState(
    `review:${reviewSkill}:errorsPage`,
    1,
    (value): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1,
  );
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [reviewNotice, setReviewNotice] = useState('');
  const [openRecallId, setOpenRecallId] = useState<string | null>(null);
  const [recallInputs, setRecallInputs] = useState<Record<string, string>>({});
  const [recallResults, setRecallResults] = useState<Record<string, { typed: string; expected: string; matched: boolean }>>({});
  const urlStatus = params.get('status');
  const filter = urlStatus !== null && VALID_FILTERS.includes(urlStatus) ? urlStatus : storedFilter;
  const search = params.has('q') ? (params.get('q') || '') : storedSearch;
  const attemptsPage = params.has('attemptsPage') && /^\d+$/.test(params.get('attemptsPage') || '')
    ? parsePositivePage(params.get('attemptsPage'))
    : storedAttemptsPage;
  const errorsPage = params.has('errorsPage') && /^\d+$/.test(params.get('errorsPage') || '')
    ? parsePositivePage(params.get('errorsPage'))
    : storedErrorsPage;

  const updateUrlParams = (patch: { status?: string; q?: string; attemptsPage?: number; errorsPage?: number }) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if ('status' in patch) {
        if (patch.status && patch.status !== 'all') next.set('status', patch.status);
        else next.delete('status');
      }
      if ('q' in patch) {
        if (patch.q) next.set('q', patch.q);
        else next.delete('q');
      }
      if ('attemptsPage' in patch) {
        if (patch.attemptsPage && patch.attemptsPage > 1) next.set('attemptsPage', String(patch.attemptsPage));
        else next.delete('attemptsPage');
      }
      if ('errorsPage' in patch) {
        if (patch.errorsPage && patch.errorsPage > 1) next.set('errorsPage', String(patch.errorsPage));
        else next.delete('errorsPage');
      }
      return next;
    }, { replace: true });
  };
  const handleSearchChange = (nextSearch: string) => {
    setStoredSearch(nextSearch);
    setStoredAttemptsPage(1);
    updateUrlParams({ q: nextSearch, attemptsPage: 1 });
  };
  const handleFilterChange = (nextFilter: string) => {
    setStoredFilter(nextFilter);
    setStoredAttemptsPage(1);
    updateUrlParams({ status: nextFilter, attemptsPage: 1 });
  };
  const handleClearFilters = () => {
    setStoredSearch('');
    setStoredFilter('all');
    setStoredAttemptsPage(1);
    updateUrlParams({ q: '', status: 'all', attemptsPage: 1 });
  };
  const handleAttemptsPageChange = (nextPage: number) => {
    setStoredAttemptsPage(nextPage);
    updateUrlParams({ attemptsPage: nextPage });
  };
  const handleErrorsPageChange = (nextPage: number) => {
    setStoredErrorsPage(nextPage);
    updateUrlParams({ errorsPage: nextPage });
  };

  const speaking = reviewSkill === 'speaking';
  const completedPlan = completedPlanId
    ? (fb.state.plans || []).find((plan) => plan.id === completedPlanId && plan.status === 'completed') || null
    : null;
  const completedPlanLabel = completedPlan
    ? (studyPlanTitle(completedPlan) || completedPlan.title || (speaking ? 'Speaking task' : 'Writing task'))
    : '';
  const query = search.trim().toLowerCase();
  const { sessionById, assessmentById, latestAssessmentBySessionId, allSessions, assessments } = useMemo(() => {
    const sById = new Map<string, Attempt>();
    const skillSessions: Attempt[] = [];
    for (const item of fb.state.sessions || []) {
      if (!item) continue;
      sById.set(item.id, item);
      if (sessionSkill(item) === reviewSkill) skillSessions.push(item);
    }
    const aById = new Map<string, AssessmentRecord>();
    const latestBySession = new Map<string, AssessmentRecord>();
    const skillAssessments: AssessmentRecord[] = [];
    for (const item of fb.state.assessments || []) {
      if (!item) continue;
      aById.set(item.id, item);
      if (item.sessionId && linkedFeedback(item, sById.get(item.sessionId))) {
        const prev = latestBySession.get(item.sessionId);
        if (!prev || (Date.parse(item.date) || 0) > (Date.parse(prev.date) || 0)) {
          latestBySession.set(item.sessionId, item);
        }
      }
      if (item.skill === 'speaking') {
        if (speaking) skillAssessments.push(item);
      } else {
        const sess = item.sessionId ? sById.get(item.sessionId) : null;
        if (sess ? sessionSkill(sess) === reviewSkill : !speaking) {
          skillAssessments.push(item);
        }
      }
    }
    return {
      sessionById: sById,
      assessmentById: aById,
      latestAssessmentBySessionId: latestBySession,
      allSessions: skillSessions,
      assessments: skillAssessments,
    };
  }, [fb.state.sessions, fb.state.assessments, reviewSkill, speaking]);
  if (reviewSkill === 'reading' || reviewSkill === 'listening') return <Navigate to={`/${reviewSkill}/review`} replace />;
  const assessmentFor = (session: Attempt) => {
    const report = session.assessmentId && assessmentById.get(session.assessmentId);
    return report && linkedFeedback(report, session) ? report : latestAssessmentBySessionId.get(session.id) || null;
  };
  const sourceFor = (report: AssessmentRecord) => {
    const source = report.sessionId && sessionById.get(report.sessionId);
    return source && linkedFeedback(report, source) ? source : null;
  };
  const bandLabel = (assessment: AssessmentRecord) => {
    const mode = sourceFor(assessment)?.practiceMode || assessment.practiceMode;
    return !focusedWriting(mode, assessment.reviewContractVersion) && isBandScore(assessment.overall)
      ? `Band ${Number(assessment.overall).toFixed(1)}` : 'Feedback';
  };
  const sessions = allSessions.filter((session) => (filter === 'all' || (filter === 'pending' && !assessmentFor(session)) || (filter === 'assessed' && assessmentFor(session)) || (filter === 'rewrite' && session.parentSessionId)) && `${session.name} ${displayName(session.name)} ${session.focus || ''}`.toLowerCase().includes(query)).sort(byNewest);
  const shownIds = new Set(allSessions.map((session) => assessmentFor(session)?.id).filter(Boolean));
  const others = (filter === 'all' || filter === 'assessed')
    ? assessments.filter((assessment) => !shownIds.has(assessment.id)).map((assessment) => ({ assessment, session: sourceFor(assessment) }))
      .filter(({ assessment, session }) => `${session ? `${session.name} ${displayName(session.name)}` : ''} ${assessment.task || ''} ${assessment.nextExercise || ''}`.toLowerCase().includes(query))
      .sort((a, b) => byNewest(a.assessment, b.assessment))
    : [];
  const awaiting = allSessions.filter((session) => !assessmentFor(session)).length;

  const exportRequest = (session: Attempt, copy = false) => exportAttemptRequest({ ...fb, toast }, session, copy);
  const errorSkill = (error: ErrorItem & { skill?: string }) => {
    const sess = error?.sourceSessionId ? sessionById.get(error.sourceSessionId) || null : null;
    if (sess) return sessionSkill(sess);
    const assessment = error?.sourceAssessmentId ? assessmentById.get(error.sourceAssessmentId) || null : null;
    if (assessment?.skill === 'speaking' || assessment?.skill === 'writing') return assessment.skill;
    if (assessment?.sessionId) {
      const linked = sessionById.get(assessment.sessionId) || null;
      if (linked) return sessionSkill(linked);
    }
    const code = String(error?.code || '').trim().toUpperCase();
    if (/^(FC|PRON)(?:-|$)/.test(code)) return 'speaking';
    if (/^(TA|TR|CC)(?:-|$)/.test(code)) return 'writing';
    return error?.skill === 'speaking' ? 'speaking' : 'writing';
  };
  const errors = fb.state.errors.filter((error) => errorSkill(error) === reviewSkill);
  const sortedErrors = errors.slice().sort(byNewest);
  const totalAttemptsPages = Math.max(1, Math.ceil(sessions.length / PAGE_SIZE));
  const safeAttemptsPage = Math.min(attemptsPage, totalAttemptsPages);
  const pagedSessions = sessions.slice((safeAttemptsPage - 1) * PAGE_SIZE, safeAttemptsPage * PAGE_SIZE);
  const totalErrorsPages = Math.max(1, Math.ceil(sortedErrors.length / PAGE_SIZE));
  const safeErrorsPage = Math.min(errorsPage, totalErrorsPages);
  const pagedErrors = sortedErrors.slice((safeErrorsPage - 1) * PAGE_SIZE, safeErrorsPage * PAGE_SIZE);
  const reviewTasks = (fb.state.plans || []).filter(
    (plan) => plan.kind === 'review' && plan.status === 'in_progress' && !plan.onHold && !plan.archivedAt
      && (!plan.skill || plan.skill === reviewSkill)
      && (plan.id === fb.state.activePlanId || plan.target?.type === 'error-review'),
  );
  const reviewTask = reviewTasks.find(plan => plan.id === fb.state.activePlanId) || reviewTasks[0];

  const openHistory = async (session: Attempt, reuse: boolean) => {
    if (reuse) {
      if (openingId) return;
      setOpeningId(session.id);
      try { await fb.startTargetedPractice(session); }
      catch { toast('Could not open this attempt. Try again.'); }
      finally { setOpeningId(null); }
      return;
    }
    setViewedSession(session);
    openModal('history');
  };

  /** Complete every bound mistake task whose exact mistakes are now reviewed or fixed. */
  const finishReviewTasks = (draft: StudyState) => {
    const finished = (draft.plans || []).filter((plan) => plan.kind === 'review' && plan.status === 'in_progress' && plan.target?.type === 'error-review' && errorReviewSatisfied(draft, plan));
    finished.forEach((plan) => completePlan(draft, plan.id));
    return finished.map((plan) => plan.id);
  };
  const CONFLICT = /changed on another device|baseline conflict|refresh.*preview/i;
  type ReviewMutationOutcome = { errorIds: string[]; collections: string[]; completed: string[] };
  /**
   * Apply a review change, save it, and undo exactly what was applied if the save fails.
   * A schedule conflict is refreshed and applied once more to the latest schedule.
   */
  const commitReview = async (mutate: (draft: StudyState) => ReviewMutationOutcome | null): Promise<ReviewMutationOutcome | null | false> => {
    const owner = accountId();
    setReviewNotice('');
    for (let round = 0; round < 2; round += 1) {
      const prior = fb.stateRef.current;
      const draft = cloneCollections(prior, ['errors', 'plans']);
      const outcome = mutate(draft);
      if (!outcome) return null;
      let feedback = '';
      const saved = await fb.persistNow(draft, { collections: outcome.completed.length ? ['errors', 'plans', 'profile'] : outcome.collections, onError: (message) => { feedback = message; } });
      if (accountId() !== owner) return false;
      if (saved) return outcome;
      const live = fb.stateRef.current;
      const restored = {
        ...live,
        errors: (live.errors || []).map((row) => outcome.errorIds.includes(row.id) ? (prior.errors || []).find((item) => item.id === row.id) || row : row),
        plans: (live.plans || []).map((row) => outcome.completed.includes(row.id) ? (prior.plans || []).find((item) => item.id === row.id) || row : row),
        activePlanId: outcome.completed.length && live.activePlanId === null ? prior.activePlanId : live.activePlanId,
      };
      fb.stateRef.current = restored; fb.setState(restored);
      if (round === 0 && CONFLICT.test(feedback)) {
        try { await fb.refreshPlanningState(); if (accountId() !== owner) return false; continue; } catch { /* Report the original failure. */ }
      }
      setReviewNotice(`${feedback || 'Could not save this review.'} Your task is still open; try again.`);
      return false;
    }
    return false;
  };

  const reviewOnce = async (error: ErrorItem) => {
    const saved = await commitReview((draft) => {
      const item = draft.errors.find((e) => e.id === error.id);
      if (!item) return null;
      fb.reviewError(draft, item.id);
      return { errorIds: [item.id], collections: ['errors'], completed: finishReviewTasks(draft) };
    });
    if (!saved) return;
    const session = error.sourceSessionId && fb.stateRef.current.sessions.find((entry) => entry.id === error.sourceSessionId);
    if (!session) {
      toast(saved.completed.length ? 'Review task complete.' : 'No matching attempt. The review was still saved.');
      return;
    }
    const report = error.sourceAssessmentId ? assessmentById.get(error.sourceAssessmentId) : assessmentFor(session);
    if (report && linkedFeedback(report, session)) navigate(`/review/${report.id}`);
    else openHistory(session, false);
    if (saved.completed.length) toast('Review task complete.');
    else toast('Review saved.');
  };

  const toggleResolved = async (error: ErrorItem) => {
    const saved = await commitReview((draft) => {
      fb.resolveError(draft, error.id, !error.resolved);
      return { errorIds: [error.id], collections: ['errors'], completed: finishReviewTasks(draft) };
    });
    if (saved && saved.completed.length) toast('Review task complete.');
  };

  const submitRecallCheck = async (error: ErrorItem) => {
    const typed = String(recallInputs[error.id] || '').trim();
    if (!typed) return;
    const expected = expectedCorrectionFor(error);
    const matched = normalizeRecall(typed) === normalizeRecall(expected);
    const saved = await commitReview((draft) => {
      const item = draft.errors.find((e) => e.id === error.id);
      if (!item) return null;
      const applyReview = fb.reviewError || domainReviewError;
      applyReview(draft, item.id, undefined, { matched });
      return { errorIds: [item.id], collections: ['errors'], completed: finishReviewTasks(draft) };
    });
    if (!saved) return;
    setRecallResults((current) => ({ ...current, [error.id]: { typed, expected, matched } }));
    if (saved.completed.length) toast('Review task complete.');
    else toast(matched ? 'Exact recall confirmed. Next review scheduled.' : 'Not an exact match yet. Compare the saved fix and review again tomorrow.');
  };

  const markReviewDone = async () => {
    let missing = '';
    const saved = await commitReview((draft) => {
      const open = draft.plans.find(plan => plan.id === reviewTask?.id && plan.kind === 'review' && plan.status === 'in_progress' && !plan.onHold && !plan.archivedAt);
      const completed = open ? fb.completeReview(draft, { planId: open.id }) : null;
      if (!completed) {
        const waiting = open ? pendingErrorReviewIds(draft, open).length : 0;
        const fallbackCount = open?.target?.type === 'error-review' ? open.target.errorIds.length : 0;
        missing = open ? `Review or mark corrected ${plural(waiting || fallbackCount, 'targeted mistake')} before finishing this task.` : 'There is no review task in progress.';
        return null;
      }
      return { errorIds: [], collections: ['plans', 'profile'], completed: [completed.id] };
    });
    if (saved) toast('Review done.');
    else if (missing) setReviewNotice(missing);
  };

  const feedbackRow = (key: string, assessment: AssessmentRecord | null, title: string, meta: ReactNode, pill: ReactNode, actions: ReactNode) => (
    <li className="review-row" key={key}>
      <div className="review-row-main">
        <div className="review-row-title"><h3>{title}</h3>{pill}</div>
        <small>{meta}</small>
      </div>
      {assessment ? <Link className="review-band" to={`/review/${assessment.id}`} aria-label={`${bandLabel(assessment)}: open the score report for ${title}`}>{bandLabel(assessment)}</Link> : <span className="review-awaiting">Awaiting feedback</span>}
      <div className="review-row-actions">{actions}</div>
    </li>
  );

  return (
    <section className="view active review-page">
      {completedPlan ? (
        <div className="review-completion-banner">
          <p role="status">
            <Check size={16} aria-hidden="true" />
            <span>Planned task complete: {completedPlanLabel}</span>
          </p>
          <Link className="btn primary" to="/today">Back to Today</Link>
        </div>
      ) : null}
      <div className="page-tools"><p>{plural(allSessions.length, 'attempt')} · {awaiting} awaiting feedback</p><button type="button" className="btn primary" onClick={() => fb.openFeedbackImport()}><FileInput size={16} aria-hidden="true" /> Import feedback</button></div>
      <div className="toolbar"><input className="search" aria-label="Search attempts" placeholder="Search your attempts" value={search} onChange={(event) => handleSearchChange(event.target.value)} /><FilterMenu label="Attempt status" value={filter} onChange={handleFilterChange} options={[{ value: 'all', label: 'All attempts' }, { value: 'pending', label: 'Awaiting feedback' }, { value: 'assessed', label: 'With feedback' }, { value: 'rewrite', label: 'Rewrites & retakes' }]} /></div>
      <h2 className="block-title">Attempts</h2>
      {sessions.length ? (
        <>
          <ul className="review-list review-attempts">
            {pagedSessions.map((session) => {
              const name = displayName(session.name);
              const assessment = assessmentFor(session);
              const meta = <>{formatDate(session.date)} · {plural(session.words, 'word')}{session.focus ? ` · Focus: ${session.focus}` : ''}{session.next ? ` · Next: ${session.next}` : ''}</>;
              const pill = <span className={`pill${session.attemptKind === 'rewrite' ? ' blue' : ''}`}>{attemptLabel(session)}</span>;
              return feedbackRow(session.id, assessment, name, meta, pill, <>
                {assessment
                  ? <Link className="btn primary" to={`/review/${assessment.id}`}>Open feedback <ArrowRight size={15} aria-hidden="true" /></Link>
                  : <button className="btn primary" type="button" onClick={() => exportRequest(session, true)}><Copy size={15} aria-hidden="true" /> Copy feedback request</button>}
                <MoreMenu label={`More actions for ${name}`}>
                  <DropdownMenu.Item className="dropdown-item" onSelect={() => openHistory(session, false)}><FileText size={16} aria-hidden="true" />{speaking ? 'Transcript' : 'Essay'}</DropdownMenu.Item>
                  <DropdownMenu.Item className="dropdown-item" disabled={Boolean(openingId)} onSelect={() => void openHistory(session, true)}><RotateCcw size={16} aria-hidden="true" />{openingId === session.id ? 'Opening...' : 'Continue'}</DropdownMenu.Item>
                  {!assessment ? <>
                    <DropdownMenu.Separator className="dropdown-separator" />
                    <DropdownMenu.Item className="dropdown-item" onSelect={() => void exportRequest(session)}><Download size={16} aria-hidden="true" />Download request</DropdownMenu.Item>
                    <DropdownMenu.Item className="dropdown-item" onSelect={() => fb.openFeedbackImport()}><FileInput size={16} aria-hidden="true" />Add feedback</DropdownMenu.Item>
                  </> : null}
                </MoreMenu>
              </>);
            })}
          </ul>
          {sessions.length > PAGE_SIZE ? (
            <BankPagination total={sessions.length} page={safeAttemptsPage} pageSize={PAGE_SIZE} onChange={handleAttemptsPageChange} label="Attempts pages" />
          ) : null}
        </>
      ) : (
        <Empty
          message={allSessions.length ? 'No attempts match your filters.' : speaking ? 'No speaking attempts yet.' : 'No essays yet.'}
          label={allSessions.length ? 'Clear filters' : speaking ? 'Practise' : 'Write one'}
          onAction={() => { if (allSessions.length) handleClearFilters(); else navigate(speaking ? '/speak' : '/write'); }}
        />
      )}
      {others.length ? <>
        <h2 className="block-title review-unlinked-title">{others.some(({ session }) => session) ? 'Other feedback' : 'Feedback without a saved attempt'}</h2>
        <ul className="review-list review-unlinked">
          {others.map(({ assessment, session }) => feedbackRow(
            assessment.id,
            assessment,
            session ? displayName(String(session.name)) : String(assessment.task || (speaking ? 'Speaking feedback' : 'Writing feedback')),
            <>{formatDate(assessment.date)} · {session ? 'Earlier feedback on this attempt' : `No saved ${speaking ? 'transcript' : 'essay'}`}</>,
            null,
            <Link className="btn primary" to={`/review/${assessment.id}`}>Open feedback <ArrowRight size={15} aria-hidden="true" /></Link>,
          ))}
        </ul>
      </> : null}
      <div className="section-head">
        <div>
          <h2>Mistakes</h2>
          <p>Corrections from your feedback. Practise each one until it sticks.</p>
        </div>
        {reviewTask ? (
          <button
            type="button"
            className="btn text"
            onClick={() => void markReviewDone()}
          >
            Mark review done
          </button>
        ) : null}
      </div>
      {reviewNotice ? <p className="save-failure" role="alert">{reviewNotice}</p> : null}
      {sortedErrors.length ? (
        <>
          <ul className="review-list review-mistakes">
            {pagedErrors.map((error) => {
              const source = error.sourceSessionId ? sessionById.get(error.sourceSessionId) || null : null;
              const canTarget = source && (speaking || writingErrorMatchesSource(error, source,
                error.sourceAssessmentId ? assessmentById.get(error.sourceAssessmentId) : undefined));
              const validDate = Boolean(error.date && !Number.isNaN(Date.parse(error.date)));
              const metaTail = [validDate ? formatDate(error.date || '') : '', source ? displayName(source.name) : ''].filter(Boolean).join(' · ');
              const recallOpen = openRecallId === error.id;
              const recallOutcome = recallResults[error.id];
              const maskRecall = recallOpen && !error.resolved && !recallOutcome;
              const showNext = !maskRecall && Boolean(error.next && !String(error.text || '').includes(error.next));
              const displayErrorText = maskRecall ? maskRecallErrorText(error) : error.text;
              return (
                <li className="review-row review-mistake" key={error.id}>
                  <div className="review-row-main">
                    <p><span className="error-code">{error.code}</span> · {displayErrorText}</p>
                    {showNext ? <p className="review-mistake-next">Next: {error.next}</p> : null}
                    <small>
                      <span className={`pill ${error.resolved ? 'green' : 'red'}`}>{error.resolved ? 'Fixed' : `Reviewed ${error.reviewCount || 0}`}</span>
                      {metaTail}
                    </small>
                    {recallOpen && !error.resolved ? (
                      <form
                        className="review-recall-drawer"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void submitRecallCheck(error);
                        }}
                      >
                        <label>
                          Rewrite from memory
                          <input
                            type="text"
                            aria-label="Rewrite from memory"
                            value={recallInputs[error.id] || ''}
                            onChange={(event) => setRecallInputs((current) => ({ ...current, [error.id]: event.target.value }))}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
                                event.preventDefault();
                              }
                            }}
                            placeholder="Type the corrected phrase from memory…"
                          />
                        </label>
                        <button
                          type="submit"
                          className="btn line"
                          disabled={!String(recallInputs[error.id] || '').trim()}
                        >
                          Check &amp; confirm
                        </button>
                        {recallOutcome ? (
                          <p role="status">
                            {recallOutcome.matched ? 'Exact match!' : `Compare with saved fix: ${recallOutcome.expected}`}
                          </p>
                        ) : null}
                      </form>
                    ) : null}
                  </div>
                  <div className="review-row-actions">
                    {!error.resolved ? (
                      <button
                        type="button"
                        className="btn line"
                        aria-expanded={recallOpen}
                        onClick={() => setOpenRecallId((current) => (current === error.id ? null : error.id))}
                      >
                        Rewrite from memory
                      </button>
                    ) : null}
                    {canTarget ? <button className="btn primary" type="button" onClick={() => fb.startTargetedPractice(source, error.id)}>Practise this <ArrowRight size={15} aria-hidden="true" /></button> : null}
                    <MoreMenu label={`More actions for ${error.code}`}>
                      <DropdownMenu.Item className="dropdown-item" onSelect={() => void reviewOnce(error)}><RotateCcw size={16} aria-hidden="true" />Review once</DropdownMenu.Item>
                      <DropdownMenu.Item className="dropdown-item" onSelect={() => toggleResolved(error)}><Check size={16} aria-hidden="true" />{error.resolved ? 'Reopen' : 'Mark corrected myself'}</DropdownMenu.Item>
                    </MoreMenu>
                  </div>
                </li>
              );
            })}
          </ul>
          {sortedErrors.length > PAGE_SIZE ? (
            <BankPagination total={sortedErrors.length} page={safeErrorsPage} pageSize={PAGE_SIZE} onChange={handleErrorsPageChange} label="Mistakes pages" />
          ) : null}
        </>
      ) : (
        <Empty message="No mistakes saved yet. After you import a score, the corrections show up here." />
      )}
    </section>
  );
}
