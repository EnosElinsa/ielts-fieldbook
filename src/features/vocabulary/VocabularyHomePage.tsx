import { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { PanelLoadingState, StateMessage } from '../../components/AsyncState';
import { accountId } from '../../storage/remote';
import { loadReleasedVocabularyTeaching } from '../../storage/vocabularyCatalog';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { getVocabularyHomePractice, getVocabularyHomeRetries } from '../../domain/vocabulary/homePractice';
import { normalizeVocabularyPreferences, VOCABULARY_PRACTICE_MODES } from '../../domain/vocabulary/preferences';
import { oneQuestionPerWord } from '../../domain/vocabulary/reviewOrder';
import type { ReviewCard } from '../../domain/vocabulary/types';
import { nextHomeLearning } from '../../lib/planTemplates';
import { formatCount, plural } from '../../lib/format';
import { TaskStartButton } from '../planning/StudySchedule';
import { useVocabularyLocalDrafts } from './useVocabularyLocalDrafts';
import { VocabularyNavigation } from './VocabularyNav';
import { VocabularyNextPractice } from './VocabularyNextPractice';
import { VocabularyLink as Link } from './VocabularyRouteLink';
import { VocabularyLayout } from './VocabularyShared';
import { VocabularyWordsView } from './VocabularyWordsPage';
import { bookStudy, studyLink, unitPath } from './vocabularyCatalogView';
import { practiceUrl } from './vocabularyNavigation';
import '../../styles/vocabulary.css';
import '../../styles/vocabulary-workbench.css';
import '../../styles/vocabulary-home.css';

type OptionalVocabularyTeachingLoader = {
  ensureVocabularyTeaching?: (
    scopes: unknown[],
    options: { entryIds: string[]; force: boolean },
  ) => Promise<unknown>;
};

export function VocabularyPage({ wordsOnly = false }: { wordsOnly?: boolean } = {}) {
  return wordsOnly ? <VocabularyWordsView /> : <VocabularyHomePage />;
}

export function VocabularyHomePage() {
  const fb = useCoreFieldbook();
  const owner = accountId();
  const savedEntryIds = JSON.stringify(
    (fb.state.vocabulary || [])
      .filter((entry) => !entry.tags.includes('archived'))
      .map((entry) => entry.id)
      .sort(),
  );
  const loadCatalog = fb.loadVocabularyCatalog as typeof fb.loadVocabularyCatalog | undefined;
  const catalogKey = JSON.stringify([owner, savedEntryIds]);
  const [catalogLoad, setCatalogLoad] = useState<{
    key: string;
    status: 'loading' | 'ready' | 'error';
  }>({
    key: catalogKey,
    status: loadCatalog ? 'loading' : 'ready',
  });
  const catalogStatus = loadCatalog
    ? catalogLoad.key === catalogKey
      ? catalogLoad.status
      : 'loading'
    : 'ready';
  const [retry, setRetry] = useState(0);
  const [practiceClock, setPracticeClock] = useState(0);
  const ensureTeaching = (fb as OptionalVocabularyTeachingLoader).ensureVocabularyTeaching;
  useEffect(() => {
    if (!loadCatalog) return;
    let active = true;
    setCatalogLoad({ key: catalogKey, status: 'loading' });
    const entryIds = JSON.parse(savedEntryIds) as string[];
    Promise.all([
      loadCatalog(undefined, { force: retry > 0 }),
      entryIds.length
        ? typeof ensureTeaching === 'function'
          ? ensureTeaching([], { entryIds, force: retry > 0 })
          : loadReleasedVocabularyTeaching({ entryIds, allowMissingEntryIds: true, force: retry > 0 })
        : Promise.resolve(),
    ]).then(
      ([result]) => {
        if (active && accountId() === owner) {
          setCatalogLoad({ key: catalogKey, status: result === false ? 'error' : 'ready' });
        }
      },
      () => {
        if (active && accountId() === owner) {
          setCatalogLoad({ key: catalogKey, status: 'error' });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [loadCatalog, ensureTeaching, catalogKey, retry, owner, savedEntryIds]);

  const { vocabularyCatalogRevision } = fb;
  const guidance = useMemo(() => {
    void vocabularyCatalogRevision;
    void owner;
    void practiceClock;
    return catalogStatus === 'ready' ? getVocabularyHomePractice(fb.state) : { dueCards: [] as ReviewCard[] };
  }, [fb.state, catalogStatus, vocabularyCatalogRevision, owner, practiceClock]);
  useEffect(() => {
    if (!guidance.nextChangeAt) return;
    const nextChangeAt = guidance.nextChangeAt;
    const refresh = () => setPracticeClock((value) => value + 1);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = window.setTimeout(
      refresh,
      Math.max(1, Math.min(Date.parse(nextChangeAt) - Date.now() + 25, 3600000)),
    );
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [guidance.nextChangeAt, practiceClock, owner]);

  const deviceSessions = useVocabularyLocalDrafts(owner);
  const saved = deviceSessions.drafts[0]?.session;
  const preferences = normalizeVocabularyPreferences(fb.state.settings?.vocabulary);
  const mode = preferences.mode === 'audio' ? 'definition' : preferences.mode;
  const dueCards = guidance.dueCards;
  const reviewMode = dueCards.some((card) => card.mode === mode)
    ? mode
    : dueCards[0]?.mode || mode;
  const retries = useMemo(() => {
    void vocabularyCatalogRevision;
    return catalogStatus === 'ready' ? getVocabularyHomeRetries(fb.state) : [];
  }, [fb.state, catalogStatus, vocabularyCatalogRevision]);
  const dueLink = (targetMode: string) =>
    `/vocabulary/review?${new URLSearchParams({ mode: targetMode, dueOnly: 'true', scheduledOnly: 'true' })}`;
  const retryLink = (targetMode: string) =>
    `/vocabulary/review?${new URLSearchParams({ mode: targetMode, wrongOnly: 'true', dueOnly: 'false' })}`;
  const due = dueCards.filter((card) => card.mode === reviewMode);
  const dueTo = dueLink(reviewMode);
  const reviewLinks = (cards: ReviewCard[], makeLink: (targetMode: string) => string) =>
    VOCABULARY_PRACTICE_MODES.flatMap(({ value, label: modeTitle }) => {
      const matching = cards.filter((card) => card.mode === value);
      const count = value === 'dictation' ? oneQuestionPerWord(matching).length : matching.length;
      return count
        ? [
            <Link key={value} to={makeLink(value)}>
              <span>{modeTitle}</span> <strong>{formatCount(count)}</strong>
            </Link>,
          ]
        : [];
    });
  const dueLinks = reviewLinks(dueCards, dueLink);
  const retryLinks = reviewLinks(retries, retryLink);
  const nextLearning = useMemo(() => {
    void vocabularyCatalogRevision;
    void practiceClock;
    return nextHomeLearning(fb.state);
  }, [fb.state, vocabularyCatalogRevision, practiceClock]);
  const nextTarget = nextLearning?.target;
  const selectedEntryIds =
    nextTarget?.entryIds || nextTarget?.cards?.map((card) => card.entryId) || [];
  const enrollment = nextTarget?.bookId
    ? {
        book: VOCABULARY_CATALOG.books.find((book) => book.id === nextTarget.bookId),
        study: bookStudy(fb.state, nextTarget.bookId),
      }
    : undefined;
  const nextGroup = enrollment?.study.groups.find((group) => group.id === nextTarget?.unitId);
  const nextLearningUrl = nextGroup
    ? `${studyLink(nextGroup)}?${new URLSearchParams({
        batchSize: String(selectedEntryIds.length || nextTarget?.batchSize || 10),
        batch: String(nextTarget?.selectionPolicy === 'exact' ? 0 : nextTarget?.batchIndex || 0),
        ...(selectedEntryIds.length ? { selectedEntryIds: JSON.stringify(selectedEntryIds) } : {}),
      })}`
    : '/vocabulary/wordbooks';
  const suggestion =
    !saved && (!due.length || ['recovery', 'error'].includes(guidance.practice?.recommendation.reason || ''))
      ? guidance.practice
      : undefined;
  const showSuggestion = suggestion && (suggestion.recommendation.status === 'ready' || !nextGroup);
  const learning =
    nextGroup &&
    fb.state.wordbookProgress.find(
      (row) => row.bookId === nextGroup.bookId && row.unitId === nextGroup.id,
    )?.learning;
  const resumeParams = new URLSearchParams({ resume: 'true', mode: saved?.mode || mode });
  if (saved) resumeParams.set('resumeSessionId', saved.id);
  if (saved?.planId) resumeParams.set('planId', saved.planId);
  let resumeTo = `/vocabulary/review?${resumeParams}`;
  if (saved?.selection && 'bookId' in saved.selection) {
    const params = new URLSearchParams({
      bookId: saved.selection.bookId,
      unitId: saved.selection.unitId,
      mode: saved.mode,
      dueOnly: 'false',
      resume: 'true',
    });
    if (saved.selection.kind === 'learning-batch') {
      params.set('batch', String(saved.selection.batchIndex));
      params.set('batchSize', String(saved.selection.batchSize));
      params.set('batchCards', JSON.stringify(saved.selection.cards));
    }
    params.set('resumeSessionId', saved.id);
    if (saved.planId) params.set('planId', saved.planId);
    resumeTo = `/vocabulary/study?${params}`;
  }
  const href = due.length ? dueTo : nextLearningUrl;
  const action = due.length
    ? 'Review due words'
    : nextGroup
      ? learning?.viewedEntryIds?.length
        ? 'Continue learning'
        : 'Start learning'
      : 'Study wordbooks';
  const title = due.length
    ? 'Words due for review'
    : enrollment?.book
      ? enrollment.book.title
      : 'Choose a wordbook';
  const savedMode =
    saved && VOCABULARY_PRACTICE_MODES.find(({ value }) => value === saved.mode)?.label;
  const hasLearningHistory = Boolean(
    fb.state.vocabularyStates?.length ||
      fb.state.vocabularyEvidence?.length ||
      fb.state.vocabularyReviews?.length ||
      fb.state.vocabularyActivities?.length ||
      fb.state.vocabularySessions?.length ||
      fb.state.wordbookProgress?.length,
  );
  const firstRun =
    catalogStatus === 'ready' &&
    deviceSessions.ready &&
    !saved &&
    !fb.state.vocabulary.length &&
    !fb.state.wordbookEnrollments?.length &&
    !hasLearningHistory;
  if (firstRun) {
    return (
      <VocabularyLayout showNavigation={false}>
        <div className="page-tools">
          <h1>Vocabulary</h1>
        </div>
        <section className="vocabulary-home-next" aria-label="Get started with vocabulary">
          <h2>Build your vocabulary</h2>
          <p>
            Choose a wordbook, then learn your first group. Your next learning and review tasks will
            appear here.
          </p>
          <Link className="btn primary" to="/vocabulary/wordbooks">
            Choose a wordbook
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </section>
      </VocabularyLayout>
    );
  }
  return (
    <VocabularyLayout ready={catalogStatus !== 'loading'} showNavigation={false}>
      <div className="page-tools vocabulary-home-heading">
        <h1>Vocabulary</h1>
        <Link className="vocabulary-home-settings" to="/settings/vocabulary">
          Practice settings
        </Link>
      </div>
      <VocabularyNavigation />
      <section
        className={`vocabulary-home-next${saved ? ' has-draft' : showSuggestion ? ' has-recommendation' : ''}`}
        aria-label="Next vocabulary task"
      >
        {saved ? (
          <>
            <div>
              <h2>Saved practice</h2>
              <p>
                {plural(saved.cardIds.length, 'word')}
                {savedMode ? ` · ${savedMode}` : ''}
              </p>
            </div>
            <Link className="btn primary" to={resumeTo}>
              Continue practice
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </>
        ) : showSuggestion ? (
          <>
            <div className="vocabulary-home-word">
              <h2>
                <Link
                  to={`/vocabulary/entry/${encodeURIComponent(suggestion.entry.id)}?${new URLSearchParams({
                    senseId: suggestion.sense.id,
                    returnTo: '/vocabulary',
                  })}`}
                >
                  {suggestion.entry.term}
                </Link>
              </h2>
              <p className="vocabulary-home-meaning">{suggestion.sense.definition}</p>
            </div>
            <VocabularyNextPractice
              headingLevel={3}
              primaryAction
              recommendation={suggestion.recommendation}
              to={(targetMode) =>
                practiceUrl(suggestion.entry.id, suggestion.sense.id, {}, '/vocabulary', targetMode)
              }
            />
            {suggestion.recommendation.status === 'waiting' ? (
              <Link className="btn primary" to={nextLearningUrl}>
                {nextGroup ? 'Continue learning' : 'Study wordbooks'}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : null}
          </>
        ) : (
          <>
            <h2>{catalogStatus === 'ready' ? title : 'Your next vocabulary task'}</h2>
            {!due.length && nextGroup && enrollment?.book && catalogStatus === 'ready' ? (
              <p>
                {unitPath(enrollment.book, nextGroup, enrollment.study.hierarchy)} ·{' '}
                {plural(selectedEntryIds.length || nextTarget?.batchSize || 10, 'new word')}
              </p>
            ) : null}
            {catalogStatus === 'loading' ? (
              <PanelLoadingState message="Preparing your vocabulary recommendations..." />
            ) : catalogStatus === 'error' ? (
              <StateMessage
                kind="error"
                message="Vocabulary recommendations could not be loaded."
                onRetry={() => setRetry((value) => value + 1)}
              />
            ) : !due.length && nextLearning?.plan ? (
              <TaskStartButton plan={nextLearning.plan} />
            ) : (
              <Link className="btn primary" to={href}>
                {action}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
            {!due.length &&
            nextGroup &&
            suggestion?.recommendation.status === 'waiting' &&
            suggestion.recommendation.dueAt ? (
              <p className="vocabulary-muted vocabulary-home-waiting">
                Next saved-meaning practice:{' '}
                <time dateTime={suggestion.recommendation.dueAt}>
                  {new Date(suggestion.recommendation.dueAt).toLocaleString('en-GB', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
                .
              </p>
            ) : null}
          </>
        )}
      </section>
      <ul className="vocabulary-home-summary" role="list" aria-label="Vocabulary summary">
        <li>
          <div role="group" aria-label="Due cards" className="vocabulary-home-review-counts">
            <span>Due cards</span>
            {catalogStatus === 'ready' ? (
              dueLinks.length ? (
                dueLinks
              ) : (
                <strong>0</strong>
              )
            ) : (
              <strong>…</strong>
            )}
          </div>
        </li>
        <li>
          <div role="group" aria-label="Words to retry" className="vocabulary-home-review-counts">
            <span>Words to retry</span>
            {catalogStatus === 'ready' ? (
              retryLinks.length ? (
                retryLinks
              ) : (
                <strong>0</strong>
              )
            ) : (
              <strong>…</strong>
            )}
          </div>
        </li>
        <li>
          <span>Saved words</span>
          <strong>
            {formatCount(
              (fb.state.vocabulary || []).filter((entry) => !entry.tags.includes('archived')).length,
            )}
          </strong>
        </li>
      </ul>
    </VocabularyLayout>
  );
}
