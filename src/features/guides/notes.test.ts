import { expect, test } from 'vitest';
import { assist, begin, finish, respond, type Work } from './journal';
import { listening } from './listening';
import { exportNotes } from './notes';
import { reading } from './reading';
import { speaking } from './speaking';
import type { Area, Lesson } from './types';
import { vocabulary } from './vocabulary';

function download(area: Area, lesson: Lesson, ...entries: Work[]) {
  return JSON.parse(exportNotes(lesson, { entries, current: entries[0].id }, area));
}

test('an unfinished table includes the reading context and local draft without revealing an answer or unopened work', () => {
  const lesson = reading.find(l => l.id === 'r-table')!;
  const [guide, item, unused] = lesson.items;
  const draft = { ...begin(lesson, item, 1), draft: 'tiles', owner: 'private metadata' };
  const notes = download('reading', lesson, draft);
  expect(notes).toMatchObject({ version: 1, lesson: lesson.id, title: lesson.title });
  expect(notes.entries).toHaveLength(1);
  expect(notes.entries[0]).toMatchObject({ question: item.prompt, source: item.source, visual: item.visual, draft: draft.draft });
  for (const field of ['owner', 'hint', 'retry', 'workedExample', 'feedback', 'accepted', 'correct']) {
    expect(notes.entries[0]).not.toHaveProperty(field);
  }
  for (const hidden of [guide.source, lesson.demo, unused.source, item.hint, item.explain, item.retry, item.check]) {
    expect(JSON.stringify(notes)).not.toContain(JSON.stringify(hidden));
  }
});

test('a first miss unlocks the retry cue only, then the correction keeps both attempts and the evidence note', () => {
  const lesson = reading[0];
  const item = lesson.items[0];
  const first = respond({ ...begin(lesson, item, 1), draft: 'True' }, item, 2);
  const retry = download('reading', lesson, first).entries[0];
  expect(retry).toMatchObject({ options: item.options, retry: item.retry, workedExample: lesson.demo });
  expect(retry).not.toHaveProperty('feedback');
  expect(retry).not.toHaveProperty('hint');
  const second = respond({ ...assist(first, 'hint'), draft: 'False' }, item, 3);
  const done = finish({ ...second, draft: 'Only research staff.' }, 'unsure', 4);
  expect(download('reading', lesson, done).entries[0]).toMatchObject({
    hint: item.hint, retry: item.retry, answers: [
      { text: 'True', support: ['guided'] }, { text: 'False', support: ['guided', 'hint'] },
    ],
    feedback: { answer: 'False', explanation: item.explain, selfCheck: item.check },
    revisions: ['Only research staff.'], reflection: 'unsure',
  });
});

test('listening notes distinguish playback, transcript help and review separately for each prompt', () => {
  const lesson = listening.find(l => l.id === 'l-map')!;
  const [guided, item, next] = lesson.items;
  const played = { ...begin(lesson, item, 1), plays: 1, playedThrough: true };
  const miss = respond({ ...played, draft: 'B' }, item, 2);
  const reviewed = respond({ ...miss, draft: 'A' }, item, 3);
  const help = assist(begin(lesson, guided, 4), 'transcript');
  const pending = begin(lesson, next, 5);
  for (const work of [played, miss]) {
    const entry = download('listening', lesson, work).entries[0];
    expect(entry).toMatchObject({ options: item.options, visual: item.visual });
    expect(entry).not.toHaveProperty('feedback');
    expect(JSON.stringify(entry)).not.toContain(item.source!);
  }
  const rows = download('listening', lesson, reviewed, help, pending).entries;
  expect(rows[0]).toMatchObject({ transcript: item.source, feedback: { answer: 'A' } });
  expect(rows[1].transcript).toBe(guided.source);
  expect(rows[1]).not.toHaveProperty('feedback');
  expect(JSON.stringify(rows)).not.toContain(next.source!);
});

test('a follow-up is available with its draft before the model, which is included only after comparison', () => {
  const lesson = speaking.find(l => l.id === 's-reason')!;
  const item = lesson.items[1];
  const start = begin(lesson, item, 1);
  expect(download('speaking', lesson, start).entries[0]).not.toHaveProperty('followUpQuestion');
  const follow = respond({ ...start, draft: 'Some bags are heavy.' }, item, 2);
  const draft = { ...follow, draft: 'The bus helps.' };
  const entry = download('speaking', lesson, draft).entries[0];
  expect(entry).toMatchObject({ followUpQuestion: item.follow, draft: draft.draft });
  expect(entry).not.toHaveProperty('feedback');
  expect(entry).not.toHaveProperty('retry');
  expect(JSON.stringify(entry)).not.toContain(JSON.stringify(item.example));
  const compared = respond(draft, item, 3);
  expect(download('speaking', lesson, compared).entries[0]).toMatchObject({
    followUpQuestion: item.follow, followUp: draft.draft,
    feedback: { example: item.example, explanation: item.explain, tryNext: item.retry, selfCheck: item.check },
  });
});

test('a correct typed answer includes the accepted wording without an unused retry cue', () => {
  const lesson = vocabulary.find(l => l.id === 'v-forms')!;
  const item = lesson.items[0];
  const first = respond({ ...begin(lesson, item, 1), draft: ' Difference ' }, item, 2);
  const entry = download('vocabulary', lesson, first).entries[0];
  expect(entry.feedback.answer).toBe('difference');
  expect(entry.answers[0].text).toBe(' Difference ');
  expect(entry).not.toHaveProperty('retry');
  expect(entry.feedback).not.toHaveProperty('tryNext');
});
