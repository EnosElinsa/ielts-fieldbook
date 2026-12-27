import { skills, v1Skills } from '../src/features/writing/transfer/materials';
import { reading, v1Reading } from '../src/features/guides/reading';
import { listening, v1Listening } from '../src/features/guides/listening';
import { speaking, v1Speaking } from '../src/features/guides/speaking';
import { vocabulary, v1Vocabulary } from '../src/features/guides/vocabulary';

type Prompt = {
  id: string;
  area: string;
  group: 'guided' | 'check';
  step: 'first' | 'follow';
  question: string;
  stimulus?: string;
  task?: string;
  visual?: unknown;
  options?: string[];
  correct?: number;
  accepted?: string[];
};

function catalogue(version: 1 | 2): Prompt[] {
  const legacy = version === 1;
  const guides = legacy
    ? { reading: v1Reading, listening: v1Listening, speaking: v1Speaking, vocabulary: v1Vocabulary }
    : { reading, listening, speaking, vocabulary };
  const rows: Prompt[] = [];
  for (const [area, lessons] of Object.entries(guides)) {
    for (const lesson of lessons) {
      lesson.items.forEach((item, index) => {
        const { id, source, visual, options, correct, accepted } = item;
        const group = index ? 'check' : 'guided';
        rows.push({ id, area, group, step: 'first', stimulus: source, visual, question: item.prompt, options, correct, accepted });
        if (item.follow) rows.push({ id, area, group, step: 'follow', question: item.follow });
      });
    }
  }
  const essayIds = ['discussion', 'opinion', 'tradeoffs', 'solutions', 'questions'];
  for (const [lesson, skill] of Object.entries(legacy ? v1Skills : skills)) {
    const area = essayIds.includes(lesson) ? 'task2' : 'task1';
    [skill.practice, ...skill.checks].forEach((item, index) => {
      const { id, source, table } = item;
      [item.decision, item.followUp].forEach((decision, step) => {
        if (!decision) return;
        const { question, options, correct } = decision;
        rows.push({ id, area, group: index ? 'check' : 'guided', step: step ? 'follow' : 'first',
          question, stimulus: source, visual: table, task: item.goal, options, correct });
      });
    });
  }
  return rows;
}

const absolute = /\b(always|every|all|only|never|none|everywhere|definitely|everyone|must|nothing|nobody)\b/i;

function summarise(rows: Prompt[]) {
  type MC = Prompt & { options: string[]; correct: number };
  const choices = rows.filter((r): r is MC => !!r.options);
  const count = (fn: (r: MC) => boolean) => choices.filter(fn).length;
  const strict = (size: (s: string) => number) => count(({ options, correct }) =>
    options.every((s, i) => i === correct || size(s) < size(options[correct])));
  const words = (s: string) => s.trim().split(/\s+/).length;
  return {
    typed: rows.filter(r => r.accepted).length,
    open: rows.filter(r => !r.accepted && !r.options).length,
    choices: choices.length,
    A: count(r => r.correct === 0),
    B: count(r => r.correct === 1),
    C: count(r => r.correct === 2),
    D: count(r => r.correct === 3),
    long: strict(s => s.length),
    short: strict(s => -s.length),
    words: strict(words),
    // Abstain when there is more than one possible selection.
    noAbsolute: count(({ options, correct }) => options.every((s, i) => absolute.test(s) === (i !== correct))),
    absolute: count(({ options, correct }) => options.every((s, i) => absolute.test(s) === (i === correct))),
    repeatedQuestions: rows.length - new Set(rows.map(row => row.question)).size,
  };
}

const blind = process.argv.includes('--blind');
const v1 = process.argv.includes('--v1');
if (blind) {
  // Reviewers receive no key, edition comparison, hint, rationale or response statistics.
  for (const { id, question, task, stimulus, visual, options, step } of catalogue(v1 ? 1 : 2)) {
    console.log(JSON.stringify({ id, step, stimulus, visual, task, question, options }));
  }
} else {
  for (const version of [1, 2] as const) {
    const prompts = catalogue(version);
    const groups = new Map<string, Prompt[]>();
    for (const prompt of prompts) {
      const label = [prompt.area, prompt.group, prompt.step].join(' ');
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(prompt);
    }
    const writing = Object.values(version === 1 ? v1Skills : skills);
    const swap = (a: number, b: number) => a + b === 1;
    console.log({
      version,
      contexts: prompts.filter(p => p.step === 'first').length,
      writingPairs: writing.length,
      checkSwaps: writing.filter(({ checks: [a, b] }) => swap(a.decision.correct, b.decision.correct)).length,
      guidedSwaps: writing.filter(({ practice: m }) => m.followUp && swap(m.decision.correct, m.followUp.correct)).length,
    });
    console.table(Object.fromEntries([...groups].map(([name, rows]) => [name, summarise(rows)])));
  }
}
