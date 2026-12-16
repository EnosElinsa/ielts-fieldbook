import { InlineLoadingState, PanelLoadingState, StateMessage } from '../../components/AsyncState';
import { useVocabularySearchParams } from './vocabularyNavigation';
import { VocabularyLink as Link, VocabularyBackLink, useVocabularyReturn, vocabularyReturnLabel, vocabularyForwardState } from './VocabularyRouteLink';
import { useEffect, useMemo, useRef, useState } from "react";
import {
  useLocation,
  useNavigate,
  useParams,
  } from "react-router-dom";
import { ArrowRight, ChevronDown, Pencil, RotateCcw, Trash2 } from "lucide-react";
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { modeLabel } from './practicePresentation';
import * as FieldbookModule from "../../context/FieldbookContext";
import { useModal } from "../../context/ModalContext";
import { useToast } from "../../context/ToastContext";
import { FilterMenu } from "../../components/ui";
import { formatDateTime } from "../../lib/format";
import {
  addVocabularyItem,
  deriveProductiveUseStatus,
  getVocabularyReviewQueue,
  isVocabularyLeech,
  removeVocabularyItem,
  restoreVocabularyItem,
  setVocabularyManualStatus,
  supportsMode,
} from "../../domain/vocabulary";
import type {
  VocabularySense,
  VocabularyEntry,
  VocabularyStore,
  VocabularyDimension,
  VocabularyMode,
  VocabularyStatus,
} from "../../domain/vocabulary/types";
import { VOCABULARY_CATALOG } from "../../domain/vocabulary/catalog";
import { catalogVocabularySenses, hasVocabularySenseEdits, publicVocabularyExample } from "../../domain/vocabulary/content";
import { resolveVocabularyLearningContext } from "../../domain/vocabulary/context";
import { currentGroupLearningRef } from "../../domain/vocabulary/learningMeaningUpdate";
import {
  aggregateMediaCredits,
  getVocabularyIllustration,
  type VocabularyRecording,
} from "../../domain/vocabulary/audioMedia";
import { useVocabularySenseDiagram } from "../../domain/vocabulary/senseDiagrams";
import { getVocabularyVisualPresentation } from '../../domain/vocabulary/visualPresentation';
import { normalizeVocabularyPreferences } from "../../domain/vocabulary/preferences";
import { isRegionalSpellingDifference } from "../../domain/vocabulary/spelling";
import { accountId } from "../../storage/remote";
import * as RemoteModule from "../../storage/remote";
import { getVocabularyMastery } from "../../domain/vocabulary/mastery";
import { getVocabularyNextPractice } from '../../domain/vocabulary/nextPractice';
import { VocabularyNextPractice } from './VocabularyNextPractice';
import { vocabularyLearningTimeline } from "../../domain/vocabulary/timeline";
import { vocabularyPartOfSpeech, vocabularySensePresentation } from "../../domain/vocabulary/dictionaryPresentation";
import { regionalSpellingNote } from '../../domain/vocabulary/spelling';
import { isVocabularyMeaningGroup, isVocabularyPracticeReference, isVocabularySpellingReference, isVocabularyUsageReference, vocabularyReadinessBaselines } from '../../domain/vocabulary/readiness';
import { VocabularySenseContent } from "./VocabularySenseContent";
import { VocabularySourceLinks } from './VocabularySourceLinks';
import "../../styles/vocabulary-entry.css";
import { DictionarySenses } from "./DictionarySenses";
import { loadTermDictionary, resetDictionaryCache } from './dictionary';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { VocabularyCredits, senseCredits } from "./VocabularyCredits";
import { VocabularyLearningVisual } from "./VocabularyLearningVisual";
import { VocabularyNavigation } from "./VocabularyNav";
import { Pronunciation } from "./Pronunciation";
import {
  groupPath,
  practiceUrl,
  useVocabularyCatalog,
  useVocabularyPosition,
} from "./vocabularyNavigation";
const statuses = [
  "new",
  "unfamiliar",
  "unstable",
  "active",
  "familiar",
  "mastered",
];
const label = (value: string) =>
  value.replace(/^./, (char) => char.toUpperCase());
const eventDate = (at: string | null | undefined) =>
  at && Number.isFinite(Date.parse(at))
    ? formatDateTime(at)
    : "Date unavailable";
function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

function cloneVocabularyScope<T extends Record<string, any>>(state: T): T {
  try {
    if (typeof RemoteModule.cloneCollections === 'function') {
      return RemoteModule.cloneCollections(state, ['vocabulary']) as T;
    }
  } catch {
    // Fallback for tests that partially mock storage/remote.
  }
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
  if (Object.prototype.hasOwnProperty.call(state, 'vocabulary')) {
    Object.defineProperty(next, 'vocabulary', {
      value: structuredClone(state.vocabulary),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return next;
}
export function VocabularyEntryPage() {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const { setEditingVocabularyId, setVocabularySeed, openModal } = useModal();
  const state = fb.state as unknown as VocabularyStore & {
    settings?: {
      vocabulary?: unknown;
    };
  };
  const { id, entryId } = useParams();
  const confirmOwner = accountId();
  const { confirm, dialog } = useConfirmationDialog(`${confirmOwner}:${entryId || id}`);
  const [params] = useVocabularySearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const bookId = params.get("bookId") || undefined;
  const unitId = params.get("unitId") || undefined;
  const linkedSense = params.get("senseId") || undefined;
  const {to: returnTo} = useVocabularyReturn();
  const { status, retry } = useVocabularyCatalog(
    fb.loadVocabularyCatalog,
    bookId,
    unitId,
    entryId || id,
  );
  const [accent, setAccent] = useState(
    () => normalizeVocabularyPreferences(state.settings?.vocabulary).accent,
  );
  const [dictionarySources, setDictionarySources] = useState<VocabularySense[]>(
    [],
  );
  const [recordings, setRecordings] = useState<VocabularyRecording[]>([]);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingPractice, setSavingPractice] = useState(false);
  const [practiceClock, setPracticeClock] = useState(0);
  const saveLock = useRef(false);
  const mounted = useRef(true);
  const routeKey = `${confirmOwner}:${location.pathname}${location.search}`;
  const routeRef = useRef(routeKey);
  routeRef.current = routeKey;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setSaving(false);
    setSavingPractice(false);
    setSaveError("");
  }, [routeKey]);
  useEffect(() => {
    setDictionarySources([]);
    setRecordings([]);
    setSaveError("");
  }, [id, entryId]);
  const raw =
    state.vocabulary?.find((entry) => entry.id === (id || entryId)) ||
    (VOCABULARY_CATALOG.entries as unknown as VocabularyEntry[]).find(
      (entry) => entry.id === (id || entryId),
    );
  useVocabularyPosition(location.pathname + location.search + location.hash, Boolean(raw) && status === 'ready');
  const validGroup = Boolean(
    bookId &&
    unitId &&
    VOCABULARY_CATALOG.units.some(
      (unit) => unit.bookId === bookId && unit.id === unitId,
    ) &&
    (VOCABULARY_CATALOG.memberships.some(
      (row) =>
        row.bookId === bookId &&
        row.unitId === unitId &&
        row.entryId === raw?.id,
    ) ||
      raw?.sources?.some(
        (source) => source.bookId === bookId && source.unitId === unitId,
      )),
  );
  const context = validGroup ? { bookId, unitId } : {};
  const requestedSense = useMemo(() => {
    if (!raw || !linkedSense || !validGroup || !bookId || !unitId || params.get('exactMeaning') === 'true' ||
        !/^\/vocabulary\/wordbooks\/[^/]+\/groups\/[^/?]+\/learn(?=[?#]|$)/.test(returnTo)) return linkedSense;
    return currentGroupLearningRef(state, {bookId, unitId}, {entryId:raw.id, senseId:linkedSense}).senseId;
  }, [raw, linkedSense, validGroup, bookId, unitId, returnTo, params, state, fb.vocabularyCatalogRevision]);
  const baseResolved = useMemo(
    () =>
      raw
        ? resolveVocabularyLearningContext(raw, {
            ...context,
            senseId: requestedSense,
          })
        : null,
    [raw, bookId, unitId, requestedSense, validGroup, status, fb.vocabularyCatalogRevision],
  );
  // Look up explicit meanings absent from the small saved/catalogue snapshot.
  // Keep this separate from DictionarySenses' filtered credit list: selecting a
  // meaning excludes it from that list and must not make the selection disappear.
  const lookupKey = JSON.stringify([confirmOwner, raw?.id, raw?.term, requestedSense, fb.vocabularyCatalogRevision]);
  const needsLookup = Boolean(raw && requestedSense && !baseResolved?.sense);
  const [lookup, setLookup] = useState<{ key: string; sense?: VocabularySense; error?: boolean }>();
  const [lookupRevision, setLookupRevision] = useState(0);
  useEffect(() => {
    if (!needsLookup || !raw) return;
    let active = true;
    setLookup(undefined);
    loadTermDictionary(raw.term, raw.id).then(senses => {
      if (active && confirmOwner === accountId()) setLookup({ key: lookupKey, sense: senses.find(sense => sense.id === requestedSense) });
    }).catch(() => {
      if (active && confirmOwner === accountId()) setLookup({ key: lookupKey, error: true });
    });
    return () => { active = false; };
  }, [needsLookup, lookupKey, lookupRevision]);
  const selectedDictionarySense = lookup?.key === lookupKey ? lookup.sense : undefined;
  const resolved = useMemo(() => raw && needsLookup && selectedDictionarySense
    ? resolveVocabularyLearningContext({ ...raw, senses: [...raw.senses, selectedDictionarySense] }, { ...context, senseId: requestedSense })
    : baseResolved,
  [baseResolved, raw, needsLookup, selectedDictionarySense, bookId, unitId, validGroup, requestedSense]);
  const returnLabel = location.state?.vocabularyReturn ? vocabularyReturnLabel(returnTo) :
    returnTo === "/vocabulary"
      ? "My vocabulary"
      : /^\/vocabulary\/(review|study|history)/.test(returnTo)
        ? "Back to session word list"
        : /\/groups\/[^/?]+\/learn/.test(returnTo)
          ? "Back to learning cards"
          : returnTo.includes("/groups/")
          ? "Back to group words"
          : "Back to vocabulary";
  const origin = location.pathname + location.search;
  const entry = resolved?.entry;
  const primary = resolved?.sense;
  const spellingNote = entry && regionalSpellingNote(entry.term);
  const dictionaryPreview = Boolean(primary && !baseResolved?.sense);
  const nextPractice = useMemo(() => entry && primary && status === 'ready'
    ? getVocabularyNextPractice(state,entry,{...context,senseId:primary.id}) : undefined,
  [state,entry,primary,status,bookId,unitId,validGroup,practiceClock]);
  // Eligibility is independent of the review schedule: an entry can be practised before it is due.
  const practiceModes = useMemo(() => {
    if (!entry || !primary || status !== 'ready') return [];
    const scoped = validGroup && !entry.sources.some(source => source.bookId === bookId && source.unitId === unitId)
      ? { ...entry, sources: [...entry.sources, { type: 'wordbook' as const, id: `${bookId}:${unitId}:${entry.id}`, bookId: bookId!, unitId: unitId! }] }
      : entry;
    return [...new Set(getVocabularyReviewQueue({ ...state, vocabulary: [scoped] }, { ...context, entryId: entry.id, senseId: primary.id, dueOnly: false }).map(card => card.mode))];
  }, [state, entry, primary, status, bookId, unitId, validGroup]);
  useEffect(() => {
    if (!nextPractice?.nextChangeAt) return;
    const refresh = () => setPracticeClock(value => value + 1);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const delay = Math.max(1,Math.min(Date.parse(nextPractice.nextChangeAt)-Date.now()+25,3600000));
    const timer = window.setTimeout(refresh,delay);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',onVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',onVisible);
    };
  },[nextPractice?.nextChangeAt,practiceClock,routeKey]);
  const image = resolved ? getVocabularyIllustration(resolved) : undefined;
  const diagram = useVocabularySenseDiagram(resolved);
  const visualPresentation = resolved ? getVocabularyVisualPresentation(resolved, diagram) : 'none';
  const hasVisual = visualPresentation === 'inline';
  const saved = state.vocabulary?.some((item) => item.id === entry?.id);
  const timeline = entry ? vocabularyLearningTimeline(state, entry.id) : [];
  const locations = [
    ...new Map(
      [
        ...VOCABULARY_CATALOG.memberships.filter(
          (row) => row.entryId === entry?.id,
        ),
        ...(entry?.sources.filter((source) => source.bookId && source.unitId) ||
          []),
      ]
        .filter((source) => source.bookId && source.unitId)
        .map((source) => [
          `${source.bookId}:${source.unitId}`,
          { bookId: source.bookId!, unitId: source.unitId! },
        ]),
    ).values(),
  ];
  const sourceUrl = (source: { bookId: string; unitId: string }) => {
    const next = new URLSearchParams(params);
    next.set("bookId", source.bookId);
    next.set("unitId", source.unitId);
    next.delete("senseId");
    return `${location.pathname}?${next}`;
  };
  // Legacy top-level notes only add information when no stored sense contains it.
  // Public dictionary snapshots and learning revisions are already represented above.
  const publicEntry = raw &&
    (VOCABULARY_CATALOG.entries as unknown as VocabularyEntry[]).find(
      (item) => item.id === raw.id,
    );
  const publicSenses = raw ? catalogVocabularySenses(raw.id) : [];
  const referenceEntry = publicEntry || (raw && publicSenses.length ? { ...raw, senses: publicSenses } : undefined);
  const publicMeaning = (sense: VocabularySense) => {
    if (!referenceEntry) return;
    const baseline = publicSenses.find(item => item.id === sense.id)
      || vocabularyReadinessBaselines(referenceEntry.id, sense.id)[0];
    const reference = baseline
      ? { ...referenceEntry, senses: [baseline, ...referenceEntry.senses.filter(item => item.id !== sense.id)] }
      : referenceEntry;
    return resolveVocabularyLearningContext(reference, { ...context, senseId: sense.id }).sense;
  };
  const referenceMeaning = primary ? publicMeaning(primary) : undefined;
  const personalMeaning = Boolean(primary && (primary.source === 'Personal note' || saved && referenceMeaning && hasVocabularySenseEdits(primary, [referenceMeaning, ...publicSenses.filter(sense => sense.id === primary.id)])));
  const groupMeaning = validGroup && referenceEntry
    ? resolveVocabularyLearningContext(referenceEntry, context).sense
    : undefined;
  const groupMeaningParams = new URLSearchParams(params);
  if (groupMeaning) groupMeaningParams.set('senseId', groupMeaning.id);
  // Deduplicate identical visible definitions without equating different sense
  // identities or changing the learner's selected practice target.
  const alternateGroupMeaning = Boolean(groupMeaning && primary && groupMeaning.id !== primary.id &&
    (groupMeaning.pos !== primary.pos || vocabularySensePresentation(groupMeaning).definition.trim() !== vocabularySensePresentation(primary).definition.trim()));
  const shownMeanings = [primary, alternateGroupMeaning ? groupMeaning : undefined]
    .filter((sense): sense is VocabularySense => Boolean(sense));
  const others = entry?.senses.filter(sense =>
    ((saved && raw?.senses.some(item => item.id === sense.id)) ||
      resolved?.curriculum?.senses.some(item => item.id === sense.id)) &&
    !shownMeanings.some(shown => shown.id === sense.id ||
      (shown.pos === sense.pos && vocabularySensePresentation(shown).definition.trim() === vocabularySensePresentation(sense).definition.trim())),
  ) || [];
  const originalNotes = raw
    ? vocabularySensePresentation({
        id: 'original-notes',
        pos: '',
        definition:
          raw.meaning !== publicEntry?.meaning &&
          !raw.senses.some((sense) => sense.definition === raw.meaning)
            ? raw.meaning
            : '',
        example:
          raw.example !== publicEntry?.example &&
          !raw.senses.some((sense) => sense.example === raw.example)
            ? raw.example
            : '',
      })
    : undefined;
  const changeStatus = async (value: string, senseId: string) => {
    if (saveLock.current) return;
    saveLock.current = true;
    const owner = accountId();
    const requestedRoute = routeRef.current;
    const active = () =>
      mounted.current &&
      owner === accountId() &&
      requestedRoute === routeRef.current;
    setSaving(true);
    setSaveError("");
    try {
      const draft = structuredClone(
        fb.stateRef.current,
      ) as unknown as VocabularyStore;
      const selectedSense = entry!.senses.find((sense) => sense.id === senseId);
      const stored = draft.vocabulary.find((item) => item.id === entry!.id);
      if (
        selectedSense &&
        stored &&
        !stored.senses.some((sense) => sense.id === senseId)
      )
        addVocabularyItem(draft, { ...entry!, senses: [selectedSense] });
      setVocabularyManualStatus(
        draft,
        entry!.id,
        value as VocabularyStatus | "automatic",
        senseId,
      );
      let feedback = '';
      const options = { onError: (message: string) => { feedback = message; } };
      const didSave = fb.saveVocabularyStatus
        ? await fb.saveVocabularyStatus(
            entry!.id,
            senseId,
            value as VocabularyStatus | "automatic",
            selectedSense ? { ...entry!, senses: [selectedSense] } : undefined,
            options,
          )
        : await fb.persistNow(draft, { ...options, collections: ['vocabulary', 'vocabularyStates'] });
      if (!active()) return;
      if (didSave) toast("Mastery preference saved.");
      else setSaveError(feedback || "Familiarity could not be saved. Try again.");
    } catch {
      if (active()) setSaveError("Familiarity could not be saved. Try again.");
    } finally {
      saveLock.current = false;
      if (active()) setSaving(false);
    }
  };
  const practiseDictionaryMeaning = async (mode?: VocabularyMode) => {
    if (!entry || !primary || saveLock.current) return;
    saveLock.current = true;
    const owner = accountId(), requestedRoute = routeRef.current;
    const active = () => mounted.current && owner === accountId() && requestedRoute === routeRef.current;
    setSavingPractice(true);
    setSaveError('');
    try {
      const input: VocabularyEntry = { ...entry, senses: [primary], sources: [
        ...entry.sources, { type: 'personal', id: `dictionary:${primary.id}`, senseId: primary.id },
      ] };
      const draft = structuredClone(fb.stateRef.current) as unknown as VocabularyStore;
      const result = addVocabularyItem(draft, input);
      let feedback = '';
      const options = { onError: (message: string) => { feedback = message; } };
      const didSave = result.item && (fb.saveVocabularyEntry
        ? await fb.saveVocabularyEntry(input, options)
        : await fb.persistNow(draft, { ...options, collections: ['vocabulary', 'vocabularyStates'] }));
      if (!active()) return;
      if (didSave && result.item) {
        const savedSense = result.item.senses.find(sense => sense.id === primary.id) || result.item.senses.find(sense => sense.definition === primary.definition);
        navigate(practiceUrl(result.item.id, savedSense?.id || primary.id, context, origin, mode), { state: vocabularyForwardState(location) });
      } else setSaveError(feedback || 'This sense could not be saved. Try again.');
    } catch {
      if (active()) setSaveError('This sense could not be saved. Try again.');
    } finally {
      saveLock.current = false;
      if (active()) setSavingPractice(false);
    }
  };
  const restoreEntry = async () => {
    if (!entry || saveLock.current) return;
    saveLock.current = true;
    const owner = accountId();
    const requestedRoute = routeRef.current;
    const active = () =>
      mounted.current &&
      owner === accountId() &&
      requestedRoute === routeRef.current;
    setSaving(true);
    setSaveError('');
    try {
      const draft = cloneVocabularyScope(fb.stateRef.current) as unknown as VocabularyStore;
      restoreVocabularyItem(draft, entry.id);
      let feedback = '';
      const didSave = await fb.persistNow(draft, {
        collections: ['vocabulary'],
        onError: (message: string) => { feedback = message; },
      });
      if (!active() || accountId() !== confirmOwner) return;
      if (didSave) toast('Restored to My words.');
      else setSaveError(feedback || 'Vocabulary could not be restored. Try again.');
    } catch {
      if (active()) setSaveError('Vocabulary could not be restored. Try again.');
    } finally {
      saveLock.current = false;
      if (active()) setSaving(false);
    }
  };
  const renderSense = (sense: VocabularySense, main = false) => {
    const publicSense = publicMeaning(sense);
    const personalNotes =
      sense.source === "Personal note" ||
      Boolean(
        saved && publicSense && hasVocabularySenseEdits(sense, [publicSense]),
      );
    const content = vocabularySensePresentation(sense);
    return (
      <section
        className={`vocabulary-sense${main ? " vocabulary-primary-meaning" : ""}`}
        key={sense.id}
      >
        <div className="vocabulary-sense-head">
          <h2>
            {isVocabularyMeaningGroup(entry!.id, sense) ? "Meaning group" : isVocabularyUsageReference(entry!.id, sense) ? "Usage reference" : "Meaning"}
          </h2>
        </div>
        {vocabularyPartOfSpeech(sense.pos) ? (
          <span className="vocabulary-part-of-speech">{vocabularyPartOfSpeech(sense.pos)}</span>
        ) : null}
        <VocabularySenseContent entryId={entry?.id} term={entry?.term} sense={sense} learningExample={entry ? publicVocabularyExample(entry.id, sense) : undefined} showLearningNotes={!personalNotes && Boolean(sense.editorial || main && resolved?.contentReviewed)} />
        {personalNotes &&
        sense.collocations?.length ? (
          <div className="vocabulary-detail">
            <h3>{personalNotes ? "Your collocation notes" : "Collocations"}</h3>
            <p>{sense.collocations.join(" · ")}</p>
          </div>
        ) : null}
        {((main && resolved?.contentReviewed) || personalNotes) &&
        content.register ? (
          <div className="vocabulary-detail">
            <h3>
              {personalNotes ? "Your register note" : "Reviewed register"}
            </h3>
            <p>{content.register}</p>
          </div>
        ) : null}
        {personalNotes &&
        [
          sense.synonyms,
          sense.antonyms,
          sense.distinctions,
          sense.wordFamily,
        ].some((values) => values?.length) ? (
          <details className="vocabulary-secondary">
            <summary>Your other learning notes</summary>
            {[
              ["Synonym notes", sense.synonyms],
              ["Antonym notes", sense.antonyms],
              ["Distinction notes", sense.distinctions],
              ["Word family notes", sense.wordFamily],
            ].map(([title, values]) =>
              Array.isArray(values) && values.length ? (
                <div className="vocabulary-detail" key={String(title)}>
                  <h3>{String(title)}</h3>
                  <p>{values.join(" · ")}</p>
                </div>
              ) : null,
            )}
          </details>
        ) : null}
        {!main && !isVocabularyPracticeReference(entry!.id, sense) ? (
          <Link
            className="btn line"
            to={practiceUrl(entry!.id, sense.id, context, origin, "definition")}
          >
            Practise this sense
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        ) : null}
      </section>
    );
  };
  const credits = [
    ...senseCredits([
      ...shownMeanings,
      ...others,
      ...[...(primary ? [primary] : []), ...others].flatMap(sense => {
        const example = entry && publicVocabularyExample(entry.id, sense);
        return example ? [example.sense] : [];
      }),
      ...dictionarySources,
    ]),
    ...aggregateMediaCredits(recordings, image).map((credit) => ({
      ...credit,
      source:
        credit.sourceUrl === image?.sourceUrl ? "Illustration" : "Recording",
    })),
  ];
  return (
    <section className="view active vocabulary-view vocabulary-workbench vocabulary-entry">
      <VocabularyNavigation />
      <VocabularyBackLink label={returnLabel}/>
      {!entry ? (
        status === "loading" ? (
          <PanelLoadingState variant="document" message="Loading vocabulary entry…" onRetry={retry} retryLabel="Retry entry" />
        ) : status === "error" ? (
          <div role="alert">
            Vocabulary entry could not be loaded.{" "}
            <button type="button" className="btn line" onClick={retry}>
              <RotateCcw size={15} aria-hidden="true" />
              Retry entry
            </button>
          </div>
        ) : (
          <p>Vocabulary entry not found.</p>
        )
      ) : (
        <>
          <div className="vocabulary-entry-hero">
          <div className="page-tools vocabulary-entry-heading">
            <div>
              {validGroup ? (
                <p className="vocabulary-group-path">
                  {groupPath(bookId!, unitId!)}
                </p>
              ) : null}
              <h1>{entry.term}</h1>
            </div>
            <div className="actions">
              <FilterMenu
                label="Pronunciation accent"
                value={accent}
                onChange={(value) => setAccent(value as "uk" | "us")}
                options={[
                  { value: "uk", label: "UK" },
                  { value: "us", label: "US" },
                ]}
              />
              {saved ? (
                <>
                  <button
                    type="button"
                    className="btn line"
                    onClick={() => {
                      setEditingVocabularyId(entry.id as never);
                      setVocabularySeed({ ...raw, editSense: primary } as never);
                      openModal("vocabulary");
                    }}
                  >
                    <Pencil size={16} aria-hidden="true" />
                    Edit
                  </button>
                  {!entry.tags.includes("archived") ? (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Archive vocabulary"
                      onClick={async () => {
                        if (!await confirm({ title: 'Archive this vocabulary?', description: entry.term, confirmLabel: 'Archive vocabulary', destructive: true }) || accountId() !== confirmOwner) return;
                        const draft = cloneVocabularyScope(
                          fb.stateRef.current,
                        ) as unknown as VocabularyStore;
                        removeVocabularyItem(draft, entry.id);
                        if (await fb.persistNow(draft))
                          toast("Vocabulary archived.");
                        else
                          setSaveError(
                            "Vocabulary could not be archived. Try again.",
                          );
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
          <Pronunciation
            entry={entry}
            sense={primary || null}
            accent={accent}
            onMedia={setRecordings}
          />
          <div className="vocabulary-entry-practice">
            {primary && !entry.tags.includes("archived") && !isVocabularyPracticeReference(entry.id, primary) ? (
              dictionaryPreview ? <button type="button" className="btn primary" disabled={saving || savingPractice} onClick={() => void practiseDictionaryMeaning()}>
                {savingPractice ? 'Saving…' : 'Practise this word'}
                <ArrowRight size={16} aria-hidden="true" />
              </button> : <Link
                className="btn primary"
                to={practiceUrl(entry.id, primary.id, context, origin)}
              >
                Practise this word
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : null}
            {primary && !entry.tags.includes("archived") && !isVocabularyPracticeReference(entry.id, primary) && practiceModes.length ? (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button type="button" className="btn line vocabulary-practice-modes" disabled={saving || savingPractice}>
                    Choose a mode<ChevronDown size={15} aria-hidden="true" />
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="dropdown-content" align="start" sideOffset={6} collisionPadding={12}>
                    <DropdownMenu.Label className="dropdown-label">Practise this meaning</DropdownMenu.Label>
                    {practiceModes.map(mode => (
                      <DropdownMenu.Item key={mode} className="dropdown-item" onSelect={() => {
                        if (dictionaryPreview) void practiseDictionaryMeaning(mode);
                        else navigate(practiceUrl(entry.id, primary.id, context, origin, mode), { state: vocabularyForwardState(location) });
                      }}>{modeLabel(mode)}{mode === nextPractice?.mode ? <span className="dropdown-hint">Suggested</span> : null}</DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            ) : null}
            {primary && isVocabularySpellingReference(entry.id, primary) ? <p className="vocabulary-muted">Spelling reference · Choose a valid meaning below to practise this word.</p> : null}
            {primary && isVocabularyMeaningGroup(entry.id, primary) ? <p className="vocabulary-muted">Meaning group · Choose a specific meaning below to practise this word.</p> : null}
            {primary && isVocabularyUsageReference(entry.id, primary) ? <p className="vocabulary-muted">Usage reference · This note lists phrases. Choose a specific meaning below to practise.</p> : null}
            {entry.tags.includes("archived") ? (
              <>
                <span className="pill">Archived · Excluded from practice</span>
                {saved ? (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={saving || savingPractice}
                    onClick={() => void restoreEntry()}
                  >
                    Restore to My words
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
          </div>
          {bookId && unitId && !validGroup && status === "ready" ? (
            <p className="vocabulary-muted">
              The requested group does not contain this word. Showing its common
              meaning.
            </p>
          ) : null}
          {saveError ? (
            <p className="vocabulary-error" role="alert">
              {saveError}
            </p>
          ) : null}
          <div
            className={`vocabulary-meaning-layout${hasVisual ? " has-illustration" : ""}`}
          >
            <div>
              {primary ? (
                <>
                  {renderSense(primary, true)}
                  {spellingNote && <p className="vocabulary-muted">{spellingNote}</p>}
                  {alternateGroupMeaning ? (
                    <Link className="btn line vocabulary-group-meaning-link" to={`${location.pathname}?${groupMeaningParams}`}>
                      View wordbook meaning <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  ) : null}
                  {visualPresentation === 'supplementary' && resolved ? <VocabularyLearningVisual resolved={resolved} /> : null}
                  {personalMeaning || resolved?.curriculumCurrent || resolved?.reviewed ? <div className="vocabulary-meaning-meta">
                    <details className="vocabulary-context-notice">
                      <summary>Meaning source</summary>
                      <p>{personalMeaning ? 'Your saved meaning and notes.' : resolved?.curriculumCurrent ? resolved.curriculum?.explanation : resolved?.reviewed ? 'Selected from the listening passage. The example is written for practice.' : 'A dictionary meaning of this word.'}</p>
                      {personalMeaning && groupMeaning?.id === primary.id && !resolved?.curriculumCurrent ? <div className="vocabulary-group-comparison">
                        <h3>Group meaning</h3>
                        <VocabularySenseContent entryId={entry?.id} term={entry?.term} sense={groupMeaning} />
                      </div> : null}
                    </details>
                  </div> : null}
                </>
              ) : (
                <section className="vocabulary-sense">
                  <h2>Meaning</h2>
                  {needsLookup ? lookup?.key !== lookupKey ? <InlineLoadingState message="Loading selected meaning…" />
                    : lookup.error ? <StateMessage kind="error" message="This dictionary meaning could not be loaded." onRetry={() => { resetDictionaryCache(); setLookupRevision(value => value + 1); }} retryLabel="Retry meaning" />
                    : <p>This dictionary meaning could not be found.</p>
                    : <p>Definition not available yet</p>}
                </section>
              )}
            </div>
            {hasVisual && resolved ? (
              <VocabularyLearningVisual
                resolved={resolved}
                creditHref="#vocabulary-sources"
              />
            ) : null}
          </div>
          {others.length ? (
            <details className="vocabulary-secondary vocabulary-saved-meanings">
              <summary>{saved ? 'Other saved meanings' : 'Other learning meanings'} · {others.length}</summary>
              <ul>{others.map(sense => {
                const next = new URLSearchParams(params);
                next.set('senseId', sense.id);
                next.set('exactMeaning', 'true');
                return <li key={sense.id}><Link to={`${location.pathname}?${next}`}>
                  <span><small>{label(vocabularyPartOfSpeech(sense.pos) || 'Meaning')}</small>{vocabularySensePresentation(sense).definition}</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </Link></li>;
              })}</ul>
            </details>
          ) : null}
          <DictionarySenses
            entry={entry}
            excludeSenses={[...shownMeanings, ...others]}
            onSources={setDictionarySources}
          />
          <section
            className="vocabulary-learning-progress"
            aria-label="Learning progress"
          >
            <h2>Learning progress</h2>
            <div className="vocabulary-progress-overview">
            {nextPractice && primary ? <VocabularyNextPractice headingLevel={3} recommendation={nextPractice}
              to={mode=>practiceUrl(entry.id,primary.id,context,origin,mode)}
              onPractice={dictionaryPreview ? mode=>void practiseDictionaryMeaning(mode) : undefined}
              busy={saving || savingPractice} /> : null}
            {(primary ? [primary] : []).map((sense) => {
              const mastery = getVocabularyMastery(state, entry.id, sense.id);
              const senseState = (state.vocabularyStates || []).find(
                (item) => item.entryId === entry.id && item.senseId === sense.id,
              );
              const productive = deriveProductiveUseStatus(senseState, mastery);
              const isLeech = senseState ? isVocabularyLeech(senseState, state) : false;
              const confusionNotes = [
                ...(sense.distinctions || []),
                ...(sense.distinctionTask?.explanation ? [sense.distinctionTask.explanation] : []),
              ].filter((note, idx, arr) => Boolean(note?.trim()) && arr.indexOf(note) === idx);
              const leechMode: VocabularyMode | null = supportsMode(entry, sense, 'distinction')
                ? 'distinction'
                : supportsMode(entry, sense, 'cloze')
                  ? 'cloze'
                  : null;
              return (
                <section className="vocabulary-mastery-sense" key={sense.id}>
                  <h3>
                      Progress for this meaning
                  </h3>
                  <dl className="vocabulary-mastery-status">
                    <div>
                      <dt>Familiarity</dt>
                      <dd>
                        <strong>{label(mastery.effective)}</strong>{mastery.manual ? " · set by you" : " · automatic"}
                        {productive !== 'none' ? (
                          <>
                            {' '}
                            <span className={productive === 'verified' ? 'pill green' : 'pill'}>
                              {productive === 'verified' ? 'Productive: Verified' : 'Productive: Building'}
                            </span>
                          </>
                        ) : null}
                      </dd>
                    </div>
                    {mastery.manual ? (
                      <div>
                        <dt>System estimate</dt>
                        <dd>{label(mastery.automatic)}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {isLeech ? (
                    <aside className="vocabulary-leech-callout" role="note" aria-label="Leech confusion check">
                      <span className="pill red">Leech · Confusion check</span>
                      {confusionNotes.length ? (
                        confusionNotes.map((note, idx) => <p key={idx}>{note}</p>)
                      ) : (
                        <p>This meaning has repeated lapses. Practise distinction or cloze to clear the leech flag.</p>
                      )}
                      {leechMode && !entry.tags.includes('archived') && !isVocabularyPracticeReference(entry.id, sense) ? (
                        dictionaryPreview ? (
                          <button
                            type="button"
                            className="btn line"
                            disabled={saving || savingPractice}
                            onClick={() => void practiseDictionaryMeaning(leechMode)}
                          >
                            {leechMode === 'distinction' ? 'Practice distinction' : 'Practice cloze'}
                            <ArrowRight size={14} aria-hidden="true" />
                          </button>
                        ) : (
                          <Link
                            className="btn line"
                            to={practiceUrl(entry.id, sense.id, context, origin, leechMode)}
                          >
                            {leechMode === 'distinction' ? 'Practice distinction' : 'Practice cloze'}
                            <ArrowRight size={14} aria-hidden="true" />
                          </Link>
                        )
                      ) : null}
                    </aside>
                  ) : null}
                  {saved ? (
                    <details className="vocabulary-mastery-adjustment">
                      <summary>Adjust familiarity</summary>
                      <div className="vocabulary-mastery-actions">
                      <fieldset
                        disabled={saving || savingPractice}
                        aria-label="Mastery adjustment"
                      >
                        <FilterMenu
                          label="Familiarity for this meaning"
                          value={
                            mastery.manual ? mastery.effective : "automatic"
                          }
                          onChange={(value) =>
                            void changeStatus(value, sense.id)
                          }
                          options={[
                            { value: "automatic", label: "Use automatic" },
                            ...statuses.map((value) => ({
                              value,
                              label: label(value),
                            })),
                          ]}
                        />
                      </fieldset>
                      {mastery.manual ? (
                        <button
                          type="button"
                          className="btn line"
                          disabled={saving}
                          onClick={() =>
                            void changeStatus("automatic", sense.id)
                          }
                        >
                          Use automatic
                        </button>
                      ) : null}
                      </div>
                    </details>
                  ) : (
                    <p className="vocabulary-muted">
                      Practise this meaning to start your learning record.
                    </p>
                  )}
                  <div className="vocabulary-dimensions">
                    {(
                      [
                        "meaning",
                        "listening",
                        "spelling",
                        "usage",
                      ] as VocabularyDimension[]
                    ).map((dimension) => (
                      <div key={dimension}>
                        <strong>{label(dimension)}</strong>
                        <span>
                          {mastery.dimensions[dimension].spacedSuccesses} spaced
                          successes
                        </span>
                        <small>
                          {mastery.dimensions[dimension].nextReviewAt
                            ? `Next review: ${eventDate(mastery.dimensions[dimension].nextReviewAt)}`
                            : "Not scheduled"}
                        </small>
                      </div>
                    ))}
                  </div>
                  {mastery.missing.length ? (
                    <details className="vocabulary-mastery-requirements">
                      <summary>Mastery requirements</summary>
                      <ul>
                        {mastery.missing.map((message) => (
                          <li key={message}>{message}</li>
                        ))}
                      </ul>
                      <p>
                        Familiar: 3 spaced successes in meaning, listening and spelling. Mastered: 5 in each. Counted successes in
                        each skill must be at least 24 hours apart.
                      </p>
                      <p>Usage is tracked separately. Assessed use: {mastery.productionSuccesses} successful spaced reviews. Optional usage practice does not gate foundation mastery.</p>
                    </details>
                  ) : null}
                </section>
              );
            })}
            </div>
            {saving ? <p role="status">Saving mastery preference…</p> : null}
          </section>
          <details className="vocabulary-secondary vocabulary-timeline">
            <summary>Learning history ({timeline.length})</summary>
            <p className="vocabulary-muted">
              Each saved review appears once. Dictation records both listening
              and spelling. Older evidence without a linked review remains
              separate.
            </p>
            {!timeline.length ? (
              <p>
                No saved learning events yet. Start an assessment to build your
                evidence.
              </p>
            ) : (
              <ol>
                {timeline.map((event, index) => (
                  <li key={`${event.id}:${index}`}>
                    <div className="vocabulary-event-head">
                      <strong>{event.sourceLabel || label(event.mode)}</strong>
                      <span>Result: {label(event.result)}</span>
                    </div>
                    {event.dimensions.length ? (
                      <p className="vocabulary-event-dimensions">
                        {event.dimensions.map(label).join(" + ")}
                      </p>
                    ) : null}
                    <p>
                      Verification:{" "}
                      {event.verification
                        ? label(event.verification)
                        : "Not recorded"}
                    </p>
                    <p>{event.response || "No answer recorded"}</p>
                    {event.mode === "dictation" &&
                    event.result === "failure" &&
                    isRegionalSpellingDifference(
                      entry.term,
                      event.response || "",
                    ) ? (
                      <p className="vocabulary-muted">
                        This spelling is accepted in current assessments. The
                        historical result remains Failure.
                      </p>
                    ) : null}
                    {event.senseId && event.senseId !== primary?.id ? (
                      <small>
                        Meaning:{" "}
                        {entry.senses.find(
                          (sense) => sense.id === event.senseId,
                        )?.definition || "Previous learning meaning"}
                      </small>
                    ) : null}
                    {event.bookId && event.unitId ? (
                      <small>
                        {groupPath(event.bookId, event.unitId) ||
                          "Recorded source group"}
                      </small>
                    ) : null}
                    <time dateTime={event.occurredAt || undefined}>
                      {eventDate(event.occurredAt)}
                    </time>
                  </li>
                ))}
              </ol>
            )}
          </details>
          {entry.sources.some(source => source.exam) && <section className="vocabulary-exam-sources" aria-label="Exam sources">
            <h2>Exam sources</h2><p className="vocabulary-muted">Return to the original paragraph or sentence for this word. Each saved occurrence keeps its source.</p>
            <VocabularySourceLinks sources={entry.sources} />
          </section>}
          <section
            className="vocabulary-source-locations"
            aria-label="Wordbook sources"
          >
            <h2>Wordbook sources</h2>
            <p className="vocabulary-muted">
              A word can appear in several groups. Select a source to view its
              learning meaning; the same meaning shares learning progress.
            </p>
            {locations.length ? (
              <ul>
                {locations.map((source) => (
                  <li key={`${source.bookId}:${source.unitId}`}>
                    <Link
                      to={sourceUrl(source)}
                      replace preserveReturn
                      aria-current={
                        validGroup &&
                        source.bookId === bookId &&
                        source.unitId === unitId
                          ? "page"
                          : undefined
                      }
                    >
                      {groupPath(source.bookId, source.unitId) ||
                        `${source.bookId} / ${source.unitId}`}
                      {validGroup &&
                      source.bookId === bookId &&
                      source.unitId === unitId ? (
                        <span className="pill">Current source</span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="vocabulary-muted">
                No wordbook source linked. Your personal word is available for
                practice.
              </p>
            )}
          </section>
          {originalNotes && (originalNotes.definition || originalNotes.example) ? (
            <details className="vocabulary-secondary">
              <summary>Original notes</summary>
              {originalNotes.definition ? <p>{originalNotes.definition}</p> : null}
              {originalNotes.example ? <blockquote>{originalNotes.example}</blockquote> : null}
            </details>
          ) : null}
          <VocabularyCredits credits={credits} />
        </>
      )}
      {dialog}
    </section>
  );
}
