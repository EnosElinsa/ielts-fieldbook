import { isRegionalSpellingDifference } from '../../domain/vocabulary/spelling';
import type { VocabularyLearningEvent } from '../../domain/vocabulary/timeline';
import type { VocabularyEntry, VocabularySense } from '../../domain/vocabulary/types';
import { formatDateTime } from '../../lib/format';
import { groupPath } from './vocabularyNavigation';

const label = (value: string) => value.replace(/^./, (char) => char.toUpperCase());

const eventDate = (at: string | null | undefined) =>
  at && Number.isFinite(Date.parse(at)) ? formatDateTime(at) : 'Date unavailable';

export function VocabularyEntryTimeline({
  entry,
  primary,
  timeline,
}: {
  entry: VocabularyEntry;
  primary: VocabularySense | undefined;
  timeline: VocabularyLearningEvent[];
}) {
  return (
    <details className="vocabulary-secondary vocabulary-timeline">
      <summary>Learning history ({timeline.length})</summary>
      <p className="vocabulary-muted">
        Each saved review appears once. Dictation records both listening and spelling. Older
        evidence without a linked review remains separate.
      </p>
      {!timeline.length ? (
        <p>No saved learning events yet. Start an assessment to build your evidence.</p>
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
                  {event.dimensions.map(label).join(' + ')}
                </p>
              ) : null}
              <p>
                Verification: {event.verification ? label(event.verification) : 'Not recorded'}
              </p>
              <p>{event.response || 'No answer recorded'}</p>
              {event.mode === 'dictation' &&
              event.result === 'failure' &&
              isRegionalSpellingDifference(entry.term, event.response || '', entry.senses.find(sense => sense.id === event.senseId) ?? {}) ? (
                <p className="vocabulary-muted">
                  This spelling is accepted in current assessments. The historical result remains
                  Failure.
                </p>
              ) : null}
              {event.senseId && event.senseId !== primary?.id ? (
                <small>
                  Meaning:{' '}
                  {entry.senses.find((sense) => sense.id === event.senseId)?.definition ||
                    'Previous learning meaning'}
                </small>
              ) : null}
              {event.bookId && event.unitId ? (
                <small>{groupPath(event.bookId, event.unitId) || 'Recorded source group'}</small>
              ) : null}
              <time dateTime={event.occurredAt || undefined}>{eventDate(event.occurredAt)}</time>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
