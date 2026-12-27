import type { ComponentType } from 'react';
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
  id: string;
  name: string;
  skill: string;
  bodyLabels: [string, string];
  Visual?: ComponentType;
  task: WritingTask;
  title: string;
  prompt: string;
  lessons: (ChoiceLesson | ParagraphLesson)[];
  notes: { label: string; cue: string }[];
  checks: string[];
  timing: string;
};

export type Answer = { choice?: number; text?: string; compared?: boolean; checked?: boolean };
export type Workbook = { step: number; answers: Answer[]; notes: string[]; checks: boolean[]; sentence?: string };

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
    sentence: typeof saved?.sentence === 'string' ? saved.sentence : '',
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
  if (lesson?.kind !== 'write') return;
  const hasPercent = /%|\bper\s?cent\b/i.test(text);
  if (step === 3 && ['line', 'pie', 'mixed'].includes(course.id) && hasPercent) {
    return 'Try moving the percentages into the details. What pattern remains when you leave the numbers out?';
  }
  if (course.id === 'line') {
    if (step === 2 && !(/2010/.test(text) && /2022/.test(text)) &&
        !(/\b(?:twelve|12)[ -]years?\b/i.test(text) && /\b(?:2010|2022)\b/.test(text))) {
      return 'Check the time span. Can your reader tell that the graph covers 2010 to 2022?';
    }
    if (step >= 4 && !hasPercent && !/\b(half|quarter|fifth|third)s?\b/i.test(text)) {
      return 'Check the data table. Which two values would make this comparison more precise?';
    }
  }
  if (course.id === 'pie' && step === 2 && !/forecast|predict|project|expect|estimat|anticipat|likely|is set to|are set to/i.test(text)) {
    return 'The 2040 figures are predictions. Which word tells the reader that they could change?';
  }
  if (course.id === 'bar' && text.split(/[.?!]/).some(sentence =>
    /\b(steadily|each year|every year|year by year)\b/i.test(sentence) &&
    !/\b(no|not|whether|cannot|unclear|unknown)\b|n['’]t\b/i.test(sentence))) {
    return 'We only have two observations. Can you describe the difference without assuming what happened between 2014 and 2024?';
  }
  if (course.id === 'table' && step >= 4 && /\b(?:100|200|400|600|800) visits\b/i.test(text)) {
    return 'Check the scale in the visits column. A value of 800 represents 800,000 visits.';
  }
  if (course.id === 'mixed' && step === 4 && /\b(40|50|60|80|100) (bikes|bicycles|units)\b/i.test(text)) {
    return 'Check the scale on the bars. Each unit represents one thousand bicycles.';
  }
  if (course.id === 'process' && step === 5 && !/\b(minutes?|mins?)\b/i.test(text)) {
    return 'Check the drying stage. Did you report both the temperature and the time in the dryer?';
  }
  if (course.id === 'cycle' && step === 5 && !/\beggs?\b|repeat|again|restart|renew/i.test(text)) {
    return 'Trace the final arrow. How does the adult stage lead to the start of another generation?';
  }
  if (course.id === 'map' && step >= 4 && !/\b(north|south|east|west|above|below|beside|opposite|between|near|next to)/i.test(text)) {
    return 'Could someone place the features on a blank map? Locate one change in relation to the footpath.';
  }
  if (course.task === '2' && (step === 3 || step === 4) && /\b(firstly|secondly|thirdly|furthermore|moreover)\b.*\b(secondly|thirdly|furthermore|moreover)\b/is.test(text)) {
    return 'Are these separate claims or linked steps? Keep connected effects. If a reason stands alone, show how your example supports it.';
  }
  if (wordCount(text) < lesson.suggestedWords * 0.75) return lesson.revise;
}
