import { normalizeAnswer } from './index';
import { matchesDictationSpelling } from './spelling';
import type { ReviewCard, VocabularyResult } from './types';
import type { VocabularyLearningContext } from './context';

export type VocabularySessionAnswer = {
  response: string;
  result?: VocabularyResult;
  verification?: 'self-reported' | 'pending';
  answeredAt: string;
  durationMs: number;
  flagged?: boolean;
  revealed?: boolean;
  checked?: boolean;
  usedHint?: boolean;
};

export type VocabularySessionResult = {
  cardId: string;
  entryId: string;
  senseId: string;
  term: string;
  expectedAnswer: string;
  prompt?: string;
  explanation?: string;
  contentVersion?: string;
  response: string;
  result: VocabularyResult;
  definition: string;
  example: string;
  errorType?: string;
  flagged?: boolean;
  context?: VocabularyLearningContext;
};

export function evaluateVocabularySessionAnswer(
  card: ReviewCard,
  response: string,
  options: Partial<Pick<VocabularySessionAnswer, 'result' | 'verification'>> = {},
): VocabularySessionResult {
  const text = typeof response === 'string' ? response : String(response || '');
  const entry = card.entry;
  const sense = entry.senses.find(item => item.id === card.senseId) || entry.senses[0];
  const expectedAnswer = card.task
    ? card.task.acceptedAnswers.join(' / ')
    : card.mode === 'distinction'
      ? sense?.distinctionTask?.answer || (sense?.synonyms || []).join(' / ')
      : entry.term;
  let result: VocabularyResult;
  let errorType: string | undefined;
  const normalizedText = normalizeAnswer(text);
  if (card.mode === 'production') {
    if (!normalizedText) {
      result = 'failure';
      errorType = 'unanswered';
    } else {
      result =
        options.verification === 'self-reported' &&
        (options.result === 'success' || options.result === 'partial' || options.result === 'failure')
          ? options.result
          : 'pending';
    }
  } else if (card.task) {
    const acceptedSet = new Set(card.task.acceptedAnswers.map(normalizeAnswer).filter(Boolean));
    const isDistractorOption = Boolean(
      card.task.options?.some(option => normalizeAnswer(option) === normalizedText) && !acceptedSet.has(normalizedText),
    );
    result =
      Boolean(normalizedText) &&
      !isDistractorOption &&
      card.task.acceptedAnswers.some(answer => matchesDictationSpelling(answer, text, card.mode === 'cloze' ? sense : { pos: sense?.pos }))
        ? 'success'
        : 'failure';
    if (!normalizedText) errorType = 'unanswered';
  } else if (card.mode === 'distinction') {
    const accepted = (sense?.distinctionTask?.answer ? [sense.distinctionTask.answer] : sense?.synonyms || []).filter(Boolean);
    const acceptedSet = new Set(accepted.map(normalizeAnswer).filter(Boolean));
    const isDistractorOption = Boolean(
      sense?.distinctionTask?.options?.some(option => normalizeAnswer(option) === normalizedText) &&
        !acceptedSet.has(normalizedText),
    );
    result =
      Boolean(normalizedText) &&
      !isDistractorOption &&
      accepted.some(answer => matchesDictationSpelling(answer, text, { pos: sense?.pos }))
        ? 'success'
        : 'failure';
    if (!normalizedText) errorType = 'unanswered';
  } else {
    result = (
      ['dictation', 'definition', 'cloze', 'synonym', 'distinction'].includes(card.mode)
        ? matchesDictationSpelling(expectedAnswer, text, sense ?? {})
        : normalizedText === normalizeAnswer(expectedAnswer) && Boolean(normalizedText)
    )
      ? 'success'
      : 'failure';
    if (!normalizedText) errorType = 'unanswered';
    else if (result === 'failure' && card.mode === 'dictation') {
      const expected = normalizeAnswer(expectedAnswer);
      errorType =
        normalizedText.length < expected.length
          ? 'missing letters'
          : normalizedText.length > expected.length
            ? 'extra letters'
            : 'wrong letters or word form';
    }
  }
  return {
    cardId: card.id,
    entryId: card.entryId,
    senseId: card.senseId,
    term: entry.term,
    expectedAnswer,
    response: text,
    result,
    ...(card.task ? { prompt: card.task.prompt, explanation: card.task.explanation } : {}),
    ...(card.contentVersion ? { contentVersion: card.contentVersion } : {}),
    ...(card.context ? { context: structuredClone(card.context) } : {}),
    definition: sense ? sense.definition : entry.meaning || '',
    example: sense ? sense.example || '' : entry.example || '',
    ...(errorType ? { errorType } : {}),
  };
}
