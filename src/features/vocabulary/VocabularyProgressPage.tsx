import { useMemo } from 'react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { StateMessage } from '../../components/AsyncState';
import { FilterMenu } from '../../components/ui';
import { getActiveWrongWords } from '../../domain/vocabulary';
import { createVocabularyMasteryIndex } from '../../domain/vocabulary/mastery';
import {
  getDueVocabularyReviewQueue,
  getLearnedVocabularyIds,
  getVocabularyPracticeResults,
} from '../../domain/vocabulary/progress';
import { formatCount } from '../../lib/format';
import { progressRangeStart } from '../progress/practiceActivity';
import { dateLabel } from './practicePresentation';
import { VocabularyLink as Link } from './VocabularyRouteLink';
import { VocabularyLayout, VocabularyStats } from './VocabularyShared';
import {
  DIMENSIONS,
  STATUS,
  bookStudy,
  books,
  label,
  wordbookEntryIds,
} from './vocabularyCatalogView';
import { useVocabularySearchParams } from './vocabularyNavigation';
import '../../styles/vocabulary.css';
import '../../styles/vocabulary-workbench.css';

export function VocabularyProgressPage({
  since: selectedSince,
  embedded = false,
}: { since?: number; embedded?: boolean } = {}) {
  const Heading = embedded ? 'h2' : 'h1';
  const SectionHeading = embedded ? 'h3' : 'h2';
  const fb = useCoreFieldbook();
  const [params, setParams] = useVocabularySearchParams();
  const rawRange = params.get('range');
  const range =
    rawRange && ['7', '30', '90', 'all'].includes(rawRange)
      ? (rawRange as '7' | '30' | '90' | 'all')
      : '30';
  const since = selectedSince ?? progressRangeStart(range);
  const { vocabularyCatalogRevision } = fb;
  const {
    vocabulary: rawVocabulary,
    vocabularyStates: rawStates,
    vocabularyEvidence: rawEvidence,
    vocabularyReviews: rawReviews,
    vocabularySessions: rawSessions,
    vocabularyGroupAttempts: rawGroupAttempts,
    wordbookProgress: rawWordbookProgress,
    wordbookEnrollments: rawWordbookEnrollments,
  } = fb.state;
  const states = rawStates || [];
  const entries = useMemo(() => rawVocabulary || [], [rawVocabulary]);
  const evidence = useMemo(() => rawEvidence || [], [rawEvidence]);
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
  const learnedIds = useMemo(() => {
    void vocabularyCatalogRevision;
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
    rawStates,
    rawReviews,
    rawEvidence,
    rawSessions,
    rawWordbookProgress,
    vocabularyCatalogRevision,
  ]);
  const results = useMemo(
    () =>
      getVocabularyPracticeResults(
        {
          vocabularyReviews: rawReviews,
          vocabularyEvidence: rawEvidence,
        },
        since,
      ),
    [rawReviews, rawEvidence, since],
  );
  const { practisedCount, successRate } = useMemo(() => {
    const practised = new Set<string>();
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
      successRate: assessedCount ? Math.round((successCount / assessedCount) * 100) : 0,
    };
  }, [results]);
  const dueCount = useMemo(() => {
    void vocabularyCatalogRevision;
    return getDueVocabularyReviewQueue({
      vocabulary: rawVocabulary,
      vocabularyStates: rawStates,
      vocabularyEvidence: rawEvidence,
      vocabularyReviews: rawReviews,
      vocabularySessions: rawSessions,
      wordbookProgress: rawWordbookProgress,
    }).length;
  }, [
    rawVocabulary,
    rawStates,
    rawEvidence,
    rawReviews,
    rawSessions,
    rawWordbookProgress,
    vocabularyCatalogRevision,
  ]);
  const wrongCount = useMemo(
    () =>
      getActiveWrongWords({
        vocabulary: rawVocabulary,
        vocabularyStates: rawStates,
        vocabularyEvidence: rawEvidence,
        vocabularyReviews: rawReviews,
      }).length,
    [rawVocabulary, rawStates, rawEvidence, rawReviews],
  );
  const statusCounts = useMemo(() => {
    const counts = Object.fromEntries(STATUS.map((status) => [status, 0])) as Record<
      (typeof STATUS)[number],
      number
    >;
    for (const entry of entries) {
      const effective = masteryIndex.getMastery(entry.id).effective;
      if (effective in counts) counts[effective] += 1;
    }
    return counts;
  }, [entries, masteryIndex]);
  const pendingEvidenceCount = useMemo(
    () => evidence.filter((item) => item.verification === 'pending' || item.result === 'pending').length,
    [evidence],
  );
  const enrolledBookProgress = useMemo(() => {
    void vocabularyCatalogRevision;
    const sliceState = {
      vocabulary: rawVocabulary,
      wordbookEnrollments: rawWordbookEnrollments,
      vocabularyReviews: rawReviews,
      vocabularySessions: rawSessions,
      vocabularyGroupAttempts: rawGroupAttempts,
      wordbookProgress: rawWordbookProgress,
    };
    const enrolledIds = new Set((rawWordbookEnrollments || []).map((item) => item.bookId));
    return books(sliceState)
      .filter((book) => enrolledIds.has(book.id))
      .map((book) => {
        const progress = bookStudy(sliceState, book.id, learnedIds);
        const words = wordbookEntryIds(progress);
        let mastered = 0;
        for (const id of words) {
          if (masteryIndex.getMastery(id).effective === 'mastered') mastered += 1;
        }
        return {
          book,
          progress,
          completed: progress.studiedIds.size,
          totalWords: words.size,
          mastered,
        };
      });
  }, [
    rawVocabulary,
    rawWordbookEnrollments,
    rawReviews,
    rawSessions,
    rawGroupAttempts,
    rawWordbookProgress,
    vocabularyCatalogRevision,
    learnedIds,
    masteryIndex,
  ]);
  return (
    <VocabularyLayout embedded={embedded}>
      <div className="page-tools">
        <Heading>{embedded ? 'Vocabulary activity' : 'Vocabulary progress'}</Heading>
        {!embedded ? (
          <FilterMenu
            label="Time range"
            value={range}
            onChange={(value) =>
              setParams(
                (current) => {
                  const next = new URLSearchParams(current);
                  next.set('range', value);
                  return next;
                },
                { replace: true },
              )
            }
            options={[
              { value: '7', label: 'Last 7 days' },
              { value: '30', label: 'Last 30 days' },
              { value: '90', label: 'Last 90 days' },
              { value: 'all', label: 'All time' },
            ]}
          />
        ) : null}
      </div>
      <VocabularyStats
        values={[
          ['Practice results', results.length],
          ['Words practised', practisedCount],
          ['Success rate', `${successRate}%`],
          ['Due cards', dueCount],
        ]}
      />
      <SectionHeading className="vocabulary-section-title">Wordbook progress · All time</SectionHeading>
      <p className="vocabulary-muted">
        Studied counts submitted answers, including mistakes. Mastered tracks spaced meaning,
        listening and spelling successes; usage is separate.
      </p>
      <div className="vocabulary-table">
        {enrolledBookProgress.map(({ book, progress, completed, totalWords, mastered }) => (
          <div className="vocabulary-unit vocabulary-book-progress" key={book.id}>
            <Link to={`/vocabulary/wordbooks?bookId=${book.id}`}>{book.title}</Link>
            <span>
              Studied {formatCount(completed)}/{formatCount(totalWords)} words ·{' '}
              {formatCount(progress.studied.length)}/{formatCount(progress.available.length)} groups
            </span>
            <span>
              Mastered {formatCount(mastered)}/{formatCount(totalWords)} words
            </span>
            <progress
              aria-label={`${book.title} studied words`}
              max={Math.max(1, totalWords)}
              value={Math.min(completed, totalWords)}
            />
          </div>
        ))}
      </div>
      <details className="vocabulary-progress-detail">
        <summary>
          <SectionHeading>Familiarity</SectionHeading>
        </summary>
        <SectionHeading className="vocabulary-section-title">Current vocabulary · All time</SectionHeading>
        <VocabularyStats
          values={[
            ['Entries', entries.length],
            ['Mastered words', statusCounts.mastered],
            ['Words to retry', wrongCount],
            ['Awaiting verification', pendingEvidenceCount],
          ]}
        />
        <p className="vocabulary-muted">
          Current totals across all time. Due cards include review modes for words you have already
          studied.
        </p>
        <div className="vocabulary-status-breakdown">
          {STATUS.map((status) => (
            <div key={status}>
              <span>{label(status)}</span>
              <strong>{formatCount(statusCounts[status])}</strong>
            </div>
          ))}
        </div>
        <p className="vocabulary-muted">
          Success rate counts assessed results in this range. Results awaiting feedback are excluded.
        </p>
      </details>
      <details className="vocabulary-progress-detail">
        <summary>
          <SectionHeading>Learning dimensions · All time</SectionHeading>
        </summary>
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
              .filter((row): row is NonNullable<typeof row> => Boolean(row));
            return (
              <div key={dimension}>
                <strong>{label(dimension)}</strong>
                <span>{formatCount(rows.reduce((sum, item) => sum + (item.successes || 0), 0))}</span>
                <span>{formatCount(rows.reduce((sum, item) => sum + (item.failures || 0), 0))}</span>
                <span>
                  {formatCount(
                    rows.filter(
                      (item) => item.nextReviewAt && new Date(item.nextReviewAt) <= new Date(),
                    ).length,
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </details>
      <details className="vocabulary-progress-detail">
        <summary>
          <SectionHeading>Recent practice results</SectionHeading>
        </summary>
        {results.length ? (
          <div className="vocabulary-evidence">
            {results.slice(0, 10).map((item, index) => (
              <div key={item.id || index}>
                <Link to={`/vocabulary/entry/${item.entryId}`}>
                  {masteryIndex.entriesById.get(item.entryId)?.term || 'Vocabulary entry'}
                </Link>
                <span>{label(item.mode || item.dimensions[0] || '')}</span>
                <span>{label(item.result || item.verification || '')}</span>
                <small>
                  {dateLabel(item.occurredAt, {
                    includeTime: false,
                    fallback: 'Source date unavailable',
                  })}
                </small>
              </div>
            ))}
          </div>
        ) : (
          <StateMessage message="No vocabulary practice results in this range." />
        )}
        <Link className="btn line" to="/vocabulary/history">
          View vocabulary history
        </Link>
      </details>
    </VocabularyLayout>
  );
}
