import { wordCount } from '../../../domain/utils';

type Instruction = { title: string; guide: string; question: string };
export type ChoiceLesson = Instruction & {
  kind: 'choice';
  choices: { text: string; feedback: string }[];
  correct: number;
};
export type ParagraphLesson = Instruction & {
  kind: 'write';
  suggestedWords: number;
  revise: string;
  hint: string;
  model: string;
  why: string;
  check: string;
};
export type WritingTask = '1' | '2';
export type WritingCourse = {
  task: WritingTask;
  title: string;
  prompt: string;
  lessons: (ChoiceLesson | ParagraphLesson)[];
  notes: { label: string; cue: string }[];
  checks: string[];
  timing: string;
};

export type Answer = { choice?: number; text?: string; compared?: boolean; checked?: boolean };
export type Workbook = { step: number; answers: Answer[]; notes: string[]; checks: boolean[] };

export function stepDone(lesson: ChoiceLesson | ParagraphLesson, answer: Answer) {
  return lesson.kind === 'choice'
    ? answer.choice === lesson.correct
    : Boolean(answer.text?.trim() && answer.compared && answer.checked);
}

export function availableStep(course: WritingCourse, answers: Answer[]) {
  const next = course.lessons.findIndex((lesson, i) => !stepDone(lesson, answers[i]));
  return next < 0 ? course.lessons.length : next;
}

export function readWorkbook(course: WritingCourse, saved: Workbook | null): Workbook {
  const answers = course.lessons.map((lesson, index): Answer => {
    const answer = saved?.answers?.[index];
    if (lesson.kind === 'choice') {
      const choice = answer?.choice;
      return typeof choice === 'number' && Number.isInteger(choice) && lesson.choices[choice] ? { choice } : {};
    }
    if (typeof answer?.text !== 'string') return {};
    const compared = Boolean(answer.text.trim()) && answer.compared === true;
    return { text: answer.text, compared, checked: compared && answer.checked === true };
  });
  const limit = availableStep(course, answers);
  return {
    step: saved && Number.isInteger(saved.step) && saved.step >= 0 ? Math.min(saved.step, limit) : 0,
    answers,
    notes: course.notes.map((_, i) => typeof saved?.notes?.[i] === 'string' ? saved.notes[i] : ''),
    checks: course.checks.map((_, i) => limit === course.lessons.length && saved?.checks?.[i] === true),
  };
}

export function updateAnswer(book: Workbook, answer: Answer): Workbook {
  const answers = book.answers.slice();
  answers[book.step] = answer;
  return { ...book, answers, checks: book.checks.map(() => false) };
}

export function reviewProgress(course: WritingCourse, book: Workbook) {
  const words = wordCount(book.answers.map(answer => answer.text).join(' '));
  const minimum = course.task === '1' ? 150 : 250;
  const complete = availableStep(course, book.answers) === course.lessons.length &&
    words >= minimum && book.checks.every(Boolean);
  return { words, minimum, complete };
}

// Prompt a second look at observable details. Meaning and argument quality stay with the learner.
export function revisionPrompt(course: WritingCourse, step: number, text: string) {
  const lesson = course.lessons[step];
  if (lesson.kind !== 'write') return;
  if (course.task === '1') {
    if (step === 2 && !(/2010/.test(text) && /2022/.test(text))) {
      return 'Check the time span. Can your reader tell that the graph covers 2010 to 2022?';
    }
    if (step === 3 && /%|\bper\s?cent\b/i.test(text)) {
      return 'Try moving the percentages into the details. What pattern remains when you leave the numbers out?';
    }
    if (step >= 4 && !/%|\bper\s?cent\b|\b(half|quarter|fifth|third)s?\b/i.test(text)) {
      return 'Check the data table. Which two values would make this comparison more precise?';
    }
  }
  if (wordCount(text) < lesson.suggestedWords * 0.75) return lesson.revise;
}
