import { reviewLesson } from '../guides/routes';
import { ExamBackLink, ExamStudyLink } from './ExamNavigation';
import { withExamReturn } from '../../lib/examNavigation';
import { questionEndNumber, questionLabel, questionNumberLabel, questionSlotCount } from '../../domain/exam/questionSlots';
import { SelectField } from '../../components/SelectField';
import { InlineLoadingState, PageLoadingState, StateMessage } from '../../components/AsyncState';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { RotateCcw, Bookmark, Check, Headphones, Save, LocateFixed } from 'lucide-react';
import type { ExamAttempt, ExamQuestion, ExamSkill } from '../../domain/exam/types';
import type { StudyPlan } from '../../domain/plans';
import { disputedQuestionIds } from '../../domain/exam';
import { examEvidence } from '../../domain/readiness';
import { usePracticeNavigationGuard } from '../../lib/practiceNavigation';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { cloneCollections } from '../../lib/cloneCollections';
import { useExamCatalog, QUESTION_TYPE_NAMES } from './useExamCatalog';
import { ExamImage, ExamStimulus } from './ExamStimulus';
import { accountId } from '../../storage/remote';
import { accountSignal } from '../../storage/accountIdentity';
import { downloadFile } from '../../storage/downloadFile';
import { clearExamRecovery, readExamRecovery, writeExamRecovery } from '../../storage/examRecovery';
import '../../styles/exam.css';
import { useWorkspacePageState } from '../../lib/workspacePageState';
import { questionNumberPrefixLength, questionPresentation } from './questionPresentation';
import { PartVocabularyPanel } from './PartVocabularyPanel';
import { ExamSessionHistory } from './ExamSessionHistory';
import { recoveredExamSessions } from './sessionRecovery';
import { evidenceSentenceId } from './evidenceLocation';
import { QuestionEvidence } from './QuestionEvidence';
import { readingQuestionPrompt } from './ReadingPassage';
import { questionReviewContent } from './questionReview';
import { ExamAcceptedAnswer } from './ExamAcceptedAnswer';
import { restoredStimulusImages } from './stimulusDocument';

const READING_ERROR_REASONS: readonly string[] = [
  'Missed paraphrase',
  'Wrong detail',
  'Word limit or spelling',
  'Lost concentration',
  'Not Given confused with False',
  'Distractor or correction',
  'Other',
];

const LISTENING_ERROR_REASONS: readonly string[] = [
  'Connected speech / linking',
  'Accent / pronunciation',
  'Singular / plural',
  'Number / spelling',
  'Self-correction distractor',
  'Wrong detail',
  'Missed paraphrase',
  'Lost concentration',
  'Other',
];

/** Note fields stay folded away until a learner adds notes; saved notes keep them open. */
function ReviewNotes({ hasNotes, children }: { hasNotes: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(hasNotes);
  useEffect(() => { if (hasNotes) setOpen(true); }, [hasNotes]);
  return <details className="exam-review-notes" open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary>{hasNotes ? 'Your review notes' : 'Add review notes'}</summary>{children}</details>;
}

let sharedReviewParser: DOMParser | null = null;
const reviewHtmlTextCache = new Map<string, string>();
const MAX_REVIEW_HTML_CACHE = 256;
function parseReviewHtmlText(html: string): string {
  if (!html) return '';
  const cached = reviewHtmlTextCache.get(html);
  if (cached !== undefined) return cached;
  if (!sharedReviewParser) sharedReviewParser = new DOMParser();
  const text = (sharedReviewParser.parseFromString(html, 'text/html').body.textContent || '').replace(/\s+/g, ' ');
  if (reviewHtmlTextCache.size >= MAX_REVIEW_HTML_CACHE) {
    const oldest = reviewHtmlTextCache.keys().next().value;
    if (oldest !== undefined) reviewHtmlTextCache.delete(oldest);
  }
  reviewHtmlTextCache.set(html, text);
  return text;
}


const ReferenceChoices = memo(function ReferenceChoices({ question }: { question: ExamQuestion }) {
  if (!['matching', 'heading'].includes(question.type) || !question.options?.some(option => option.trim().length > 2)) return null;
  const source = question.stimulusHtml ? parseReviewHtmlText(question.stimulusHtml) : '';
  const present = question.options.every(option => source.includes(option.replace(/^(?:[A-Z]|[IVXLCDM]+)[.)]?\s+/, '').replace(/\s+/g, ' ').trim()));
  return present ? null : <ul className="exam-heading-list" aria-label="Answer choices">{question.options.map(option => <li key={option}>{option}</li>)}</ul>;
});

export function ExamReviewPage({ skill }: { skill: ExamSkill }) {
  const { attemptId } = useParams(); const navigate = useNavigate(); const fb = useCoreFieldbook(); const attempt = (fb.state.examAttempts || []).find((row: ExamAttempt) => row.id === attemptId && row.skill === skill) as ExamAttempt | undefined;
  const owner = accountId();
  const sessions = useMemo(() => recoveredExamSessions(owner, skill, fb.state.examAttempts || []), [owner, skill, fb.state.examAttempts]);
  const [params] = useSearchParams();
  const recoveryKey = `review:${attemptId}`;
  const identity = `${owner}:${attemptId}`;
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  const mounted = useRef(true);
  const pendingSave = useRef<{ snapshot: string; at: string } | null>(null);
  const generation = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current += 1; }; }, []);
  const location = useLocation();
  const [evidenceId, setEvidenceId] = useState('');
  const [sourceDismissed, setSourceDismissed] = useState(false);
  const compactSourceMedia = useMemo(() => window.matchMedia?.('(max-width: 1049px)') ?? null, []);
  const [sourceOpen, setSourceOpen] = useState(() => !compactSourceMedia?.matches);
  const [vocabOpen, setVocabOpen] = useState(false);
  const evidenceTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setEvidenceId(''); setSourceDismissed(false); setSourceOpen(!compactSourceMedia?.matches); setVocabOpen(false); }, [owner, attemptId, compactSourceMedia]);
  const [selectedSection, setSelectedSection] = useWorkspacePageState(`exam-review:${skill}:${attemptId}:section`, '');
  const [filter, setFilter] = useWorkspacePageState<'all' | 'wrong'>(`exam-review:${skill}:${attemptId}:filter`, 'wrong', (value): value is 'all' | 'wrong' => value === 'all' || value === 'wrong');

  const [annotations, setAnnotations] = useState<Record<string, { evidence: string; keywords: string; reason: string }>>({}); const [saving, setSaving] = useState(false); const [saveError, setSaveError] = useState('');
  const [savedThisVisit, setSavedThisVisit] = useState(false);
  const { confirm: confirmLeave, dialog: leaveDialog } = useConfirmationDialog(`${owner}:${attemptId}:leave`);
  const dirty = Boolean(attempt && attempt.status === 'completed' && Object.keys(annotations).length > 0);
  const scope = accountSignal();
  const [deviceFailed, setDeviceFailed] = useState(false);
  usePracticeNavigationGuard({
    active: dirty,
    message: 'You have unsaved review notes. Leave without saving?',
    onConfirmLeave: (proceed, path) => {
      const written = flushRecoveryWrite();
      if (written && path?.startsWith('/listening/intensive/')) {
        proceed();
        return;
      }
      const discard = path === '/sign-out' || !written;
      void confirmLeave({
        title: 'Leave without saving?',
        description: discard
          ? 'You may lose your latest notes. Cancel to save or download them. Signing out clears this device.'
          : 'Your unsaved review notes stay in this browser until sign-out. Account sync is unconfirmed.',
        confirmLabel: discard ? 'Leave without saving' : 'Leave review',
        destructive: discard,
      }).then(accepted => {
        if (accepted && !scope.aborted && mounted.current && accountId() === owner && currentIdentity.current === identity) proceed();
      });
    },
  });
  const pendingRecoveryWrite = useRef<{ owner: string | null; scope: AbortSignal; key: string; value: Record<string, { evidence: string; keywords: string; reason: string }> } | null>(null);
  const recoveryTimer = useRef<number | null>(null);
  const flushRecoveryWrite = useCallback(() => {
    if (recoveryTimer.current !== null) {
      window.clearTimeout(recoveryTimer.current);
      recoveryTimer.current = null;
    }
    const pending = pendingRecoveryWrite.current;
    if (!pending) return true;
    if (pending.scope.aborted || pending.owner !== accountId()) return false;
    const written = Boolean(writeExamRecovery(pending.owner, pending.key, pending.value));
    if (written) pendingRecoveryWrite.current = null;
    if (mounted.current) setDeviceFailed(!written);
    return written;
  }, []);
  useEffect(() => {
    const handleVisibility = () => { if (document.visibilityState === 'hidden') flushRecoveryWrite(); };
    window.addEventListener('beforeunload', flushRecoveryWrite);
    window.addEventListener('pagehide', flushRecoveryWrite);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushRecoveryWrite);
      window.removeEventListener('pagehide', flushRecoveryWrite);
      document.removeEventListener('visibilitychange', handleVisibility);
      flushRecoveryWrite();
    };
  }, [flushRecoveryWrite]);
  useEffect(() => {
    flushRecoveryWrite();
    pendingRecoveryWrite.current = null;
    setDeviceFailed(false);
    generation.current += 1;
    setAnnotations(readExamRecovery<Record<string, { evidence: string; keywords: string; reason: string }>>(owner, recoveryKey) || {});
    setSaving(false); setSaveError(''); setSavedThisVisit(false);
  }, [owner, attemptId, recoveryKey, flushRecoveryWrite]);
  const { catalog, loading, error, reload } = useExamCatalog(skill, undefined, attempt?.sectionIds || []);
  const questions = useMemo(() => {
    if (!attempt) return [];
    const rows = attempt.questionSnapshot
      ? attempt.questionSnapshot.map(question => {
        const stimulusHtml = restoredStimulusImages(question.stimulusHtml, catalog.questions.find(row => row.id === question.id)?.stimulusHtml);
        return stimulusHtml === (question.stimulusHtml || '') ? question : { ...question, stimulusHtml };
      })
      : catalog.questions.filter(question => attempt.questionTypes ? !!attempt.questionTypes[question.id] : attempt.sectionIds.includes(question.sectionId));
    return rows.sort((a, b) => a.number - b.number);
  }, [catalog.questions, attempt]);
  const disputed = useMemo(() => new Set(attempt ? disputedQuestionIds(attempt) : []), [attempt]);
  const anchor = useMemo(() => {
    try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; }
  }, [location.hash]);
  const restoredAnchor = useRef('');
  useEffect(() => {
    const anchorKey = `${identity}:${anchor}`;
    if (!anchor) { restoredAnchor.current = ''; return; }
    if (restoredAnchor.current === anchorKey || !attempt) return;
    const target = questions.find(question => `exam-review-${question.id}` === anchor);
    if (!target) return;
    restoredAnchor.current = anchorKey;
    setSelectedSection(target.sectionId);
    if (disputed.has(target.id) || attempt.results?.[target.id] !== false) setFilter('all');
  }, [identity, anchor, questions, attempt, disputed, setFilter, setSelectedSection]);
  useEffect(() => {
    if (!anchor.startsWith('exam-review-') || loading) return;
    const target = document.getElementById(anchor);
    target?.scrollIntoView?.({ block: 'center' }); target?.focus({ preventScroll: true });
  }, [anchor, loading, catalog, selectedSection, filter, questions]);
  const questionRows = useMemo(
    () =>
      !attempt
        ? []
        : questions.length
          ? questions
          : Object.keys(attempt.results || {}).map(id => ({ id, number: 0, type: attempt.questionTypes?.[id] || 'gap', prompt: 'Historical question content unavailable.', answer: '', sectionId: attempt.sectionIds[0], paperId: attempt.sourceId, skill, provenance: { sourceUrl: '', sourceVersion: '', fetchedAt: '', contentHash: '', authorization: '' } } as ExamQuestion)),
    [attempt, questions, skill],
  );
  const score = attempt?.score ?? Object.values(attempt?.results || {}).filter(Boolean).length;
  const total = attempt?.total ?? questionRows.length;
  const wrong = useMemo(
    () => (attempt ? questionRows.filter(question => !disputed.has(question.id) && attempt.results?.[question.id] === false) : []),
    [attempt, questionRows, disputed],
  );
  const incompleteMarks = Boolean(attempt && questionRows.some(question => attempt.results?.[question.id] === undefined));
  const sectionId = attempt ? (attempt.sectionIds.includes(selectedSection) ? selectedSection : attempt.sectionIds[0]) : '';
  const partRows = useMemo(() => questionRows.filter(question => question.sectionId === sectionId), [questionRows, sectionId]);
  const partWrong = useMemo(() => wrong.filter(question => question.sectionId === sectionId), [wrong, sectionId]);
  const visibleRows = useMemo(() => (filter === 'wrong' && partWrong.length ? partWrong : partRows), [filter, partWrong, partRows]);
  const hasPooled = useMemo(() => questionRows.some(question => questionSlotCount(question) > 1), [questionRows]);
  const presentation = useMemo(() => questionPresentation(visibleRows), [visibleRows]);
  const references = useMemo(
    () => visibleRows.filter((question, index) => question.stimulusHtml && presentation[index].hasMaterial && presentation[index].groupStart),
    [visibleRows, presentation],
  );
  if (!attempt) return <section className="view active">
<ExamBackLink fallback={`/${skill}`} fallbackLabel="Back to bank" />
<StateMessage title="This attempt isn't in your account" message="It may have been discarded or saved under another account."><Link className="btn line" to={`/${skill}/review`}>Back to {skill} review</Link></StateMessage>
</section>;
  if (attempt.status !== 'completed') return <section className="view active">
<ExamBackLink fallback={`/${skill}`} fallbackLabel="Back to bank" />
<StateMessage message={attempt.status === 'discarded' ? 'This session was discarded without a score.' : 'Submit this attempt to view its results.'} />
</section>;
  if (loading && !attempt.questionSnapshot) return <section className="view active">
<PageLoadingState variant="workbench" message="Loading answer explanations…" onRetry={reload} />
</section>;
  if (error && !attempt.questionSnapshot) return <section className="view active">
<StateMessage kind="error" message={error} onRetry={reload} />
</section>;
  const sourceQuestion = skill === 'reading' && !sourceDismissed
    ? visibleRows.find(question => question.id === evidenceId) || visibleRows[0] : undefined;
  const hasSavedNotes = savedThisVisit || [attempt.evidence, attempt.keywords, attempt.errorReasons].some(fields => Object.values(fields || {}).some(value => value.trim()));
  const showSaved = !dirty && !saving && hasSavedNotes;
  const track = fb.state.settings?.examTrack || 'academic';
  const bandInfo = examEvidence(fb.state.examAttempts || [], skill, track).find(row => row.id === attempt.id);
  const baseReasons = attempt.skill === 'listening' ? LISTENING_ERROR_REASONS : READING_ERROR_REASONS;
  const reviewPlanId = params.get('planId') || attempt.planId;
  const reviewPlan = ((fb.state.plans || []) as StudyPlan[]).find(plan => {
    const targetAttemptId = plan.target?.type === 'exam-review' ? plan.target.attemptId : undefined;
    return plan.kind === `${skill}-review`
      && (plan.status === 'in_progress' || plan.status === 'completed')
      && plan.id === reviewPlanId
      && (targetAttemptId || plan.attemptId) === attempt.id;
  });
  const completionDescription = reviewPlan?.status === 'completed' ? 'Review task complete.' : reviewPlan ? skill === 'reading' ? 'Save passage evidence and an error reason for each wrong answer.' : 'Save an error reason for each wrong answer.' : '';
  const notes = (questionId: string) => annotations[questionId] || { evidence: attempt.evidence?.[questionId] || '', keywords: attempt.keywords?.[questionId] || '', reason: attempt.errorReasons?.[questionId] || '' };
  const setNote = (questionId: string, change: Partial<{ evidence: string; keywords: string; reason: string }>) => {
    if (scope.aborted || accountId() !== owner) return;
    const next = { ...annotations, [questionId]: { ...notes(questionId), ...change } };
    pendingRecoveryWrite.current = { owner, scope, key: recoveryKey, value: next };
    if (recoveryTimer.current !== null) window.clearTimeout(recoveryTimer.current);
    recoveryTimer.current = window.setTimeout(() => {
      recoveryTimer.current = null;
      flushRecoveryWrite();
    }, 250);
    setAnnotations(next);
  };
  const saveNotes = async () => {
    if (scope.aborted || accountId() !== owner || saving || !dirty) return;
    flushRecoveryWrite();
    const requestGeneration = generation.current;
    const snapshot = JSON.stringify(annotations);
    setSaving(true); setSaveError('');
    const draft = cloneCollections(fb.stateRef.current, ['examAttempts', 'plans']);
    const row = draft.examAttempts.find((current: ExamAttempt) => current.id === attempt.id);
    // Retrying the same edits must replay the same commit, not look like new work.
    if (pendingSave.current?.snapshot !== snapshot) pendingSave.current = { snapshot, at: new Date().toISOString() };
    if (row) {
      row.updatedAt = pendingSave.current.at;
      const plan = ((draft.plans || []) as StudyPlan[]).find(item => item.id === params.get('planId') && item.status === 'in_progress' && item.target?.type === 'exam-review' && item.target.attemptId === row.id && item.target.skill === skill);
      Object.entries(annotations).forEach(([id, annotation]) => { row.evidence[id] = annotation.evidence; row.keywords[id] = annotation.keywords; row.errorReasons[id] = annotation.reason; });
      if (plan && wrong.length && wrong.every(({ id }) => row.errorReasons[id]?.trim() && (skill !== 'reading' || row.evidence[id]?.trim()))) {
        const bindings = row.reviewBindings || [];
        const since = Math.max(Date.parse(plan.startedAt || '') || 0, Date.parse(plan.restoredAt || '') || 0);
        if (!bindings.some(item => item.planId === plan.id && Date.parse(item.reviewedAt) >= since)) {
          row.reviewBindings = [...bindings, { planId: plan.id, reviewedAt: row.updatedAt, questionIds: wrong.map(q => q.id) }];
        }
      }
    }
    let saved: boolean;
    let feedback = '';
    const beforeAttempt = structuredClone(((fb.stateRef.current.examAttempts || []) as ExamAttempt[]).find(current => current.id === attempt.id));
    try { saved = await fb.persistNow(draft, { collections: ['examAttempts', 'plans'], onError: (message: string) => { feedback = message; } }); } catch { saved = false; }
    if (scope.aborted) return;
    if (!saved && beforeAttempt && accountId() === owner) {
      // Unsaved notes stay in the editor for retry; they must not look saved in the loaded attempt.
      const live = fb.stateRef.current;
      const restored = { ...live, examAttempts: ((live.examAttempts || []) as ExamAttempt[]).map(current => current.id === beforeAttempt.id ? beforeAttempt : current) };
      fb.stateRef.current = restored; fb.setState(restored);
    }
    if (!mounted.current || accountId() !== owner || currentIdentity.current !== identity || generation.current !== requestGeneration) return;
    setSaving(false);
    if (!saved) setSaveError(`${feedback || 'Could not save review notes.'} Your edits remain here; retry saving.`);
    else {
      pendingSave.current = null;
      pendingRecoveryWrite.current = null;
      setDeviceFailed(false);
      if (JSON.stringify(readExamRecovery(owner, recoveryKey)) === snapshot) clearExamRecovery(owner, recoveryKey);
      setAnnotations({});
      setSavedThisVisit(true);
    }
  };
  const catalogStatus = attempt.questionSnapshot ? { loading, error, onRetry: reload } : undefined;
  // Start in the first part that actually has mistakes, not always Part 1.
  const retryStart = attempt.sectionIds.find(id => wrong.some(question => question.sectionId === id)) || attempt.sectionIds[0];
  const retry = () => navigate(withExamReturn(`/${skill}/${retryStart}?retry=${encodeURIComponent(attempt.id)}`, params.get('returnTo')));
  return <section className="view active exam-review">
<div className="exam-review-head">
<div className="exam-back-links">
<ExamBackLink fallback={`/${skill}`} fallbackLabel="Bank" />
<Link className="btn text" to={`/${skill}/review`}>Review queue</Link>
</div>
<div className="exam-review-title">
<span className="exam-eyebrow">{attempt.mode === 'mock' ? 'Full mock' : skill === 'reading' ? 'Passage practice' : 'Part practice'} · {new Date(attempt.completedAt || attempt.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
<h2>Practice results</h2>{attempt.mode === 'practice' && attempt.answerRevealed && <p className="exam-source-foot">Supported practice · answers were checked before submission.</p>}</div>
<div className="exam-score">
<strong aria-label="Attempt score">{score} <small>/ {total}</small>
</strong>
<span>{disputed.size ? (attempt.pendingQuestionIds?.length ? 'Confirmed marks only' : 'Original marks retained') : incompleteMarks ? 'Incomplete record' : Math.round(score / (total || 1) * 100) + '% correct'}</span>
{bandInfo?.band != null && !disputed.size && !incompleteMarks
  ? <span className="pill blue">Band {bandInfo.band.toFixed(1)} (app estimate)</span>
  : <span>Practice only · {attempt.pendingQuestionIds?.length ? 'Answer key under review. The total includes every question.' : bandInfo?.reason || 'Check the original marks.'}</span>}
</div>
</div>
{disputed.size > 0 && <p className="exam-notice" role="status">Source review pending for {disputed.size} {disputed.size === 1 ? 'question' : 'questions'}. All slots are included. This attempt cannot count towards a band estimate. Choose All answers to see the affected items.</p>}
<div className={`exam-review-actions${dirty ? ' is-sticky' : ''}`}>
<div className="exam-review-summary"><p>{wrong.length ? `${wrong.length} ${hasPooled ? 'answer group' : 'question'}${wrong.length === 1 ? '' : 's'} to review` : disputed.size || incompleteMarks ? 'See all answers for the recorded responses' : 'All answers correct'}</p>{completionDescription && <p>{completionDescription}</p>}</div>
<div className="exam-review-save">
  {deviceFailed && <span role="alert">No device copy. Save or download your notes before leaving.</span>}
  {dirty && <button type="button" className="btn line" onClick={() => {
    if (!scope.aborted && accountId() === owner) downloadFile('review-notes.json', JSON.stringify({ attemptId, annotations }, null, 2), 'application/json');
  }}>Download review notes</button>}
  <button type="button" className={dirty ? 'btn primary' : 'btn line'} data-saved={showSaved || undefined} disabled={saving || !dirty} onClick={() => void saveNotes()}>
    {showSaved ? <Check size={15} aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
    {saving ? 'Saving…' : showSaved ? 'Review notes saved' : 'Save review notes'}
  </button>
  <span className="sr-only" role="status">{saving ? '' : dirty ? 'Unsaved review notes' : savedThisVisit ? 'Review notes saved' : ''}</span>
</div>
</div>{saveError && <p role="alert" className="exam-notice">{saveError}</p>}<div className="exam-review-tools">{wrong.length > 0 && <details className="exam-review-retry"><summary>Optional practice</summary><p>Answer only the missed questions with fresh evidence. This is a new practice attempt; your original score stays unchanged.</p><button type="button" className="btn line" disabled={dirty || saving} onClick={retry}><RotateCcw size={15} aria-hidden="true" />Retry wrong answers</button>{dirty && <p>Save your notes before starting.</p>}</details>}{attempt.sectionIds.length > 1 && <nav className="exam-part-tabs" aria-label="Result Parts">{attempt.sectionIds.map((id, i) => { const section = catalog.sections.find(row => row.id === id); return <button type="button" key={id} aria-pressed={sectionId === id} className={sectionId === id ? 'active' : ''} onClick={() => setSelectedSection(id)}>{skill === 'reading' ? 'Passage' : 'Part'} {section?.part || i + 1}</button>; })}</nav>}{catalog.sections.some(row => row.id === sectionId) && <details className="exam-review-vocabulary" open={vocabOpen} onToggle={event => setVocabOpen(event.currentTarget.open)}><summary>Vocabulary from this part</summary>{vocabOpen ? <PartVocabularyPanel key={`${owner}:${attempt.id}:${sectionId}`} catalog={catalog} attempt={attempt} sectionId={sectionId} /> : null}</details>}<ExamSessionHistory sessions={sessions.filter(row => row.mode === attempt.mode && row.sourceId === attempt.sourceId)} currentId={attempt.id} /></div>
<div className="exam-review-filter">
<div className="exam-part-tabs" role="group" aria-label="Answers to review">
<button type="button" aria-pressed={filter === 'wrong' && partWrong.length > 0} className={filter === 'wrong' && partWrong.length > 0 ? 'active' : ''} disabled={!partWrong.length} onClick={() => setFilter('wrong')}>{hasPooled ? 'Wrong answer groups' : 'Wrong answers'} ({partWrong.length})</button>
<button type="button" aria-pressed={filter === 'all' || !partWrong.length} className={filter === 'all' || !partWrong.length ? 'active' : ''} onClick={() => setFilter('all')}>{hasPooled ? 'All answer groups' : 'All answers'} ({partRows.length})</button>
</div>
</div>
{catalogStatus?.error ? <StateMessage kind="error" className="exam-review-source-status" message={`Source images and passage evidence could not load. ${catalogStatus.error}`} onRetry={catalogStatus.onRetry} retryLabel="Retry loading source" /> : catalogStatus?.loading ? <p className="exam-review-source-status"><InlineLoadingState message="Loading source images and evidence…" onRetry={catalogStatus.onRetry} retryLabel="Retry loading source" /></p> : null}
<div className={'exam-review-workspace' + (skill === 'reading' ? ' has-source' : references.length ? ' has-reference' : '')}>
    {skill === 'reading' && <aside className="exam-review-source" aria-label="Passage workspace">
      <details open={sourceOpen} onToggle={event => setSourceOpen(event.currentTarget.open)}><summary>Passage &amp; evidence</summary>
      {sourceQuestion ? <QuestionEvidence key={sourceQuestion.id} question={sourceQuestion} response={attempt.responses[sourceQuestion.id] || ''} passages={catalog.passages} section={catalog.sections.find(row => row.id === sourceQuestion.sectionId)} loading={loading} error={error} onRetry={reload} besideAnswers focusEvidence={Boolean(evidenceId)} onClose={() => { setSourceDismissed(true); setEvidenceId(''); evidenceTrigger.current?.focus(); }} /> : <p>Select “Locate evidence” on an answer to read its passage.</p>}
      {references.length > 0 && <details className="exam-review-question-context"><summary>Question context</summary>{references.map(question => <div key={question.id}><ExamStimulus html={question.stimulusHtml!} assets={catalog.assets} status={catalogStatus} /><ReferenceChoices question={question} /></div>)}</details>}
      </details>
    </aside>}
    {skill !== 'reading' && references.length > 0 && <aside className="exam-review-reference" aria-label="Question reference">
<header>
<span className="exam-eyebrow">Question reference</span>
<h3>Questions in context</h3>
</header>{references.map(question => <details key={question.id} open>
<summary>{question.groupId ? 'Question group' : questionLabel(question)} · {QUESTION_TYPE_NAMES[question.type]}</summary>
<ExamStimulus html={question.stimulusHtml!} assets={catalog.assets} status={catalogStatus} />
<ReferenceChoices question={question} />
</details>)}</aside>}
    <div className="exam-review-list">{visibleRows.map(question => { const prompt = readingQuestionPrompt(question, questionRows, catalog.passages.filter(p => p.sectionId === question.sectionId).flatMap(p => p.paragraphs)); const review = questionReviewContent(question); const response = attempt.responses[question.id] || ''; const pending = disputed.has(question.id); const correct = attempt.results?.[question.id]; const annotation = notes(question.id); const sentenceId = skill === 'listening' ? evidenceSentenceId(question, catalog.sections.find(section => section.id === question.sectionId)) : undefined; return <article id={`exam-review-${question.id}`} tabIndex={-1} className={`exam-review-card ${pending || correct === undefined ? '' : correct ? 'is-correct' : 'is-wrong'}`} key={question.id}>
<header>
<span className={`exam-number${questionSlotCount(question) > 1 ? " is-range" : ""}`}>{question.number ? questionNumberLabel(question) : '—'}</span>
<span className="exam-eyebrow">{QUESTION_TYPE_NAMES[question.type]}</span>
<strong>{pending ? 'Source review pending' : correct === undefined ? 'Mark unavailable' : correct ? 'Correct' : 'Review this answer'}{!pending && correct !== undefined && question.points && question.points > 1 ? ` · ${attempt.earnedPoints?.[question.id] || 0}/${question.points} points` : ''}</strong>
</header>
<h3>{prompt.slice(questionNumberPrefixLength(prompt, question.number, questionEndNumber(question))).replace(/in the text above/i, "in the question reference")}</h3>
<ExamImage asset={catalog.assets.find(asset => asset.id === question.assetId && asset.kind === 'image')} label={`${questionLabel(question)} diagram`} status={catalogStatus} expected={Boolean(question.assetId)} />
<dl>
<div>
<dt>Your response</dt>
<dd>{Array.isArray(response) ? response.join(' · ') || 'No answer' : response.trim() || 'No answer'}</dd>
</div>
{pending && question.answer ? <div><dt>Source check</dt><dd>The key, instructions or numbering need review. {correct === undefined ? 'No verdict recorded.' : correct ? 'Originally marked correct.' : 'Originally marked incorrect.'}</dd></div> : <ExamAcceptedAnswer question={question} />}
</dl>
{!pending && <section className="exam-review-explanation" aria-label={'Answer explanation for ' + questionLabel(question).toLowerCase()}>
<h4>{review.title}</h4><p className="exam-explanation">{review.explanation}</p>{review.evidence && <blockquote>
<Bookmark size={14} aria-hidden="true" />
<span>{review.evidence}</span>
</blockquote>}</section>}
<button type="button" className="btn line" aria-expanded={skill === 'reading' ? sourceOpen && sourceQuestion?.id === question.id : evidenceId === question.id} aria-controls={`exam-evidence-${question.id}`} onClick={event => { evidenceTrigger.current = event.currentTarget; setSourceDismissed(false); setSourceOpen(true); setEvidenceId(id => skill === 'reading' ? question.id : id === question.id ? '' : question.id); }}>
<LocateFixed size={15} aria-hidden="true" />{question.evidence?.text || question.evidence?.paragraphId || sentenceId ? 'Locate evidence' : 'Read original text'}</button>{skill !== 'reading' && evidenceId === question.id && <QuestionEvidence question={question} response={response} passages={catalog.passages} section={catalog.sections.find(row => row.id === question.sectionId)} loading={loading} error={error} onRetry={reload} onClose={() => { setEvidenceId(''); evidenceTrigger.current?.focus(); }} />}<ReviewNotes hasNotes={Boolean(annotation.evidence.trim() || annotation.keywords.trim() || annotation.reason)}>
<div className="exam-annotations">
<label>Evidence for {questionLabel(question).toLowerCase()}<textarea disabled={saving} value={annotation.evidence} onChange={event => setNote(question.id, { evidence: event.target.value })} placeholder="Quote the passage or transcript that supports your answer…" />
</label>
<label>Keywords & synonyms for {questionLabel(question).toLowerCase()}<input disabled={saving} value={annotation.keywords} onChange={event => setNote(question.id, { keywords: event.target.value })} placeholder="question wording → source wording" />
</label>
</div>{!pending && correct === false && <div className="exam-error-tag">
<label>Error reason for {questionLabel(question).toLowerCase()}<SelectField disabled={saving} value={annotation.reason} onChange={event => setNote(question.id, { reason: event.target.value })}>
<option value="">Choose a reason</option>{(annotation.reason && !baseReasons.includes(annotation.reason) ? [...baseReasons, annotation.reason] : baseReasons).map(reason => <option key={reason} value={reason}>{reason}</option>)}</SelectField>
</label>
</div>}</ReviewNotes>{!pending && correct === false && !dirty && !saving && <ExamStudyLink className="btn text" to={reviewLesson(skill, question.type, annotation.reason)} returnHash={`#exam-review-${question.id}`}>Practise a related skill</ExamStudyLink>}{skill === 'listening' && <ExamStudyLink className="btn line" to={`/listening/intensive/${question.sectionId}${sentenceId ? `?sentence=${encodeURIComponent(sentenceId)}` : ''}`} returnHash={`#exam-review-${question.id}`}>
<Headphones size={15} aria-hidden="true" />{sentenceId ? 'Practise this sentence' : 'Practise this listening part'}</ExamStudyLink>}</article>; })}</div>
</div>
{leaveDialog}
</section>;
}
