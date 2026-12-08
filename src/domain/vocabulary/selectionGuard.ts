export type VocabularyLearningBatchSelection = {
  kind: 'learning-batch';
  bookId: string;
  unitId: string;
  batchIndex: number;
  batchSize: number;
  cards: { entryId: string; senseId: string }[];
};

export type VocabularySessionSelection =
  | VocabularyLearningBatchSelection
  | { kind: 'planned-review'; planId: string; cards: { entryId: string; senseId: string }[] }
  | { kind: 'unit'; bookId: string; unitId: string }
  | { kind: 'specialist'; bookId: string; unitId: string }
  | { kind: 'batch' }
  | { kind: 'retry' };

const validId = (value: string) =>
  value.length > 0 && value.length <= 500 && value.trim() === value && !['__proto__', 'prototype', 'constructor'].includes(value);

export const isVocabularySessionSelection = (value: unknown): value is VocabularySessionSelection => {
  if (!value || typeof value !== 'object') return false;
  const input = value as Record<string, unknown>;
  if (input.kind === 'batch' || input.kind === 'retry') return Object.keys(input).length === 1;
  if (input.kind === 'planned-review') {
    if (
      Object.keys(input).length !== 3 ||
      typeof input.planId !== 'string' ||
      !validId(input.planId) ||
      !Array.isArray(input.cards) ||
      !input.cards.length ||
      input.cards.length > 10000
    ) {
      return false;
    }
    const pairs = new Set<string>();
    return input.cards.every(card => {
      if (
        !card ||
        typeof card !== 'object' ||
        Array.isArray(card) ||
        Object.keys(card).length !== 2 ||
        typeof (card as Record<string, unknown>).entryId !== 'string' ||
        !validId((card as Record<string, unknown>).entryId as string) ||
        typeof (card as Record<string, unknown>).senseId !== 'string' ||
        !validId((card as Record<string, unknown>).senseId as string)
      ) {
        return false;
      }
      const typed = card as { entryId: string; senseId: string };
      const key = JSON.stringify([typed.entryId, typed.senseId]);
      if (pairs.has(key)) return false;
      pairs.add(key);
      return true;
    });
  }
  if (input.kind === 'learning-batch') {
    if (
      Object.keys(input).length !== 6 ||
      typeof input.bookId !== 'string' ||
      !validId(input.bookId) ||
      typeof input.unitId !== 'string' ||
      !validId(input.unitId) ||
      !Number.isSafeInteger(input.batchIndex) ||
      Number(input.batchIndex) < 0 ||
      !Number.isSafeInteger(input.batchSize) ||
      Number(input.batchSize) < 1 ||
      Number(input.batchSize) > 50 ||
      !Array.isArray(input.cards) ||
      !input.cards.length ||
      input.cards.length > Number(input.batchSize)
    ) {
      return false;
    }
    const entries = new Set<string>();
    return input.cards.every(card => {
      if (
        !card ||
        typeof card !== 'object' ||
        Array.isArray(card) ||
        Object.keys(card).length !== 2 ||
        typeof (card as Record<string, unknown>).entryId !== 'string' ||
        !validId((card as Record<string, unknown>).entryId as string) ||
        typeof (card as Record<string, unknown>).senseId !== 'string' ||
        !validId((card as Record<string, unknown>).senseId as string) ||
        entries.has((card as { entryId: string }).entryId)
      ) {
        return false;
      }
      entries.add((card as { entryId: string }).entryId);
      return true;
    });
  }
  return (
    (input.kind === 'unit' || input.kind === 'specialist') &&
    typeof input.bookId === 'string' &&
    validId(input.bookId) &&
    typeof input.unitId === 'string' &&
    validId(input.unitId) &&
    Object.keys(input).length === 3
  );
};
