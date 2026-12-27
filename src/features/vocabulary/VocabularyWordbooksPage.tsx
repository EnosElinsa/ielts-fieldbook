import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowRight, BookOpen, ChevronDown, Plus } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useToast } from '../../context/ToastContext';
import { PanelLoadingState, StateMessage } from '../../components/AsyncState';
import { cloneCollections } from '../../lib/cloneCollections';
import { accountId } from '../../storage/remote';
import { accountSignal } from '../../storage/accountIdentity';
import { enrollWordbook } from '../../domain/vocabulary';
import { normalizeVocabularyScope } from '../../domain/vocabulary/identities';
import { createVocabularyMasteryIndex } from '../../domain/vocabulary/mastery';
import { getLearnedVocabularyIds, vocabularyGroupProgress } from '../../domain/vocabulary/progress';
import { plural, formatCount } from '../../lib/format';
import { VocabularyBackLink, VocabularyLink as Link } from './VocabularyRouteLink';
import { VocabularyLayout } from './VocabularyShared';
import {
  assessmentLink,
  bookStudy,
  books,
  descendants,
  groupStudied,
  studyLink,
  unitPath,
  wordbookDescription,
  wordbookWordCount,
  type BookStudySummary,
  type BookWithEntries,
  type UnitWithStudyEntries,
} from './vocabularyCatalogView';
import { useVocabularySearchParams } from './vocabularyNavigation';
import '../../styles/vocabulary.css';
import '../../styles/vocabulary-workbench.css';

export function VocabularyWordbooksPage() {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const [params] = useVocabularySearchParams();
  const { bookId: pathBookId } = normalizeVocabularyScope(useParams());
  const [selectedBook, setSelectedBook] = useState(pathBookId || params.get('bookId') || '');
  useEffect(() => {
    setSelectedBook(pathBookId || params.get('bookId') || '');
  }, [pathBookId, params]);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [joining, setJoining] = useState('');
  const loadRef = useRef(fb.loadVocabularyCatalog);
  loadRef.current = fb.loadVocabularyCatalog;
  const request = useRef(0);
  const mounted = useRef(true);
  const owner = accountId();
  const scope = accountSignal();
  const current = useCallback(
    () => mounted.current && !scope.aborted && owner === accountId(),
    [owner, scope],
  );
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current += 1;
    };
  }, []);
  const loadCatalog = useCallback(async (id: string) => {
    if (!current()) return false;
    if (!loadRef.current) return true;
    const generation = ++request.current;
    setCatalogBusy(true);
    setCatalogError('');
    try {
      const result = (await loadRef.current(id || undefined)) as
        | boolean
        | { error?: string | { message?: string } }
        | void;
      if (!current() || generation !== request.current) return false;
      if (
        result === false ||
        (result && typeof result === 'object' && 'error' in result && result.error)
      ) {
        const err = typeof result === 'object' ? result.error : undefined;
        const message =
          (typeof err === 'object' && err ? err.message : undefined) ||
          (typeof err === 'string' ? err : undefined) ||
          'Catalog could not be loaded. Local starter content is available.';
        setCatalogError(message);
        return false;
      }
      return true;
    } catch (failure) {
      if (current() && generation === request.current) {
        setCatalogError(
          failure instanceof Error
            ? failure.message
            : 'Catalog could not be loaded. Local starter content is available.',
        );
      }
      return false;
    } finally {
      if (current() && generation === request.current) setCatalogBusy(false);
    }
  }, [current]);
  useEffect(() => {
    void loadCatalog(selectedBook);
  }, [selectedBook, loadCatalog]);

  const { vocabularyCatalogRevision } = fb;
  const {
    vocabulary: rawVocabulary,
    vocabularyStates: rawStates,
    vocabularyEvidence: rawEvidence,
    vocabularyReviews: rawReviews,
    vocabularySessions: rawSessions,
    vocabularyGroupAttempts: rawGroupAttempts,
    wordbookProgress: rawWordbookProgress,
  } = fb.state;
  const rawVocabularyLength = rawVocabulary?.length ?? 0;
  const rawStatesLength = rawStates?.length ?? 0;
  const rawEvidenceLength = rawEvidence?.length ?? 0;
  const rawReviewsLength = rawReviews?.length ?? 0;
  const rawSessionsLength = rawSessions?.length ?? 0;
  const rawGroupAttemptsLength = rawGroupAttempts?.length ?? 0;
  const rawWordbookProgressLength = rawWordbookProgress?.length ?? 0;
  const allBooks = useMemo(() => {
    void rawVocabularyLength;
    void vocabularyCatalogRevision;
    void catalogBusy;
    return books({ vocabulary: rawVocabulary });
  }, [rawVocabulary, rawVocabularyLength, vocabularyCatalogRevision, catalogBusy]);
  const book = allBooks.find((item) => item.id === selectedBook);
  const enrolled = (id: string) =>
    (fb.state.wordbookEnrollments || []).some((item) => item.bookId === id);
  const join = async (id: string) => {
    if (joining || !current()) return;
    setJoining(id);
    try {
      // A failed or superseded read must never enrol from a partial catalogue.
      if (!(await loadCatalog(id)) || !current()) return;
      const collections = ['wordbookEnrollments', 'vocabulary', 'vocabularyStates'] as const;
      const draft = cloneCollections(fb.stateRef.current, collections);
      if (!enrollWordbook(draft, id)) {
        setCatalogError('This wordbook is unavailable. Retry loading the catalog.');
        return;
      }
      const saved = await fb.persistNow(draft, { collections: [...collections] });
      if (!current()) return;
      if (saved) toast('Wordbook added.');
      else setCatalogError('Wordbook could not be saved. Retry adding it.');
    } catch {
      if (current()) setCatalogError('Wordbook could not be saved. Retry adding it.');
    } finally {
      if (mounted.current) setJoining('');
    }
  };
  const masteryIndex = useMemo(() => {
    void rawVocabularyLength;
    void rawStatesLength;
    void rawEvidenceLength;
    void rawReviewsLength;
    return createVocabularyMasteryIndex({
      vocabulary: rawVocabulary,
      vocabularyStates: rawStates,
      vocabularyEvidence: rawEvidence,
      vocabularyReviews: rawReviews,
    });
  }, [
    rawVocabulary,
    rawVocabularyLength,
    rawStates,
    rawStatesLength,
    rawEvidence,
    rawEvidenceLength,
    rawReviews,
    rawReviewsLength,
  ]);
  const learnedIds = useMemo(() => {
    void rawVocabularyLength;
    void rawStatesLength;
    void rawReviewsLength;
    void rawEvidenceLength;
    void rawSessionsLength;
    void rawWordbookProgressLength;
    void vocabularyCatalogRevision;
    void catalogBusy;
    return getLearnedVocabularyIds({
      vocabulary: rawVocabulary,
      vocabularyStates: rawStates,
      vocabularyReviews: rawReviews,
      vocabularyEvidence: rawEvidence,
      vocabularySessions: rawSessions,
      wordbookProgress: rawWordbookProgress,
    });
  }, [
    rawVocabulary,
    rawVocabularyLength,
    rawStates,
    rawStatesLength,
    rawReviews,
    rawReviewsLength,
    rawEvidence,
    rawEvidenceLength,
    rawSessions,
    rawSessionsLength,
    rawWordbookProgress,
    rawWordbookProgressLength,
    vocabularyCatalogRevision,
    catalogBusy,
  ]);
  const study = useMemo(() => {
    void rawVocabularyLength;
    void rawReviewsLength;
    void rawSessionsLength;
    void rawGroupAttemptsLength;
    void rawWordbookProgressLength;
    void vocabularyCatalogRevision;
    void catalogBusy;
    return book
      ? bookStudy(
          {
            vocabulary: rawVocabulary,
            vocabularyReviews: rawReviews,
            vocabularySessions: rawSessions,
            vocabularyGroupAttempts: rawGroupAttempts,
            wordbookProgress: rawWordbookProgress,
          },
          book.id,
          learnedIds,
        )
      : null;
  }, [
    rawVocabulary,
    rawVocabularyLength,
    rawReviews,
    rawReviewsLength,
    rawSessions,
    rawSessionsLength,
    rawGroupAttempts,
    rawGroupAttemptsLength,
    rawWordbookProgress,
    rawWordbookProgressLength,
    vocabularyCatalogRevision,
    catalogBusy,
    book,
    learnedIds,
  ]);

  const renderGroupRow = (
    activeBook: BookWithEntries,
    activeStudy: BookStudySummary,
    unit: UnitWithStudyEntries,
  ) => {
    const groupStatus = vocabularyGroupProgress(fb.state, unit, learnedIds);
    const mastered = unit.studyEntryIds.filter(
      (id) => masteryIndex.getMastery(id).effective === 'mastered',
    ).length;
    return (
      <article className="vocabulary-study-group" key={unit.id} id={`group-${unit.id}`}>
        <div>
          <h3>{unit.title}</h3>
          <p className="vocabulary-group-path">{unitPath(activeBook, unit, activeStudy.hierarchy)}</p>
          {unit.entryIds.length ? (
            <>
              <p>
                {plural(unit.entryIds.length, 'word')} ·{' '}
                {unit.studyEntryIds.length
                  ? `${groupStatus} · ${formatCount(mastered)} mastered`
                  : 'Archived · Excluded from study'}
              </p>
              {unit.archivedCount && unit.studyEntryIds.length ? (
                <p className="vocabulary-muted">
                  {formatCount(unit.archivedCount)} archived{' '}
                  {unit.archivedCount === 1 ? 'word' : 'words'} excluded from study
                </p>
              ) : null}
            </>
          ) : (
            <p className="vocabulary-muted">
              {unit.totalSourceWords ? `${plural(unit.totalSourceWords, 'source word')} | ` : ''}
              Content pending
            </p>
          )}
        </div>
        <div className="actions">
          <Link
            className="btn text"
            to={`/vocabulary/wordbooks/${encodeURIComponent(activeBook.id)}/groups/${encodeURIComponent(unit.id)}/words`}
          >
            View words
          </Link>
          {unit.studyEntryIds.length && enrolled(activeBook.id) ? (
            <Link className="btn text" to={assessmentLink(unit)}>
              Start assessment
            </Link>
          ) : null}
          {unit.studyEntryIds.length && enrolled(activeBook.id) ? (
            <Link
              className="btn primary"
              to={studyLink(unit)}
              aria-label={`Learn words: ${unitPath(activeBook, unit, activeStudy.hierarchy)}`}
            >
              Learn words
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </article>
    );
  };

  const renderChapter = (
    activeBook: BookWithEntries,
    activeStudy: BookStudySummary,
    unit: UnitWithStudyEntries,
  ) => {
    const children = activeStudy.hierarchy.filter((row) => row.parentId === unit.id);
    if (!children.length) return renderGroupRow(activeBook, activeStudy, unit);
    const rows = descendants(unit, activeStudy.hierarchy);
    const ids = new Set(rows.flatMap((row) => row.entryIds));
    const groups = activeStudy.groups.filter(
      (group) => group.studyEntryIds.length && rows.some((row) => row.id === group.id),
    );
    const completed = groups.filter((group) => groupStudied(fb.state, group, learnedIds)).length;
    const nextInside = groups.some((group) => group.id === activeStudy.next?.id);
    const next = groups.find((group) => !groupStudied(fb.state, group, learnedIds));
    return (
      <details
        className="vocabulary-study-chapter"
        id={`chapter-${encodeURIComponent(unit.id)}`}
        key={unit.id}
        open={nextInside || undefined}
      >
        <summary>
          <span>
            <strong>{unit.title}</strong>
            <small>
              {ids.size
                ? `${plural(ids.size, 'word')} · ${formatCount(completed)}/${formatCount(groups.length)} groups studied`
                : `${unit.totalSourceWords ? `${plural(unit.totalSourceWords, 'source word')} | ` : ''}Content pending`}
            </small>
          </span>
          <ChevronDown className="vocabulary-chapter-chevron" size={20} aria-hidden="true" />
        </summary>
        <div className="vocabulary-chapter-body">
          {next && enrolled(activeBook.id) ? (
            <Link className="btn text" to={studyLink(next)}>
              Continue chapter <ArrowRight size={15} aria-hidden="true" />
            </Link>
          ) : null}
          {children.map((child) => renderChapter(activeBook, activeStudy, child))}
        </div>
      </details>
    );
  };

  return (
    <VocabularyLayout ready={!catalogBusy}>
      <div className="page-tools">
        <div>
          <h1>Wordbook study</h1>
          <p className="vocabulary-muted">Your wordbooks and chapter progress.</p>
        </div>
      </div>
      {catalogBusy ? (
        <PanelLoadingState
          message="Loading catalog..."
          onRetry={() => void loadCatalog(selectedBook)}
          retryLabel="Retry catalog"
        />
      ) : null}
      {catalogError ? (
        <StateMessage
          kind="error"
          message={catalogError}
          onRetry={() => void loadCatalog(selectedBook)}
          retryLabel="Retry catalog"
          retryDisabled={catalogBusy}
        />
      ) : null}
      {book && study ? (
        <>
          <VocabularyBackLink fallback="/vocabulary/wordbooks" />
          <div className="vocabulary-study-heading">
            <div>
              <span className="vocabulary-eyebrow">Your wordbook</span>
              <h2>{book.title}</h2>
              <p>{wordbookDescription(book)}</p>
              <p className="vocabulary-muted">
                {plural(wordbookWordCount(study), 'word')} ·{' '}
                {plural(study.hierarchy.filter((unit) => unit.kind === 'chapter').length, 'chapter')}{' '}
                · {plural(study.groups.length, 'group')}
              </p>
              <p>
                {formatCount(study.studied.length)}/{formatCount(study.available.length)} available
                groups studied
              </p>
            </div>
            <div className="vocabulary-continue">
              {enrolled(book.id) ? (
                study.next ? (
                  <>
                    <p className="vocabulary-group-path">
                      {unitPath(book, study.next, study.hierarchy)}
                    </p>
                    <Link className="btn primary" to={studyLink(study.next)}>
                      {study.studied.length === study.available.length
                        ? 'Study again'
                        : study.studied.length
                          ? 'Continue study'
                          : 'Start first group'}
                      <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                    <small>{plural(study.next.studyEntryIds.length, 'word')} · Learn, then assess</small>
                  </>
                ) : study.studied.length ? (
                  <>
                    <p>All groups studied.</p>
                    <Link className="btn line" to={studyLink(study.available[0])}>
                      Study again
                    </Link>
                  </>
                ) : (
                  <p className="vocabulary-muted">
                    {study.groups.some((group) => group.entryIds.length)
                      ? 'All available words are archived. Restore a word to study this book.'
                      : 'Study will be available when group content is loaded.'}
                  </p>
                )
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  disabled={Boolean(joining) || catalogBusy || !study.available.length}
                  onClick={() => void join(book.id)}
                >
                  <Plus size={15} aria-hidden="true" />
                  Add wordbook
                </button>
              )}
            </div>
          </div>
          <p className="vocabulary-muted">
            Studied means you submitted an answer for every active word, not necessarily a correct
            answer. Foundation mastery tracks spaced meaning, listening and spelling successes
            separately.
          </p>
          <div className="vocabulary-study-chapters">
            {study.hierarchy
              .filter(
                (unit) =>
                  !unit.parentId || !study.hierarchy.some((parent) => parent.id === unit.parentId),
              )
              .map((unit) => renderChapter(book, study, unit))}
          </div>
          {!study.hierarchy.length && !catalogBusy && !catalogError ? (
            <StateMessage message="No chapters available yet." />
          ) : null}
        </>
      ) : (
        <>
          <div className="vocabulary-books">
            {allBooks.map((item) => {
              const progress = bookStudy(fb.state, item.id, learnedIds);
              return (
                <article className="vocabulary-book" key={item.id}>
                  <header>
                    <BookOpen size={22} aria-hidden="true" />
                    <h2>{item.title}</h2>
                  </header>
                  <div className="vocabulary-book-content">
                    <p>{wordbookDescription(item)}</p>
                    <div className="vocabulary-muted">
                      {plural(wordbookWordCount(progress), 'word')} ·{' '}
                      {plural(
                        progress.hierarchy.filter((unit) => unit.kind === 'chapter').length,
                        'chapter',
                      )}{' '}
                      · {plural(progress.groups.length, 'group')}
                    </div>
                    {enrolled(item.id) ? (
                      <div className="vocabulary-muted">
                        {formatCount(progress.studied.length)}/
                        {formatCount(progress.available.length)} groups studied
                      </div>
                    ) : null}
                  </div>
                  <footer className="actions">
                    <Link
                      className="btn line"
                      aria-label={`Open chapters: ${item.title}`}
                      to={`/vocabulary/wordbooks/${encodeURIComponent(item.id)}`}
                    >
                      Open chapters
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                    {!enrolled(item.id) ? (
                      <button
                        type="button"
                        className="btn primary"
                        disabled={!item.entryIds.length || Boolean(joining) || catalogBusy}
                        onClick={() => void join(item.id)}
                      >
                        <Plus size={15} aria-hidden="true" />
                        Add
                      </button>
                    ) : progress.next ? (
                      <Link className="btn primary" to={studyLink(progress.next)}>
                        {progress.studied.length ? 'Continue study' : 'Start study'}
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    ) : progress.studied.length ? (
                      <span className="pill green">All groups studied</span>
                    ) : (
                      <span className="pill">
                        {progress.groups.some((group) => group.entryIds.length)
                          ? 'Words archived'
                          : 'Content pending'}
                      </span>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
          {!allBooks.length && !catalogBusy && !catalogError ? (
            <StateMessage message="No wordbooks available yet." />
          ) : null}
        </>
      )}
    </VocabularyLayout>
  );
}
