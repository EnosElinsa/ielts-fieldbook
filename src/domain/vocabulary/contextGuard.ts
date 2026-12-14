export type VocabularyContextStatus = 'reviewed' | 'unresolved' | 'unreviewed';

/** Frozen identity and provenance of the content selected for a question. */
export type VocabularyLearningContext = {
  entryId: string;
  senseId: string;
  bookId?: string;
  unitId?: string;
  version: string;
  status: VocabularyContextStatus;
};

/** Validate shape and card identity without consulting today's manifest (old versions stay valid). */
export function isVocabularyLearningContext(
  value: unknown,
  identity?: { entryId: string; senseId: string },
): value is VocabularyLearningContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  const id = (v: unknown): v is string =>
    typeof v === 'string' &&
    v.trim() === v &&
    v.length > 0 &&
    v.length <= 500 &&
    !['__proto__', 'prototype', 'constructor'].includes(v);
  return (
    id(input.entryId) &&
    id(input.senseId) &&
    typeof input.version === 'string' &&
    input.version.trim().length > 0 &&
    input.version.length <= 100 &&
    ['reviewed', 'unresolved', 'unreviewed'].includes(String(input.status)) &&
    (input.bookId === undefined || id(input.bookId)) &&
    (input.unitId === undefined || (id(input.unitId) && id(input.bookId))) &&
    (!identity || (input.entryId === identity.entryId && input.senseId === identity.senseId)) &&
    Object.keys(input).every(name => ['entryId', 'senseId', 'bookId', 'unitId', 'version', 'status'].includes(name))
  );
}
