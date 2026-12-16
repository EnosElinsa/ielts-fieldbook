import { InlineLoadingState, StateMessage } from '../../components/AsyncState';
import { BANK_PAGE_SIZE, BankPagination } from '../../components/BankPagination';
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Headphones, RotateCcw } from 'lucide-react';
import type { ExamAttempt, ExamSkill, IntensiveSession } from '../../domain/exam/types';
import { dueIntensive } from '../../domain/exam/store';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useExamCatalog } from './useExamCatalog';
import { ExamStudyLink } from './ExamNavigation';
import '../../styles/exam.css';

const DUE_PAGE_SIZE = BANK_PAGE_SIZE;
const ATTEMPTS_PAGE_SIZE = BANK_PAGE_SIZE;

function parsePageParam(value: string | null): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

export function ExamReviewQueuePage({ skill }: { skill: ExamSkill }) {
  const fb = useCoreFieldbook();
  const { catalog, loading, error, reload } = useExamCatalog(skill);
  const [params, setParams] = useSearchParams();
  const filter: 'wrong' | 'all' = params.get('filter') === 'all' ? 'all' : 'wrong';
  const duePage = parsePageParam(params.get('duePage'));
  const attemptPage = parsePageParam(params.get('page'));
  const prevSkillRef = useRef(skill);
  useEffect(() => {
    if (prevSkillRef.current === skill) return;
    prevSkillRef.current = skill;
    setParams(current => {
      if (!current.has('duePage') && !current.has('page')) return current;
      const next = new URLSearchParams(current);
      next.delete('duePage');
      next.delete('page');
      return next;
    }, { replace: true });
  }, [skill, setParams]);
  const setFilter = (nextFilter: 'wrong' | 'all') => {
    if (nextFilter === filter) return;
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextFilter === 'wrong') next.delete('filter');
      else next.set('filter', nextFilter);
      next.delete('page');
      return next;
    }, { replace: true });
  };
  const setDuePage = (nextPage: number) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextPage <= 1) next.delete('duePage');
      else next.set('duePage', String(nextPage));
      return next;
    }, { replace: true });
  };
  const setAttemptPage = (nextPage: number) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextPage <= 1) next.delete('page');
      else next.set('page', String(nextPage));
      return next;
    }, { replace: true });
  };
  const completed = ((fb.state.examAttempts || []) as ExamAttempt[])
    .filter(attempt => attempt.skill === skill && attempt.status === 'completed')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const withMistakes = completed.filter(attempt => Object.values(attempt.results || {}).some(correct => !correct));
  const attempts = filter === 'all' ? completed : withMistakes;
  const attemptPages = Math.max(1, Math.ceil(attempts.length / ATTEMPTS_PAGE_SIZE));
  const safeAttemptPage = Math.min(attemptPage, attemptPages);
  const pagedAttempts = attempts.slice((safeAttemptPage - 1) * ATTEMPTS_PAGE_SIZE, safeAttemptPage * ATTEMPTS_PAGE_SIZE);
  const due = skill === 'listening' ? dueIntensive((fb.state.intensiveSessions || []) as IntensiveSession[]) : [];
  const duePages = Math.max(1, Math.ceil(due.length / DUE_PAGE_SIZE));
  const safeDuePage = Math.min(duePage, duePages);
  const pagedDue = due.slice((safeDuePage - 1) * DUE_PAGE_SIZE, safeDuePage * DUE_PAGE_SIZE);
  const dueSectionIds = [...new Set(pagedDue.map(session => session.sectionId))];
  const { catalog: dueCatalog, loading: dueLoading, error: dueError, reload: reloadDue } = useExamCatalog(skill, undefined, dueSectionIds);
  const retrySources = () => { reload(); reloadDue(); };

  return <section className="view active exam-review-queue">
    <Link className="btn text back-link exam-queue-back" to={`/${skill}`}><ArrowLeft size={14} aria-hidden="true" />Back to bank</Link>
    <div className="exam-intro">
      <span className="exam-eyebrow">{skill} · review</span>
      <h2>Review your answers</h2>
      <p>{skill === 'listening' ? 'Revisit scheduled sentences or check your practice answers.' : 'Check incorrect answers, record why you missed them, and try again.'}</p>
    </div>
    {(loading || (due.length > 0 && dueLoading)) && <InlineLoadingState message="Loading source details… Your saved reviews remain available." onRetry={retrySources} retryLabel="Retry source details" />}
    {(error || dueError) && <StateMessage kind="error" message="Source details could not load. Your saved reviews remain available." onRetry={retrySources} retryLabel="Retry source details" />}

    {skill === 'listening' && <section className="exam-paper exam-due-review" aria-label="Sentence reviews">
      <span className="exam-eyebrow">Sentence reviews</span>
      <h3>{due.length ? `${due.length} sentence${due.length === 1 ? '' : 's'} due` : 'No sentences due'}</h3>
      {due.length ? <><div className="exam-section-grid">{pagedDue.map(session => {
        const section = dueCatalog.sections.find(row => row.id === session.sectionId) || catalog.sections.find(row => row.id === session.sectionId);
        const paper = catalog.papers.find(row => row.id === section?.paperId) || dueCatalog.papers.find(row => row.id === section?.paperId);
        const sentenceIndex = section?.sentences?.findIndex(row => row.id === session.sentenceId) ?? -1;
        return <ExamStudyLink className="exam-queue-due" key={session.id} to={`/listening/intensive/${session.sectionId}?sentence=${encodeURIComponent(session.sentenceId)}&review=sentence`}>
          <Headphones size={18} aria-hidden="true" />
          <span>
            <small className="exam-due-source">{paper ? `Cambridge ${paper.book} / Test ${paper.test}` : 'Listening review'}</small>
            <strong>{section?.title || 'Listening part'} · {sentenceIndex >= 0 ? `Sentence ${sentenceIndex + 1}` : 'Saved sentence'}</strong>
            <small>{session.errorReasons.join(' · ') || 'Listen and rate your understanding'}</small>
          </span>
          <ArrowRight size={16} aria-hidden="true" />
        </ExamStudyLink>;
      })}</div>
      {due.length > DUE_PAGE_SIZE ? <BankPagination total={due.length} page={safeDuePage} pageSize={DUE_PAGE_SIZE} onChange={setDuePage} label="Sentence review pages" /> : null}
      </> : <p className="exam-queue-description">Sentences you include in listening review will appear here when due. You can also review a completed sentence at any time from its practice page.</p>}
      <details className="intensive-review-rule">
        <summary>How sentence reviews are scheduled</summary>
        <p>Wrong and partially correct intensive dictations enter review by default. Correct dictations are excluded unless you add them. You can add or remove any sentence from its practice page, and choose whether to continue after each review.</p>
        <p>The first interval uses both dictation accuracy and understanding: wrong or rating 1–2 → 1 day; partial or rating 3 → 2 days; rating 4 → 4 days; rating 5 → 7 days. After that, your latest listening rating sets the interval. An ordinary part-practice mistake does not create a sentence review until you complete its intensive practice.</p>
      </details>
    </section>}

    <section className="exam-attempt-reviews" aria-label="Practice attempts">
      <h3>Practice attempts</h3>
      <p className="exam-queue-description">Review a completed practice or mock, including its answers and mistake notes.</p>
      <div className="exam-workspace-tools">
        <div className="exam-part-tabs" role="group" aria-label="Practice attempt filter">
          <button type="button" className={filter === 'wrong' ? 'active' : ''} aria-pressed={filter === 'wrong'} onClick={() => setFilter('wrong')}>With mistakes ({withMistakes.length})</button>
          <button type="button" className={filter === 'all' ? 'active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All attempts ({completed.length})</button>
        </div>
      </div>
      {attempts.length ? <><div className="exam-review-list">{pagedAttempts.map(attempt => {
        const results = Object.values(attempt.results || {});
        const wrong = results.filter(correct => !correct).length;
        const hasScore = typeof attempt.score === 'number' && typeof attempt.total === 'number' && attempt.total > 0;
        const allCorrect = hasScore ? attempt.score === attempt.total : results.length > 0 && wrong === 0;
        const section = catalog.sections.find(row => row.id === attempt.sectionIds[0]);
        const paper = catalog.papers.find(row => row.id === (attempt.mode === 'mock' ? attempt.sourceId : section?.paperId));
        const reasons = [...new Set(Object.values(attempt.errorReasons || {}).filter(Boolean))];
        const attemptDate = new Date(attempt.completedAt || attempt.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        const attemptTitle = attempt.mode === 'mock' ? paper?.title || 'Full mock' : section?.title || `Saved ${skill === 'reading' ? 'passage' : 'part'} practice`;
        const reviewAriaLabel = `Review attempt: ${attemptTitle}${paper && attempt.mode !== 'mock' ? ` · Cambridge ${paper.book} / Test ${paper.test}` : ''} · ${attemptDate}`;
        return <article className="exam-review-card exam-queue-card" key={attempt.id}>
          <div>
            <span className="exam-eyebrow">{paper ? `Cambridge ${paper.book} / Test ${paper.test}` : 'Saved practice'} · {attemptDate}</span>
            <h4>{attemptTitle}</h4>
            <div className="exam-queue-meta">
              <span className="pill">{attempt.mode === 'mock' ? 'Full mock' : 'Practice'}</span>
              {hasScore && <span>{attempt.score} / {attempt.total} marks</span>}
              <span className={`pill${wrong ? ' red' : allCorrect ? ' green' : ''}`}>{wrong ? `${wrong} to revisit` : allCorrect ? 'All correct' : results.length || hasScore ? 'Review answers' : 'Results unavailable'}</span>
            </div>
            {reasons.length > 0 && <div className="exam-reason-pills">{reasons.map(reason => <span className="pill" key={reason}>{reason}</span>)}</div>}
          </div>
          <Link className="btn primary" aria-label={reviewAriaLabel} to={`/${skill}/review/${attempt.id}`}><RotateCcw size={15} aria-hidden="true" />Review attempt</Link>
        </article>;
      })}</div>
      {attempts.length > ATTEMPTS_PAGE_SIZE ? <BankPagination total={attempts.length} page={safeAttemptPage} pageSize={ATTEMPTS_PAGE_SIZE} onChange={setAttemptPage} label="Practice attempt pages" /> : null}
      </> : <StateMessage
        title={!completed.length ? 'No practice attempts yet.' : 'No practice mistakes to review.'}
        message={completed.length ? 'Your completed attempts are available in All attempts.' : `Complete a ${skill === 'reading' ? 'passage' : 'part'} practice or mock to build your review record.`}
      >
        {completed.length ? <button type="button" className="btn line" onClick={() => setFilter('all')}>View all attempts</button> : <Link className="btn line" to={`/${skill}`}>Open {skill} bank</Link>}
      </StateMessage>}
    </section>
  </section>;
}
