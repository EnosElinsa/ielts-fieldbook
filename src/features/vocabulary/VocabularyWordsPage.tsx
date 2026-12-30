import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { regionalSpellingForms } from '../../domain/vocabulary/spelling';
import { ArrowLeft, ArrowRight, Check, Pencil, Plus, Upload } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { StateMessage } from '../../components/AsyncState';
import { TooltipProvider } from '../../components/IconButton';
import { FilterMenu } from '../../components/ui';
import { cloneCollections } from '../../lib/cloneCollections';
import { accountId } from '../../storage/remote';
import {
  deriveProductiveUseStatus,
  getActiveWrongWords,
  isVocabularyLeech,
  setVocabularyManualStatus,
  type VocabularyStatus,
} from '../../domain/vocabulary';
import { resolveVocabularyLearningContext } from '../../domain/vocabulary/context';
import { vocabularyPartOfSpeech } from '../../domain/vocabulary/dictionaryPresentation';
import { createVocabularyMasteryIndex } from '../../domain/vocabulary/mastery';
import { normalizeVocabularyPreferences } from '../../domain/vocabulary/preferences';
import { getDueVocabularyReviewQueue } from '../../domain/vocabulary/progress';
import { formatCount } from '../../lib/format';
import { Pronunciation } from './Pronunciation';
import { VocabularyLink as Link } from './VocabularyRouteLink';
import { LeechBadge, VocabularyLayout, VocabularyStats, editEntry } from './VocabularyShared';
import { STATUS, label, savedDefinitionSense } from './vocabularyCatalogView';
import { rememberVocabularyPosition, useVocabularySearchParams } from './vocabularyNavigation';
import '../../styles/vocabulary.css';
import '../../styles/vocabulary-workbench.css';
import '../../styles/vocabulary-collection-list.css';

export function VocabularyWordsPage() {
  return <VocabularyWordsView />;
}

export function VocabularyWordsView({ wordsOnly = true }: { wordsOnly?: boolean } = {}) {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const modalActions = useModal();
  const location = useLocation();
  const [wordParams, setWordParams] = useVocabularySearchParams();
  const rawScope = wordParams.get('scope') || 'all';
  const scope = ['all', 'due', 'wrong', 'leech', 'archived'].includes(rawScope) ? rawScope : 'all';
  const urlSearch = wordParams.get('search') || '';
  const [searchInput, setSearchInput] = useState(urlSearch);
  const pendingSearch = useRef<string | null>(null);
  const searchTimer = useRef<number | null>(null);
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
    setWordParamsRef.current(
      (current) => {
        const next = new URLSearchParams(current);
        if (!nextValue) next.delete('search');
        else next.set('search', nextValue);
        next.delete('page');
        return next;
      },
      { replace: true, state: locationStateRef.current },
    );
  }, []);
  useEffect(() => {
    if (pendingSearch.current === null) setSearchInput(urlSearch);
  }, [urlSearch]);
  useEffect(
    () => () => {
      if (searchTimer.current !== null) {
        window.clearTimeout(searchTimer.current);
        searchTimer.current = null;
      }
      pendingSearch.current = null;
    },
    [],
  );
  const status = wordParams.get('status') || 'all';
  const source = wordParams.get('source') || 'all';
  const skill = wordParams.get('skill') || 'all';
  const readiness = wordParams.get('readiness') || 'all';
  const requestedPage = Number(wordParams.get('page') || 0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulk, setBulk] = useState<VocabularyStatus>('familiar');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [pendingBulk, setPendingBulk] = useState<{
    ids: string[];
    status: VocabularyStatus;
    owner: string | null;
  } | null>(null);
  const bulkLock = useRef(false);
  const updateFilter = (key: string, value: string) =>
    setWordParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (!value || value === 'all') next.delete(key);
        else next.set(key, value);
        next.delete('page');
        return next;
      },
      { replace: true, state: location.state },
    );
  const setScope = (value: string) => updateFilter('scope', value);
  const setSearch = (value: string) => {
    setSearchInput(value);
    pendingSearch.current = value;
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      searchTimer.current = null;
      flushSearch();
    }, 250);
  };
  const setStatus = (value: string) => updateFilter('status', value);
  const setSource = (value: string) => updateFilter('source', value);
  const setSkill = (value: string) => updateFilter('skill', value);
  const setReadiness = (value: string) => updateFilter('readiness', value);
  const rememberReturn = (entryId: string) =>
    rememberVocabularyPosition(location.pathname + location.search, `vocabulary-word-${entryId}`);
  const { vocabularyCatalogRevision } = fb;
  const {
    vocabulary: rawVocabulary,
    vocabularyStates: rawStates,
    vocabularyEvidence: rawEvidence,
    vocabularyReviews: rawReviews,
    vocabularySessions: rawSessions,
    wordbookProgress: rawWordbookProgress,
  } = fb.state;
  const entries = useMemo(
    () => (rawVocabulary || []).filter((entry) => !(entry.tags || []).includes('archived')),
    [rawVocabulary],
  );
  const archivedEntries = useMemo(
    () => (rawVocabulary || []).filter((entry) => (entry.tags || []).includes('archived')),
    [rawVocabulary],
  );
  const masteryIndex = useMemo(
    () =>
      createVocabularyMasteryIndex({
        vocabulary: rawVocabulary,
        vocabularyStates: rawStates,
        vocabularyEvidence: rawEvidence,
        vocabularyReviews: rawReviews,
      }),
    [rawVocabulary, rawStates, rawEvidence, rawReviews],
  );
  const dueCards = useMemo(() => {
    void vocabularyCatalogRevision;
    return getDueVocabularyReviewQueue({
      vocabulary: rawVocabulary,
      vocabularyStates: rawStates,
      vocabularyEvidence: rawEvidence,
      vocabularyReviews: rawReviews,
      vocabularySessions: rawSessions,
      wordbookProgress: rawWordbookProgress,
    });
  }, [
    rawVocabulary,
    rawStates,
    rawEvidence,
    rawReviews,
    rawSessions,
    rawWordbookProgress,
    vocabularyCatalogRevision,
  ]);
  const dueCount = dueCards.length;
  const dueEntryIds = useMemo(() => new Set(dueCards.map((card) => card.entryId)), [dueCards]);
  const wrongRows = useMemo(
    () =>
      getActiveWrongWords({
        vocabulary: rawVocabulary,
        vocabularyStates: rawStates,
        vocabularyEvidence: rawEvidence,
        vocabularyReviews: rawReviews,
      }),
    [rawVocabulary, rawStates, rawEvidence, rawReviews],
  );
  const wrongCount = wrongRows.length;
  const wrongEntryIds = useMemo(() => new Set(wrongRows.map((row) => row.entryId)), [wrongRows]);
  const masteredCount = useMemo(
    () => entries.filter((entry) => masteryIndex.getMastery(entry.id).effective === 'mastered').length,
    [entries, masteryIndex],
  );
  const scopeEntries = scope === 'archived' ? archivedEntries : entries;
  const deferredSearch = useDeferredValue(searchInput);
  const normalizedSearch = deferredSearch.toLowerCase().trim();
  const searchTextById = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of scopeEntries) {
      map.set(
        entry.id,
        [entry.term, entry.meaning, entry.example, ...(entry.tags || []), ...regionalSpellingForms(entry.term, entry.senses?.[0])].join(' ').toLowerCase(),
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
        if (status !== 'all' && masteryIndex.getMastery(entry.id).effective !== status) return false;
        if (source !== 'all' && !(entry.sources || []).some((item) => item.type === source)) {
          return false;
        }
        if (
          skill !== 'all' &&
          !(entry.sources || []).some((item) => item.skill === skill || item.type === skill)
        ) {
          return false;
        }
        if (readiness !== 'all') {
          const ready = Boolean(savedDefinitionSense(entry));
          if (readiness === 'ready' ? !ready : ready) return false;
        }
        return true;
      }),
    [
      scopeEntries,
      scope,
      dueEntryIds,
      wrongEntryIds,
      masteryIndex,
      fb.state,
      normalizedSearch,
      searchTextById,
      status,
      source,
      skill,
      readiness,
    ],
  );
  const filterKey = [scope, searchInput, status, source, skill, readiness].join('|');
  const maxPage = Math.max(0, Math.ceil(filtered.length / 100) - 1);
  const effectiveRequestedPage = searchInput !== urlSearch ? 0 : requestedPage;
  const page = Math.min(
    maxPage,
    Number.isInteger(effectiveRequestedPage) && effectiveRequestedPage >= 0
      ? effectiveRequestedPage
      : 0,
  );
  const setPage = (value: number) =>
    setWordParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('page', String(Math.max(0, Math.min(maxPage, value))));
        return next;
      },
      { replace: true, state: location.state },
    );
  useEffect(() => {
    setSelected(new Set());
  }, [filterKey, page]);
  useEffect(() => {
    if (pendingSearch.current === null && requestedPage !== page) {
      setWordParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set('page', String(page));
          return next;
        },
        { replace: true, state: location.state },
      );
    }
  }, [requestedPage, page, setWordParams, location.state]);
  const visibleEntries = useMemo(() => filtered.slice(page * 100, page * 100 + 100), [filtered, page]);
  const applyBulk = async (retry = false) => {
    const operation = retry ? pendingBulk : { ids: [...selected], status: bulk, owner: accountId() };
    if (bulkLock.current || !operation?.ids.length || operation.owner !== accountId()) return;
    setPendingBulk(operation);
    bulkLock.current = true;
    setBulkSaving(true);
    setBulkError('');
    const owner = accountId();
    const draft = cloneCollections(fb.stateRef.current, ['vocabularyStates']);
    operation.ids.forEach((id) => {
      const entry = draft.vocabulary.find((row) => row.id === id);
      (entry?.senses || []).forEach((sense) =>
        setVocabularyManualStatus(draft, id, operation.status, sense.id),
      );
    });
    try {
      let feedback = '';
      const options = {
        onError: (message: string) => {
          feedback = message;
        },
      };
      const saved = await (fb.saveVocabularyStatuses
        ? fb.saveVocabularyStatuses(operation.ids, operation.status, options)
        : fb.persistNow(draft, { ...options, collections: ['vocabularyStates'] }));
      if (accountId() !== owner) return;
      if (saved) {
        setPendingBulk(null);
        setSelected(new Set());
        toast('Familiarity updated.');
      } else {
        setBulkError(
          `${feedback || 'Could not save familiarity.'} Your requested change is kept; retry saving.`,
        );
      }
    } catch {
      if (accountId() === owner) {
        setBulkError('Could not save familiarity. Your requested change is kept; retry saving.');
      }
    } finally {
      bulkLock.current = false;
      if (accountId() === owner) setBulkSaving(false);
    }
  };
  const title = wordsOnly ? 'My words' : 'Vocabulary workspace';
  const actions = (
    <>
      <button type="button" className="btn line" onClick={() => modalActions.openModal('vocabularyImport')}>
        <Upload size={16} aria-hidden="true" />
        Import
      </button>
      <button type="button" className="btn primary" onClick={() => editEntry(modalActions)}>
        <Plus size={16} aria-hidden="true" />
        Add vocabulary
      </button>
    </>
  );
  const filteredView = searchInput || [scope, status, source, skill, readiness].some(value => value !== 'all');
  if (!rawVocabulary?.length && !filteredView) {
    return (
      <VocabularyLayout>
        <div className="page-tools"><h1>{title}</h1></div>
        <StateMessage message="No vocabulary saved yet.">{actions}</StateMessage>
      </VocabularyLayout>
    );
  }
  return (
    <TooltipProvider delayDuration={250}>
      <VocabularyLayout>
        <div className="page-tools">
          <h1>{title}</h1>
          <div className="actions">{actions}</div>
        </div>
        <h2 className="vocabulary-section-title">My vocabulary</h2>
        <VocabularyStats
          values={[
            [
              'Entries',
              entries.length,
              {
                pressed: scope === 'all' && status === 'all',
                onClick: () =>
                  setWordParams(
                    (current) => {
                      const next = new URLSearchParams(current);
                      next.delete('scope');
                      next.delete('status');
                      next.delete('page');
                      return next;
                    },
                    { replace: true, state: location.state },
                  ),
              },
            ],
            [
              'Due cards',
              dueCount,
              {
                pressed: scope === 'due',
                onClick: () => setScope(scope === 'due' ? 'all' : 'due'),
              },
            ],
            [
              'Words to retry',
              wrongCount,
              {
                pressed: scope === 'wrong',
                onClick: () => setScope(scope === 'wrong' ? 'all' : 'wrong'),
              },
            ],
            [
              'Mastered',
              masteredCount,
              {
                pressed: status === 'mastered',
                onClick: () => setStatus(status === 'mastered' ? 'all' : 'mastered'),
              },
            ],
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
          <FilterMenu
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
          <FilterMenu
            label="Practice readiness"
            value={readiness}
            onChange={setReadiness}
            options={[
              { value: 'all', label: 'All words' },
              { value: 'ready', label: 'Ready to practise' },
              { value: 'pending', label: 'Pending definition' },
            ]}
          />
          <FilterMenu
            label="Familiarity"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'all', label: 'Any familiarity' },
              ...STATUS.map((value) => ({ value, label: label(value) })),
            ]}
          />
          <FilterMenu
            label="Source"
            value={source}
            onChange={setSource}
            options={[
              'all',
              'personal',
              'wordbook',
              'writing',
              'speaking',
              'assessment',
              'listening',
              'reading',
            ].map((value) => ({
              value,
              label: value === 'all' ? 'All sources' : label(value),
            }))}
          />
          <FilterMenu
            label="Skill"
            value={skill}
            onChange={setSkill}
            options={['all', 'listening', 'reading', 'writing', 'speaking'].map((value) => ({
              value,
              label: value === 'all' ? 'All skills' : label(value),
            }))}
          />
        </div>
        {bulkError && (
          <div className="vocabulary-error" role="alert">
            {bulkError}
            <button
              type="button"
              className="btn line"
              disabled={bulkSaving}
              onClick={() => void applyBulk(true)}
            >
              Retry familiarity save
            </button>
          </div>
        )}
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
                  <FilterMenu
                    label="Set familiarity"
                    value={bulk}
                    onChange={(value) => setBulk(value as VocabularyStatus)}
                    options={STATUS.map((value) => ({
                      value,
                      label: label(value),
                    }))}
                  />
                  <button
                    className="btn line"
                    type="button"
                    disabled={bulkSaving || Boolean(pendingBulk && bulkError)}
                    onClick={() => void applyBulk()}
                  >
                    <Check size={15} aria-hidden="true" />
                    {bulkSaving ? 'Saving…' : 'Apply'}
                  </button>
                </>
              ) : null}
            </div>
            <div className="vocabulary-word-head" aria-hidden="true">
              <span />
              <span>Word</span>
              <span>Meaning</span>
              <span>Familiarity</span>
              <span />
              <span />
            </div>
            <div className="vocabulary-table vocabulary-word-list" role="list">
              {visibleEntries.map((entry) => {
                const definedSense = savedDefinitionSense(entry);
                const pendingDefinition = !definedSense;
                const resolvedSense = resolveVocabularyLearningContext(entry).sense;
                const sense = resolvedSense?.definition?.trim()
                  ? resolvedSense
                  : definedSense || resolvedSense;
                const mastery = masteryIndex.getMastery(entry.id);
                const entryStates = masteryIndex.statesByEntryId.get(entry.id) || [];
                const wrong = entryStates.some((item) => item.wrong?.active);
                const leech = entryStates.some((item) => isVocabularyLeech(item, fb.state));
                const productiveRank = { none: 0, building: 1, verified: 2 } as const;
                let productive = deriveProductiveUseStatus(entryStates[0], mastery);
                for (const item of entryStates) {
                  const candidate = deriveProductiveUseStatus(
                    item,
                    masteryIndex.getMastery(entry.id, item.senseId),
                  );
                  if (productiveRank[candidate] > productiveRank[productive]) {
                    productive = candidate;
                  }
                }
                // Below 741 px the default "New · automatic" status is implied and not repeated on every row.
                const plain =
                  mastery.effective === 'new' &&
                  !mastery.manual &&
                  !wrong &&
                  !leech &&
                  productive === 'none';
                return (
                  <article className="vocabulary-word-row" role="listitem" key={entry.id}>
                    <label className="check-chip vocabulary-row-select">
                      <input
                        type="checkbox"
                        aria-label={`Select ${entry.term}`}
                        checked={selected.has(entry.id)}
                        onChange={(event) =>
                          setSelected((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(entry.id);
                            else next.delete(entry.id);
                            return next;
                          })
                        }
                      />
                    </label>
                    <div className="vocabulary-word-term">
                      <Link
                        id={`vocabulary-word-${entry.id}`}
                        onClick={() => rememberReturn(entry.id)}
                        to={`/vocabulary/entry/${entry.id}?returnTo=${encodeURIComponent(location.pathname + location.search)}`}
                        className="vocabulary-term"
                      >
                        {entry.term}
                      </Link>
                    </div>
                    <p className={`vocabulary-word-meaning${pendingDefinition ? ' is-pending' : ''}`}>
                      {pendingDefinition ? (
                        <>
                          <span className="vocabulary-word-pending">Pending definition</span>
                          <span id={`vocabulary-definition-help-${entry.id}`}>
                            Use Edit to add a meaning before practice.
                          </span>
                        </>
                      ) : (
                        <>
                          {vocabularyPartOfSpeech(sense?.pos) ? (
                            <small>{vocabularyPartOfSpeech(sense?.pos)}</small>
                          ) : null}
                          {sense?.definition}
                        </>
                      )}
                    </p>
                    <div className={`vocabulary-word-status${plain ? ' is-plain' : ''}`}>
                      <span
                        className={`pill ${mastery.effective === 'mastered' ? 'green' : ''}`}
                        title={
                          mastery.manual
                            ? `System estimate: ${label(mastery.automatic)}`
                            : undefined
                        }
                      >
                        {label(mastery.effective)}
                        {mastery.manual ? ' · set by you' : ''}
                      </span>
                      {productive !== 'none' ? (
                        <span className={productive === 'verified' ? 'pill green' : 'pill'}>
                          {productive === 'verified'
                            ? 'Productive: Verified'
                            : 'Productive: Building'}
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
                      <Pronunciation
                        compact
                        entry={entry}
                        sense={sense || null}
                        accent={normalizeVocabularyPreferences(fb.state.settings?.vocabulary).accent}
                      />
                    </div>
                    <button
                      type="button"
                      className="icon-button vocabulary-word-edit"
                      aria-label={`Edit ${entry.term}`}
                      aria-describedby={
                        pendingDefinition ? `vocabulary-definition-help-${entry.id}` : undefined
                      }
                      title={pendingDefinition ? 'Add a meaning before practice' : 'Edit vocabulary'}
                      onClick={() => editEntry(modalActions, entry)}
                    >
                      <Pencil size={16} aria-hidden="true" />
                    </button>
                  </article>
                );
              })}
            </div>
            {filtered.length > 100 ? (
              <div className="vocabulary-selection">
                <button
                  type="button"
                  className="btn line"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                  Previous
                </button>
                <span>
                  {formatCount(page * 100 + 1)}–{formatCount(Math.min((page + 1) * 100, filtered.length))} of{' '}
                  {formatCount(filtered.length)}
                </span>
                <button
                  type="button"
                  className="btn line"
                  disabled={(page + 1) * 100 >= filtered.length}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <StateMessage message="No vocabulary matches these filters.">
            <button
              type="button"
              className="btn line"
              onClick={() => {
                if (searchTimer.current !== null) {
                  window.clearTimeout(searchTimer.current);
                  searchTimer.current = null;
                }
                pendingSearch.current = null;
                setSearchInput('');
                setWordParams(
                  (current) => {
                    const next = new URLSearchParams(current);
                    ['scope', 'search', 'status', 'source', 'skill', 'readiness', 'page'].forEach(
                      (key) => next.delete(key),
                    );
                    return next;
                  },
                  { replace: true, state: location.state },
                );
              }}
            >
              Clear filters
            </button>
          </StateMessage>
        )}
      </VocabularyLayout>
    </TooltipProvider>
  );
}
