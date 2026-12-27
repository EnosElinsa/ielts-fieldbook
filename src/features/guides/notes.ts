import { matches, openResponse, type Book, type Work } from './journal';
import type { Area, Lesson } from './types';

// Recovery can contain extra fields. Keep the download limited to the learner's work.
function learnerWork(work: Work) {
  const { id, opened, updated, support, plays, playedThrough, notes, draft, answers, followUp,
    phase, revisions, reflection, finished } = work;
  return { id, opened, updated, support, plays, playedThrough, notes, draft, interruptedAt: work.interruptedAt, helpAt: work.helpAt, playback: work.playback, imported: work.imported,
    answers: answers.map(({ text, at, support }) => ({ text, at, support })),
    followUp, phase, revisions, reflection, finished } satisfies Work;
}

export function exportNotes(lesson: Lesson, book: Book, area: Area) {
  const entries = book.entries.map(work => {
    const item = lesson.items.find(i => i.id === work.id);
    const response = learnerWork(work);
    if (!item) return response;

    // Apply the same disclosure rules as Exercise and Listen to each entry independently.
    const review = work.phase === 'review' || work.phase === 'done';
    const transcript = area === 'listening' && (review || work.support.includes('transcript'));
    const retried = work.answers.length > 0 && matches(item, work.answers[0].text) === false;
    return {
      ...response,
      question: item.prompt,
      source: area !== 'listening' ? item.source : undefined,
      transcript: transcript ? item.source : undefined,
      visual: item.visual,
      options: item.options,
      workedExample: work.support.includes('guided') ? lesson.demo : undefined,
      hint: work.support.includes('hint') ? item.hint : undefined,
      retry: retried ? item.retry : undefined,
      followUpQuestion: work.phase === 'follow' || work.followUp ? item.follow : undefined,
      feedback: review ? {
        answer: item.options?.[item.correct!] ?? item.accepted?.join(' / '),
        example: item.example,
        explanation: item.explain,
        tryNext: openResponse(item) ? item.retry : undefined,
        selfCheck: item.check,
      } : undefined,
    };
  });
  return JSON.stringify({ version: 1, edition: book.edition ?? 1, lesson: lesson.id, title: lesson.title, entries }, null, 2);
}
