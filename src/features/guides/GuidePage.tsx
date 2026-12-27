import { lazy, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowRight, BookOpen, ChevronDown, Download, List, X } from 'lucide-react';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { usePracticeNavigationGuard } from '../../lib/practiceNavigation';
import { readExamRecovery } from '../../storage/examRecovery';
import { accountId, accountSignal } from '../../storage/accountIdentity';
import { downloadFile } from '../../storage/downloadFile';
import { safeExamReturn } from '../../lib/examNavigation';
import { ExamBackLink } from '../exam/ExamNavigation';
import { Exercise, itemName } from './Exercise';
import { begin, persist, readBook, suggest, updateBook, type Work } from './journal';
import { exportNotes } from './notes';
import { useExposure } from '../practiceExposure';
import { countChecks } from './practiceAdvice';
import { practiceReturn } from './practiceOrigin';
import { learnRoutes } from './routes';
import type { Area, Item, Lesson } from './types';
import '../../styles/skill-guides.css';

const sections = {
  reading: lazy(async () => import('./reading').then(m => section('reading', m.reading, m.v1Reading))),
  listening: lazy(async () => import('./listening').then(m => section('listening', m.listening, m.v1Listening))),
  speaking: lazy(async () => import('./speaking').then(m => section('speaking', m.speaking, m.v1Speaking))),
  vocabulary: lazy(async () => import('./vocabulary').then(m => section('vocabulary', m.vocabulary, m.v1Vocabulary))),
};
const VocabularyNavigation = lazy(() => import('../vocabulary/VocabularyNav').then(m => ({ default: m.VocabularyNavigation })));
const names = { reading: 'Reading', listening: 'Listening', speaking: 'Speaking', vocabulary: 'Vocabulary' };
const review = { reading: '/reading/review', listening: '/listening/review', speaking: '/review?skill=speaking', vocabulary: '/vocabulary/review' };
const formats: Record<Area, string> = {
  reading: 'Academic Reading has 40 questions in three sections. Allow 60 minutes including checks. Use the instructions for each group of questions to decide how many words or choices you need.',
  listening: 'The test has four parts of ten questions in about 30 minutes. You hear each recording once. These short training clips use one synthetic voice. Try the full parts for other accents and conversations.',
  speaking: 'The interview lasts 11–14 minutes. Start with familiar questions, prepare for one minute and speak for one to two minutes in Part 2, then discuss broader issues. Listen for flow, word choice, grammar and clear sounds.',
  vocabulary: 'Vocabulary supports all four skills. Practise one sense in context, then use it in a new situation. Only the regular review and assessment tools update the schedule for your saved words.',
};

function section(area: Area, current: Lesson[], old: Lesson[]) {
  return { default: function Course() {
    const owner = accountId();
    const { search } = useLocation();
    const lessons = current.map(lesson => {
      const saved = readExamRecovery<{ edition?: number }>(owner, 'guides:v1:' + lesson.id);
      return saved && saved.edition !== 2 ? old.find(l => l.id === lesson.id) ?? lesson : lesson;
    });
    return <Guide key={JSON.stringify([owner, area, search])} area={area} owner={owner} lessons={lessons} />;
  } };
}

export default function GuidePage({ area }: { area: Area }) {
  const Page = sections[area];
  return <Page />;
}

function Guide({ area, owner, lessons }: { area: Area; owner: string | null; lessons: Lesson[] }) {
  const {state} = useLocation();
  const back = practiceReturn(state);
  const [scope] = useState(accountSignal);
  const exposure = useExposure(owner);
  const [params] = useSearchParams();
  const [index] = useState(() => lessons.map(lesson => {
    const snapshot = readBook(owner, lesson);
    return { lesson, snapshot, ...suggest(lesson, snapshot.book, Date.now(), exposure.get('guides:v1:' + lesson.id)) };
  }));
  const requested = params.get('lesson');
  const selected = index.find(row => row.lesson.id === requested);
  const recent = index.filter(row => row.unfinished).sort((a,b) => b.unfinished!.updated - a.unfinished!.updated)[0];
  const active = selected ?? recent ?? index.find(row => row.ready) ?? index.find(row => row.marked.length) ??
    index.find(row => !row.snapshot.book.entries.length && !row.snapshot.damaged) ?? index[0];
  const { lesson } = active;
  const [book, setBook] = useState(active.snapshot.book);
  const [error, setError] = useState<'failed' | 'conflict'>();
  const [opening, setOpening] = useState<Item>();
  const [pending, setPending] = useState<Work>();
  const [showList, setShowList] = useState(Boolean(requested && !selected));
  const [recording, setRecording] = useState(false);
  const stopRecording = useRef<(() => void) | undefined>(undefined);
  const [showWork, setShowWork] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const token = useRef(active.snapshot.token);
  const { confirm, dialog } = useConfirmationDialog(owner + ':' + lesson.id);
  const unsaved = !!error && !opening;
  const heading = useRef<HTMLHeadingElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const previous = useRef(false);
  const origin = safeExamReturn(params.get('returnTo'));
  const fromReview = (area === 'reading' || area === 'listening') && origin.startsWith('/' + area + '/review/');
  const toLesson = (id: string) => learnRoutes[area] + '?lesson=' + id + (fromReview ? '&returnTo=' + encodeURIComponent(origin) : '');
  const seen = exposure.get('guides:v1:' + lesson.id);
  const work = book.entries.find(e => e.id === book.current);
  const item = lesson.items.find(i => i.id === book.current);
  const { unfinished, ready, due, fresh, marked } = suggest(lesson, book, Date.now(), seen);
  const guided = lesson.items[0];
  const tried = book.entries.some(w => w.id === guided.id);
  const ongoing = lesson.items.find(i => i.id === unfinished?.id);
  const next = ongoing ?? (ready && fresh ? fresh : !tried ? guided : fresh);
  const disabled = active.snapshot.damaged || unsaved || !owner;
  const practice = !!(showWork && item && work);
  const finished = practice && work?.phase === 'done';
  const nextLesson = index[index.indexOf(active) + 1]?.lesson;
  function leavePrompt(proceed: () => void) {
    if (!recording && !unsaved) { proceed(); return; }
    stopRecording.current?.();
    const text = [
      recording && 'Takes are cleared when you leave this prompt. Cancel to download any audio you want to keep.',
      unsaved && 'Download your notes or retry saving to keep this draft.',
    ].filter(Boolean).join(' ');
    void confirm({ title: recording ? 'Leave this recording?' : 'Leave unsaved work?', description: text,
      confirmLabel: 'Leave anyway', destructive: true }).then(ok => {
      if (ok && !scope.aborted && accountId() === owner) proceed();
    });
  }
  usePracticeNavigationGuard({ active: unsaved || recording, onConfirmLeave: leavePrompt,
    onBeforeUnload: () => stopRecording.current?.() });
  useLayoutEffect(() => {
    if (!practice && previous.current) heading.current?.focus();
    previous.current = practice;
  }, [practice]);

  function save(value: Work, start?: Item) {
    if (!owner || scope.aborted || accountId() !== owner || active.snapshot.damaged) return false;
    const updated = updateBook(book, value, Date.now());
    const result = persist(owner, lesson, token.current, updated);
    if (typeof result === 'string') {
      setError(result);
      setOpening(start);
      // Only learner edits may be displayed before persistence. A retry can
      // commit a decision or unlock help, but a newer edit supersedes that action.
      const edit = work && (work.draft !== value.draft || work.notes !== value.notes) &&
        work.phase === value.phase && work.answers === value.answers;
      if (!start && edit) setBook(updated);
      // A blocked playback never started. Let the learner press Play again.
      if (work && !start && work.answers.length < value.answers.length) {
        const interruptedAt = work.interruptedAt ?? Math.max(Date.now(),work.updated);
        setBook(updateBook(book,{...work,interruptedAt},interruptedAt));
        value = {...value,interruptedAt};
      }
      setPending(!start && !edit && work?.plays === value.plays ? value : undefined);
      return false;
    }
    token.current = result.token;
    setPending(undefined);
    setError(undefined);
    setOpening(undefined);
    setBook(result.book);
    if (start) { setShowWork(true); setShowHistory(false); setShowList(false); }
    return true;
  }
  function start(i: Item) {
    if (disabled) return;
    if (practice && item === i) { setShowHistory(false); return; }
    leavePrompt(() => save(book.entries.find(e => e.id === i.id) ?? begin(lesson, i, Date.now()), i));
  }
  const counts = countChecks(lesson,book,Date.now(),seen);
  const history = <div className="sg-history">
    <button className="sg-link" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>Your work ({book.entries.length}) <ChevronDown size={15} /></button>
    {showHistory && <div>
      {counts.open > 0 && <p>Open responses are for self-review. Compare your wording with each revision.</p>}
      {lesson.items.slice(1).some(i => i.options || i.accepted) && <p>
        {counts.independent ? counts.correct + ' of ' + counts.independent + ' independent first responses correct' : 'No verified independent first response yet'} · {counts.delayed} opened after at least 24 hours · {counts.assistedCorrect} correct with help · {counts.retried} retried · {counts.unanswered} opened without an answer · {counts.interrupted} submissions interrupted · {counts.unknown} familiar or unverified.
        {' '}Only different checks opened here count. A retry with help can appear in both counts.</p>}
    </div>}
    {showHistory && lesson.items.map(i => {
      const entry = book.entries.find(e => e.id === i.id);
      if (!entry) return null;
      return <div key={i.id}><button className="sg-link" disabled={disabled} onClick={() => start(i)}>
        {itemName(lesson, i)} · {entry.phase === 'done' ? entry.reflection === 'unsure' ? 'Still unsure' : 'Reviewed' : 'Resume'}
      </button></div>;
    })}
  </div>;
  const action = (i: Item, primary: boolean) => <button type="button" className={primary ? 'btn primary' : 'btn line'}
    disabled={disabled} onClick={() => start(i)}>
    {i === ongoing ? 'Resume ' + itemName(lesson, i).toLowerCase() : i === guided ? 'Start guided practice' :
      ready ? 'Take a delayed check' : 'Try a new prompt'}{primary && <ArrowRight size={16} />}
  </button>;

  return <section className="view active skill-guides">
    {area === 'vocabulary' && <><h1 className="sr-only">Vocabulary lessons</h1><VocabularyNavigation /></>}
    {back && <Link className="sg-link" to={back.path} state={back.state}>Return to {back.label}</Link>}
    {fromReview && <ExamBackLink fallback={review[area]} />}
    <header className="sg-row sg-between">
      <div className="sg-row"><BookOpen size={20} /><strong>{names[area]} lessons</strong></div>
      <button ref={menu} className="btn line" onClick={() => setShowList(!showList)} aria-expanded={showList}>
        {showList ? <X size={16} /> : <List size={16} />}{showList ? 'Close lessons' : 'All lessons (' + lessons.length + ')'}
      </button>
    </header>
    {requested && !selected && <p role="alert">This lesson is unavailable. Choose another lesson from the list.</p>}
    {showList && <nav className="sg-list" aria-label="Choose a lesson">
      {[...new Set(lessons.map(l => l.group))].map(group => <div key={group}>
        <h3>{group}</h3>
        {index.filter(row => row.lesson.group === group).map(row => {
          const current = row.lesson === lesson;
          const progress = current ? suggest(lesson, book, Date.now(), seen) : suggest(row.lesson, row.snapshot.book, Date.now(),exposure.get('guides:v1:' + row.lesson.id));
          const records = current ? book.entries : row.snapshot.book.entries;
          return <Link key={row.lesson.id} state={back && state} to={toLesson(row.lesson.id)} aria-current={current ? 'page' : undefined}
            data-practice-navigation={current && (!requested || selected) ? '' : undefined}
            onClick={event => { if (current && (!requested || selected)) { event.preventDefault(); setShowList(false); menu.current?.focus(); } }}>
            {row.lesson.title}
            <small>{progress.unfinished ? 'Resume' : progress.ready ? 'Check due' : !progress.marked.length &&
              (records.length ? records.length + ' of 3' : row.lesson.minutes + ' min')}
              {progress.marked.length > 0 && <span className="sg-marked">Still unsure · {progress.marked.length}</span>}
            </small>
          </Link>;
        })}
      </div>)}
    </nav>}
    {(!requested || selected) && <div className="sg-sheet">
      <div className="sg-intro">
        <div className="sg-kicker">{lesson.group} · {lesson.minutes} min · {book.edition === 2 ? 'Edition 2' : 'Original edition'}</div>
        <h2 ref={heading} tabIndex={-1}>{lesson.title}</h2>
        <p>{lesson.goal}</p>
      </div>
      {active.snapshot.damaged || !owner ? <p className="sg-alert" role="alert">The saved lesson cannot be read safely. No local work was replaced. Reload or choose a different lesson.</p> : null}
      {!!seen?.size && <p className="sg-note">A separate copy includes work on this lesson. Those prompts count as familiar. Review the copy in Settings.</p>}
      {error && <div role="alert" className="sg-alert">
        <p>{error === 'conflict' ? 'The browser copy changed or could not be read. It has been preserved.' : 'Browser storage is unavailable or full.'}
          {opening ? ' The prompt has not opened.' : pending ? ' Save this step to continue. Editing your response replaces the pending step.' :
            ' Keep this tab open or download your notes before leaving.'}</p>
        <div className="sg-row">
          <button className="btn line" onClick={() => { if (opening) start(opening); else if (work) save(pending ?? work); }}>Retry save</button>
          {error === 'conflict' && <button className="sg-link" onClick={() => window.location.reload()}>Reload browser copy</button>}
        </div>
      </div>}
      {practice && item && work ? <div className="sg-body">
        <Exercise key={work.id} {...{ item, area, owner, lesson, work, familiar:seen?.has(work.id), book, save, stopRecording, setRecording }} />
        {finished && <div className="sg-next">
          <h3>{work.reflection === 'unsure' ? 'Practise the same decision again' : 'Use it in another context'}</h3>
          {fresh && due && <p>{ready ? 'A different check is ready.' : 'For a spaced check, return after ' + new Date(due).toLocaleString('en-GB') + '. You can also practise now.'}</p>}
          {!fresh && !ongoing && <p>You have opened both checks. Apply the method in full practice or compare your earlier responses.</p>}
          <div className="sg-row">{ongoing ? action(ongoing, true) : fresh && action(fresh, true)}
            {nextLesson && <Link className="sg-link" state={back && state} to={toLesson(nextLesson.id)}>Next lesson <ArrowRight size={15} /></Link>}
          </div>
        </div>}
        <div className="sg-row sg-between">
          <button disabled={unsaved} className="sg-link" onClick={() => leavePrompt(() => setShowWork(false))}>Back to lesson</button>
          {history}
        </div>
      </div> : <div className="sg-spread">
        <div className="sg-method">
          <h3>How to approach it</h3>
          <ol>{lesson.steps.map(step => <li key={step}>{step}</li>)}</ol>
          <details><summary>Test format</summary><p>{formats[area]}</p></details>
        </div>
        <div className="sg-start">
          <strong className="sg-kicker">{ongoing ? 'Continue where you left off' : ready ? 'Ready for another check' : 'Watch for this'}</strong>
          <p>{ongoing ? 'Your response is saved in this browser. Open it to continue.' : ready ? 'It has been at least a day since you finished. Try the next prompt before looking at a model.' : lesson.trap}</p>
          {due && !ready && !ongoing && <small>Spaced check available after {new Date(due).toLocaleString('en-GB')}.</small>}
          {next && action(next, true)}
          {!next && nextLesson && <Link className="btn primary" state={back && state} to={toLesson(nextLesson.id)}>Next lesson <ArrowRight size={16} /></Link>}
          {fresh && next !== fresh && action(fresh, false)}
          {next !== guided && !tried && action(guided, false)}
          {!fresh && !ongoing && <p>Both checks have been opened. Revisit your work or use the link to full practice.</p>}
          {marked.length > 0 && <div className="sg-marked-work">
            <strong className="sg-kicker">Still unsure</strong>
            {marked.map(i => <button key={i.id} className="sg-link" disabled={disabled} onClick={() => start(i)}>
              Review marked {itemName(lesson, i).toLowerCase()} <ArrowRight size={15} aria-hidden="true" />
            </button>)}
          </div>}
          {book.entries.length > 0 && history}
          <small>Guided practice includes a worked example. A new prompt starts without it.</small>
        </div>
      </div>}
      <div className="sg-foot sg-row sg-between">
        <Link className="sg-link" to={lesson.target}>{lesson.targetLabel} <ArrowRight size={16} /></Link>
        {lesson.target !== review[area] && <Link className="sg-link" to={review[area]}>Open {names[area].toLowerCase()} review</Link>}
      </div>
    </div>}
    <div className="sg-row sg-between sg-local">
      <small>Lesson notes stay in this browser until sign-out. Practice here does not affect scores, plans or word reviews.</small>
      {(!requested || selected) && book.entries.length > 0 && <button className="sg-link" onClick={() => {
        if (!scope.aborted && owner && owner === accountId()) downloadFile(lesson.id + '.json', exportNotes(lesson, book, area), 'application/json');
      }}><Download size={14} />Download notes</button>}
    </div>
    {dialog}
  </section>;
}
