// @ts-nocheck
import { useVocabularySearchParams } from './vocabularyNavigation';
import { normalizeVocabularyScope } from '../../domain/vocabulary/identities';
import { PanelLoadingState, StateMessage } from '../../components/AsyncState';
import { TooltipProvider } from '../../components/IconButton';
import * as Tooltip from '@radix-ui/react-tooltip';
import { SelectField as ThemedSelectField } from '../../components/SelectField';
import { VocabularyLink as Link, VocabularyBackLink } from './VocabularyRouteLink';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Pencil,
  Plus,
  Upload,
} from "lucide-react";
import * as FieldbookModule from "../../context/FieldbookContext";
import { useModal } from "../../context/ModalContext";
import { useToast } from "../../context/ToastContext";
import { VocabularyNavigation } from "./VocabularyNav";
export { VocabularyNavigation } from "./VocabularyNav";
import { FilterMenu } from "../../components/ui";
import { VOCABULARY_CATALOG } from "../../domain/vocabulary/catalog";
import {
  deriveProductiveUseStatus,
  enrollWordbook,
  getActiveWrongWords,
  isVocabularyLeech,
  removeVocabularyItem,
  setVocabularyManualStatus,
} from "../../domain/vocabulary";
import { accountId } from '../../storage/remote';
import * as RemoteModule from '../../storage/remote';
import { useVocabularyLocalDrafts } from './useVocabularyLocalDrafts';
import { nextHomeLearning } from '../../lib/planTemplates';
import { TaskStartButton } from '../planning/StudySchedule';
import { resolveVocabularyLearningContext } from '../../domain/vocabulary/context';
import { normalizeVocabularyPreferences, VOCABULARY_PRACTICE_MODES } from '../../domain/vocabulary/preferences';
import { getVocabularyHomePractice, getVocabularyHomeRetries } from '../../domain/vocabulary/homePractice';
import { oneQuestionPerWord } from '../../domain/vocabulary/reviewOrder';
import { loadReleasedVocabularyTeaching } from '../../storage/vocabularyCatalog';
import { VocabularyNextPractice } from './VocabularyNextPractice';
import { Pronunciation } from './Pronunciation';
import { vocabularyGroupProgress, getDueVocabularyReviewQueue, getLearnedVocabularyIds, getVocabularyPracticeResults } from "../../domain/vocabulary/progress";
import { progressRangeStart } from '../progress/practiceActivity';
import "../../styles/vocabulary.css";
import "../../styles/vocabulary-workbench.css";
import '../../styles/vocabulary-home.css';
import '../../styles/vocabulary-collection-list.css';
import { isRegionalSpellingDifference } from '../../domain/vocabulary/spelling';
import { formatCount, plural } from '../../lib/format';
import { createVocabularyMasteryIndex } from '../../domain/vocabulary/mastery';
import { vocabularyPartOfSpeech } from '../../domain/vocabulary/dictionaryPresentation';
import { groupPath, practiceUrl, rememberVocabularyPosition, useVocabularyPosition } from './vocabularyNavigation';

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

function cloneStateCollections(state, collections) {
  try {
    if (typeof RemoteModule.cloneCollections === 'function') {
      return RemoteModule.cloneCollections(state, collections);
    }
  } catch {
    // Fallback for unit tests that partially mock storage/remote with only accountId.
  }
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  );
  for (const key of collections) {
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      Object.defineProperty(next, key, {
        value: structuredClone(state[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return next;
}

const STATUS = [
  "new",
  "unfamiliar",
  "unstable",
  "active",
  "familiar",
  "mastered",
];
const DIMENSIONS = ["meaning", "listening", "spelling", "usage"];
const label = (value = "") =>
  String(value)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
const books = (state = {}) =>
  (VOCABULARY_CATALOG.books || []).map((book) => ({
    ...book,
    entryIds: [
      ...new Set([
        ...(book.entryIds || []),
        ...(VOCABULARY_CATALOG.units || []).filter(unit => unit.bookId === book.id).flatMap(unit => unit.entryIds || []),
        ...(VOCABULARY_CATALOG.memberships || [])
          .filter((item) => item.bookId === book.id)
          .map((item) => item.entryId),
        ...(state.vocabulary || [])
          .filter((entry) =>
            (entry.sources || []).some((source) => source.bookId === book.id),
          )
          .map((entry) => entry.id),
      ]),
    ],
  }));
const unitsCache = new WeakMap();
const hierarchyCache = new WeakMap();
const EMPTY_VOCAB_ARRAY = [];

function units(state = {}) {
  const vocabKey = Array.isArray(state.vocabulary) ? state.vocabulary : EMPTY_VOCAB_ARRAY;
  const sig = `${vocabKey.length}:${VOCABULARY_CATALOG.units?.length || 0}:${VOCABULARY_CATALOG.memberships?.length || 0}:${VOCABULARY_CATALOG.entries?.length || 0}`;
  const cached = unitsCache.get(vocabKey);
  if (
    cached &&
    cached.sig === sig &&
    cached.unitsRef === VOCABULARY_CATALOG.units &&
    cached.membershipsRef === VOCABULARY_CATALOG.memberships &&
    cached.entriesRef === VOCABULARY_CATALOG.entries
  ) {
    return cached.value;
  }
  const entries = new Map([...(VOCABULARY_CATALOG.entries || []), ...(state.vocabulary || [])].map(entry => [entry.id, entry]));
  const memberships = new Map();
  [...(VOCABULARY_CATALOG.memberships || [])].sort((a, b) => (a.order || 0) - (b.order || 0)).forEach(item => {
    const key = `${item.bookId}:${item.unitId}`;
    let list = memberships.get(key);
    if (!list) { list = []; memberships.set(key, list); }
    list.push(item.entryId);
  });
  const personal = new Map();
  (state.vocabulary || []).forEach(entry => (entry.sources || []).forEach(source => {
    const key = `${source.bookId}:${source.unitId}`;
    let list = personal.get(key);
    if (!list) { list = []; personal.set(key, list); }
    list.push(entry.id);
  }));
  const value = (VOCABULARY_CATALOG.units || []).map(unit => {
    const entryIds = [...new Set([
      ...(memberships.get(`${unit.bookId}:${unit.id}`) || []), ...(unit.entryIds || []), ...(personal.get(`${unit.bookId}:${unit.id}`) || []),
    ])];
    const studyEntryIds = entryIds.filter(id => entries.has(id) ? !(entries.get(id)?.tags || []).includes('archived') : !(unit.archivedEntryIds || []).includes(id));
    return { ...unit, entryIds, studyEntryIds, archivedCount: entryIds.length - studyEntryIds.length };
  });
  unitsCache.set(vocabKey, {
    sig,
    unitsRef: VOCABULARY_CATALOG.units,
    membershipsRef: VOCABULARY_CATALOG.memberships,
    entriesRef: VOCABULARY_CATALOG.entries,
    value,
  });
  return value;
}
function bookHierarchy(state, bookId) {
  const allUnits = units(state);
  let byBook = hierarchyCache.get(allUnits);
  if (byBook && byBook.has(bookId)) return byBook.get(bookId);
  const bookUnits = allUnits.filter(unit => unit.bookId === bookId);
  // The bundled editorial starter only stands in for a book until its released groups are known.
  const released = bookUnits.some(unit => unit.kind !== 'starter' && unit.kind !== 'chapter' && unit.entryIds.length);
  const rows = released ? bookUnits.filter(unit => unit.kind !== 'starter') : bookUnits;
  const byParent = new Map();
  rows.forEach(unit => {
    const parentKey = unit.parentId || '';
    let list = byParent.get(parentKey);
    if (!list) { list = []; byParent.set(parentKey, list); }
    list.push(unit);
  });
  byParent.forEach(children => children.sort((a, b) => (a.order || 0) - (b.order || 0)));
  const visited = new Set();
  const ordered = [];
  const visit = unit => {
    if (visited.has(unit.id)) return;
    visited.add(unit.id); ordered.push(unit);
    (byParent.get(unit.id) || []).forEach(visit);
  };
  (byParent.get('') || []).forEach(visit);
  rows.forEach(visit);
  if (!byBook) { byBook = new Map(); hierarchyCache.set(allUnits, byBook); }
  byBook.set(bookId, ordered);
  return ordered;
}
function groupStudied(state, unit, learnedIds) { return vocabularyGroupProgress(state, unit, learnedIds) === 'Studied'; }
function bookStudy(state, bookId, learnedIds) {
  const hierarchy = bookHierarchy(state, bookId);
  const groups = hierarchy.filter(unit => !hierarchy.some(child => child.parentId === unit.id) && unit.kind !== 'chapter');
  const available = groups.filter(unit => unit.studyEntryIds.length);
  const studied = available.filter(unit => groupStudied(state, unit, learnedIds));
  const studiedIds = new Set(studied.flatMap(unit => unit.studyEntryIds));
  return { hierarchy, groups, available, studied, studiedIds, next: available.find(unit => !groupStudied(state, unit, learnedIds)) };
}
/** One word total for a wordbook: the unique entries across its study groups. */
function wordbookEntryIds(study) { return new Set(study.groups.flatMap(unit => unit.entryIds)); }
function wordbookWordCount(study) { return wordbookEntryIds(study).size; }
function unitPath(book, unit, hierarchy) {
  const names = [unit.title]; const visited = new Set([unit.id]); let parent = unit.parentId;
  while (parent && !visited.has(parent)) {
    visited.add(parent); const row = hierarchy.find(item => item.id === parent);
    if (!row) break;
    names.unshift(row.title); parent = row.parentId;
  }
  return [book.title, ...names].join(' / ');
}
function descendants(unit, hierarchy) {
  const ids = new Set([unit.id]); let grew = true;
  while (grew) { grew = false; hierarchy.forEach(row => { if (ids.has(row.parentId) && !ids.has(row.id)) { ids.add(row.id); grew = true; } }); }
  return hierarchy.filter(row => ids.has(row.id));
}
const wordbookDescription = book => ({
  'ielts-vocabulary': 'Build topic vocabulary for clear IELTS writing and speaking.',
  'ielts-reading-keywords': 'Recognise key terms and paraphrases in reading passages.',
  'ielts-listening-vocabulary': 'Practise listening vocabulary across everyday and academic topics.',
  'ielts-listening-essentials': 'Strengthen essential listening words, phrases and irregular verbs.',
  'ielts-listening-practice-21': 'Prepare listening vocabulary in four tests, organised by part.',
  'ielts-listening-practice-20': 'Rehearse listening words and spelling through test-based groups.',
}[book.id] || book.description || 'Develop useful English vocabulary one group at a time.');
const studyLink = unit => `/vocabulary/wordbooks/${encodeURIComponent(unit.bookId)}/groups/${encodeURIComponent(unit.id)}/learn`;
const assessmentLink = unit => `/vocabulary/study?bookId=${encodeURIComponent(unit.bookId)}&unitId=${encodeURIComponent(unit.id)}&dueOnly=false`;
function editEntry(modalActions, entry = null) {
  modalActions.setEditingVocabularyId(entry?.id || null);
  modalActions.setVocabularySeed(entry || {});
  modalActions.openModal("vocabulary");
}
const savedDefinitionSense = entry => (entry.senses || []).find(sense => sense.definition?.trim());
function dateLabel(value) {
  return value && !Number.isNaN(new Date(value).getTime())
    ? new Date(value).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
      })
    : "Due now";
}

function VocabularyLayout({ children, ready = true, embedded = false, showNavigation = true }) {
  const location = useLocation();
  useVocabularyPosition(location.pathname + location.search + location.hash, ready);
  const Container = embedded ? 'div' : 'section';
  return (
    <Container className={`${embedded ? '' : 'view active '}vocabulary-view vocabulary-workbench`}>
      {!embedded && showNavigation ? <VocabularyNavigation /> : null}
      {children}
    </Container>
  );
}
function VocabularyStats({ values }) {
  return (
    <dl className="vocabulary-stats">
      {values.map(([title, value, action]) => {
        const display = typeof value === 'number' ? formatCount(value) : value;
        return (
          <div key={title}>
            <dt>{title}</dt>
            <dd>
              {action?.onClick ? (
                <button
                  type="button"
                  className="vocabulary-stat-button"
                  aria-label={`${title}: ${display}`}
                  aria-pressed={Boolean(action.pressed)}
                  onClick={action.onClick}
                >
                  {display}
                </button>
              ) : (
                display
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
function LeechBadge() {
  const [open, setOpen] = useState(false);
  const tip = 'Repeatedly missed word — practise Distinction or Cloze to clear.';
  return (
    <Tooltip.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          className="pill red vocabulary-leech-badge"
          aria-label="Leech: repeatedly missed word; click or hover for details"
          title={tip}
          onClick={() => setOpen((current) => !current)}
        >
          Leech
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" sideOffset={6}>
          {tip}
          <Tooltip.Arrow />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
function SelectField({ label: title, value, onChange, options }) {
  return (
    <FilterMenu
      label={title}
      value={value}
      onChange={onChange}
      options={options}
    />
  );
}

export function VocabularyWordsPage() { return <VocabularyWordsView />; }

export function VocabularyPage({ wordsOnly = false } = {}) {
  return wordsOnly ? <VocabularyWordsView /> : <VocabularyHomePage />;
}

function VocabularyHomePage() {
  const fb = useCoreFieldbook();
  const owner = accountId();
  const savedEntryIds = JSON.stringify((fb.state.vocabulary || []).filter(entry=>!entry.tags.includes('archived')).map(entry=>entry.id).sort());
  const catalogKey = JSON.stringify([owner,savedEntryIds]);
  const [catalogLoad, setCatalogLoad] = useState({key:catalogKey,status:fb.loadVocabularyCatalog?'loading':'ready'});
  const catalogStatus = fb.loadVocabularyCatalog ? catalogLoad.key===catalogKey ? catalogLoad.status : 'loading' : 'ready';
  const [retry, setRetry] = useState(0);
  const [practiceClock, setPracticeClock] = useState(0);
  useEffect(() => {
    if (!fb.loadVocabularyCatalog) return;
    let active = true; setCatalogLoad({key:catalogKey,status:'loading'});
    const entryIds = JSON.parse(savedEntryIds);
    Promise.all([
      fb.loadVocabularyCatalog(undefined, { force: retry > 0 }),
      entryIds.length
        ? typeof fb.ensureVocabularyTeaching === 'function'
          ? fb.ensureVocabularyTeaching([], { entryIds, force: retry > 0 })
          : loadReleasedVocabularyTeaching({entryIds,allowMissingEntryIds:true,force:retry>0})
        : Promise.resolve(),
    ]).then(([result]) => {
      if (active && accountId() === owner) setCatalogLoad({key:catalogKey,status:result===false?'error':'ready'});
    }, () => { if (active && accountId() === owner) setCatalogLoad({key:catalogKey,status:'error'}); });
    return () => { active = false; };
  }, [fb.loadVocabularyCatalog, fb.ensureVocabularyTeaching, catalogKey, retry]);
  const guidance = useMemo(()=>catalogStatus==='ready' ? getVocabularyHomePractice(fb.state) : {dueCards:[]},
    [fb.state,catalogStatus,fb.vocabularyCatalogRevision,owner,practiceClock]);
  useEffect(()=>{
    if (!guidance.nextChangeAt) return;
    const refresh = ()=>setPracticeClock(value=>value+1);
    const onVisible = ()=>{if(document.visibilityState==='visible') refresh();};
    const timer = window.setTimeout(refresh,Math.max(1,Math.min(Date.parse(guidance.nextChangeAt)-Date.now()+25,3600000)));
    window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',onVisible);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',onVisible);};
  },[guidance.nextChangeAt,practiceClock,owner]);
  const deviceSessions=useVocabularyLocalDrafts(owner);
  const saved = deviceSessions.drafts[0]?.session;
  const preferences = normalizeVocabularyPreferences(fb.state.settings?.vocabulary);
  const mode = preferences.mode === 'audio' ? 'definition' : preferences.mode;
  const dueCards = guidance.dueCards;
  const reviewMode = dueCards.some(card => card.mode === mode) ? mode : dueCards[0]?.mode || mode;
  const retries = useMemo(() => catalogStatus === 'ready' ? getVocabularyHomeRetries(fb.state) : [],
    [fb.state,catalogStatus,fb.vocabularyCatalogRevision]);
  const dueLink = mode => `/vocabulary/review?${new URLSearchParams({mode,dueOnly:'true',scheduledOnly:'true'})}`;
  const retryLink = mode => `/vocabulary/review?${new URLSearchParams({mode,wrongOnly:'true',dueOnly:'false'})}`;
  const due = dueCards.filter(card => card.mode === reviewMode);
  const dueTo = dueLink(reviewMode);
  const reviewLinks = (cards, makeLink) => VOCABULARY_PRACTICE_MODES.flatMap(({value,label}) => {
    const matching = cards.filter(card => card.mode === value);
    const count = value === 'dictation' ? oneQuestionPerWord(matching).length : matching.length;
    return count ? [<Link key={value} to={makeLink(value)}><span>{label}</span> <strong>{formatCount(count)}</strong></Link>] : [];
  });
  const dueLinks = reviewLinks(dueCards,dueLink);
  const retryLinks = reviewLinks(retries,retryLink);
  const nextLearning=useMemo(()=>nextHomeLearning(fb.state),[fb.state,fb.vocabularyCatalogRevision,practiceClock]);
  const nextTarget=nextLearning?.target;
  const selectedEntryIds=nextTarget?.entryIds||nextTarget?.cards?.map(card=>card.entryId)||[];
  const enrollment=nextTarget?{book:VOCABULARY_CATALOG.books.find(book=>book.id===nextTarget.bookId),study:bookStudy(fb.state,nextTarget.bookId)}:undefined;
  const nextGroup=enrollment?.study.groups.find(group=>group.id===nextTarget?.unitId);
  const nextLearningUrl=nextGroup?`${studyLink(nextGroup)}?${new URLSearchParams({batchSize:String(selectedEntryIds.length||nextTarget.batchSize),batch:String(nextTarget.selectionPolicy==='exact'?0:nextTarget.batchIndex||0),...(selectedEntryIds.length?{selectedEntryIds:JSON.stringify(selectedEntryIds)}:{})})}`:'/vocabulary/wordbooks';
  const suggestion = !saved && (!due.length || ['recovery','error'].includes(guidance.practice?.recommendation.reason || '')) ? guidance.practice : undefined;
  const showSuggestion = suggestion && (suggestion.recommendation.status==='ready' || !nextGroup);
  const learning = nextGroup && fb.state.wordbookProgress.find(row => row.bookId === nextGroup.bookId && row.unitId === nextGroup.id)?.learning;
  const resumeParams = new URLSearchParams({ resume: 'true', mode: saved?.mode || mode });
  if (saved)resumeParams.set('resumeSessionId',saved.id);
  if (saved?.planId) resumeParams.set('planId', saved.planId);
  let resumeTo = `/vocabulary/review?${resumeParams}`;
  if (saved?.selection && 'bookId' in saved.selection) {
    const params = new URLSearchParams({ bookId: saved.selection.bookId, unitId: saved.selection.unitId, mode: saved.mode, dueOnly: 'false', resume: 'true' });
    if (saved.selection.kind === 'learning-batch') {
      params.set('batch', String(saved.selection.batchIndex)); params.set('batchSize', String(saved.selection.batchSize)); params.set('batchCards', JSON.stringify(saved.selection.cards));
    }
    params.set('resumeSessionId',saved.id);
    if (saved.planId) params.set('planId', saved.planId);
    resumeTo = `/vocabulary/study?${params}`;
  }
  const href = due.length ? dueTo : nextLearningUrl;
  const action = due.length ? 'Review due words' : nextGroup ? learning?.viewedEntryIds?.length ? 'Continue learning' : 'Start learning' : 'Study wordbooks';
  const title = due.length ? 'Words due for review' : enrollment ? enrollment.book.title : 'Choose a wordbook';
  const savedMode = saved && VOCABULARY_PRACTICE_MODES.find(({value}) => value === saved.mode)?.label;
  const hasLearningHistory = ['vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities', 'vocabularySessions', 'wordbookProgress'].some(key => fb.state[key]?.length);
  const firstRun = catalogStatus === 'ready' && deviceSessions.ready && !saved && !fb.state.vocabulary.length && !fb.state.wordbookEnrollments?.length && !hasLearningHistory;
  if (firstRun) return <VocabularyLayout showNavigation={false}>
    <div className="page-tools"><h1>Vocabulary</h1></div>
    <section className="vocabulary-home-next" aria-label="Get started with vocabulary">
      <h2>Build your vocabulary</h2>
      <p>Choose a wordbook, then learn your first group. Your next learning and review tasks will appear here.</p>
      <Link className="btn primary" to="/vocabulary/wordbooks">Choose a wordbook<ArrowRight size={16} aria-hidden="true"/></Link>
    </section>
  </VocabularyLayout>;
  return <VocabularyLayout ready={catalogStatus !== 'loading'} showNavigation={false}>
    <div className="page-tools vocabulary-home-heading">
      <h1>Vocabulary</h1>
      <Link className="vocabulary-home-settings" to="/settings/vocabulary">Practice settings</Link>
    </div>
    <VocabularyNavigation />
    <section className={`vocabulary-home-next${saved ? ' has-draft' : showSuggestion ? ' has-recommendation' : ''}`} aria-label="Next vocabulary task">
      {saved ? <>
        <div>
          <h2>Saved practice</h2>
          <p>{plural(saved.cardIds.length, 'word')}{savedMode ? ` · ${savedMode}` : ''}</p>
        </div>
        <Link className="btn primary" to={resumeTo}>Continue practice<ArrowRight size={16} aria-hidden="true"/></Link>
      </> : showSuggestion ? <>
        <div className="vocabulary-home-word"><h2><Link to={`/vocabulary/entry/${encodeURIComponent(suggestion.entry.id)}?${new URLSearchParams({senseId:suggestion.sense.id,returnTo:'/vocabulary'})}`}>{suggestion.entry.term}</Link></h2>
        <p className="vocabulary-home-meaning">{suggestion.sense.definition}</p></div>
        <VocabularyNextPractice headingLevel={3} primaryAction recommendation={suggestion.recommendation} to={mode=>practiceUrl(suggestion.entry.id,suggestion.sense.id,{},'/vocabulary',mode)}/>
        {suggestion.recommendation.status==='waiting' ? <Link className="btn primary" to={nextLearningUrl}>{nextGroup?'Continue learning':'Study wordbooks'}<ArrowRight size={16} aria-hidden="true"/></Link> : null}
      </> : <>
        <h2>{catalogStatus==='ready'?title:'Your next vocabulary task'}</h2>
        {!due.length && nextGroup && catalogStatus==='ready' ? <p>{unitPath(enrollment.book, nextGroup, enrollment.study.hierarchy)} · {plural(selectedEntryIds.length || nextTarget.batchSize, 'new word')}</p> : null}
        {catalogStatus === 'loading' ? <PanelLoadingState message="Preparing your vocabulary recommendations..." /> : catalogStatus === 'error' ? <StateMessage kind="error" message="Vocabulary recommendations could not be loaded." onRetry={() => setRetry(value => value + 1)} /> : !due.length && nextLearning?.plan ? <TaskStartButton plan={nextLearning.plan}/> : <Link className="btn primary" to={href}>{action}<ArrowRight size={16} aria-hidden="true"/></Link>}
        {!due.length && nextGroup && suggestion?.recommendation.status==='waiting' ? <p className="vocabulary-muted vocabulary-home-waiting">Next saved-meaning practice: <time dateTime={suggestion.recommendation.dueAt}>{new Date(suggestion.recommendation.dueAt).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</time>.</p> : null}
      </>}
    </section>
    <ul className="vocabulary-home-summary" role="list" aria-label="Vocabulary summary">
      <li><div role="group" aria-label="Due cards" className="vocabulary-home-review-counts"><span>Due cards</span>{catalogStatus === 'ready'
        ? dueLinks.length ? dueLinks : <strong>0</strong>
        : <strong>…</strong>}</div></li>
      <li><div role="group" aria-label="Words to retry" className="vocabulary-home-review-counts"><span>Words to retry</span>{catalogStatus === 'ready'
        ? retryLinks.length ? retryLinks : <strong>0</strong>
        : <strong>…</strong>}</div></li>
      <li><span>Saved words</span><strong>{formatCount((fb.state.vocabulary || []).filter(entry => !entry.tags.includes('archived')).length)}</strong></li>
    </ul>
  </VocabularyLayout>;
}

function VocabularyWordsView({ wordsOnly = true } = {}) {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const modalActions = useModal();
  const location = useLocation();
  const [wordParams, setWordParams] = useVocabularySearchParams();
  const rawScope = wordParams.get('scope') || 'all';
  const scope = ['all', 'due', 'wrong', 'leech', 'archived'].includes(rawScope) ? rawScope : 'all';
  const urlSearch = wordParams.get('search') || '';
  const [searchInput, setSearchInput] = useState(urlSearch);
  const pendingSearch = useRef(null);
  const searchTimer = useRef(null);
  const setWordParamsRef = useRef(setWordParams);
  setWordParamsRef.current = setWordParams;
  const locationStateRef = useRef(location.state);
  locationStateRef.current = location.state;
  const flushSearch = useCallback(() => {
    if (searchTimer.current !== null) {
      window.clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }
    const nextValue = pendingSearch.current;
    if (nextValue === null) return;
    pendingSearch.current = null;
    setWordParamsRef.current(current => {
      const next = new URLSearchParams(current);
      if (!nextValue) next.delete('search');
      else next.set('search', nextValue);
      next.delete('page');
      return next;
    }, { replace: true, state: locationStateRef.current });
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
  const status = wordParams.get('status') || 'all';
  const source = wordParams.get('source') || 'all';
  const skill = wordParams.get('skill') || 'all';
  const readiness = wordParams.get('readiness') || 'all';
  const requestedPage = Number(wordParams.get('page') || 0);
  const [selected, setSelected] = useState(new Set());
  const [bulk, setBulk] = useState('familiar');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [pendingBulk, setPendingBulk] = useState(null);
  const bulkLock = useRef(false);
  const updateFilter = (key, value) => setWordParams(current => {
    const next = new URLSearchParams(current);
    if (!value || value === 'all') next.delete(key); else next.set(key, value);
    next.delete('page');
    return next;
  }, { replace: true, state: location.state });
  const setScope = value => updateFilter('scope', value);
  const setSearch = value => {
    setSearchInput(value);
    pendingSearch.current = value;
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      searchTimer.current = null;
      flushSearch();
    }, 250);
  };
  const setStatus = value => updateFilter('status', value);
  const setSource = value => updateFilter('source', value);
  const setSkill = value => updateFilter('skill', value);
  const setReadiness = value => updateFilter('readiness', value);
  const rememberReturn = entryId => rememberVocabularyPosition(location.pathname + location.search, `vocabulary-word-${entryId}`);
  const entries = useMemo(
    () => (fb.state.vocabulary || []).filter((entry) => !(entry.tags || []).includes("archived")),
    [fb.state.vocabulary, fb.state.vocabulary?.length],
  );
  const archivedEntries = useMemo(
    () => (fb.state.vocabulary || []).filter((entry) => (entry.tags || []).includes("archived")),
    [fb.state.vocabulary, fb.state.vocabulary?.length],
  );
  const masteryIndex = useMemo(
    () => createVocabularyMasteryIndex(fb.state),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
    ],
  );
  const dueCards = useMemo(
    () => getDueVocabularyReviewQueue(fb.state),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
      fb.state.vocabularySessions, fb.state.vocabularySessions?.length,
      fb.state.wordbookProgress, fb.state.wordbookProgress?.length,
      fb.vocabularyCatalogRevision,
    ],
  );
  const dueCount = dueCards.length;
  const dueEntryIds = useMemo(() => new Set(dueCards.map((card) => card.entryId)), [dueCards]);
  const wrongRows = useMemo(
    () => getActiveWrongWords(fb.state),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
    ],
  );
  const wrongCount = wrongRows.length;
  const wrongEntryIds = useMemo(() => new Set(wrongRows.map((row) => row.entryId)), [wrongRows]);
  const masteredCount = useMemo(
    () => entries.filter((entry) => masteryIndex.getMastery(entry.id).effective === "mastered").length,
    [entries, masteryIndex],
  );
  const scopeEntries = scope === 'archived' ? archivedEntries : entries;
  const deferredSearch = useDeferredValue(searchInput);
  const normalizedSearch = deferredSearch.toLowerCase().trim();
  const searchTextById = useMemo(() => {
    const map = new Map();
    for (const entry of scopeEntries) {
      map.set(
        entry.id,
        [entry.term, entry.meaning, entry.example, ...(entry.tags || [])]
          .join(" ")
          .toLowerCase(),
      );
    }
    return map;
  }, [scopeEntries]);
  const filtered = useMemo(
    () =>
      scopeEntries.filter((entry) => {
        if (scope === 'due' && !dueEntryIds.has(entry.id)) return false;
        if (scope === 'wrong' && !wrongEntryIds.has(entry.id)) return false;
        if (scope === 'leech') {
          const states = masteryIndex.statesByEntryId.get(entry.id) || [];
          if (!states.some((item) => isVocabularyLeech(item, fb.state))) return false;
        }
        if (normalizedSearch) {
          const text = searchTextById.get(entry.id) || '';
          if (!text.includes(normalizedSearch)) return false;
        }
        if (status !== "all" && masteryIndex.getMastery(entry.id).effective !== status) return false;
        if (source !== "all" && !(entry.sources || []).some((item) => item.type === source)) return false;
        if (skill !== "all" && !(entry.sources || []).some((item) => item.skill === skill || item.type === skill)) return false;
        if (readiness !== 'all') {
          const ready = Boolean(savedDefinitionSense(entry));
          if (readiness === 'ready' ? !ready : ready) return false;
        }
        return true;
      }),
    [scopeEntries, scope, dueEntryIds, wrongEntryIds, masteryIndex, fb.state.vocabularyEvidence, fb.state.vocabularyReviews, normalizedSearch, searchTextById, status, source, skill, readiness],
  );
  const filterKey = [scope,searchInput,status,source,skill,readiness].join('|');
  const maxPage = Math.max(0, Math.ceil(filtered.length / 100) - 1);
  const effectiveRequestedPage = searchInput !== urlSearch ? 0 : requestedPage;
  const page = Math.min(maxPage, Number.isInteger(effectiveRequestedPage) && effectiveRequestedPage >= 0 ? effectiveRequestedPage : 0);
  const setPage = value => setWordParams(current => { const next = new URLSearchParams(current); next.set('page', String(Math.max(0, Math.min(maxPage, value)))); return next; }, {replace:true,state:location.state});
  useEffect(() => { setSelected(new Set()); }, [filterKey, page]);
  useEffect(() => { if (pendingSearch.current === null && requestedPage !== page) setWordParams(current => { const next = new URLSearchParams(current); next.set('page', String(page)); return next; }, { replace: true, state: location.state }); }, [requestedPage, page, setWordParams]);
  const visibleEntries = useMemo(() => filtered.slice(page * 100, page * 100 + 100), [filtered, page]);
  const applyBulk = async (retry = false) => {
    const operation = retry ? pendingBulk : { ids: [...selected], status: bulk, owner: accountId() };
    if (bulkLock.current || !operation?.ids.length || operation.owner !== accountId()) return;
    setPendingBulk(operation);
    bulkLock.current = true; setBulkSaving(true); setBulkError('');
    const owner = accountId();
    const draft = cloneStateCollections(fb.stateRef.current, ['vocabularyStates']);
    operation.ids.forEach((id) => {
      const entry = draft.vocabulary.find((entry) => entry.id === id);
      (entry?.senses || []).forEach((sense) =>
        setVocabularyManualStatus(draft, id, operation.status, sense.id),
      );
    });
    try {
      let feedback = '';
      const options = { onError: message => { feedback = message; } };
      const saved = await (fb.saveVocabularyStatuses ? fb.saveVocabularyStatuses(operation.ids, operation.status, options) : fb.persistNow(draft, { ...options, collections: ['vocabularyStates'] }));
      if (accountId() !== owner) return;
      if (saved) { setPendingBulk(null); setSelected(new Set()); toast('Familiarity updated.'); }
      else setBulkError(`${feedback || 'Could not save familiarity.'} Your requested change is kept; retry saving.`);
    } catch { if (accountId() === owner) setBulkError('Could not save familiarity. Your requested change is kept; retry saving.'); }
    finally { bulkLock.current = false; if (accountId() === owner) setBulkSaving(false); }
  };
  const hasVocabulary = Boolean((fb.state.vocabulary || []).length || scope !== 'all');
  return (
    <TooltipProvider delayDuration={250}>
    <VocabularyLayout>
      <div className="page-tools">
        <h1>{wordsOnly ? "My words" : "Vocabulary workspace"}</h1>
        <div className="actions">
          <button
            type="button"
            className="btn line"
            onClick={() => modalActions.openModal("vocabularyImport")}
          >
            <Upload size={16} aria-hidden="true" />
            Import
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => editEntry(modalActions)}
          >
            <Plus size={16} aria-hidden="true" />
            Add vocabulary
          </button>
        </div>
      </div>
      <h2 className="vocabulary-section-title">My vocabulary</h2>
      <VocabularyStats
        values={[
          ["Entries", entries.length, {
            pressed: scope === 'all' && status === 'all',
            onClick: () => setWordParams(current => {
              const next = new URLSearchParams(current);
              next.delete('scope');
              next.delete('status');
              next.delete('page');
              return next;
            }, { replace: true, state: location.state }),
          }],
          ["Due cards", dueCount, {
            pressed: scope === 'due',
            onClick: () => setScope(scope === 'due' ? 'all' : 'due'),
          }],
          ["Words to retry", wrongCount, {
            pressed: scope === 'wrong',
            onClick: () => setScope(scope === 'wrong' ? 'all' : 'wrong'),
          }],
          ["Mastered", masteredCount, {
            pressed: status === 'mastered',
            onClick: () => setStatus(status === 'mastered' ? 'all' : 'mastered'),
          }],
        ]}
      />
      <div className="toolbar">
        <input
          className="search"
          aria-label="Search vocabulary"
          placeholder="Search vocabulary"
          value={searchInput}
          onChange={(event) => setSearch(event.target.value)}
          onBlur={flushSearch}
          onKeyDown={(event) => {
            if (event.key === 'Enter') flushSearch();
          }}
        />
        <SelectField
          label="Scope"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: 'Active words' },
            { value: 'due', label: 'Due' },
            { value: 'wrong', label: 'Wrong words' },
            { value: 'leech', label: 'Leech' },
            { value: 'archived', label: 'Archived' },
          ]}
        />
        <SelectField
          label="Practice readiness"
          value={readiness}
          onChange={setReadiness}
          options={[
            { value: 'all', label: 'All words' },
            { value: 'ready', label: 'Ready to practise' },
            { value: 'pending', label: 'Pending definition' },
          ]}
        />
        <SelectField
          label="Familiarity"
          value={status}
          onChange={setStatus}
          options={[
            { value: "all", label: "Any familiarity" },
            ...STATUS.map((value) => ({ value, label: label(value) })),
          ]}
        />
        <SelectField
          label="Source"
          value={source}
          onChange={setSource}
          options={[
            "all",
            "personal",
            "wordbook",
            "writing",
            "speaking",
            "assessment",
            "listening",
            "reading",
          ].map((value) => ({
            value,
            label: value === "all" ? "All sources" : label(value),
          }))}
        />
        <SelectField
          label="Skill"
          value={skill}
          onChange={setSkill}
          options={["all", "listening", "reading", "writing", "speaking"].map(
            (value) => ({
              value,
              label: value === "all" ? "All skills" : label(value),
            }),
          )}
        />
      </div>
      {bulkError && <div className="vocabulary-error" role="alert">{bulkError}<button type="button" className="btn line" disabled={bulkSaving} onClick={() => applyBulk(true)}>Retry familiarity save</button></div>}
      {filtered.length ? (
        <>
          <div className="vocabulary-selection">
            <label className="check-chip">
              <input
                type="checkbox"
                checked={visibleEntries.every((entry) => selected.has(entry.id))}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? new Set(visibleEntries.map((entry) => entry.id))
                      : new Set(),
                  )
                }
              />
              Select visible
            </label>
            {selected.size ? (
              <>
                <span>{selected.size} selected</span>
                <SelectField
                  label="Set familiarity"
                  value={bulk}
                  onChange={setBulk}
                  options={STATUS.map((value) => ({
                    value,
                    label: label(value),
                  }))}
                />
                <button className="btn line" type="button" disabled={bulkSaving || Boolean(pendingBulk && bulkError)} onClick={() => applyBulk()}>
                  <Check size={15} aria-hidden="true" />
                  {bulkSaving ? 'Saving…' : 'Apply'}
                </button>
              </>
            ) : null}
          </div>
          <div className="vocabulary-word-head" aria-hidden="true"><span /><span>Word</span><span>Meaning</span><span>Familiarity</span><span /><span /></div>
          <div className="vocabulary-table vocabulary-word-list" role="list">
            {visibleEntries.map((entry) => {
              const definedSense = savedDefinitionSense(entry);
              const pendingDefinition = !definedSense;
              const resolvedSense = resolveVocabularyLearningContext(entry).sense;
              const sense = resolvedSense?.definition?.trim() ? resolvedSense : definedSense || resolvedSense;
              const mastery = masteryIndex.getMastery(entry.id);
              const entryStates = masteryIndex.statesByEntryId.get(entry.id) || [];
              const wrong = entryStates.some((item) => item.wrong?.active);
              const leech = entryStates.some((item) => isVocabularyLeech(item, fb.state));
              const productiveRank = { none: 0, building: 1, verified: 2 };
              let productive = deriveProductiveUseStatus(entryStates[0], mastery);
              for (const item of entryStates) {
                const candidate = deriveProductiveUseStatus(item, masteryIndex.getMastery(entry.id, item.senseId));
                if (productiveRank[candidate] > productiveRank[productive]) productive = candidate;
              }
              // Below 741 px the default "New · automatic" status is implied and not repeated on every row.
              const plain = mastery.effective === "new" && !mastery.manual && !wrong && !leech && productive === 'none';
              return (
              <article
                className="vocabulary-word-row"
                role="listitem"
                key={entry.id}
              >
                <label className="check-chip vocabulary-row-select">
                  <input
                    type="checkbox"
                    aria-label={`Select ${entry.term}`}
                    checked={selected.has(entry.id)}
                    onChange={(event) =>
                      setSelected((current) => {
                        const next = new Set(current);
                        event.target.checked
                          ? next.add(entry.id)
                          : next.delete(entry.id);
                        return next;
                      })
                    }
                  />
                </label>
                <div className="vocabulary-word-term">
                  <Link
                    id={`vocabulary-word-${entry.id}`} onClick={() => rememberReturn(entry.id)} to={`/vocabulary/entry/${entry.id}?returnTo=${encodeURIComponent(location.pathname + location.search)}`}
                    className="vocabulary-term"
                  >
                    {entry.term}
                  </Link>
                </div>
                <p className={`vocabulary-word-meaning${pendingDefinition ? ' is-pending' : ''}`}>
                  {pendingDefinition ? <>
                    <span className="vocabulary-word-pending">Pending definition</span>
                    <span id={`vocabulary-definition-help-${entry.id}`}>Use Edit to add a meaning before practice.</span>
                  </> : <>
                    {vocabularyPartOfSpeech(sense?.pos) ? <small>{vocabularyPartOfSpeech(sense?.pos)}</small> : null}
                    {sense.definition}
                  </>}
                </p>
                <div className={`vocabulary-word-status${plain ? " is-plain" : ""}`}>
                  <span
                    className={`pill ${mastery.effective === "mastered" ? "green" : ""}`}
                    title={mastery.manual ? `System estimate: ${label(mastery.automatic)}` : undefined}
                  >
                    {label(mastery.effective)}{mastery.manual ? " · set by you" : ""}
                  </span>
                  {productive !== 'none' ? (
                    <span className={productive === 'verified' ? 'pill green' : 'pill'}>
                      {productive === 'verified' ? 'Productive: Verified' : 'Productive: Building'}
                    </span>
                  ) : null}
                  {leech ? <LeechBadge /> : null}
                  {wrong ? (
                    <Link className="vocabulary-wrong-link" to="/vocabulary/wrong">
                      Wrong word
                    </Link>
                  ) : null}
                </div>
                <div className="vocabulary-word-play">
                  <Pronunciation compact entry={entry} sense={sense || null} accent={normalizeVocabularyPreferences(fb.state.settings?.vocabulary).accent} />
                </div>
                <button
                  type="button"
                  className="icon-button vocabulary-word-edit"
                  aria-label={`Edit ${entry.term}`}
                  aria-describedby={pendingDefinition ? `vocabulary-definition-help-${entry.id}` : undefined}
                  title={pendingDefinition ? 'Add a meaning before practice' : 'Edit vocabulary'}
                  onClick={() => editEntry(modalActions, entry)}
                >
                  <Pencil size={16} aria-hidden="true" />
                </button>
              </article>
              );
            })}
          </div>
          {filtered.length > 100 ? <div className="vocabulary-selection"><button type="button" className="btn line" disabled={page === 0} onClick={() => setPage(page-1)}><ArrowLeft size={15} aria-hidden="true" />Previous</button><span>{formatCount(page*100+1)}–{formatCount(Math.min((page+1)*100,filtered.length))} of {formatCount(filtered.length)}</span><button type="button" className="btn line" disabled={(page+1)*100>=filtered.length} onClick={() => setPage(page+1)}>Next<ArrowRight size={15} aria-hidden="true" /></button></div> : null}
        </>
      ) : (
        <StateMessage
          message={
            hasVocabulary
              ? "No vocabulary matches these filters."
              : "No vocabulary saved yet."
          }
        >
          <button type="button" className="btn line" onClick={() => {
            if (!hasVocabulary) editEntry(modalActions);
            else {
              if (searchTimer.current !== null) {
                window.clearTimeout(searchTimer.current);
                searchTimer.current = null;
              }
              pendingSearch.current = null;
              setSearchInput('');
              setWordParams(current => { const next = new URLSearchParams(current); ['scope','search','status','source','skill','readiness','page'].forEach(key => next.delete(key)); return next; }, { replace: true, state: location.state });
            }
          }}>{hasVocabulary ? "Clear filters" : "Add vocabulary"}</button>
        </StateMessage>
      )}
    </VocabularyLayout>
    </TooltipProvider>
  );
}

export function VocabularyWordbooksPage() {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const [params] = useVocabularySearchParams();
  const { bookId: pathBookId } = normalizeVocabularyScope(useParams());
  const [selectedBook, setSelectedBook] = useState(pathBookId || params.get("bookId") || "");
  useEffect(() => { setSelectedBook(pathBookId || params.get("bookId") || ""); }, [pathBookId, params]);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [joining, setJoining] = useState("");
  const loadRef = useRef(fb.loadVocabularyCatalog);
  loadRef.current = fb.loadVocabularyCatalog;
  const request = useRef(0);
  const loadCatalog = async (id) => {
    if (!loadRef.current) return true;
    const generation = ++request.current;
    setCatalogBusy(true);
    setCatalogError("");
    try {
      const result = await loadRef.current(id || undefined);
      if (generation !== request.current) return false;
      if (result === false || result?.error) {
        setCatalogError(
          result?.error?.message ||
            result?.error ||
            "Catalog could not be loaded. Local starter content is available.",
        );
        return false;
      }
      return true;
    } catch (failure) {
      if (generation === request.current)
        setCatalogError(
          failure instanceof Error
            ? failure.message
            : "Catalog could not be loaded. Local starter content is available.",
        );
      return false;
    } finally {
      if (generation === request.current) setCatalogBusy(false);
    }
  };
  useEffect(() => {
    loadCatalog(selectedBook);
    return () => {
      request.current++;
    };
  }, [selectedBook]);
  const allBooks = useMemo(
    () => books(fb.state),
    [fb.state.vocabulary, fb.state.vocabulary?.length, fb.vocabularyCatalogRevision, catalogBusy],
  );
  const book = allBooks.find((item) => item.id === selectedBook);
  const enrolled = (id) =>
    (fb.state.wordbookEnrollments || []).some((item) => item.bookId === id);
  const join = async (id) => {
    if (joining) return;
    setJoining(id);
    try {
      await loadCatalog(id);
      const draft = cloneStateCollections(fb.stateRef.current, ['wordbookEnrollments', 'vocabulary', 'vocabularyStates']);
      enrollWordbook(draft, id);
      if (await fb.persistNow(draft)) toast("Wordbook added.");
      else setCatalogError("Wordbook could not be saved. Retry adding it.");
    } catch {
      setCatalogError("Wordbook could not be saved. Retry adding it.");
    } finally {
      setJoining("");
    }
  };
  const masteryIndex = useMemo(
    () => createVocabularyMasteryIndex(fb.state),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
    ],
  );
  const learnedIds = useMemo(
    () => getLearnedVocabularyIds(fb.state),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularySessions, fb.state.vocabularySessions?.length,
      fb.state.wordbookProgress, fb.state.wordbookProgress?.length,
      fb.vocabularyCatalogRevision, catalogBusy,
    ],
  );
  const study = useMemo(
    () => (book ? bookStudy(fb.state, book.id, learnedIds) : null),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
      fb.state.vocabularySessions, fb.state.vocabularySessions?.length,
      fb.state.vocabularyGroupAttempts, fb.state.vocabularyGroupAttempts?.length,
      fb.state.wordbookProgress, fb.state.wordbookProgress?.length,
      fb.vocabularyCatalogRevision, catalogBusy, book, learnedIds,
    ],
  );
  const groupRow = (unit) => {
    const groupStatus = vocabularyGroupProgress(fb.state, unit, learnedIds);
    const mastered = unit.studyEntryIds.filter(id => masteryIndex.getMastery(id).effective === "mastered").length;
    return <article className="vocabulary-study-group" key={unit.id} id={`group-${unit.id}`}>
      <div><h3>{unit.title}</h3><p className="vocabulary-group-path">{unitPath(book, unit, study.hierarchy)}</p>
        {unit.entryIds.length ? <><p>{plural(unit.entryIds.length, 'word')} · {unit.studyEntryIds.length ? `${groupStatus} · ${formatCount(mastered)} mastered` : "Archived · Excluded from study"}</p>{unit.archivedCount && unit.studyEntryIds.length ? <p className="vocabulary-muted">{formatCount(unit.archivedCount)} archived {unit.archivedCount === 1 ? "word" : "words"} excluded from study</p> : null}</>
          : <p className="vocabulary-muted">{unit.totalSourceWords ? `${plural(unit.totalSourceWords, 'source word')} | ` : ""}Content pending</p>}
      </div>
      <div className="actions"><Link className="btn text" to={`/vocabulary/wordbooks/${encodeURIComponent(book.id)}/groups/${encodeURIComponent(unit.id)}/words`}>View words</Link>{unit.studyEntryIds.length && enrolled(book.id) ? <Link className="btn text" to={assessmentLink(unit)}>Start assessment</Link> : null}{unit.studyEntryIds.length && enrolled(book.id) ? <Link className="btn primary" to={studyLink(unit)} aria-label={`Learn words: ${unitPath(book, unit, study.hierarchy)}`}>Learn words<ArrowRight size={15} aria-hidden="true" /></Link> : null}</div>
    </article>;
  };
  const chapter = (unit) => {
    const children = study.hierarchy.filter(row => row.parentId === unit.id);
    if (!children.length) return groupRow(unit);
    const rows = descendants(unit, study.hierarchy);
    const ids = new Set(rows.flatMap(row => row.entryIds));
    const groups = study.groups.filter(group => group.studyEntryIds.length && rows.some(row => row.id === group.id));
    const completed = groups.filter(group => groupStudied(fb.state, group, learnedIds)).length;
    const nextInside = groups.some(group => group.id === study.next?.id);
    const next = groups.find(group => !groupStudied(fb.state, group, learnedIds));
    return <details className="vocabulary-study-chapter" id={`chapter-${encodeURIComponent(unit.id)}`} key={unit.id} open={nextInside || undefined}>
      <summary><span><strong>{unit.title}</strong><small>{ids.size ? `${plural(ids.size, 'word')} · ${formatCount(completed)}/${formatCount(groups.length)} groups studied` : `${unit.totalSourceWords ? `${plural(unit.totalSourceWords, 'source word')} | ` : ""}Content pending`}</small></span><ChevronDown className="vocabulary-chapter-chevron" size={20} aria-hidden="true" /></summary>
      <div className="vocabulary-chapter-body">
        {next && enrolled(book.id) ? <Link className="btn text" to={studyLink(next)}>Continue chapter <ArrowRight size={15} aria-hidden="true" /></Link> : null}
        {children.map(chapter)}
      </div>
    </details>;
  };
  return <VocabularyLayout ready={!catalogBusy}>
    <div className="page-tools"><div><h1>Wordbook study</h1><p className="vocabulary-muted">Your wordbooks and chapter progress.</p></div>
    </div>
    {catalogBusy ? <PanelLoadingState message="Loading catalog..." onRetry={() => loadCatalog(selectedBook)} retryLabel="Retry catalog" /> : null}
    {catalogError ? <StateMessage kind="error" message={catalogError} onRetry={() => loadCatalog(selectedBook)} retryLabel="Retry catalog" retryDisabled={catalogBusy} /> : null}
    {book ? <>
      <VocabularyBackLink fallback="/vocabulary/wordbooks"/>
      <div className="vocabulary-study-heading"><div><span className="vocabulary-eyebrow">Your wordbook</span><h2>{book.title}</h2><p>{wordbookDescription(book)}</p>
        <p className="vocabulary-muted">{plural(wordbookWordCount(study), 'word')} · {plural(study.hierarchy.filter(unit => unit.kind === "chapter").length, 'chapter')} · {plural(study.groups.length, 'group')}</p>
        <p>{formatCount(study.studied.length)}/{formatCount(study.available.length)} available groups studied</p>
      </div><div className="vocabulary-continue">
        {enrolled(book.id) ? study.next ? <><p className="vocabulary-group-path">{unitPath(book, study.next, study.hierarchy)}</p><Link className="btn primary" to={studyLink(study.next)}>{study.studied.length === study.available.length ? "Study again" : study.studied.length ? "Continue study" : "Start first group"}<ArrowRight size={16} aria-hidden="true" /></Link><small>{plural(study.next.studyEntryIds.length, 'word')} · Learn, then assess</small></> : study.studied.length ? <><p>All groups studied.</p><Link className="btn line" to={studyLink(study.available[0])}>Study again</Link></> : <p className="vocabulary-muted">{study.groups.some(group => group.entryIds.length) ? "All available words are archived. Restore a word to study this book." : "Study will be available when group content is loaded."}</p>
          : <button type="button" className="btn primary" disabled={Boolean(joining) || catalogBusy || !study.available.length} onClick={() => join(book.id)}><Plus size={15} aria-hidden="true" />Add wordbook</button>}
      </div></div>
      <p className="vocabulary-muted">Studied means you submitted an answer for every active word, not necessarily a correct answer. Foundation mastery tracks spaced meaning, listening and spelling successes separately.</p>
      <div className="vocabulary-study-chapters">{study.hierarchy.filter(unit => !unit.parentId || !study.hierarchy.some(parent => parent.id === unit.parentId)).map(chapter)}</div>
      {!study.hierarchy.length && !catalogBusy && !catalogError ? <StateMessage message="No chapters available yet." /> : null}

    </> : <>
      <div className="vocabulary-books">{allBooks.map(item => {
        const progress = bookStudy(fb.state, item.id, learnedIds);
        return <article className="vocabulary-book" key={item.id}><header><BookOpen size={22} aria-hidden="true"/><h2>{item.title}</h2></header><div className="vocabulary-book-content"><p>{wordbookDescription(item)}</p>
          <div className="vocabulary-muted">{plural(wordbookWordCount(progress), 'word')} · {plural(progress.hierarchy.filter(unit => unit.kind === "chapter").length, 'chapter')} · {plural(progress.groups.length, 'group')}</div>
          {enrolled(item.id) ? <div className="vocabulary-muted">{formatCount(progress.studied.length)}/{formatCount(progress.available.length)} groups studied</div> : null}
          </div><footer className="actions"><Link className="btn line" aria-label={`Open chapters: ${item.title}`} to={`/vocabulary/wordbooks/${encodeURIComponent(item.id)}`}>Open chapters<ArrowRight size={15} aria-hidden="true" /></Link>
            {!enrolled(item.id) ? <button type="button" className="btn primary" disabled={!item.entryIds.length || Boolean(joining) || catalogBusy} onClick={() => join(item.id)}><Plus size={15} aria-hidden="true" />Add</button>
              : progress.next ? <Link className="btn primary" to={studyLink(progress.next)}>{progress.studied.length ? "Continue study" : "Start study"}<ArrowRight size={15} aria-hidden="true" /></Link> : progress.studied.length ? <span className="pill green">All groups studied</span> : <span className="pill">{progress.groups.some(group => group.entryIds.length) ? "Words archived" : "Content pending"}</span>}
          </footer></article>;
      })}</div>
      {!allBooks.length && !catalogBusy && !catalogError ? <StateMessage message="No wordbooks available yet." /> : null}
    </>}
  </VocabularyLayout>;
}

export { VocabularyEntryPage } from './VocabularyEntryPage';

export function VocabularyProgressPage({ since: selectedSince, embedded = false }: { since?: number; embedded?: boolean } = {}) {
  const Heading = embedded ? 'h2' : 'h1';
  const SectionHeading = embedded ? 'h3' : 'h2';
  const fb = useCoreFieldbook();
  const [params, setParams] = useVocabularySearchParams();
  const range = ['7', '30', '90', 'all'].includes(params.get('range')) ? params.get('range') : '30';
  const since = selectedSince ?? progressRangeStart(range);
  const states = fb.state.vocabularyStates || [];
  const entries = fb.state.vocabulary || [];
  const evidence = fb.state.vocabularyEvidence || [];
  const masteryIndex = useMemo(
    () => createVocabularyMasteryIndex(fb.state),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
    ],
  );
  const learnedIds = useMemo(
    () => getLearnedVocabularyIds(fb.state),
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularySessions, fb.state.vocabularySessions?.length,
      fb.state.wordbookProgress, fb.state.wordbookProgress?.length,
      fb.vocabularyCatalogRevision,
    ],
  );
  const results = useMemo(
    () => getVocabularyPracticeResults(fb.state, since),
    [fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length, fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length, since],
  );
  const { practisedCount, successRate } = useMemo(() => {
    const practised = new Set();
    let assessedCount = 0;
    let successCount = 0;
    for (const row of results) {
      practised.add(row.entryId);
      if (row.result === 'success' || row.result === 'failure' || row.result === 'partial') {
        assessedCount += 1;
        if (row.result === 'success') successCount += 1;
      }
    }
    return {
      practisedCount: practised.size,
      successRate: assessedCount ? Math.round(successCount / assessedCount * 100) : 0,
    };
  }, [results]);
  const dueCount = useMemo(
    () => getDueVocabularyReviewQueue(fb.state).length,
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
      fb.state.vocabularySessions, fb.state.vocabularySessions?.length,
      fb.state.wordbookProgress, fb.state.wordbookProgress?.length,
      fb.vocabularyCatalogRevision,
    ],
  );
  const wrongCount = useMemo(
    () => getActiveWrongWords(fb.state).length,
    [
      fb.state.vocabulary, fb.state.vocabulary?.length,
      fb.state.vocabularyStates, fb.state.vocabularyStates?.length,
      fb.state.vocabularyEvidence, fb.state.vocabularyEvidence?.length,
      fb.state.vocabularyReviews, fb.state.vocabularyReviews?.length,
    ],
  );
  const statusCounts = useMemo(() => {
    const counts = Object.fromEntries(STATUS.map(status => [status, 0]));
    for (const entry of entries) {
      const effective = masteryIndex.getMastery(entry.id).effective;
      if (effective in counts) counts[effective] += 1;
    }
    return counts;
  }, [entries, masteryIndex]);
  const pendingEvidenceCount = useMemo(
    () => evidence.filter((item) => item.verification === "pending" || item.result === "pending").length,
    [evidence],
  );
  const enrolledBookProgress = useMemo(() => {
    const enrolledIds = new Set((fb.state.wordbookEnrollments || []).map(item => item.bookId));
    return books(fb.state)
      .filter((book) => enrolledIds.has(book.id))
      .map((book) => {
        const progress = bookStudy(fb.state, book.id, learnedIds);
        const words = wordbookEntryIds(progress);
        let mastered = 0;
        for (const id of words) {
          if (masteryIndex.getMastery(id).effective === "mastered") mastered += 1;
        }
        return { book, progress, completed: progress.studiedIds.size, totalWords: words.size, mastered };
      });
  }, [fb.state.vocabulary, fb.state.wordbookEnrollments, fb.state.vocabularyReviews, fb.state.vocabularySessions, fb.state.vocabularyGroupAttempts, fb.state.wordbookProgress, fb.vocabularyCatalogRevision, learnedIds, masteryIndex]);
  return (
    <VocabularyLayout embedded={embedded}>
      <div className="page-tools">
        <Heading>{embedded ? 'Vocabulary activity' : 'Vocabulary progress'}</Heading>
        {!embedded ? <FilterMenu label="Time range" value={range} onChange={value => setParams(current => { const next = new URLSearchParams(current); next.set('range', value); return next; }, { replace: true })} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'all', label: 'All time' }]} /> : null}
      </div>
      <VocabularyStats values={[["Practice results", results.length], ["Words practised", practisedCount], ["Success rate", `${successRate}%`], ["Due cards", dueCount]]} />
      <SectionHeading className="vocabulary-section-title">Wordbook progress · All time</SectionHeading>
      <p className="vocabulary-muted">Studied counts submitted answers, including mistakes. Mastered tracks spaced meaning, listening and spelling successes; usage is separate.</p>
      <div className="vocabulary-table">
        {enrolledBookProgress.map(({ book, progress, completed, totalWords, mastered }) => (
              <div className="vocabulary-unit vocabulary-book-progress" key={book.id}>
                <Link to={`/vocabulary/wordbooks?bookId=${book.id}`}>
                  {book.title}
                </Link>
                <span>
                  Studied {formatCount(completed)}/{formatCount(totalWords)} words · {formatCount(progress.studied.length)}/{formatCount(progress.available.length)} groups
                </span>
                <span>
                  Mastered {formatCount(mastered)}/{formatCount(totalWords)} words
                </span>
                <progress aria-label={`${book.title} studied words`} max={Math.max(1, totalWords)} value={Math.min(completed, totalWords)} />
              </div>
        ))}
      </div>
      <details className="vocabulary-progress-detail">
        <summary><SectionHeading>Familiarity</SectionHeading></summary>
      <SectionHeading className="vocabulary-section-title">Current vocabulary · All time</SectionHeading>
      <VocabularyStats
        values={[
          ["Entries", entries.length],
          ["Mastered words", statusCounts.mastered],
          ["Words to retry", wrongCount],
          ["Awaiting verification", pendingEvidenceCount],
        ]}
      />
      <p className="vocabulary-muted">Current totals across all time. Due cards include review modes for words you have already studied.</p>
      <div className="vocabulary-status-breakdown">
        {STATUS.map((status) => (
          <div key={status}>
            <span>{label(status)}</span>
            <strong>
              {formatCount(statusCounts[status])}
            </strong>
          </div>
        ))}
      </div>
        <p className="vocabulary-muted">Success rate counts assessed results in this range. Results awaiting feedback are excluded.</p>
      </details>
      <details className="vocabulary-progress-detail">
        <summary><SectionHeading>Learning dimensions · All time</SectionHeading></summary>
      <div className="vocabulary-progress-table">
        <div className="vocabulary-progress-head">
          <span>Dimension</span>
          <span>Successes</span>
          <span>Failures</span>
          <span>Due</span>
        </div>
        {DIMENSIONS.map((dimension) => {
          const rows = states
            .map((item) => item.dimensions?.[dimension])
            .filter(Boolean);
          return (
            <div key={dimension}>
              <strong>{label(dimension)}</strong>
              <span>
                {formatCount(rows.reduce((sum, item) => sum + (item.successes || 0), 0))}
              </span>
              <span>
                {formatCount(rows.reduce((sum, item) => sum + (item.failures || 0), 0))}
              </span>
              <span>
                {formatCount(
                  rows.filter(
                    (item) =>
                      item.nextReviewAt &&
                      new Date(item.nextReviewAt) <= new Date(),
                  ).length,
                )}
              </span>
            </div>
          );
        })}
      </div>
      </details>
      <details className="vocabulary-progress-detail">
        <summary><SectionHeading>Recent practice results</SectionHeading></summary>
      {results.length ? (
        <div className="vocabulary-evidence">
          {results.slice(0, 10)
            .map((item, index) => (
              <div key={item.id || index}>
                <Link to={`/vocabulary/entry/${item.entryId}`}>
                  {masteryIndex.entriesById.get(item.entryId)?.term ||
                    "Vocabulary entry"}
                </Link>
                <span>{label(item.mode || item.dimension)}</span>
                <span>{label(item.result || item.verification)}</span>
                <small>{item.occurredAt || item.createdAt ? dateLabel(item.occurredAt || item.createdAt) : 'Source date unavailable'}</small>
              </div>
            ))}
        </div>
      ) : (
        <StateMessage message="No vocabulary practice results in this range." />
      )}
        <Link className="btn line" to="/vocabulary/history">View vocabulary history</Link>
      </details>
    </VocabularyLayout>
  );
}

export function VocabularyHistoryPage() {
  const fb = useCoreFieldbook();
  const location = useLocation();
  const owner=accountId();
  const [historyParams, setHistoryParams] = useVocabularySearchParams();
  const rawSource = historyParams.get('source') || 'all';
  const source = ['all', 'planned', 'automatic', 'manual', 'self-directed'].includes(rawSource) ? rawSource : 'all';
  const rawPage = Number(historyParams.get('page') || 0);
  const page = Number.isInteger(rawPage) && rawPage >= 0 ? rawPage : 0;
  const setSource = (value) => setHistoryParams(current => {
    const next = new URLSearchParams(current);
    if (!value || value === 'all') next.delete('source');
    else next.set('source', value);
    next.delete('page');
    return next;
  }, { replace: true, state: location.state });
  const setPage = (value) => setHistoryParams(current => {
    const next = new URLSearchParams(current);
    const resolved = Math.max(0, typeof value === 'function' ? value(page) : value);
    if (resolved === 0) next.delete('page');
    else next.set('page', String(resolved));
    return next;
  }, { replace: true, state: location.state });
  const [revision,setRevision]=useState(0);
  const [loaded,setLoaded]=useState(null),[error,setError]=useState('');
  const requestKey=JSON.stringify([owner,source,page,revision]);
  useEffect(()=>{
    if(!fb.loadVocabularyHistoryPage)return;
    let active=true;setError('');
    void fb.loadVocabularyHistoryPage({source,offset:page*20,limit:20}).then(result=>{if(active)setLoaded({key:requestKey,...result});},()=>{if(active)setError('History could not be loaded. Your saved results are unchanged.');});
    return()=>{active=false;};
  },[fb.loadVocabularyHistoryPage,requestKey]);
  const local=[...(fb.state.vocabularySessions||[])].filter(log=>source==='all'||(source==='self-directed'?!log.planId:source==='planned'?Boolean(log.planId):log.sourceSnapshot?.origin===source)).sort((a,b)=>String(b.submittedAt).localeCompare(String(a.submittedAt)));
  const ready=!fb.loadVocabularyHistoryPage||loaded?.key===requestKey;
  const sessions=fb.loadVocabularyHistoryPage?(ready?loaded.rows:[]):local.slice(page*20,(page+1)*20);
  const total=fb.loadVocabularyHistoryPage?(ready?loaded.total:0):local.length;
  const pages=Math.max(1,Math.ceil(total/20));
  return <VocabularyLayout><div className="page-tools vocabulary-history-tools"><h1>Vocabulary history</h1>
    <label className="vocabulary-history-source">Session source<ThemedSelectField aria-label="Session source" value={source} onValueChange={value=>setSource(value)}><option value="all">All sources</option><option value="planned">All planned reviews</option><option value="automatic">System arranged</option><option value="manual">User arranged</option><option value="self-directed">Self-directed</option></ThemedSelectField></label><Link className="btn line" to="/vocabulary/review">Review vocabulary</Link></div>
    {error?<StateMessage kind="error" message={error} onRetry={()=>setRevision(value=>value+1)}/>:!ready?<PanelLoadingState message="Loading history…"/>:sessions.length ? <div className="vocabulary-history-list">{sessions.map(log => {
      const bookId = log.selection?.bookId || log.filter?.bookId;
      const unitId = log.selection?.unitId || log.filter?.unitId;
      const total = log.summary?.total ?? log.results?.length ?? 0;
      const results=log.results||[];
      const summary = log.summary || {correct:results.filter(row=>row.result==='success').length,incorrect:results.filter(row=>['failure','partial'].includes(row.result)).length,pending:results.filter(row=>row.result==='pending').length};
      const validDate = log.submittedAt && Number.isFinite(Date.parse(log.submittedAt));
      return <Link className="vocabulary-history-row" key={log.id} to={`/vocabulary/history/${encodeURIComponent(log.id)}`}>
        <div className="vocabulary-history-main"><strong>{label(log.mode)} · {bookId && unitId ? groupPath(bookId,unitId) || 'Wordbook assessment' : log.selection?.kind === 'retry' ? 'Mistake retry' : 'Vocabulary review'}</strong><span>{log.sourceSnapshot?.origin==='manual'?'User arranged':log.sourceSnapshot?.origin==='automatic'?'System arranged':log.planId?'Planned review':'Self-directed'} · <time dateTime={validDate ? log.submittedAt : undefined}>{validDate ? new Date(log.submittedAt).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : 'Submission date unavailable'}</time></span></div>
        <div className="vocabulary-history-summary"><strong>{total} {total===1?'word':'words'}</strong><small>{log.mode === 'audio' ? 'Listening activity · No mastery assessment' : `${summary.correct || 0} correct · ${summary.incorrect || 0} incorrect`}</small>{log.mode !== 'audio' && summary.pending ? <small>{summary.pending} awaiting feedback</small> : null}</div><ArrowRight size={16} aria-hidden="true" />
      </Link>;
    })}</div> : <StateMessage message="Your submitted vocabulary sessions will appear here." />}
    {ready&&!error&&pages>1&&<nav className="vocabulary-history-pagination" aria-label="Vocabulary history pages"><button type="button" className="btn line" disabled={!page} onClick={()=>setPage(value=>value-1)}>Previous page</button><span>Page {page+1} of {pages} · {plural(total,'session')}</span><button type="button" className="btn line" disabled={page+1>=pages} onClick={()=>setPage(value=>value+1)}>Next page</button></nav>}
  </VocabularyLayout>;
}
