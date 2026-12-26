import type { WritingQuestion } from '../../domain/state';
import { formatLabel } from '../../lib/format';

// The bank and desk can identify practice material without loading lesson examples.
const reports = {
  line: 'Line graph', bar: 'Bar chart', pie: 'Pie charts', table: 'Table',
  mixed: 'Mixed charts', process: 'Process', cycle: 'Natural cycle', map: 'Map',
};
const essays = {
  discussion: 'Discuss both views', opinion: 'Agree or disagree', tradeoffs: 'Advantages and disadvantages',
  solutions: 'Problems and solutions', questions: 'Two direct questions',
};

export function lessonLabel(task: string, lessonId: string): string | undefined {
  const labels: Record<string, string> = task === '1' ? reports : task === '2' ? essays : {};
  return Object.hasOwn(labels, lessonId) ? labels[lessonId] : undefined;
}

function reportType(question: WritingQuestion): keyof typeof reports | undefined {
  const format = formatLabel(question.format).toLowerCase();
  if (/\bmix(?:ed)?\b|\btwo (?:charts|visuals)\b/.test(format)) return 'mixed';
  if (/\bmaps?\b/.test(format)) return 'map';
  if (/\b(?:cycles?|life[- ]?cycle)\b/.test(format)) return 'cycle';
  if (/\bprocess(?:es)?\b/.test(format)) {
    return /\b(?:cycles?|life[- ]?cycle|cyclical)\b/i.test(question.prompt ?? '') ? 'cycle' : 'process';
  }
  if (/\bpie\b/.test(format)) return 'pie';
  if (/\bbar\b/.test(format)) return 'bar';
  if (/\btables?\b/.test(format)) return 'table';
  if (/\bline\b/.test(format)) return 'line';
}

function essayType(text: string): keyof typeof essays | undefined {
  const prompt = text.toLowerCase().replace(/\s+/g, ' ');
  if (/\bdiscuss (?:both|these two|the two)\b/.test(prompt)) return 'discussion';
  if (/\bagree (?:or|and) disagree\b|\b(?:how far|to what extent) do you agree\b/.test(prompt)) return 'opinion';
  if (/\boutweigh\b|\badvantages? and disadvantages?\b/.test(prompt)) return 'tradeoffs';
  if (/\b(?:what|which|suggest|propose)\b[^.?!]*\b(?:solutions?|measures|steps|can be done|could be done)\b|\bhow (?:can|could|should)\b[^.?!]*\b(?:solved?|tackled?|addressed?|prevented?|reduced?)\b/.test(prompt)) return 'solutions';
  if ((prompt.match(/\?/g) ?? []).length === 2) return 'questions';
}

export function questionLesson(question: WritingQuestion) {
  if (String(question.type) === '1') return reportType(question);
  if (String(question.type) === '2') return essayType(question.prompt ?? '');
}

export function matchesLesson(question: WritingQuestion, lessonId: string): boolean {
  return questionLesson(question) === lessonId;
}
