import type { WritingQuestion } from '../../domain/state';
import { displayName } from '../../lib/format';

// The bank and desk can identify practice material without loading lesson examples.
const reports = {
  line: 'Line graph', bar: 'Bar chart', pie: 'Pie charts', table: 'Table',
  mixed: 'Mixed charts', process: 'Process', cycle: 'Natural cycle', map: 'Map',
};
const essays = {
  discussion: 'Discuss both views', opinion: 'Opinion and agreement', tradeoffs: 'Advantages and disadvantages',
  solutions: 'Problems and solutions', questions: 'Two direct questions',
};

export function lessonLabel(task: string, lessonId: string): string | undefined {
  const labels: Record<string, string> = task === '1' ? reports : task === '2' ? essays : {};
  return Object.hasOwn(labels, lessonId) ? labels[lessonId] : undefined;
}

type Report = keyof typeof reports;
type Essay = keyof typeof essays;
type Match = { primary?: Report | Essay; related?: string[]; note?: string };

// Metadata may be missing, translated, or name more than one chart.
// Require actual visual names in prose so "bar staff" and "line managers" do not count.
function reportMatch(question: WritingQuestion): Match {
  const format = displayName(question.format).toLowerCase();
  const prompt = (question.prompt ?? '').toLowerCase().replace(/\s+/g, ' ');
  const kinds: Report[] = [];
  if (/\bpie\b/.test(format) || /\bpie (?:charts?|graphs?)\b/.test(prompt)) kinds.push('pie');
  if (/\bbar\b/.test(format) || /\bbar (?:charts?|graphs?)\b/.test(prompt)) kinds.push('bar');
  if (/\bline\b/.test(format) || /\bline (?:charts?|graphs?)\b/.test(prompt)) kinds.push('line');
  if (/\btables?\b/.test(format) || /\b(?:the|a|two|and) tables?\b/.test(prompt)) kinds.push('table');
  if (/\bmaps?\b/.test(format) || /\b(?:the|a|two|and) maps?\b/.test(prompt)) kinds.push('map');
  const process = /\bprocess(?:es)?\b/.test(format) || /\bthe process\b/.test(prompt);
  if (/\b(?:cycles?|life[- ]?cycle)\b/.test(format) ||
    /\blife[- ]?cycles?\b/.test(prompt) || (process && /\b(?:cycles?|cyclical)\b/.test(prompt))) {
    kinds.push('cycle');
  } else if (process) kinds.push('process');
  if (kinds.length > 1 || /\bmix(?:ed)?\b/.test(format) ||
    (!kinds.length && /\btwo (?:charts|visuals)\b/.test(format))) {
    return { primary: 'mixed', related: kinds };
  }
  return { primary: kinds[0] };
}

const listNote = 'Describe both benefits and drawbacks. Check whether the prompt also asks for a judgement.';
const weighNote = 'Weigh a benefit against a drawback for the same group and explain which matters more.';
const bothNote = 'Answer each part of the prompt. Check which parts need an explanation or a judgement.';

function essayMatch(text: string): Match {
  const prompt = text.toLowerCase()
    .replace(/[“"][^”"]*[”"]/g, ' ')
    .replace(/write about the following topic\s*:/g, '')
    .replace(/give reasons for your answer\b[^.?!]*/g, '')
    .replace(/\b(to what extent|how far)\s+do you\b/g, '$1 do you')
    .replace(/\n+(?=[ \t]*(?:do|what|to what|discuss|why|how|consider)\b)/g, '. ')
    .replace(/\s+/g, ' ');
  // Only instructions count. A premise may itself claim that benefits outweigh costs.
  const requests = prompt.split(/[.?!]+/).map(s => s.trim()).filter(s =>
    /^(?:what|which|how|why|who|where|when|should|can|could|would|will|is|are|do|does|has|have|to what extent|in what ways?|discuss|consider|explain|describe|suggest|propose|recommend|evaluate|outline|compare|assess)\b/.test(s));
  const tasks = requests.join('. ');
  const two = requests.length >= 2 || /\band (?:what|which|why|who|how|where|when|should|is|are|do|does|to what extent|assess|evaluate)\b|\bcauses? and (?:effects?|consequences?)\b/.test(tasks);
  const related = new Set<Essay>();
  const notes: string[] = [];
  if (/\b(?:discuss|consider|compare|explain) (?:both|these two|the two) (?:the |these )?(?:views?|perspectives?|opinions?|arguments?|positions?|sides)\b/.test(tasks)) {
    related.add('discussion');
    notes.push('Explain both views. If asked for your opinion, say where you stand and why.');
  }
  if (/\bagree (?:or|and) disagree\b|\bdo you (?:agree|disagree)\b/.test(tasks)) {
    related.add('opinion');
    notes.push('State how far you agree with the claim and explain your position.');
  } else if (/\b(?:positive or negative|good or bad|positive development|negative development)\b/.test(tasks)) {
    related.add('opinion');
    notes.push('Explain whether you see this change as positive or negative and why.');
  }
  const weigh = /\boutweighs?\b|\b(?:benefits?|advantages?|drawbacks?|disadvantages?)\b[^.]*\b(?:greater|more important|more significant) than\b/.test(tasks);
  if (weigh || /\b(?:advantages?|benefits?|pros) and (?:the )?(?:disadvantages?|drawbacks?|cons)\b/.test(tasks)) {
    related.add('tradeoffs');
    notes.push(weigh ? weighNote : listNote);
  }
  const remedies = /\b(?:what|which|suggest|propose|recommend)\b[^.]*\b(?:solutions?|measures|steps|(?:can|could|should) be done)\b|\bhow (?:can|could|should|might)\b[^.]*\b(?:solved?|tackled?|addressed?|prevented?|reduced?|resolved?|overcome)\b/.test(tasks);
  const causes = /\b(?:why|what causes?|reasons? for|causes? of|(?:the |main )causes? and)\b/.test(tasks);
  const problems = /\b(?:what|which|describe|explain)\b[^.]*\b(?:problems?|difficulties|consequences?|effects?)\b/.test(tasks);
  if (remedies) {
    related.add('solutions');
    if (causes) notes.push('Explain the causes and show how the measures would address them.');
    else if (problems) notes.push('Explain the problems and show how each measure would reduce the harm.');
    else notes.push('Name practical measures and explain who could take them.');
  }

  // One assignment can exercise several skills. Keep the whole instruction as
  // the primary label, while retaining the narrower filters for discovery.
  const focused = [...related][0];
  const pairedRemedy = focused === 'solutions' && (causes || problems);
  const pairedComparison = focused === 'tradeoffs' && weigh && requests.length === 2 &&
    requests.every(s => /\b(?:outweigh|advantages?|benefits?|drawbacks?|disadvantages?)\b/.test(s));
  if (two) related.add('questions');
  if (two && !pairedRemedy && !pairedComparison) {
    return { primary: 'questions', related: [...related], note: [bothNote, ...notes].join(' ') };
  }
  return { primary: focused, related: [...related], note: notes.join(' ') || undefined };
}

function match(question: WritingQuestion): Match {
  if (String(question.type) === '1') return reportMatch(question);
  if (String(question.type) === '2') return essayMatch(question.prompt ?? '');
  return {};
}

export function questionLesson(question: WritingQuestion) {
  return match(question).primary;
}

export function instructionNote(question: WritingQuestion) {
  return match(question).note;
}

export function matchesLesson(question: WritingQuestion, lessonId: string): boolean {
  const result = match(question);
  return result.primary === lessonId || Boolean(result.related?.includes(lessonId));
}
