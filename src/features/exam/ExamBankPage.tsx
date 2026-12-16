import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageLoadingState, StateMessage } from '../../components/AsyncState';
import { Link, useSearchParams } from 'react-router-dom';
import { Star, ArrowRight, RotateCcw } from 'lucide-react';
import * as FieldbookModule from '../../context/FieldbookContext';
import { ExamBankFilters } from './ExamBankFilters';
import type { ExamAttempt, ExamSkill, QuestionType } from '../../domain/exam/types';
import { genericSectionTitle, QUESTION_TYPE_NAMES, useExamCatalog } from './useExamCatalog';
import '../../styles/exam.css';
import '../../styles/progress.css';
import { ExamSessionHistory } from './ExamSessionHistory';
import { recoveredExamSessions } from './sessionRecovery';
import * as remoteModule from '../../storage/remote';
import { accountId } from '../../storage/remote';
import { examSessionUrl, unfinishedExamSession } from '../../domain/exam/sessions';
import { dateKey } from '../../domain/utils';
import { formatDateKey, plural } from '../../lib/format';

const PAPERS_PER_PAGE = 8;
// Imported paper titles usually read "Cambridge IELTS 8 · Test 1"; the eyebrow would repeat them.
const paperNamesItself = (paper: { title: string; book: number; test: number }) => new RegExp(`\\b${paper.book}\\b.*\\btest\\s*${paper.test}\\b`, 'i').test(paper.title);
const latestCompleted = (history: ExamAttempt[]) => history.filter(attempt => attempt.status === 'completed').sort((a, b) => String(b.completedAt || b.updatedAt || '').localeCompare(String(a.completedAt || a.updatedAt || '')))[0];
const savedOn = (value?: string) => value && !Number.isNaN(Date.parse(value)) ? ` · Saved ${formatDateKey(dateKey(value))}` : '';

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

function cloneProfileScope<T extends Record<string, any>>(state: T): T {
  let remoteClone: typeof remoteModule.cloneCollections | undefined;
  try {
    remoteClone = 'cloneCollections' in remoteModule ? remoteModule.cloneCollections : undefined;
  } catch {
    remoteClone = undefined;
  }
  if (remoteClone) return remoteClone(state, ['settings']);
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
  if (Object.prototype.hasOwnProperty.call(state, 'settings')) {
    Object.defineProperty(next, 'settings', {
      value: structuredClone(state.settings),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return next;
}

export function ExamBankPage({ skill }: { skill: ExamSkill }) {
  const fb = useCoreFieldbook();
  const [params, setParams] = useSearchParams();
  const [saveError, setSaveError] = useState('');
  const [failedFavorite, setFailedFavorite] = useState<{ id: string; wanted: boolean } | null>(null);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const favoriteLock = useRef(false);
  const mounted = useRef(true);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (skill !== 'listening' || params.get('mode') !== 'intensive') return;
    setParams(current => { const next = new URLSearchParams(current); next.delete('mode'); return next; }, { replace: true });
  }, [skill, params, setParams]);
  const sectionLabel = skill === 'reading' ? 'Passage' : 'Part';
  const book = params.get('book') || 'all';
  const test = params.get('test') || 'all';
  const part = params.get('part') || 'all';
  const type = params.get('type') || 'all';
  const status = params.get('status') || 'all';
  const urlSearch = params.get('q') || '';
  const [searchInput, setSearchInput] = useState(urlSearch);
  const pendingSearch = useRef<string | null>(null);
  const searchTimer = useRef<number | null>(null);
  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;
  const flushSearch = useCallback(() => {
    if (searchTimer.current !== null) {
      window.clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }
    const nextValue = pendingSearch.current;
    if (nextValue === null) return;
    pendingSearch.current = null;
    setParamsRef.current(current => {
      const next = new URLSearchParams(current);
      if (nextValue) next.set('q', nextValue);
      else next.delete('q');
      next.delete('page');
      return next;
    }, { replace: true });
  }, []);
  useEffect(() => {
    if (pendingSearch.current === null) setSearchInput(urlSearch);
  }, [urlSearch]);
  useEffect(() => () => {
    if (searchTimer.current !== null) {
      window.clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }
    pendingSearch.current = null;
  }, []);
  const { catalog, loading, error, reload } = useExamCatalog(skill, book === 'all' ? undefined : Number(book));
  const hasCatalogSections = catalog.sections.some(section => section.skill === skill);
  const owner = accountId();
  const attempts = useMemo(() => recoveredExamSessions(owner, skill, (fb.state.examAttempts || []) as ExamAttempt[]), [owner, skill, fb.state.examAttempts]);
  const favorites = new Set<string>(fb.state.settings.favoriteExamSectionIds || []);
  const update = (key: string, value: string) => setParams(current => {
    const next = new URLSearchParams(current);
    if (value && value !== 'all') next.set(key, value); else next.delete(key);
    next.delete('page');
    return next;
  }, { replace: true });
  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    pendingSearch.current = value;
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      searchTimer.current = null;
      flushSearch();
    }, 250);
  };
  const clearFilters = () => {
    if (searchTimer.current !== null) {
      window.clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }
    pendingSearch.current = null;
    setSearchInput('');
    setParams({});
  };
  const hasFilters = [book, test, part, type, status].some(value => value !== 'all') || Boolean(searchInput);
  const papers = useMemo(() => catalog.papers.filter(paper => (book === 'all' || paper.book === Number(book)) && (test === 'all' || paper.test === Number(test))).sort((a, b) => a.book - b.book || a.test - b.test), [catalog, book, test]);
  const paperById = new Map(papers.map(paper => [paper.id, paper]));
  const practised = new Set(attempts.filter(attempt => attempt.status === 'completed').flatMap(attempt => attempt.sectionIds));
  const sections = catalog.sections.filter(section => {
    const paper = paperById.get(section.paperId);
    if (!paper || section.skill !== skill) return false;
    const haystack = `${section.title} ${paper.title} Cambridge ${paper.book} Test ${paper.test} ${sectionLabel} ${section.part}`.toLowerCase();
    return (part === 'all' || section.part === Number(part))
      && (type === 'all' || section.questionTypes.includes(type as QuestionType))
      && searchInput.toLowerCase().trim().split(/\s+/).every(word => haystack.includes(word))
      && (status === 'all' || (status === 'ready' && section.status === 'ready') || (status === 'incomplete' && section.status !== 'ready') || (status === 'favorites' && favorites.has(section.id)) || (status === 'practised' && practised.has(section.id)) || (status === 'new' && !practised.has(section.id)));
  });
  const matchingPapers = papers.filter(paper => sections.some(section => section.paperId === paper.id));
  const pageCount = Math.max(1, Math.ceil(matchingPapers.length / PAPERS_PER_PAGE));
  const requestedPage = searchInput !== urlSearch ? 1 : Number(params.get('page') || 1);
  const page = Math.min(pageCount, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
  const visiblePapers = matchingPapers.slice((page - 1) * PAPERS_PER_PAGE, page * PAPERS_PER_PAGE);
  const changePage = (nextPage: number) => {
    setParams(current => { const next = new URLSearchParams(current); if (nextPage === 1) next.delete('page'); else next.set('page', String(nextPage)); return next; });
    results.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  };
  const toggleFavorite = async (id: string, wanted = !favorites.has(id)) => {
    if (favoriteLock.current) return;
    const actionOwner = accountId();
    favoriteLock.current = true;
    setSavingFavorite(true);
    try {
      const draft = cloneProfileScope(fb.stateRef.current);
      const next = new Set<string>(draft.settings.favoriteExamSectionIds || []);
      if (wanted) next.add(id); else next.delete(id);
      draft.settings.favoriteExamSectionIds = [...next];
      const saved = await fb.persistNow(draft, { collections: ['profile'] });
      if (!mounted.current || accountId() !== actionOwner) return;
      if (saved) { setSaveError(''); setFailedFavorite(null); }
      else { setSaveError('Could not save your favourite.'); setFailedFavorite({ id, wanted }); }
    } catch {
      if (mounted.current && accountId() === actionOwner) {
        setSaveError('Could not save your favourite.');
        setFailedFavorite({ id, wanted });
      }
    } finally {
      favoriteLock.current = false;
      if (mounted.current) setSavingFavorite(false);
    }
  };
  const recent = attempts.filter(attempt => attempt.skill === skill && attempt.status !== 'discarded').sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed') || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  return <section className="view active exam-bank">
    <div className="exam-intro">
      <span className="exam-eyebrow">Cambridge 8–21 · {skill}</span>
      <h2>{skill === 'reading' ? 'Reading questions' : 'Listening questions'}</h2>
      {skill === 'reading' && <p>Reading passages and full mock tests.</p>}
      <div className="exam-bank-actions"><Link className="btn line" to={`/${skill}/review`}><RotateCcw size={15} aria-hidden="true" />Review mistakes</Link></div>
    </div>
    {(loading || hasCatalogSections || hasFilters) && <div className="toolbar exam-toolbar">
      <input className="search" value={searchInput} onChange={event => handleSearchChange(event.target.value)} onBlur={flushSearch} onKeyDown={event => { if (event.key === 'Enter') flushSearch(); }} aria-label={`Search ${skill} sections`} placeholder="Search a title, book or test…" />
      <ExamBankFilters onChange={update} filters={[
        {key:'book',label:'Book',value:book,options:[{value:'all',label:'All books'},...Array.from({length:14},(_,index)=>({value:String(index+8),label:`Cambridge ${index+8}`}))]},
        {key:'test',label:'Test',value:test,options:[{value:'all',label:'All tests'},...[1,2,3,4].map(value=>({value:String(value),label:`Test ${value}`}))]},
        {key:'part',label:sectionLabel,value:part,options:[{value:'all',label:`All ${sectionLabel.toLowerCase()}s`},...Array.from({length:skill==='reading'?3:4},(_,index)=>({value:String(index+1),label:`${sectionLabel} ${index+1}`}))]},
        {key:'type',label:'Question type',value:type,options:[{value:'all',label:'All question types'},...Object.entries(QUESTION_TYPE_NAMES).map(([value,label])=>({value,label}))]},
        {key:'status',label:'Practice status',value:status,options:[{value:'all',label:'Any status'},{value:'ready',label:'Ready'},{value:'incomplete',label:'Source incomplete'},{value:'new',label:'Not practised'},{value:'practised',label:'Practised'},{value:'favorites',label:'Favourites'}]},
      ]}/>
    </div>}
    {saveError && <div role="alert" className="exam-notice">{saveError} {failedFavorite && <button type="button" className="btn line" disabled={savingFavorite} onClick={() => void toggleFavorite(failedFavorite.id, failedFavorite.wanted)}>Retry favourite save</button>}</div>}
    {recent.length > 0 && <aside className="exam-recent" aria-label="Your recent work"><span className="exam-eyebrow">Your recent work</span><div className="exam-recent-list">{recent.map(attempt => { const section = catalog.sections.find(row => row.id === attempt.sectionIds[0]); const paper = catalog.papers.find(row => row.id === (attempt.mode === 'mock' ? attempt.sourceId : section?.paperId)); const mock = attempt.mode === 'mock'; return <Link key={attempt.id} to={examSessionUrl(attempt)}>
      <span className="exam-eyebrow">{paper ? [`Cambridge ${paper.book}`, `Test ${paper.test}`, !mock && section ? `${sectionLabel} ${section.part}` : ''].filter(Boolean).join(' · ') : skill === 'reading' ? 'Reading' : 'Listening'}</span><strong>{mock ? 'Full mock' : section && !genericSectionTitle(section.title, sectionLabel, section.part) ? section.title : `${sectionLabel} practice`}</strong>
      <span className="exam-recent-meta">{attempt.status === 'completed' ? `${attempt.score ?? '—'} / ${attempt.total ?? '—'} marks` : attempt.status === 'paused' ? 'Paused' : 'In progress'}{savedOn(attempt.updatedAt)}</span><b>{attempt.status === 'completed' ? 'Review' : 'Resume'} <ArrowRight size={14} aria-hidden="true" /></b>
    </Link>; })}</div></aside>}
    {loading ? <PageLoadingState variant="bank" message="Loading questions…" onRetry={reload} /> : error && !hasCatalogSections ? <StateMessage kind="error" message={error} onRetry={reload} /> : !hasCatalogSections && hasFilters ? <StateMessage title={`No ${skill} questions match these filters`} message="Clear the filters to see every book."><button type="button" className="btn line" onClick={clearFilters}>Clear filters</button></StateMessage> : !hasCatalogSections ? <StateMessage title={`${skill === 'reading' ? 'Reading' : 'Listening'} questions are unavailable`} message="Check your connection, then retry." onRetry={reload} /> : <>
      {error && <StateMessage kind="error" message={error} onRetry={reload} />}
      <div className="exam-results-bar" ref={results}><span role="status">{plural(matchingPapers.length, 'test')} · {plural(sections.length, sectionLabel.toLowerCase())}</span>{hasFilters && <button type="button" className="btn text" onClick={clearFilters}>Clear filters</button>}</div>
      {sections.length === 0 ? <StateMessage message="No sections match these filters." /> : <div className="exam-paper-list">{visiblePapers.map(paper => {
        const all = catalog.sections.filter(section => section.paperId === paper.id && section.skill === skill);
        const complete = all.length === (skill === 'reading' ? 3 : 4) && all.every(section => section.status === 'ready' && section.questionCount > 0);
        const mockHistory = attempts.filter(attempt => attempt.mode === 'mock' && attempt.sourceId === paper.id);
        const pendingMock = mockHistory.find(attempt => unfinishedExamSession(attempt) && !attempt.planId && !attempt.retryOfAttemptId);
        return <article className="exam-paper" key={paper.id}>
          <header><div className="exam-paper-title">{!paperNamesItself(paper) && <span className="exam-eyebrow">Cambridge {paper.book} · Test {paper.test}</span>}<h3>{paper.title}</h3></div>{complete ? <div className="exam-paper-actions"><Link className="btn line" to={pendingMock ? examSessionUrl(pendingMock) : `/${skill}/mock/${paper.id}`}>{pendingMock ? 'Resume mock' : 'Full mock'} <ArrowRight size={15} aria-hidden="true" /></Link>{pendingMock && <Link className="btn text" to={`/${skill}/mock/${paper.id}?new=1`}>New mock session</Link>}</div> : <button type="button" className="btn line" disabled aria-label="Full mock unavailable">Full mock unavailable</button>}</header>
          <ExamSessionHistory sessions={mockHistory} />
          <ul className="exam-part-rows">{sections.filter(section => section.paperId === paper.id).sort((a, b) => a.part - b.part).map(section => {
            const history = attempts.filter(attempt => attempt.mode === 'practice' && attempt.sectionIds.includes(section.id));
            const pending = history.find(attempt => unfinishedExamSession(attempt) && !attempt.planId && !attempt.retryOfAttemptId);
            const latest = pending ? undefined : latestCompleted(history);
            const titled = !genericSectionTitle(section.title, sectionLabel, section.part);
            return <li className="exam-part-row" key={section.id}>
              <div className="exam-part-name">{titled && <span className="pill blue">{sectionLabel} {section.part}</span>}<h4>{titled ? section.title : `${sectionLabel} ${section.part}`}</h4></div>
              <p className="exam-part-meta">{[plural(section.questionCount, 'question'), ...section.questionTypes.map(value => QUESTION_TYPE_NAMES[value])].join(' · ')}</p>
              <div className="exam-part-actions">
                {pending ? <span className="exam-part-status is-active">{pending.status === 'paused' ? 'Paused' : 'In progress'}</span> : latest ? <span className="exam-part-status is-scored"><span className="sr-only">Latest score </span>{latest.score ?? '—'} / {latest.total ?? '—'}</span> : <span className="exam-part-status">Not practised</span>}
                <button type="button" className="btn text icon-btn exam-part-favourite" aria-label={`${favorites.has(section.id) ? 'Remove' : 'Add'} favourite: ${section.title}`} aria-pressed={favorites.has(section.id)} disabled={savingFavorite} onClick={() => void toggleFavorite(section.id)}><Star size={17} fill={favorites.has(section.id) ? 'currentColor' : 'none'} aria-hidden="true" /></button>
                {section.status === 'ready' ? <>
                  {pending && <Link className="btn text" to={`/${skill}/${encodeURIComponent(section.id)}?new=1`}>New session</Link>}
                  {skill === 'listening' && <Link className="btn text" aria-label={`Open intensive part ${section.part}`} to={`/listening/intensive/${section.id}`}>Intensive</Link>}
                  <Link className={`btn ${pending?'primary':'line'} exam-part-practise`} aria-label={pending ? 'Resume session' : `Practise ${sectionLabel.toLowerCase()} ${section.part}`} to={pending ? examSessionUrl(pending) : `/${skill}/${encodeURIComponent(section.id)}`}>{pending ? 'Resume' : 'Practise'} <ArrowRight size={15} aria-hidden="true" /></Link>
                </> : <span className="exam-source-status">Source incomplete · practice unavailable</span>}
              </div>
              <ExamSessionHistory sessions={history} />
            </li>;
          })}</ul>
          {!complete && <p className="exam-source-foot">A full mock requires {skill === 'reading' ? 'all passages and question materials' : 'all parts and audio recordings'}.</p>}
        </article>;
      })}</div>}
      {pageCount > 1 && <nav className="exam-pagination" aria-label="Question bank pages"><span>Page {page} of {pageCount}</span><button type="button" className="btn line" disabled={page === 1} onClick={() => changePage(page - 1)}>Previous tests</button><button type="button" className="btn line" disabled={page === pageCount} onClick={() => changePage(page + 1)}>Next tests</button></nav>}
    </>}
  </section>;
}
