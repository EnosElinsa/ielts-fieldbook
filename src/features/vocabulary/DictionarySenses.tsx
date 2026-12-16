import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BookOpen } from "lucide-react";
import { InlineLoadingState, StateMessage } from '../../components/AsyncState';
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { vocabularyForwardState } from './VocabularyRouteLink';
import * as FieldbookModule from "../../context/FieldbookContext";
import { addVocabularyItem, normalizeAnswer } from "../../domain/vocabulary";
import type { VocabularyEntry, VocabularySense } from "../../domain/vocabulary";
import { accountId } from "../../storage/remote";
import { VocabularySenseContent } from "./VocabularySenseContent";
import { SelectField } from '../../components/SelectField';
import { vocabularyPartOfSpeech, vocabularySensePresentation } from '../../domain/vocabulary/dictionaryPresentation';
import { getVocabularyLearningPriority, isVocabularyMeaningGroup, isVocabularySpellingReference, isVocabularyUsageReference } from '../../domain/vocabulary/readiness';
import { getLoadedVocabularySenseDiagram, useVocabularySenseDiagramsLoaded } from '../../domain/vocabulary/senseDiagrams';
import { VocabularyDiagramDisclosure } from './VocabularyDiagramDisclosure';
import { practiceUrl } from "./vocabularyNavigation";
import { loadTermDictionary, resetDictionaryCache } from './dictionary';
export { resetDictionaryCache } from './dictionary';
// Compare word classes by their learner-facing label so "adj" and "adjective" are one class: a curated
// adjective meaning must hide the identical dictionary meaning instead of repeating it.
const partOfSpeech = (sense: VocabularySense) => vocabularyPartOfSpeech(sense.pos) || 'other';
const key = (sense: VocabularySense) =>
  `${normalizeAnswer(partOfSpeech(sense))}:${normalizeAnswer(sense.definition)}`;
const label = (value: string) => value.replace(/^./, char => char.toUpperCase());

function cloneVocabularyCollections<T extends Record<string, any>>(state: T, collections: readonly string[]): T {
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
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

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

export function DictionarySenses({
  entry,
  excludeSenses = entry.senses,
  onSources,
}: {
  entry: VocabularyEntry;
  excludeSenses?: VocabularySense[];
  onSources?: (senses: VocabularySense[]) => void;
}) {
  const fb = useCoreFieldbook();
  const diagramsLoaded = useVocabularySenseDiagramsLoaded();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [loaded, setLoaded] = useState<VocabularySense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const retryDictionary = () => { resetDictionaryCache(); setRevision(value => value + 1); };
  const [saving, setSaving] = useState<string | null>(null);
  const requestedAll = params.get('meanings') === 'all';
  const [showAll, setShowAll] = useState(requestedAll);
  const [expanded, setExpanded] = useState(requestedAll);
  const [query, setQuery] = useState('');
  const [posFilter, setPosFilter] = useState('');
  const searchId = useId();
  useEffect(() => {
    setShowAll(requestedAll);
    setExpanded(requestedAll);
    setQuery('');
    setPosFilter('');
  }, [entry.term, entry.id, revision, requestedAll]);
  useEffect(() => {
    let active = true;
    setLoaded([]);
    setError("");
    setLoading(true);
    onSources?.([]);
    loadTermDictionary(entry.term, entry.id)
      .then((data) => {
        if (active) {
          setLoaded(data);
        }
      })
      .catch(() => {
        if (active) setError("Dictionary could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  // Reapply late scoped teaching to the cached raw dictionary, retaining the reader's filters.
  }, [entry.term, entry.id, revision, fb.vocabularyCatalogRevision]);
  const excludeKey = JSON.stringify(
    excludeSenses.map((sense) => [sense.id, key(sense)]).sort(),
  );
  const senses = useMemo(() => {
    const seen = new Set(excludeSenses.map(key));
    const seenIds = new Set(excludeSenses.map((sense) => sense.id));
    return loaded.filter((sense) => {
      if (
        !sense ||
        typeof sense.id !== "string" ||
        typeof sense.definition !== "string" ||
        typeof sense.pos !== "string" ||
        seenIds.has(sense.id) ||
        seen.has(key(sense))
      )
        return false;
      seen.add(key(sense));
      seenIds.add(sense.id);
      return true;
    });
  }, [loaded, excludeKey]);
  useEffect(() => {
    onSources?.(senses);
  }, [senses, onSources]);
  const withNotes = senses.filter(sense => !getVocabularyLearningPriority(entry.id, sense) && !isVocabularyMeaningGroup(entry.id, sense) && !isVocabularyUsageReference(entry.id, sense) && !isVocabularySpellingReference(entry.id, sense) && sense.editorial && sense.collocations?.length && sense.distinctions?.length);
  const everyday = senses.filter(sense => getVocabularyLearningPriority(entry.id, sense) === 'general');
  const hasEverydayMeanings = [...loaded, ...excludeSenses].some(sense => getVocabularyLearningPriority(entry.id, sense) === 'general');
  const recommended = hasEverydayMeanings ? everyday : withNotes;
  const hasLearningFilter = hasEverydayMeanings || withNotes.length > 0;
  const scope = !showAll && hasLearningFilter ? recommended : senses;
  const words = normalizeAnswer(query).split(' ').filter(Boolean);
  const visible = scope.filter(sense => {
    if (posFilter && partOfSpeech(sense) !== posFilter) return false;
    const content = vocabularySensePresentation(sense);
    const text = normalizeAnswer([content.definition, content.example, content.usage, content.register,
      ...(sense.collocations || []), ...(sense.distinctions || []), ...content.relations.flatMap(row => row.values)].join(' '));
    return words.every(word => text.includes(word));
  });
  const groups = [...new Set(visible.map(partOfSpeech))];
  const parts = [...new Set(senses.map(partOfSpeech))];
  const clearFilters = () => { setQuery(''); setPosFilter(''); };
  // Meaning numbers stay stable when the reader narrows or widens the results.
  const meaningNumbers = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const sense of senses) {
    const pos = partOfSpeech(sense), number = (counts.get(pos) || 0) + 1;
    counts.set(pos, number); meaningNumbers.set(sense.id, number);
  }
  const saveLock = useRef(false);
  const routeKey = `${entry.id}:${location.pathname}:${location.search}`;
  const routeRef = useRef(routeKey);
  routeRef.current = routeKey;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setSaving(null);
  }, [routeKey]);
  const studySense = async (sense: VocabularySense) => {
    if (saveLock.current) return;
    saveLock.current = true;
    const owner = accountId();
    const requestedRoute = routeRef.current;
    const active = () =>
      mounted.current &&
      owner === accountId() &&
      requestedRoute === routeRef.current;
    setSaving(sense.id);
    setError("");
    try {
      const input = {
        ...entry,
        senses: [sense],
        sources: [
          ...(entry.sources || []),
          { type: "personal" as const, id: `dictionary:${sense.id}`, senseId: sense.id },
        ],
      };
      let feedback = '';
      const options = { onError: (message: string) => { feedback = message; } };
      let savedItem: VocabularyEntry | undefined;
      const saved = fb.saveVocabularyEntry
        ? await fb.saveVocabularyEntry(input, options)
        : await (async () => {
            const draft = cloneVocabularyCollections(fb.stateRef.current, ['vocabulary', 'vocabularyStates']);
            const result = addVocabularyItem(draft, input);
            savedItem = result.item ?? undefined;
            return Boolean(result.item) && await fb.persistNow(draft, { ...options, collections: ['vocabulary', 'vocabularyStates'] });
          })();
      if (!active()) return;
      if (saved) {
        const resultItem = savedItem || (fb.stateRef.current.vocabulary || []).find((item: VocabularyEntry) => item.term.toLowerCase() === entry.term.toLowerCase());
        const savedSense = resultItem?.senses.find(
          (item: VocabularySense) => key(item) === key(sense),
        );
        navigate(
          practiceUrl(
            resultItem?.id || entry.id,
            savedSense?.id || sense.id,
            {
              bookId: params.get("bookId") || undefined,
              unitId: params.get("unitId") || undefined,
            },
            location.pathname + location.search,
            "definition",
          ),
          {state: vocabularyForwardState(location)},
        );
      } else setError(feedback || "This sense could not be saved. Try again.");
    } catch {
      if (active()) setError("This sense could not be saved. Try again.");
    } finally {
      saveLock.current = false;
      if (active()) setSaving(null);
    }
  };
  // Loaded meanings already displayed elsewhere need no empty secondary section.
  if (!loading && !error && loaded.length > 0 && senses.length === 0) return null;
  return (
    <details id="vocabulary-dictionary" className="vocabulary-secondary vocabulary-dictionary" open={expanded} onToggle={event=>setExpanded(event.currentTarget.open)}>
      <summary>
        Other dictionary meanings{!loading ? ` (${senses.length})` : ""}
      </summary>
      <p className="vocabulary-muted">
        Dictionary meanings beyond the selected learning meanings. Choose a
        meaning to practise it separately.
      </p>
      {!loading && senses.length > 0 && hasLearningFilter ? <div className="vocabulary-dictionary-filter" role="group" aria-label="Dictionary meaning filter">
        <button type="button" className="btn line" aria-pressed={!showAll} onClick={() => setShowAll(false)}>{hasEverydayMeanings ? 'Everyday meanings' : 'With learning notes'} ({recommended.length})</button>
        <button type="button" className="btn line" aria-pressed={showAll} onClick={() => setShowAll(true)}>All meanings ({senses.length})</button>
      </div> : null}
      {!loading && !error && senses.length ? <>
        {senses.length > 1 ? <div className="vocabulary-dictionary-controls">
          <label htmlFor={searchId}>Find a meaning
            <input id={searchId} className="search" type="search" aria-label="Search dictionary meanings" placeholder="Definition, example or phrase" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <label>Part of speech
            <SelectField aria-label="Dictionary part of speech" value={posFilter} onValueChange={setPosFilter} options={[{ value: '', label: 'All parts of speech' }, ...parts.map(pos => ({ value: pos, label: label(pos) }))]} />
          </label>
        </div> : null}
        {senses.length > 1 ? <div className="vocabulary-dictionary-results">
          <p className="vocabulary-muted" role="status" aria-live="polite" aria-atomic="true">{visible.length} of {scope.length} meanings</p>
          {query || posFilter ? <button type="button" className="btn line" onClick={clearFilters}>Clear filters</button> : null}
        </div> : null}
        {!visible.length ? <p className="vocabulary-muted">{!showAll && hasEverydayMeanings && !everyday.length && !query && !posFilter ? 'The everyday learning meanings are already shown above. Choose All meanings to browse further uses.' : <>No meanings match your filters. <span>Try different words{!showAll && hasLearningFilter ? ' or choose All meanings' : ''}.</span></>}</p> : null}
      </> : null}
      {loading ? (
        <InlineLoadingState message="Loading dictionary meanings…" onRetry={saving === null ? retryDictionary : undefined} retryLabel="Retry dictionary" />
      ) : null}
      {error ? (
        <StateMessage kind="error" message={error} onRetry={retryDictionary} retryLabel="Retry dictionary" retryDisabled={saving !== null} />
      ) : null}
      {!loading && !senses.length && !error ? (
        <StateMessage message="No additional dictionary senses available." />
      ) : null}
      {groups.map((pos) => (
        <section className="vocabulary-dictionary-pos" key={pos}>
          <h2>{label(pos)}</h2>
          {visible
            .filter(
              (sense) => partOfSpeech(sense) === pos,
            )
            .map((sense) => {
              const diagram = diagramsLoaded ? getLoadedVocabularySenseDiagram({ entry, sense }) : undefined;
              const priority = getVocabularyLearningPriority(entry.id, sense);
              const priorityLabel = priority && priority !== 'general' ? { specialist: 'Specialist', historical: 'Historical', 'proper-name': 'Proper name' }[priority] : undefined;
              return (
              <section className="vocabulary-sense" key={sense.id}>
                <div className="vocabulary-sense-head">
                  <h3>Meaning {meaningNumbers.get(sense.id)}</h3>
                  {priorityLabel ? <span className="pill">{priorityLabel}</span> : null}
                  {isVocabularyMeaningGroup(entry.id, sense) ? <span className="pill">Meaning group</span> : isVocabularyUsageReference(entry.id, sense) ? <span className="pill">Usage reference</span> : isVocabularySpellingReference(entry.id, sense) ? <span className="pill">Spelling reference</span> : <button
                    type="button"
                    className="btn line"
                    disabled={saving !== null}
                    onClick={() => void studySense(sense)}
                  >
                    <BookOpen size={15} aria-hidden="true" />
                    {saving === sense.id ? "Saving…" : "Practise this sense"}
                  </button>}
                </div>
                <VocabularySenseContent entryId={entry.id} term={entry.term} sense={sense} showLearningNotes headingLevel={4} />
                {diagram ? <VocabularyDiagramDisclosure diagram={diagram} number={meaningNumbers.get(sense.id)} /> : null}
              </section>
            );})}
        </section>
      ))}
    </details>
  );
}
