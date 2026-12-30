import { matchesDictationSpelling } from '../vocabulary/spelling.ts';
import type { ExamQuestion } from './types';

export function normalizeAnswer(value: unknown): string {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/((?:^|[\s"'(])[+-]?)\.(?=\d)/g, (_, prefix) => prefix + '0.')
    .replace(/^[\s"'.,!?;:()[\]{}]+|[\s"'.,!?;:()[\]{}]+$/g, '').replace(/\s+/g, ' ').trim();
}

function normalizeThousandsCommas(value: string): string {
  return value.replace(/(\d),(?=(?:\d{3})+(?!\d))/g, '$1');
}

type Limits = Pick<ExamQuestion, 'maxWords' | 'instructions' | 'answerFormat' | 'options'>;
const values: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const words = /\b(ONE|TWO|THREE|FOUR|FIVE|\d+)\s+WORDS?\b/gi;
const digitsOnly = /\b(?:ONE|A|1)\s+NUMBER\s+ONLY\b/i;

export function permitsAnswerNumber(question: Pick<ExamQuestion, 'instructions'>): boolean {
  return /\b(?:(?:AND\s*\/\s*OR|AND|OR)\s+(?:A\s+)?NUMBER|(?:ONE|A|1)\s+NUMBER(?!\s+of\b))\b/i.test(question.instructions || '');
}

/** Instruction text supplies missing metadata. A contradiction requires source review. */
export function answerLimit(question: Limits) {
  const instruction = question.options?.length || typeof question.instructions !== 'string' ? '' : question.instructions;
  const declarations = [...instruction.matchAll(words)].map(match => values[match[1].toUpperCase()] ?? Number(match[1]));
  const numberOnly = digitsOnly.test(instruction) && !declarations.length;
  const maxWords = numberOnly ? 0 : declarations[0] ?? question.maxWords ?? undefined;
  const permitsNumber = permitsAnswerNumber({ instructions: instruction });
  const exclusive = permitsNumber && /\bWORDS?\s+OR\s+(?:A\s+)?NUMBER\b/i.test(instruction);
  const ambiguous = (maxWords !== undefined && (!Number.isSafeInteger(maxWords) || maxWords < 0))
    || question.maxWords != null && maxWords !== question.maxWords
    || declarations.some(limit => limit !== maxWords)
    || maxWords === undefined && /\b(?:WORDS?|NUMBERS?)\s+ONLY\b|\bNO MORE THAN\b/i.test(instruction);
  return { maxWords, permitsNumber, exclusive, ambiguous };
}

function numeric(token: string) {
  return /^[$£€¥+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+|[:/]\d+(?:[:/]\d+)?)?%?$/.test(token);
}

// These recognised shapes never use the key to provide a live hint.
function formattedField(format: ExamQuestion['answerFormat'], value: string) {
  if (format === 'telephone') return /^\d{3,6} \d{4,8}$/.test(value);
  if (format === 'postcode') return /^[a-z]{1,2}\d[a-z\d]? \d[a-z]{2}$/.test(value);
  if (format === 'date') return /^(?:\d{1,2}(?:st|nd|rd|th) [a-z]+|[a-z]+\.? \d{1,2}(?:st|nd|rd|th))$/.test(value);
  if (format === 'range') return /^\d+ to \d+$/.test(value);
  return false;
}

export function exceedsWordLimit(question: Limits, value: unknown): boolean {
  if (typeof value !== 'string' || question.options?.length) return false;
  const { maxWords, permitsNumber, exclusive } = answerLimit(question);
  if (maxWords === undefined && !permitsNumber) return false;
  const normalized = normalizeAnswer(value);
  if (formattedField(question.answerFormat, normalized)) return false;
  const tokens = normalized.split(' ').map(normalizeAnswer).filter(Boolean);
  const numbers = tokens.filter(numeric).length;
  if (!permitsNumber) return maxWords !== undefined && tokens.length > maxWords;
  return numbers > 1 || (exclusive && numbers === 1 && tokens.length > 1)
    || (maxWords !== undefined && tokens.length - numbers > maxWords);
}

function comparable(question: ExamQuestion, value: string) {
  const compact = formattedField(question.answerFormat, value) && ['postcode', 'telephone'].includes(question.answerFormat || '')
    ? value.replace(' ', '') : value;
  return normalizeThousandsCommas(compact);
}

export function distinctChoices(value: string | string[] | undefined) {
  return [...new Set((Array.isArray(value) ? value : value ? [value] : []).map(normalizeAnswer).filter(Boolean))].sort();
}

export function gradeQuestion(question: ExamQuestion, response: string | string[] | undefined): boolean {
  if (question.type === 'multiple') {
    const expected = distinctChoices(question.answer);
    const actual = distinctChoices(response);
    return expected.length > 0 && (!Array.isArray(question.answer) || expected.length === question.answer.length) && expected.length === actual.length && expected.every((answer, index) => answer === actual[index]);
  }
  if (Array.isArray(response) && response.length !== 1) return false;
  const actual = normalizeAnswer(Array.isArray(response) ? response[0] : response);
  if (!actual || exceedsWordLimit(question, actual)) return false;
  const answers = [...(Array.isArray(question.answer) ? question.answer : [question.answer]), ...(Array.isArray(question.alternatives) ? question.alternatives : [])];
  const isFreeTextGap = !question.options?.length && ['gap', 'summary', 'flow', 'map'].includes(question.type);
  if (!isFreeTextGap) return answers.some(answer => normalizeAnswer(answer) === actual);
  const actualComparable = comparable(question, actual);
  return answers.some(answer => {
    const expectedComparable = comparable(question, normalizeAnswer(answer));
    // No lesson sense is available here. Only the answer key can authorise
    // an ambiguous substitution such as story → storey.
    return Boolean(expectedComparable) && matchesDictationSpelling(expectedComparable, actualComparable, {});
  });
}

/** Audits individually declared forms. Do not include answer text in the report. */
export function questionKeyAudit(question: ExamQuestion) {
  const multiple = question.type === 'multiple';
  const keys = (Array.isArray(question.answer) ? question.answer : [question.answer]);
  const listed = multiple ? keys : [...keys, ...(Array.isArray(question.alternatives) ? question.alternatives : [])];
  const invalid = (question.options != null && !Array.isArray(question.options)) ||
    (question.alternatives != null && !Array.isArray(question.alternatives)) ||
    (question.instructions != null && typeof question.instructions !== 'string');
  const available = (key: string) => typeof key === 'string' && Boolean(normalizeAnswer(key)) &&
    (!question.options?.length || (Array.isArray(question.options) && question.options.includes(key)));
  const accepted = multiple
    ? [keys.every(available) && (question.points == null || distinctChoices(keys).length === question.points)
      && gradeQuestion(question, keys)]
    : listed.map(key => available(key) && gradeQuestion(question, key));
  const primaryRejected = !accepted[0];
  const allRejected = !accepted.some(Boolean);
  const alternativeRejected = accepted.some((valid, i) => i > 0 && !valid && Boolean(normalizeAnswer(listed[i])));
  const ambiguous = !multiple && !question.options?.length && answerLimit(question).ambiguous;
  return {
    id: question.id, multiple, accepted, primaryRejected, allRejected, alternativeRejected, ambiguous,
    pending: invalid || primaryRejected || alternativeRejected || ambiguous,
  };
}
