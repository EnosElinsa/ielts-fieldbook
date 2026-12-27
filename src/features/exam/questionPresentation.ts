import { answerLimit } from '../../domain/exam/answerRules';
import type { ExamQuestion } from '../../domain/exam/types';

// Both formats occur in the imported catalogue. Only numbered blank markers
// qualify; an ordinary bracketed number or reference is still source text.
export function examGapMatches(text: string) {
  return text.matchAll(/#####-(\d+)-#####|\[(\d+)\s*_{2,}\s*\]/g);
}

export function examGapNumber(match: RegExpMatchArray) { return Number(match[1] || match[2]); }

let sharedParser: DOMParser | null = null;
const sourceTextCache = new Map<string, string>();
const MAX_SOURCE_TEXT_CACHE = 256;

function sourceText(html: string) {
  if (!html) return '';
  const cached = sourceTextCache.get(html);
  if (cached !== undefined) return cached;
  if (!sharedParser) sharedParser = new DOMParser();
  const parsed = sharedParser.parseFromString(html, 'text/html');
  parsed.body.querySelectorAll('p,div,li,tr,br,h3,h4,h5').forEach(node => node.after(' '));
  const text = parsed.body.textContent || '';
  if (sourceTextCache.size >= MAX_SOURCE_TEXT_CACHE) {
    const oldest = sourceTextCache.keys().next().value;
    if (oldest !== undefined) sourceTextCache.delete(oldest);
  }
  sourceTextCache.set(html, text);
  return text;
}
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

export function questionPresentation(questions: ExamQuestion[]) {
  const groupCache = new Map<number, {
    group: ExamQuestion[];
    source: string;
    normalizedText: string;
    gapNumbers: Set<number>;
    hasMaterial: boolean;
    hasRichStructure: boolean;
  }>();
  return questions.map((question, index) => {
    let start = index; let end = index + 1;
    if (question.groupId) {
      while (start > 0 && questions[start - 1].groupId === question.groupId) start--;
      while (end < questions.length && questions[end].groupId === question.groupId) end++;
    }
    let meta = groupCache.get(start);
    if (!meta) {
      const group = questions.slice(start, end);
      const source = group[0].stimulusHtml || '';
      const text = sourceText(source);
      const normalizedText = normalize(text);
      const gapNumbers = new Set([...examGapMatches(text)].map(match => examGapNumber(match)));
      const hasMaterial = Boolean(normalizedText) || /<img\b/i.test(source);
      const hasRichStructure = /<(?:table|img|ul|ol)\b/i.test(source);
      meta = { group, source, normalizedText, gapNumbers, hasMaterial, hasRichStructure };
      groupCache.set(start, meta);
    }
    const { group, normalizedText, gapNumbers, hasMaterial, hasRichStructure } = meta;
    const limit = answerLimit(question);
    const hasSourceGap = gapNumbers.has(question.number);
    const scaffold = question.prompt === `Question ${question.number} · Complete the marked gap in the ${question.type === 'map' ? 'map' : 'text above'}.`;
    const instructions = normalize(question.instructions || '');
    const judgment = ['true-false', 'yes-no'].includes(question.type);
    const instructionOnly = (judgment && !hasMaterial) || (['single', 'multiple', 'true-false', 'yes-no'].includes(question.type) && Boolean(instructions) && normalizedText === instructions && !hasRichStructure);
    return {
      group, groupStart: index === start,
      instructionOnly, hasMaterial,
      showPrompt: !(scaffold && hasSourceGap),
      showInstructions: Boolean(instructions) && !normalizedText.includes(instructions) && !questions.slice(start, index).some(row => normalize(row.instructions || '') === instructions),
      sharedType: group.length > 1 && group.every(row => row.type === question.type),
      sharedLimit: group.length > 1 && limit.maxWords !== undefined && !limit.ambiguous && group.every(row => {
        const other = answerLimit(row);
        return !other.ambiguous && other.maxWords === limit.maxWords && other.permitsNumber === limit.permitsNumber && other.exclusive === limit.exclusive;
      }),
    };
  });
}

/** Only hide an explicit, matching question label; quantities and dates remain source text. */
export function questionNumberPrefixLength(text: string, number: number, endNumber = number) {
  if (!Number.isInteger(number) || number < 1) return 0;
  if (Number.isInteger(endNumber) && endNumber > number) {
    const range = `${number}\\s*[-–—]\\s*${endNumber}`;
    const label = new RegExp(`^\\s*(?:Questions?\\s+${range}(?:\\s*[.:)·]\\s*|\\s+)|\\(\\s*${range}\\s*\\)\\s*|${range}(?:[.)．、:](?!\\d)\\s*|\\s+))(?=\\S)`, 'i');
    const match = text.match(label);
    if (match) return match[0].length;
  }
  if (new RegExp(`^\\s*(?:Questions?\\s+|\\(\\s*)?${number}\\s*[-–—]\\s*\\d+`, 'i').test(text)) return 0;
  const label = new RegExp(`^\\s*(?:Question\\s+${number}(?:\\s*[.:)·-]\\s*|\\s+)|\\(\\s*${number}\\s*\\)\\s*|${number}(?:[.)．、:](?!\\d)\\s*|\\s+))(?=\\S)`, 'i');
  return text.match(label)?.[0].length || 0;
}
