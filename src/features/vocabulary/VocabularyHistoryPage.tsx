import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { PanelLoadingState, StateMessage } from '../../components/AsyncState';
import { SelectField as ThemedSelectField } from '../../components/SelectField';
import { accountId } from '../../storage/remote';
import type { VocabularySessionRecord } from '../../domain/vocabulary/session';
import { plural } from '../../lib/format';
import { VocabularyLink as Link } from './VocabularyRouteLink';
import { VocabularyLayout } from './VocabularyShared';
import { label } from './vocabularyCatalogView';
import { groupPath, useVocabularySearchParams } from './vocabularyNavigation';
import '../../styles/vocabulary.css';
import '../../styles/vocabulary-workbench.css';

type HistoryRow = {
  id: string;
  mode: string;
  submittedAt?: string;
  startedAt?: string;
  summary?: Partial<VocabularySessionRecord['summary']>;
  selection?: VocabularySessionRecord['selection'];
  filter?: VocabularySessionRecord['filter'];
  sourceSnapshot?: VocabularySessionRecord['sourceSnapshot'];
  planId?: string;
  results?: VocabularySessionRecord['results'];
};

export function VocabularyHistoryPage() {
  const fb = useCoreFieldbook();
  const location = useLocation();
  const owner = accountId();
  const [historyParams, setHistoryParams] = useVocabularySearchParams();
  const rawSource = historyParams.get('source') || 'all';
  const source = ['all', 'planned', 'automatic', 'manual', 'self-directed'].includes(rawSource)
    ? rawSource
    : 'all';
  const rawPage = Number(historyParams.get('page') || 0);
  const page = Number.isInteger(rawPage) && rawPage >= 0 ? rawPage : 0;
  const setSource = (value: string) =>
    setHistoryParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (!value || value === 'all') next.delete('source');
        else next.set('source', value);
        next.delete('page');
        return next;
      },
      { replace: true, state: location.state },
    );
  const setPage = (value: number | ((current: number) => number)) =>
    setHistoryParams(
      (current) => {
        const next = new URLSearchParams(current);
        const resolved = Math.max(0, typeof value === 'function' ? value(page) : value);
        if (resolved === 0) next.delete('page');
        else next.set('page', String(resolved));
        return next;
      },
      { replace: true, state: location.state },
    );
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    rows: HistoryRow[];
    total: number;
  } | null>(null);
  const [error, setError] = useState('');
  const requestKey = JSON.stringify([owner, source, page, revision]);
  const loadHistoryPage = fb.loadVocabularyHistoryPage as typeof fb.loadVocabularyHistoryPage | undefined;
  useEffect(() => {
    if (!loadHistoryPage) return;
    let active = true;
    setError('');
    void loadHistoryPage({ source, offset: page * 20, limit: 20 }).then(
      (result) => {
        if (active) {
          setLoaded({
            key: requestKey,
            rows: result.rows as unknown as HistoryRow[],
            total: result.total,
          });
        }
      },
      () => {
        if (active) {
          setError('History could not be loaded. Your saved results are unchanged.');
        }
      },
    );
    return () => {
      active = false;
    };
  }, [loadHistoryPage, requestKey, source, page]);

  const local: HistoryRow[] = [...(fb.state.vocabularySessions || [])]
    .filter(
      (log) =>
        source === 'all' ||
        (source === 'self-directed'
          ? !log.planId
          : source === 'planned'
            ? Boolean(log.planId)
            : log.sourceSnapshot?.origin === source),
    )
    .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  const ready = !loadHistoryPage || loaded?.key === requestKey;
  const sessions: HistoryRow[] = loadHistoryPage
    ? ready && loaded
      ? loaded.rows
      : []
    : local.slice(page * 20, (page + 1) * 20);
  const total = loadHistoryPage
    ? ready && loaded
      ? loaded.total
      : 0
    : local.length;
  const pages = Math.max(1, Math.ceil(total / 20));
  return (
    <VocabularyLayout>
      <div className="page-tools vocabulary-history-tools">
        <h1>Vocabulary history</h1>
        <label className="vocabulary-history-source">
          Session source
          <ThemedSelectField
            aria-label="Session source"
            value={source}
            onValueChange={(value) => setSource(value)}
          >
            <option value="all">All sources</option>
            <option value="planned">All planned reviews</option>
            <option value="automatic">System arranged</option>
            <option value="manual">User arranged</option>
            <option value="self-directed">Self-directed</option>
          </ThemedSelectField>
        </label>
        <Link className="btn line" to="/vocabulary/review">
          Review vocabulary
        </Link>
      </div>
      {error ? (
        <StateMessage
          kind="error"
          message={error}
          onRetry={() => setRevision((value) => value + 1)}
        />
      ) : !ready ? (
        <PanelLoadingState message="Loading history…" />
      ) : sessions.length ? (
        <div className="vocabulary-history-list">
          {sessions.map((log) => {
            const bookId =
              (log.selection && 'bookId' in log.selection ? log.selection.bookId : undefined) ||
              log.filter?.bookId;
            const unitId =
              (log.selection && 'unitId' in log.selection ? log.selection.unitId : undefined) ||
              log.filter?.unitId;
            const itemTotal = log.summary?.total ?? log.results?.length ?? 0;
            const results = log.results || [];
            const summary = log.summary || {
              correct: results.filter((row) => row.result === 'success').length,
              incorrect: results.filter((row) => ['failure', 'partial'].includes(row.result)).length,
              pending: results.filter((row) => row.result === 'pending').length,
            };
            const validDate = Boolean(log.submittedAt && Number.isFinite(Date.parse(log.submittedAt)));
            return (
              <Link
                className="vocabulary-history-row"
                key={log.id}
                to={`/vocabulary/history/${encodeURIComponent(log.id)}`}
              >
                <div className="vocabulary-history-main">
                  <strong>
                    {label(log.mode)} ·{' '}
                    {bookId && unitId
                      ? groupPath(bookId, unitId) || 'Wordbook assessment'
                      : log.selection?.kind === 'retry'
                        ? 'Mistake retry'
                        : 'Vocabulary review'}
                  </strong>
                  <span>
                    {log.sourceSnapshot?.origin === 'manual'
                      ? 'User arranged'
                      : log.sourceSnapshot?.origin === 'automatic'
                        ? 'System arranged'
                        : log.planId
                          ? 'Planned review'
                          : 'Self-directed'}{' '}
                    ·{' '}
                    <time dateTime={validDate ? log.submittedAt : undefined}>
                      {validDate && log.submittedAt
                        ? new Date(log.submittedAt).toLocaleString('en-GB', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'Submission date unavailable'}
                    </time>
                  </span>
                </div>
                <div className="vocabulary-history-summary">
                  <strong>
                    {itemTotal} {itemTotal === 1 ? 'word' : 'words'}
                  </strong>
                  <small>
                    {log.mode === 'audio'
                      ? 'Listening activity · No mastery assessment'
                      : `${summary.correct || 0} correct · ${summary.incorrect || 0} incorrect`}
                  </small>
                  {log.mode !== 'audio' && summary.pending ? (
                    <small>{summary.pending} awaiting feedback</small>
                  ) : null}
                </div>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      ) : (
        <StateMessage message="Your submitted vocabulary sessions will appear here." />
      )}
      {ready && !error && pages > 1 && (
        <nav className="vocabulary-history-pagination" aria-label="Vocabulary history pages">
          <button
            type="button"
            className="btn line"
            disabled={!page}
            onClick={() => setPage((value) => value - 1)}
          >
            Previous page
          </button>
          <span>
            Page {page + 1} of {pages} · {plural(total, 'session')}
          </span>
          <button
            type="button"
            className="btn line"
            disabled={page + 1 >= pages}
            onClick={() => setPage((value) => value + 1)}
          >
            Next page
          </button>
        </nav>
      )}
    </VocabularyLayout>
  );
}
