import { VOCABULARY_CONTENT_VERSION } from './content';
import { hashText, makeId, nowIso } from '../utils';
import { normalizeAnswer, recordAudioActivity, recordVocabularyReview } from './index';
import { matchesDictationSpelling } from './spelling';
import type { ReviewCard, ReviewQueueFilter, VocabularyResult, VocabularyStore } from './types';
import type { VocabularyPracticeMode, VocabularyPreferences } from './preferences';
import { normalizeVocabularyPreferences } from './preferences';
import { isVocabularySessionSelection } from './selection';
import type { VocabularySessionSelection } from './selection';
import { VOCABULARY_CATALOG } from './catalog';
import { isVocabularyLearningContext } from './context';
import type { VocabularyLearningContext } from './context';
import { matchesVocabularySource } from './sources';
import { isRegisteredRestoredVocabularySense } from './readiness';
import { freezeVocabularyPronunciation, isFrozenVocabularyPronunciation } from './sensePronunciation';
export type { VocabularySessionSelection } from './selection';

export type VocabularySessionAnswer = {
  response: string; result?: VocabularyResult; verification?: 'self-reported' | 'pending';
  answeredAt: string; durationMs: number; flagged?: boolean; revealed?: boolean; checked?: boolean; usedHint?: boolean;
};
export type VocabularyPracticeSession = {
  planId?: string;
  parentSessionId?: string;
  sourceSnapshot?: {origin:'automatic'|'manual'|'self-directed';planId?:string;dateKey?:string;title?:string};
  returnTo?: string;
  id: string; mode: VocabularyPracticeMode; preferences: VocabularyPreferences; filter: ReviewQueueFilter;
  cardIds: { id: string; entryId: string; senseId: string; mode: VocabularyPracticeMode }[];
  answers: Record<string, VocabularySessionAnswer>; index: number;
  selection?: VocabularySessionSelection;
  contentVersion?: string; cardSnapshots?: ReviewCard[];
  status: 'active' | 'paused' | 'submitted'; startedAt: string; submittedAt?: string;
};
export type VocabularySessionSnapshot = VocabularyPracticeSession;
export type VocabularySessionResult = {
  cardId: string; entryId: string; senseId: string; term: string; expectedAnswer: string;
  prompt?: string; explanation?: string; contentVersion?: string; response: string; result: VocabularyResult; definition: string; example: string; errorType?: string; flagged?: boolean;
  context?: VocabularyLearningContext;
};
export type VocabularySessionSummary = { total: number; correct: number; incorrect: number; pending: number; unanswered?: number; listened?: number };
export type VocabularySessionRecord = {
  planId?: string;
  parentSessionId?: string;
  sourceSnapshot?: VocabularyPracticeSession['sourceSnapshot'];
  returnTo?: string;
  id: string; mode: VocabularyPracticeMode; status: 'submitted'; startedAt: string; submittedAt: string;
  preferences: VocabularyPreferences; filter: ReviewQueueFilter; summary: VocabularySessionSummary;
  results: VocabularySessionResult[]; entryIds: string[]; reviewIds: string[]; updatedAt: string; selection?: VocabularySessionSelection; contentVersion?: string; cardSnapshots?: ReviewCard[];
};
export function createVocabularySession(cards: ReviewCard[], mode: VocabularyPracticeMode, preferences: unknown, filter: ReviewQueueFilter = {}, selection?: VocabularySessionSelection): VocabularyPracticeSession {
  if (selection && !isVocabularySessionSelection(selection)) throw new Error('Invalid vocabulary session selection.');
  const normalized = { ...normalizeVocabularyPreferences(preferences), mode };
  const id = makeId('vocab-session');
  const unique = new Map<string, ReviewCard>();
  cards.forEach(card => {
    if (card.entry?.id === card.entryId && card.context !== undefined && !isVocabularyLearningContext(card.context, card)) throw new Error('Invalid vocabulary card context.');
    const id = card.id;
    if (!unique.has(id)) unique.set(id, card);
  });
  let selected = [...unique.values()];
  if (selection?.kind === 'learning-batch') {
    selected = selection.cards.map(ref => {
      const card = selected.find(item => item.entryId === ref.entryId && item.senseId === ref.senseId);
      if (!card || !card.sources.some(source => source.bookId === selection.bookId && source.unitId === selection.unitId)) throw new Error('Frozen learning batch is unavailable.');
      return card;
    });
    filter = { ...filter, bookId: selection.bookId, unitId: selection.unitId, dueOnly: false };
  }
  const planned = selection?.kind === 'planned-review';
  if (planned) selected = selection.cards.map(ref => {
    const card = selected.find(item => item.entryId === ref.entryId && item.senseId === ref.senseId && item.mode === mode);
    if (!card) throw new Error('Frozen planned review is unavailable.');
    return card;
  });
  if (!planned && (mode === 'dictation' || mode === 'audio')) {
    const entries = new Set<string>();
    selected = selected.filter(card => entries.has(card.entryId) ? false : (entries.add(card.entryId), true));
  }
  if (!planned && normalized.order === 'due') selected.sort((a, b) => (a.scheduledDueAt===null?'9999':a.scheduledDueAt||a.dueAt).localeCompare(b.scheduledDueAt===null?'9999':b.scheduledDueAt||b.dueAt) || a.id.localeCompare(b.id));
  if (!planned && normalized.order === 'random') selected.sort((a, b) => hashText(`${id}:${a.id}`).localeCompare(hashText(`${id}:${b.id}`)) || a.id.localeCompare(b.id));
  if (!planned && selection?.kind !== 'unit' && selection?.kind !== 'specialist' && selection?.kind !== 'retry' && selection?.kind !== 'learning-batch') selected = selected.slice(0, normalized.sessionSize);
  if (selected.length > 10000) throw new Error('Vocabulary session size is invalid.');
  selected = selected.map(card => {
    if (card.entry?.id !== card.entryId || !Array.isArray(card.entry.senses)) return card;
    const sense = card.entry.senses.find(sense => sense.id === card.senseId);
    if (card.pronunciation !== undefined && !isFrozenVocabularyPronunciation(card.pronunciation, card.entry, sense)) throw new Error('Invalid frozen pronunciation.');
    const pronunciation = card.pronunciation ?? freezeVocabularyPronunciation(card.entry, sense);
    return pronunciation !== undefined ? { ...card, pronunciation } : card;
  });
  const startedAt = nowIso();
  return {
    id, mode, ...(planned ? {planId: selection.planId} : {}), preferences: normalized, filter: { ...filter },
    cardIds: selected.map(card => ({ id: card.id, entryId: card.entryId, senseId: card.senseId, mode })),
    ...(selected.every(card => card.entry?.id === card.entryId && Array.isArray(card.entry.senses)) ? {contentVersion: selected[0]?.contentVersion || VOCABULARY_CONTENT_VERSION, cardSnapshots: structuredClone(selected)} : {}), answers: {}, index: 0, status: 'active', startedAt, ...(selection ? { selection: structuredClone(selection) } : {}),
  };
}
export function updateVocabularySessionAnswer(session: VocabularyPracticeSession, cardId: string, response: string, options: Partial<Pick<VocabularySessionAnswer, 'durationMs' | 'result' | 'verification' | 'usedHint'>> = {}): VocabularyPracticeSession {
  if (session.status === 'submitted') throw new Error('Submitted vocabulary sessions cannot be edited.');
  if (!session.cardIds.some(card => card.id === cardId)) throw new Error('Vocabulary card is not in this session.');
  const previous = session.answers[cardId];
  const usedHint = options.usedHint ?? previous?.usedHint;
  const answer: VocabularySessionAnswer = {
    response: typeof response === 'string' ? response.slice(0, 10000) : String(response || '').slice(0, 10000),
    answeredAt: nowIso(), durationMs: typeof options.durationMs === 'number' && Number.isFinite(options.durationMs) ? Math.max(0, Math.min(120_000, options.durationMs)) : 0,
    ...(options.result ? { result: options.result } : {}), ...(options.verification ? { verification: options.verification } : {}),
    ...(typeof previous?.flagged === 'boolean' ? { flagged: previous.flagged } : {}),
    ...(typeof usedHint === 'boolean' ? { usedHint } : {}),
  };
  return { ...session, answers: { ...session.answers, [cardId]: answer } };
}
export function evaluateVocabularySessionAnswer(card: ReviewCard, response: string, options: Partial<Pick<VocabularySessionAnswer, 'result' | 'verification'>> = {}): VocabularySessionResult {
  const text = typeof response === 'string' ? response : String(response || '');
  const entry = card.entry;
  const sense = entry.senses.find(item => item.id === card.senseId) || entry.senses[0];
  const expectedAnswer = card.task ? card.task.acceptedAnswers.join(' / ') : card.mode === 'distinction' ? sense?.distinctionTask?.answer || (sense?.synonyms || []).join(' / ') : entry.term;
  let result: VocabularyResult;
  let errorType: string | undefined;
  const normalizedText = normalizeAnswer(text);
  if (card.mode === 'production') {
    if (!normalizedText) { result = 'failure'; errorType = 'unanswered'; }
    else result = options.verification === 'self-reported' && (options.result === 'success' || options.result === 'partial' || options.result === 'failure') ? options.result : 'pending';
  } else if (card.task) {
    const acceptedSet = new Set(card.task.acceptedAnswers.map(normalizeAnswer).filter(Boolean));
    const isDistractorOption = Boolean(card.task.options?.some(option => normalizeAnswer(option) === normalizedText) && !acceptedSet.has(normalizedText));
    result = Boolean(normalizedText) && !isDistractorOption && card.task.acceptedAnswers.some(answer => matchesDictationSpelling(answer, text)) ? 'success' : 'failure';
    if (!normalizedText) errorType = 'unanswered';
  } else if (card.mode === 'distinction') {
    const accepted = (sense?.distinctionTask?.answer ? [sense.distinctionTask.answer] : sense?.synonyms || []).filter(Boolean);
    const acceptedSet = new Set(accepted.map(normalizeAnswer).filter(Boolean));
    const isDistractorOption = Boolean(sense?.distinctionTask?.options?.some(option => normalizeAnswer(option) === normalizedText) && !acceptedSet.has(normalizedText));
    result = Boolean(normalizedText) && !isDistractorOption && accepted.some(answer => matchesDictationSpelling(answer, text)) ? 'success' : 'failure';
    if (!normalizedText) errorType = 'unanswered';
  } else {
    result = (['dictation', 'definition', 'cloze', 'synonym', 'distinction'].includes(card.mode) ? matchesDictationSpelling(expectedAnswer, text) : normalizedText === normalizeAnswer(expectedAnswer) && Boolean(normalizedText)) ? 'success' : 'failure';
    if (!normalizedText) errorType = 'unanswered';
    else if (result === 'failure' && card.mode === 'dictation') {
      const expected = normalizeAnswer(expectedAnswer);
      errorType = normalizedText.length < expected.length ? 'missing letters' : normalizedText.length > expected.length ? 'extra letters' : 'wrong letters or word form';
    }
  }
  return { cardId: card.id, entryId: card.entryId, senseId: card.senseId, term: entry.term, expectedAnswer, response: text, result, ...(card.task ? {prompt:card.task.prompt,explanation:card.task.explanation} : {}), ...(card.contentVersion ? {contentVersion:card.contentVersion} : {}), ...(card.context ? {context:structuredClone(card.context)} : {}), definition: sense?.definition || entry.meaning || '', example: sense?.example || entry.example || '', ...(errorType ? { errorType } : {}) };
}
export function buildVocabularySessionCommit<S extends VocabularyStore>(state: S, session: VocabularyPracticeSession, cards: ReviewCard[]): { state: S; sessionRecord: VocabularySessionRecord; results: VocabularySessionResult[]; summary: VocabularySessionSummary } {
  const targetState = structuredClone(state);
  if (session.selection && !isVocabularySessionSelection(session.selection)) throw new Error('Invalid vocabulary session selection.');
  if (session.selection?.kind === 'planned-review' && (session.planId !== session.selection.planId || session.selection.cards.length !== session.cardIds.length || session.selection.cards.some((ref, index) => ref.entryId !== session.cardIds[index].entryId || ref.senseId !== session.cardIds[index].senseId))) throw new Error('Planned review selection does not match this session.');
  const existing = (targetState as S & { vocabularySessions?: VocabularySessionRecord[] }).vocabularySessions || [];
  const prior = existing.find(record => record.id === session.id);
  if (prior) return { state: targetState, sessionRecord: structuredClone(prior), results: structuredClone(prior.results), summary: structuredClone(prior.summary) };
  if (session.status !== 'active' && session.status !== 'paused') throw new Error('Only active or paused vocabulary sessions can be submitted.');
  if (!session.cardIds.length || session.cardIds.length > 10000) throw new Error('Vocabulary session size is invalid.');
  const byId = new Map((session.cardSnapshots || cards).map(card => [card.id, card]));
  for (const card of byId.values()) {
    if (card.pronunciation !== undefined && !isFrozenVocabularyPronunciation(card.pronunciation,card.entry,card.entry.senses.find(sense=>sense.id===card.senseId))) throw new Error('Invalid frozen pronunciation.');
  }
  const entriesById = new Map(targetState.vocabulary.map(entry => [entry.id, entry]));
  const catalogById = new Map((VOCABULARY_CATALOG.entries as unknown as typeof targetState.vocabulary).map(entry => [entry.id, entry]));
  const selection = session.selection?.kind === 'unit' || session.selection?.kind === 'learning-batch' ? session.selection : undefined;
  const audio = session.mode === 'audio';
  const seen = new Set<string>();
  session.cardIds.forEach(ref => {
    if (seen.has(ref.id)) throw new Error('Vocabulary session contains duplicate cards.');
    seen.add(ref.id);
    const card = byId.get(ref.id);
    if (card?.context !== undefined && (!isVocabularyLearningContext(card.context, ref) || selection && card.context.bookId !== undefined && (card.context.bookId !== selection.bookId || card.context.unitId !== selection.unitId))) throw new Error('Invalid vocabulary card context.');
    let entry = entriesById.get(ref.entryId);
    const retainEntry = audio || Boolean(normalizeAnswer(session.answers[ref.id]?.response));
    if (!entry) {
      const catalogEntry = catalogById.get(ref.entryId);
      if (catalogEntry) {
        entry = structuredClone(catalogEntry);
        if (retainEntry) {
          targetState.vocabulary.push(entry);
          entriesById.set(entry.id, entry);
        }
      }
    }
    if (!card || card.entryId !== ref.entryId || card.senseId !== ref.senseId || !entry || entry.tags.includes('archived') || !(entry.senses.some(sense => sense.id === ref.senseId) || (session.cardSnapshots || cards).some(snapshot => snapshot.entryId === ref.entryId && snapshot.senseId === ref.senseId && snapshot.entry.senses.some(sense => sense.id === ref.senseId && (sense.id.startsWith('kaikki:') || isRegisteredRestoredVocabularySense(ref.entryId, sense) || sense.id.startsWith('editorial:') && sense.source === 'Fieldbook editorial' && isVocabularyLearningContext(snapshot.context, snapshot))))) || normalizeAnswer(card.entry.term) !== normalizeAnswer(entry.term) || ref.mode !== session.mode || (session.mode !== 'audio' && card.mode !== session.mode)) throw new Error('Vocabulary session card is stale.');
    if (!retainEntry) return;
    if (!entry.senses.some(sense => sense.id === ref.senseId) ) { const sense = card?.entry.senses.find(item => item.id === ref.senseId); if (sense) entry.senses.push(structuredClone(sense)); }
    if (selection && !entry.sources.some(source => source.bookId === selection.bookId && source.unitId === selection.unitId)) entry.sources.push({ type: 'wordbook', id: `${selection.bookId}:${selection.unitId}:${entry.id}`, bookId: selection.bookId, unitId: selection.unitId });
  });
  const submittedAt = session.submittedAt || nowIso();
  const reviewIds: string[] = [];
  const results = session.cardIds.map(ref => {
    const card = byId.get(ref.id)!;
    const answer = session.answers[ref.id];
    const result = evaluateVocabularySessionAnswer(card, answer?.response || '', answer ? { result: answer.result, verification: answer.verification } : {});
    if (audio) {
      result.result = 'pending'; delete result.errorType;
      if (normalizeAnswer(answer?.response) === 'listened') {
        const activity = recordAudioActivity(targetState, ref.entryId, submittedAt);
        if (activity) Object.assign(activity, { id: `${session.id}:${ref.id}:audio`, sessionId: session.id });
      }
    } else if (result.errorType === 'unanswered') {
      result.result = 'pending';
    } else {
      const source = (selection ? card.sources?.find(source => source.bookId === selection.bookId && source.unitId === selection.unitId) : undefined) || card.sources?.find(source => matchesVocabularySource(source, session.filter, ref.senseId));
      const reviewId = `${session.id}:${ref.id}`;
      const requestRetention = (targetState as VocabularyStore & { settings?: { vocabulary?: { targetRetention?: number } } }).settings?.vocabulary?.targetRetention ?? session.preferences.targetRetention;
      recordVocabularyReview(targetState, { id: reviewId, entryId: ref.entryId, senseId: ref.senseId, mode: card.mode, result: result.result, response: result.response, occurredAt: submittedAt, durationMs: answer?.durationMs, usedHint: Boolean(answer?.usedHint), requestRetention, verification: result.result === 'pending' ? 'pending' : card.mode === 'production' ? 'self-reported' : 'objective',
        sourceType: source?.type, sourceId: source?.id, bookId: selection?.bookId || session.filter.bookId || source?.bookId, unitId: selection?.unitId || session.filter.unitId || source?.unitId, skill: session.filter.skill || source?.skill,
      });
      const review = targetState.vocabularyReviews.find(item => item.id === `${session.id}:${ref.id}`) as unknown as Record<string, unknown> | undefined;
      if (review) review.sessionId = session.id;
      reviewIds.push(reviewId);
      targetState.vocabularyEvidence.filter(event => event.id?.startsWith(`${session.id}:${ref.id}:`)).forEach(event => Object.assign(event, { sessionId: session.id }));
    }
    if (typeof answer?.flagged === 'boolean') result.flagged = answer.flagged;
    return result;
  });
  const unanswered = results.filter(result => result.errorType === 'unanswered').length;
  const summary: VocabularySessionSummary = {
    total: results.length,
    correct: results.filter(result => result.result === 'success').length,
    incorrect: results.filter(result => result.result === 'failure' || result.result === 'partial').length,
    pending: audio ? 0 : results.filter(result => result.result === 'pending').length - unanswered,
    ...(unanswered ? { unanswered } : {}),
    ...(audio ? { listened: results.filter(result => normalizeAnswer(result.response) === 'listened').length } : {}),
  };
  const sessionRecord: VocabularySessionRecord = { id: session.id, mode: session.mode, status: 'submitted', startedAt: session.startedAt, submittedAt, preferences: structuredClone(session.preferences), filter: structuredClone(session.filter), summary, results: structuredClone(results), entryIds: [...new Set(session.cardIds.map(card => card.entryId))], reviewIds, updatedAt: submittedAt, ...(session.contentVersion ? { contentVersion: session.contentVersion, cardSnapshots: structuredClone(session.cardSnapshots) } : {}), ...(session.selection ? { selection: structuredClone(session.selection) } : {}) };
  if (session.planId) sessionRecord.planId = session.planId;
  if (session.parentSessionId) sessionRecord.parentSessionId=session.parentSessionId;
  if (session.sourceSnapshot) sessionRecord.sourceSnapshot=structuredClone(session.sourceSnapshot);
  if (session.returnTo) sessionRecord.returnTo = session.returnTo;
  (targetState as S & { vocabularySessions?: VocabularySessionRecord[] }).vocabularySessions = [...existing, sessionRecord];
  return { state: targetState, sessionRecord, results, summary };
}
