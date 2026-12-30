import { useVocabularySearchParams } from './vocabularyNavigation';
import { regionalSpellingForms } from '../../domain/vocabulary/spelling';
import { normalizeVocabularyScope } from '../../domain/vocabulary/identities';
import { PageLoadingState, StateMessage } from '../../components/AsyncState';
import { VocabularyLink as Link, VocabularyBackLink } from './VocabularyRouteLink';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useLocation,
  useParams,
} from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useCoreFieldbook } from "../../context/useCoreFieldbook";
import { VOCABULARY_CATALOG } from "../../domain/vocabulary/catalog";
import { resolveVocabularyLearningContext } from "../../domain/vocabulary/context";
import { getLearnedVocabularyIds } from "../../domain/vocabulary/progress";
import { createVocabularyMasteryIndex } from "../../domain/vocabulary/mastery";
import type { VocabularyStore } from "../../domain/vocabulary/types";
import { normalizeVocabularyPreferences } from "../../domain/vocabulary/preferences";
import { VocabularyNavigation } from "./VocabularyNav";
import { vocabularyPartOfSpeech } from "../../domain/vocabulary/dictionaryPresentation";
import { Pronunciation, pronunciationIpa } from "./Pronunciation";

const masteryLabel = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
import {
  entryUrl,
  groupPath,
  groupWords,
  rememberVocabularyPosition,
  useVocabularyCatalog,
  useVocabularyPosition,
} from "./vocabularyNavigation";
import "../../styles/vocabulary-workbench.css";
export function VocabularyGroupWordsPage() {
  const fb = useCoreFieldbook();
  const state = fb.state as unknown as VocabularyStore & {
    settings?: {
      vocabulary?: unknown;
    };
  };
  const { bookId = "", unitId = "" } = normalizeVocabularyScope(useParams());
  const location = useLocation();
  const [params, setParams] = useVocabularySearchParams();
  const { status, retry } = useVocabularyCatalog(
    fb.loadVocabularyCatalog,
    bookId,
    unitId,
  );
  const origin = location.pathname + location.search;
  useVocabularyPosition(origin, status === "ready");
  const book = VOCABULARY_CATALOG.books.find((row) => row.id === bookId);
  const unit = VOCABULARY_CATALOG.units.find(
    (row) => row.bookId === bookId && row.id === unitId,
  );
  const isGroup =
    unit &&
    unit.kind !== "chapter" &&
    !VOCABULARY_CATALOG.units.some(
      (row) => row.bookId === bookId && row.parentId === unitId,
    );
  const { vocabularyCatalogRevision } = fb;
  const {
    vocabulary: rawVocabulary,
    vocabularyStates: rawStates,
    vocabularyEvidence: rawEvidence,
    vocabularyReviews: rawReviews,
    vocabularySessions: rawSessions,
    wordbookProgress: rawWordbookProgress,
  } = state;
  const rows = useMemo(() => {
    void status;
    void vocabularyCatalogRevision;
    return groupWords({ vocabulary: rawVocabulary }, bookId, unitId);
  }, [rawVocabulary, bookId, unitId, status, vocabularyCatalogRevision]);
  const words = useMemo(
    () => rows.flatMap((row) =>
      row.entry
        ? [
            {
              ...row,
              entry: row.entry,
              resolved: resolveVocabularyLearningContext(row.entry, {
                bookId,
                unitId,
              }),
            },
          ]
        : [],
    ),
    [rows, bookId, unitId],
  );
  const urlSearch = params.get("search") || "";
  const [searchInput, setSearchInput] = useState(urlSearch);
  const pendingSearch = useRef<string | null>(null);
  const searchTimer = useRef<number | null>(null);
  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;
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
    setParamsRef.current((current) => {
      const next = new URLSearchParams(current);
      if (nextValue) next.set("search", nextValue);
      else next.delete("search");
      next.delete("page");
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
  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    pendingSearch.current = value;
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      searchTimer.current = null;
      flushSearch();
    }, 250);
  };
  const filtered = useMemo(
    () => {
      const q = searchInput.trim().toLowerCase();
      return q
        ? words.filter((row) =>
            `${row.entry.term} ${row.resolved.sense?.definition || ""}`
              .toLowerCase()
              .includes(q) || regionalSpellingForms(row.entry.term, row.resolved.sense).some(form => form.includes(q)),
          )
        : words;
    },
    [words, searchInput],
  );
  const maxPage = Math.max(0, Math.ceil(filtered.length / 50) - 1);
  const rawPage = searchInput !== urlSearch ? 0 : Math.max(0, Math.floor(Number(params.get("page")) || 0));
  const page = Math.min(maxPage, rawPage);
  const shown = filtered.slice(page * 50, page * 50 + 50);
  const learned = useMemo(() => {
    void vocabularyCatalogRevision;
    return getLearnedVocabularyIds(
      {
        vocabulary: rawVocabulary,
        vocabularyEvidence: rawEvidence,
        vocabularyReviews: rawReviews,
        vocabularySessions: rawSessions,
        wordbookProgress: rawWordbookProgress,
      },
      { ignoreVocabularyStates: true },
    );
  }, [rawVocabulary, rawEvidence, rawReviews, rawSessions, rawWordbookProgress, vocabularyCatalogRevision]);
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
  const preferences = normalizeVocabularyPreferences(
    state.settings?.vocabulary,
  );
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "search") next.delete("page");
    setParams(next, { replace: true, state: location.state });
  };
  return (
    <section className="view active vocabulary-view vocabulary-workbench">
      <VocabularyNavigation />
      <VocabularyBackLink fallback={`/vocabulary/wordbooks/${encodeURIComponent(bookId)}#group-${encodeURIComponent(unitId)}`}/>
      {status === "loading" ? (
        <PageLoadingState variant="cards" message="Loading group words…" onRetry={retry} retryLabel="Retry group" />
      ) : status === "error" ? (
        <StateMessage kind="error" message="Group words could not be loaded." onRetry={retry} retryLabel="Retry group" />
      ) : !book || !isGroup ? (
        <StateMessage kind="error" message="This wordbook group is unavailable." />
      ) : (
        <>
          <div className="page-tools vocabulary-group-words-heading">
            <div>
              <p className="vocabulary-group-path">
                {groupPath(bookId, unitId)}
              </p>
              <h1>{unit.title} words</h1>
              <p className="vocabulary-muted">
                {words.length} unique words · Original source order
              </p>
            </div>
            {words.some((row) => !row.entry.tags.includes("archived")) ? <div className="actions">
              <Link className="btn primary" to={`/vocabulary/wordbooks/${encodeURIComponent(bookId)}/groups/${encodeURIComponent(unitId)}/learn`}>Learn words <ArrowRight size={16} aria-hidden="true" /></Link>
              <Link className="btn line" to={`/vocabulary/study?bookId=${encodeURIComponent(bookId)}&unitId=${encodeURIComponent(unitId)}&dueOnly=false`}>Start assessment <ArrowRight size={16} aria-hidden="true" /></Link>
            </div> : null}
          </div>
          {rows.length > words.length ? (
            <p role="status">
              {rows.length - words.length} word entries are not available yet.
            </p>
          ) : null}
          <div className="toolbar">
            <input
              className="search"
              aria-label="Search group words"
              placeholder="Search words or meanings"
              value={searchInput}
              onChange={(event) => handleSearchChange(event.target.value)}
              onBlur={flushSearch}
              onKeyDown={(event) => {
                if (event.key === "Enter") flushSearch();
              }}
            />
            <span className="vocabulary-muted">
              {filtered.length} matching words
            </span>
          </div>
          <div
            className="vocabulary-group-word-table"
            role="table"
            aria-label="Group words"
          >
            <div className="vocabulary-group-word-head" role="row">
              <span role="columnheader">#</span>
              <span role="columnheader">Word</span>
              <span role="columnheader">Meaning in this group</span>
              <span role="columnheader">Learning status</span>
              <span role="columnheader"><span className="sr-only">Pronunciation</span></span>
            </div>
            {shown.map((row) => {
              const focus = `group-word-${row.entry.id}`;
              const archived = row.entry.tags.includes("archived");
              const sense = row.resolved.sense || undefined;
              const mastery = masteryIndex.getMastery(row.entry.id, sense?.id);
              const ipa = pronunciationIpa(row.entry, sense, preferences.accent);
              const url = entryUrl(
                row.entry.id,
                { bookId, unitId, senseId: sense?.id },
                origin,
              );
              return (
                <div
                  className="vocabulary-group-word-row"
                  role="row"
                  key={row.entry.id}
                >
                  <span role="cell" className="vocabulary-word-index">
                    {row.index}
                  </span>
                  <div role="cell" className="vocabulary-group-word-term">
                    {/* The term link covers the row, so the whole row opens the word details. */}
                    <Link
                      id={focus}
                      className="vocabulary-group-word-link"
                      to={url}
                      onClick={() => rememberVocabularyPosition(origin, focus)}
                    >
                      <span className="sr-only">{row.entry.term}</span>
                    </Link>
                    <span className="vocabulary-term" aria-hidden="true">{row.entry.term}</span>
                    {ipa ? <span className="vocabulary-ipa-inline">{ipa}</span> : null}
                  </div>
                  <div role="cell" className="vocabulary-group-word-meaning">
                    <p>
                      {vocabularyPartOfSpeech(sense?.pos) ? <small>{vocabularyPartOfSpeech(sense?.pos)}</small> : null}
                      {sense?.definition || "Definition not available yet"}
                    </p>
                  </div>
                  <div role="cell" className="vocabulary-group-word-status">
                    <span className="pill">
                      {archived
                        ? "Archived"
                        : learned.has(row.entry.id)
                          ? "Assessed"
                          : "Not started"}
                    </span>
                    {mastery.effective !== "new" || mastery.manual ? (
                      <small>{masteryLabel(mastery.effective)}{mastery.manual ? " · set by you" : ""}</small>
                    ) : null}
                  </div>
                  <div role="cell" className="vocabulary-group-word-play">
                    <Pronunciation
                      compact
                      entry={row.entry}
                      sense={row.resolved.sense || null}
                      accent={preferences.accent}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {!shown.length ? <StateMessage message="No words match your search." /> : null}
          <div className="vocabulary-pagination">
            <button
              type="button"
              className="btn line"
              disabled={page === 0}
              onClick={() => setParam("page", String(page - 1))}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Previous
            </button>
            <span>
              {filtered.length
                ? `${page * 50 + 1}–${Math.min((page + 1) * 50, filtered.length)} of ${filtered.length}`
                : "0 words"}{" "}
              · 50 per page
            </span>
            <button
              type="button"
              className="btn line"
              disabled={page === maxPage}
              onClick={() => setParam("page", String(page + 1))}
            >
              Next
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
    </section>
  );
}
