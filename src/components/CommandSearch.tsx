import { isGuideRoute } from '../features/guides/routes';
import { regionalSpellingForms } from '../domain/vocabulary/spelling';
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Headphones, Library, NotebookTabs, PencilLine, Search, UserRound } from 'lucide-react';
import { ModalFrame } from './ModalFrame';
import { useCoreFieldbook } from '../context/useCoreFieldbook';
import { useModal } from '../context/ModalContext';
import { navigateWithPracticeGuard } from '../lib/practiceNavigation';
import { moduleFor, workspaceModules } from './workspaceNavigation';
import { useAccountRequirements } from './AccountDataBoundary';
import { InlineLoadingState } from './AsyncState';
import { displayName, formatDate } from '../lib/format';
import { VOCABULARY_CATALOG } from '../domain/vocabulary/catalog';
import { loadExamCatalog } from '../storage/examCatalog';
import type { ExamCatalog } from '../domain/exam/types';

const COMMAND_SEARCH_MODULES = ['productive', 'vocabulary', 'receptive'] as const;
const COMMAND_SEARCH_BANKS = ['writing', 'speaking'] as const;
const EMPTY_MODULES: readonly ('productive' | 'vocabulary' | 'receptive')[] = [];
const EMPTY_BANKS: readonly ('writing' | 'speaking')[] = [];
const EMPTY_SEARCH_ITEMS: SearchItem[] = [];
const MAX_COMMAND_RESULTS = 12;


type IconComponent = ComponentType<{ size?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>;

type SearchItem = {
  id: string;
  path: string;
  title: string;
  kind: string;
  searchText?: string;
  Icon: IconComponent;
  run: () => void;
};

/** Exam attempts are stored by paper id; search shows the paper, mode, score and date instead. */
export function examAttemptTitle(row: { skill?: string; sourceId?: string; mode?: string; score?: number; total?: number; completedAt?: string; updatedAt?: string }) {
  const paper = /^cambridge:(\d+):(\d+)$/.exec(String(row.sourceId || ''));
  const name = paper ? `Cambridge IELTS ${paper[1]} · Test ${paper[2]}` : `${row.skill === 'listening' ? 'Listening' : 'Reading'} paper`;
  const when = row.completedAt || row.updatedAt;
  const score = typeof row.score === 'number' && row.total ? ` · ${row.score}/${row.total}` : '';
  return `${name} ${row.mode === 'mock' ? 'mock test' : 'practice'}${score}${when ? ` · ${formatDate(when, false)}` : ''}`;
}

export function CommandSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const fb = useCoreFieldbook();
  const { activeSkill, setSkill, chooseQuestion, setSelectedTopicId, state: fbState, vocabularyCatalogRevision } = fb;
  const catalogRevision = vocabularyCatalogRevision ?? 0;
  const { setViewedSession, openModal } = useModal();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const searching = Boolean(query.trim());
  const [debouncedSearching, setDebouncedSearching] = useState(false);
  const [examCatalogs, setExamCatalogs] = useState<{ reading: ExamCatalog | null; listening: ExamCatalog | null }>({ reading: null, listening: null });
  const [catalogRetry, setCatalogRetry] = useState(0);
  const catalogCycleRef = useRef('');
  useEffect(() => {
    if (!searching) {
      setDebouncedSearching(false);
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearching(true), 200);
    return () => window.clearTimeout(timer);
  }, [searching, query]);
  useEffect(() => {
    if (!open) {
      catalogCycleRef.current = '';
      return;
    }
    if (!searching) return;
    const cycleKey = `${open}:${catalogRetry}`;
    if (catalogCycleRef.current === cycleKey) return;
    catalogCycleRef.current = cycleKey;
    let active = true;
    void Promise.all([
      Promise.resolve(loadExamCatalog('reading')).catch(() => null),
      Promise.resolve(loadExamCatalog('listening')).catch(() => null),
    ]).then(([reading, listening]) => {
      if (!active) return;
      setExamCatalogs({
        reading: reading && typeof reading === 'object' ? reading : null,
        listening: listening && typeof listening === 'object' ? listening : null,
      });
    });
    return () => {
      active = false;
    };
  }, [open, searching, catalogRetry]);
  const requirementModules = useMemo(
    () => (debouncedSearching ? [...COMMAND_SEARCH_MODULES] : [...EMPTY_MODULES]),
    [debouncedSearching],
  );
  const requirementBanks = useMemo(
    () => (debouncedSearching ? [...COMMAND_SEARCH_BANKS] : [...EMPTY_BANKS]),
    [debouncedSearching],
  );
  const requirements = useAccountRequirements({ modules: requirementModules, banks: requirementBanks });
  const retrySearch = () => {
    catalogCycleRef.current = '';
    setCatalogRetry((value) => value + 1);
    requirements.retry();
  };

  const { primaryNavItems, secondaryNavItems } = useMemo(() => {
    const toNavItem = ([title, path, Icon]: [string, string, IconComponent]): SearchItem => ({
      id: path,
      path,
      title,
      kind: 'Page',
      searchText: `${title} Page`.toLowerCase(),
      Icon,
      run: () => {
        const module = moduleFor(path.split('?')[0], path.includes('?') ? path.slice(path.indexOf('?')) : '', activeSkill);
        if (!isGuideRoute(path) && ['writing', 'speaking', 'reading', 'listening'].includes(module)) setSkill(module, path);
        else navigate(path);
      },
    });
    const primaryRaw: [string, string, IconComponent][] = workspaceModules.map(({ label, to, Icon }) => [label, to, Icon]);
    const secondaryRaw: [string, string, IconComponent][] = [
      ['Listening lessons', '/listening/learn', Headphones], ['Reading lessons', '/reading/learn', BookOpen],
      ['Speaking lessons', '/speak/learn', BookOpen], ['Vocabulary lessons', '/vocabulary/learn', BookOpen],
      ['Listening review', '/listening/review', Headphones],
      ['Reading review', '/reading/review', BookOpen], ['Writing questions', '/write/questions', Library],
      ['Writing practice', '/write', PencilLine],
      ['Speaking questions', '/speak/questions', Library], ['Writing review', '/review?skill=writing', BookOpen], ['Speaking review', '/review?skill=speaking', BookOpen],
      ['Stories', '/stories', NotebookTabs], ['Vocabulary words', '/vocabulary/words', Library], ['Vocabulary wordbooks', '/vocabulary/wordbooks', Library],
      ['Vocabulary history', '/vocabulary/history', BookOpen], ['Vocabulary review', '/vocabulary/review', BookOpen], ['Account', '/settings/account', UserRound],
    ];
    return {
      primaryNavItems: primaryRaw.map(toNavItem),
      secondaryNavItems: secondaryRaw.map(toNavItem),
    };
  }, [activeSkill, setSkill, navigate]);

  const questionItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    return ((fbState.questions || []) as { id: string; name: string }[]).map((q) => {
      const title = displayName(q.name);
      return { id: `w:${q.id}`, path: '/write', title, kind: 'Writing question', searchText: `${title} Writing question`.toLowerCase(), Icon: PencilLine, run: () => { setSkill('writing', '/write'); chooseQuestion(q.id); } };
    });
  }, [open, searching, fbState.questions, setSkill, chooseQuestion]);

  const topicItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    return ((fbState.speakingTopics || []) as { id: string; title: string }[]).map((q) => ({
      id: `s:${q.id}`, path: `/speak/topics/${q.id}`, title: q.title, kind: 'Speaking topic', searchText: `${q.title} Speaking topic`.toLowerCase(), Icon: Library, run: () => { setSelectedTopicId(q.id); setSkill('speaking', `/speak/topics/${q.id}`); },
    }));
  }, [open, searching, fbState.speakingTopics, setSelectedTopicId, setSkill]);

  const attemptItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    return ((fbState.sessions || []) as { id: string; name: string }[]).map((s) => {
      const title = displayName(s.name);
      return { id: `a:${s.id}`, path: '', title, kind: 'Your attempt', searchText: `${title} Your attempt`.toLowerCase(), Icon: BookOpen, run: () => { setViewedSession(s); openModal('history'); } };
    });
  }, [open, searching, fbState.sessions, setViewedSession, openModal]);

  const examAttemptItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    return ((fbState.examAttempts || []) as { id: string; skill?: string; status?: string; sourceId?: string; mode?: string; score?: number; total?: number; completedAt?: string; updatedAt?: string }[]).filter(row => row.status === 'completed').map(row => {
      const skill = row.skill === 'reading' ? 'reading' : 'listening';
      const title = examAttemptTitle(row);
      const kind = `${skill === 'reading' ? 'Reading' : 'Listening'} attempt`;
      return { id: `exam:${row.id}`, path: `/${skill}/review/${encodeURIComponent(row.id)}`, title, kind, searchText: `${title} ${kind}`.toLowerCase(), Icon: skill === 'reading' ? BookOpen : Headphones, run: () => setSkill(skill, `/${skill}/review/${encodeURIComponent(row.id)}`) };
    });
  }, [open, searching, fbState.examAttempts, setSkill]);

  const examSectionItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    const results: SearchItem[] = [];
    for (const defaultSkill of ['reading', 'listening'] as const) {
      const catalog = examCatalogs[defaultSkill];
      if (!catalog) continue;
      const papersById = new Map((catalog.papers || []).map((paper) => [paper.id, paper]));
      const passagesBySection = new Map<string, string[]>();
      for (const passage of catalog.passages || []) {
        const list = passagesBySection.get(passage.sectionId) || [];
        if (passage.title) list.push(passage.title);
        passagesBySection.set(passage.sectionId, list);
      }
      for (const section of catalog.sections || []) {
        const skill = section.skill === 'reading' || section.skill === 'listening' ? section.skill : defaultSkill;
        const paper = papersById.get(section.paperId);
        const passageTitles = passagesBySection.get(section.id) || [];
        const paperLabel = paper ? (paper.book && paper.test ? `Cambridge IELTS ${paper.book} · Test ${paper.test}` : paper.title || '') : '';
        const title = section.title || passageTitles[0] || (paperLabel ? `${paperLabel} · Part ${section.part}` : `${skill === 'reading' ? 'Reading' : 'Listening'} section`);
        const kind = [skill === 'reading' ? 'Reading passage' : 'Listening section', paperLabel, section.part ? `Part ${section.part}` : ''].filter(Boolean).join(' · ');
        const path = `/${skill}/${encodeURIComponent(section.id)}`;
        results.push({
          id: `exam-sec:${skill}:${section.id}`,
          path,
          title,
          kind,
          searchText: [title, ...passageTitles, paperLabel, paper?.title, skill, 'Cambridge', 'passage', 'section'].filter(Boolean).join(' ').toLowerCase(),
          Icon: skill === 'reading' ? BookOpen : Headphones,
          run: () => setSkill(skill, path),
        });
      }
    }
    return results;
  }, [open, searching, examCatalogs, setSkill]);

  const vocabularyItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    return ((fbState.vocabulary || []) as { id: string; term: string; meaning?: string; tags?: string[]; senses?: { definition?: string; synonyms?: string[] }[] }[]).filter(p => !p.tags?.includes('archived')).map((p) => {
      const senses = Array.isArray(p.senses) ? p.senses : [];
      const definitions = senses.map((sense) => sense?.definition).filter(Boolean) as string[];
      const synonyms = senses.flatMap((sense) => (Array.isArray(sense?.synonyms) ? sense.synonyms : [])).filter(Boolean) as string[];
      const meaning = p.meaning || definitions[0] || '';
      const shortMeaning = meaning.length > 56 ? `${meaning.slice(0, 53)}...` : meaning;
      const path = `/vocabulary/entry/${encodeURIComponent(p.id)}`;
      return {
        id: `v:${p.id}`,
        path,
        title: p.term,
        kind: shortMeaning ? `Vocabulary · ${shortMeaning}` : 'Vocabulary entry',
        searchText: [p.term, p.meaning, ...definitions, ...synonyms, ...regionalSpellingForms(p.term, senses[0]), 'Vocabulary entry'].filter(Boolean).join(' ').toLowerCase(),
        Icon: BookOpen,
        run: () => navigate(path),
      };
    });
  }, [open, searching, fbState.vocabulary, navigate]);

  const wordbookItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    if (catalogRevision < 0) return EMPTY_SEARCH_ITEMS;
    const books = (VOCABULARY_CATALOG.books || []) as { id: string; title: string; skill?: string }[];
    const units = (VOCABULARY_CATALOG.units || []) as { id: string; bookId: string; parentId?: string | null; title: string; kind?: string }[];
    const booksById = new Map(books.map((book) => [book.id, book]));
    const unitsById = new Map(units.map((unit) => [unit.id, unit]));
    const bookEntries: SearchItem[] = books.map((book) => {
      const path = `/vocabulary/wordbooks/${encodeURIComponent(book.id)}`;
      return {
        id: `wb:${book.id}`,
        path,
        title: book.title,
        kind: 'Wordbook',
        searchText: [book.title, book.skill, 'Wordbook'].filter(Boolean).join(' ').toLowerCase(),
        Icon: Library,
        run: () => navigate(path),
      };
    });
    const unitEntries: SearchItem[] = units.map((unit) => {
      const book = booksById.get(unit.bookId);
      const parent = unit.parentId ? unitsById.get(unit.parentId) : undefined;
      const path = unit.kind === 'chapter'
        ? `/vocabulary/wordbooks/${encodeURIComponent(unit.bookId)}#chapter-${encodeURIComponent(unit.id)}`
        : `/vocabulary/wordbooks/${encodeURIComponent(unit.bookId)}/groups/${encodeURIComponent(unit.id)}/words`;
      const kind = [book?.title, parent?.title, unit.kind === 'chapter' ? 'Wordbook chapter' : 'Wordbook group'].filter(Boolean).join(' · ');
      return {
        id: `wu:${unit.bookId}:${unit.id}`,
        path,
        title: unit.title,
        kind,
        searchText: [unit.title, parent?.title, 'Wordbook group', 'unit'].filter(Boolean).join(' ').toLowerCase(),
        Icon: BookOpen,
        run: () => navigate(path),
      };
    });
    return [...bookEntries, ...unitEntries];
  }, [open, searching, catalogRevision, navigate]);

  const storyItems = useMemo<SearchItem[]>(() => {
    if (!open || !searching) return EMPTY_SEARCH_ITEMS;
    return ((fbState.stories || []) as { id: string; title?: string; event?: string; people?: string; place?: string; time?: string; feeling?: string; tags?: string[] }[]).map((story) => {
      const title = story.title || story.event || 'Speaking story';
      const path = `/stories?story=${encodeURIComponent(story.id)}`;
      return {
        id: `story:${story.id}`,
        path,
        title,
        kind: 'Speaking story',
        searchText: [story.title, story.event, story.people, story.place, story.time, story.feeling, ...(Array.isArray(story.tags) ? story.tags : []), 'Speaking story'].filter(Boolean).join(' ').toLowerCase(),
        Icon: NotebookTabs,
        run: () => setSkill('speaking', path),
      };
    });
  }, [open, searching, fbState.stories, setSkill]);

  const trimmedQuery = query.trim().toLowerCase();
  const tokens = useMemo(() => trimmedQuery.split(/\s+/).filter(Boolean), [trimmedQuery]);
  const items = useMemo<SearchItem[]>(() => {
    if (!tokens.length) return [...primaryNavItems, ...secondaryNavItems];
    const buckets = [
      primaryNavItems,
      questionItems,
      topicItems,
      attemptItems,
      examAttemptItems,
      examSectionItems,
      vocabularyItems,
      wordbookItems,
      storyItems,
      secondaryNavItems,
    ]
      .map((category) => category.filter((item) => {
        const text = item.searchText || `${item.title} ${item.kind}`.toLowerCase();
        return tokens.every((token) => text.includes(token));
      }))
      .filter((bucket) => bucket.length > 0);
    const matches: SearchItem[] = [];
    for (let depth = 0; matches.length < MAX_COMMAND_RESULTS; depth += 1) {
      let added = false;
      for (const bucket of buckets) {
        if (depth < bucket.length) {
          matches.push(bucket[depth]);
          added = true;
          if (matches.length >= MAX_COMMAND_RESULTS) return matches;
        }
      }
      if (!added) break;
    }
    return matches;
  }, [primaryNavItems, questionItems, topicItems, attemptItems, examAttemptItems, examSectionItems, vocabularyItems, wordbookItems, storyItems, secondaryNavItems, tokens]);
  const activeIndex = Math.min(selected, Math.max(0, items.length - 1));
  useEffect(() => { document.getElementById(`command-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' }); }, [activeIndex, query, items.length]);
  const choose = (item: SearchItem) => { onClose(); if (item.path) navigateWithPracticeGuard(item.path, item.run); else item.run(); };
  return <ModalFrame open={open} onClose={onClose} title="Search Fieldbook"><div className="modal command-modal">
    <div className="command-input"><Search size={20} aria-hidden="true" /><input autoFocus role="combobox" aria-autocomplete="list" aria-expanded={items.length > 0} aria-label="Search Fieldbook" placeholder="Search your workspace" value={query} onChange={(e) => { setQuery(e.target.value); setSelected(0); }} aria-controls={items.length > 0 ? 'command-results' : undefined} aria-activedescendant={items[activeIndex] ? `command-${activeIndex}` : undefined} onKeyDown={(e) => {
      if (e.defaultPrevented || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); setSelected(Math.max(0, Math.min(activeIndex + 1, items.length - 1))); }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSelected(Math.max(activeIndex - 1, 0)); }
      if (e.key === 'Enter' && items[activeIndex]) { e.preventDefault(); choose(items[activeIndex]); }
    }} /></div>
    {requirements.error ? <div className="command-load-state"><p role="alert">{requirements.error}</p><button type="button" className="btn line" onClick={retrySearch}>Retry search</button></div> : !requirements.ready && <div className="command-load-state"><InlineLoadingState message="Loading workspace results..." onRetry={retrySearch} retryLabel="Retry search" /></div>}
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{requirements.ready ? (items.length ? `${items.length} ${items.length === 1 ? 'result' : 'results'}` : 'No matching results.') : ''}</p>
    {items.length ? <div className="command-results" id="command-results" role="listbox" aria-label="Search results" aria-busy={!requirements.ready}>{items.map((item, index) => <button type="button" role="option" tabIndex={-1} aria-selected={activeIndex === index} id={`command-${index}`} key={item.id} onMouseEnter={() => setSelected(index)} onClick={() => choose(item)}><item.Icon size={18} aria-hidden="true" /><span>{item.title}<small>{item.kind}</small></span></button>)}</div> : requirements.ready ? <div className="command-results"><div className="empty">No matching results.</div></div> : null}
  </div></ModalFrame>;
}
