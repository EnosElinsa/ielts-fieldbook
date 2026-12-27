import { useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Star, List, LayoutGrid, PenLine, X } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import '../../styles/bank.css';
import { clipAtWord } from '../../domain';
import { chartLabels, displayName, formatLabel, safeImage, typeName } from '../../lib/format';
import { Empty, FilterMenu } from '../../components/ui';
import { BANK_PAGE_SIZE, BankPagination, bankPage } from '../../components/BankPagination';
import { WritingChartPreview } from './WritingChartPreview';
import { instructionNote, lessonLabel, matchesLesson } from './lessonMatch';

export function WritingBankPage() {
  const fb = useCoreFieldbook();
  const [params, setParams] = useSearchParams();
  const results = useRef<HTMLDivElement>(null);
  const search = params.get('q') || '';
  const task = params.get('task') || 'all';
  const lesson = params.get('lesson') || '';
  const topic = lessonLabel(task, lesson);
  const lessonUrl = task === '1' || task === '2' ? `/write/learn?task=${task}` : '/write/learn';
  const format = params.get('format') || 'all';
  const progress = params.get('progress') || 'all';
  const sort = params.get('sort') || 'catalog';
  const view = params.get('view') === 'list' ? 'list' : 'grid';
  const update = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value && value !== 'all' && value !== 'catalog' && value !== 'grid') next.set(key, value);
    else next.delete(key);
    if (key === 'task' || key === 'format') next.delete('lesson');
    if (key !== 'view') next.delete('page');
    return next;
  }, { replace: true });
  const practiced = useMemo(
    () => new Set(fb.state.sessions.filter((session) => session.skill !== 'speaking').map((session) => String(session.questionId))),
    [fb.state.sessions],
  );
  const exposure = useMemo(() => {
    const assigned = new Map<string, string>();
    const mockPlans = new Set<string>();
    const mocks = new Set<string>();
    for (const plan of fb.state.plans || []) {
      if (!['1', '2', 'writing-mock'].includes(plan.kind)) continue;
      const mock = plan.kind === 'writing-mock';
      if (mock) mockPlans.add(plan.id);
      const id = plan.target?.type === 'question' ? plan.target.questionId : plan.questionId;
      if (!id || plan.archivedAt || !['pending', 'in_progress'].includes(plan.status)) continue;
      if (mock || !assigned.has(id)) assigned.set(id, mock ? 'Planned mock' : 'In your plan');
    }
    for (const attempt of fb.state.sessions) {
      if (attempt.skill === 'writing' && attempt.planId && mockPlans.has(attempt.planId)) mocks.add(attempt.questionId);
    }
    return (id: string) => {
      const draft = fb.state.drafts?.[id];
      const started = draft?.text?.trim() || Object.values(draft?.sections || {}).some(value => value.trim());
      const labels = [started && 'Draft in progress', practiced.has(id) && 'Practised', assigned.get(id),
        mocks.has(id) && 'Used in a mock'].filter(Boolean);
      return labels.length ? labels.join(' · ') : 'Prior viewing unknown';
    };
  }, [fb.state.plans, fb.state.sessions, fb.state.drafts, practiced]);
  const favorites = useMemo(
    () => new Set(fb.state.settings.favoriteQuestions || []),
    [fb.state.settings.favoriteQuestions],
  );
  const questions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fb.state.questions.filter(
      (question) =>
        (task === 'all' || String(question.type) === task) &&
        (!topic || matchesLesson(question, lesson)) &&
        (format === 'all' || question.format === format) &&
        (progress === 'all' || (progress === 'practiced' && practiced.has(String(question.id))) || (progress === 'unpracticed' && !practiced.has(String(question.id))) || (progress === 'favorites' && favorites.has(`writing:${question.id}`))) &&
        (!q || `${question.name} ${question.prompt}`.toLowerCase().includes(q)),
    ).slice().sort((a, b) => sort === 'title' ? String(a.name).localeCompare(String(b.name), undefined, { numeric: true }) : 0);
  }, [fb.state.questions, search, task, topic, lesson, format, progress, practiced, favorites, sort]);
  const page = bankPage(params.get('page'), questions.length);
  const visible = questions.slice((page - 1) * BANK_PAGE_SIZE, page * BANK_PAGE_SIZE);
  const changePage = (value: number) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (value === 1) next.delete('page'); else next.set('page', String(value));
      return next;
    });
    results.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  };

  return (
    <section className="view active" ref={results}>
      <div className="page-tools">
        <p>{questions.length === 1 ? '1 question' : `${questions.length} questions`}{topic && ` · ${topic}`}</p>
        {topic && <button type="button" className="btn text" onClick={() => update('lesson', '')}>
          <X size={15} aria-hidden="true" /> Clear lesson filter
        </button>}
        <Link className="btn line" to={topic ? lessonUrl + '&lesson=' + lesson : lessonUrl}>
          <BookOpen size={16} aria-hidden="true" /> {topic ? 'Back to lesson' : 'Guided lessons'}
        </Link>
      </div>
      <p className="bank-exposure">Status reflects loaded drafts, attempts and plans. A question without a record may still be familiar.</p>
      <div className="toolbar">
        <input
          className="search"
          aria-label="Search writing questions"
          placeholder="Search a number, topic, or the question…"
          value={search}
          onChange={(e) => update('q', e.target.value)}
        />
        <FilterMenu
          label="Task"
          value={task}
          onChange={(value) => update('task', value)}
          options={[
            { value: 'all', label: 'All tasks' },
            { value: '1', label: 'Task 1' },
            { value: '2', label: 'Task 2' },
          ]}
        />
        <FilterMenu
          label={task === '2' ? 'Topic' : 'Chart type'}
          value={format}
          onChange={(value) => update('format', value)}
          options={[
            { value: 'all', label: 'All types' },
            ...Object.entries(chartLabels).map(([value, label]) => ({ value, label })),
          ]}
        />
        <FilterMenu label="Practice status" value={progress} onChange={(value) => update('progress', value)} options={[
          { value: 'all', label: 'Any progress' }, { value: 'unpracticed', label: 'Not practised' },
          { value: 'practiced', label: 'Practised' }, { value: 'favorites', label: 'Favourites' },
        ]} />
        <FilterMenu label="Sort questions" value={sort} onChange={(value) => update('sort', value)} options={[
          { value: 'catalog', label: 'Catalog order' }, { value: 'title', label: 'Title A-Z' },
        ]} />
        <div className="bank-view-toggle" role="group" aria-label="Question layout">
          <button type="button" className="btn line icon-btn" aria-label="Grid view" title="Grid view" aria-pressed={view === 'grid'} onClick={() => update('view', 'grid')}><LayoutGrid size={16} aria-hidden="true" /></button>
          <button type="button" className="btn line icon-btn" aria-label="List view" title="List view" aria-pressed={view === 'list'} onClick={() => update('view', 'list')}><List size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <BankPagination total={questions.length} page={page} onChange={changePage} label="Writing questions, top pagination" />
      <div className={`questions${view === 'list' ? ' questions-list' : ''}`}>
        {questions.length ? (
          visible.map((question) => {
            const image = safeImage(question.image);
            const note = String(question.type) === '2' ? instructionNote(question) : undefined;
            const prompt = clipAtWord(String(question.prompt || '').replace(/^Write about the following topic:\s*/i, ''), 175);
            return (
              <article className="q-card" key={question.id}>
                <div className="q-top">
                  <span className={`pill ${String(question.type) === '1' ? 'blue' : 'red'}`}>{typeName(question)}</span>
                  <span className="date">{formatLabel(question.format)}</span>
                  <button type="button" className="btn text icon-btn" aria-label={`${favorites.has(`writing:${question.id}`) ? 'Remove' : 'Add'} favourite: ${displayName(question.name)}`} title="Favourite question" aria-pressed={favorites.has(`writing:${question.id}`)} onClick={() => fb.toggleFavorite(question.id, 'writing')}><Star size={17} aria-hidden="true" fill={favorites.has(`writing:${question.id}`) ? 'currentColor' : 'none'} /></button>
                </div>
                <h2>{displayName(question.name)}</h2>
                {image ? <WritingChartPreview key={image} src={image} alt={`${displayName(question.name)} chart`} /> : null}
                <p>{prompt}</p>
                {note && <small className="bank-instruction">{note}</small>}
                {!image && String(question.type) === '1' && <small>No chart supplied. Check the prompt before starting.</small>}
                <small className="bank-exposure">{exposure(question.id)}</small>
                <div className="q-bottom">
                  <button className="btn primary" type="button" onClick={() => fb.chooseQuestion(question.id)}>
                    <PenLine size={15} aria-hidden="true" /> Write this
                  </button>
                </div>
              </article>
            );
          })
        ) : fb.state.questions.length ? (
          <Empty
            message={topic ? `No questions match the “${topic}” lesson with these filters.` : 'No questions match.'}
            label={topic ? `Show all Task ${task} questions` : 'Clear filters'}
            onAction={() => {
              setParams(topic ? { task } : {});
            }}
          />
        ) : (
          <Empty message="Writing questions are unavailable. Please try again later." />
        )}
      </div>
      {questions.length > BANK_PAGE_SIZE ? <BankPagination total={questions.length} page={page} onChange={changePage} label="Writing questions, bottom pagination" /> : null}
    </section>
  );
}
