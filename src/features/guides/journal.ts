import { invalidRecovery, recoverySnapshot, writeExamRecovery } from '../../storage/examRecovery';
import { optionId } from '../practiceEdition';
import type { Item, Lesson } from './types';

export type Support = 'guided' | 'hint' | 'transcript' | 'replay' | 'familiar';
type Answer = { text: string; at: number; support: Support[] };
export type Work = {
  id: string;
  opened: number;
  imported?: boolean;
  order?: string[];
  helpAt?: Partial<Record<Support, number>>;
  interruptedAt?: number;
  playback?: { event: 'start' | 'end' | 'pause' | 'failure'; at: number }[];
  updated: number;
  support: Support[];
  plays: number;
  playedThrough: boolean;
  notes: string;
  draft: string;
  answers: Answer[];
  followUp?: string;
  phase: 'answer' | 'follow' | 'review' | 'done';
  revisions: string[];
  reflection?: 'checked' | 'unsure';
  finished?: number;
};
export type Book = { edition?: 1 | 2; entries: Work[]; current: string };
export type Snapshot = { book: Book; token: string; damaged?: boolean };
export const keyFor = (lesson: Lesson) => 'guides:v1:' + lesson.id;
export const DAY = 86_400_000;

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
export const openResponse = (item: Item) => !item.options && !item.accepted;
export function matches(item: Item, text: string): boolean | undefined {
  if (item.options) return item.options[item.correct!] === text;
  return item.accepted?.some(value => normalize(text) === normalize(value));
}

export function begin(lesson: Lesson, item: Item, now: number): Work {
  return { id: item.id, opened: now, order: item.options?.map(text => optionId(item.id, 0, text)) ?? [],
    helpAt: item === lesson.items[0] ? { guided: now } : {}, updated: now, phase: 'answer', support: item.id === lesson.items[0].id ? ['guided'] : [],
    plays: 0, playedThrough: false, notes: '', draft: '', answers: [], revisions: [] };
}

export function assist(work: Work, flag: Support): Work {
  return work.support.includes(flag) ? work : { ...work, support: [...work.support, flag], helpAt: { ...work.helpAt, [flag]: Math.max(Date.now(), work.updated) } };
}

export function respond(work: Work, item: Item, time: number): Work {
  if (!work.draft.trim() || work.id !== item.id) return work;
  if (work.phase === 'follow') return { ...work, followUp: work.draft, draft: '', phase: 'review' };
  if (work.phase !== 'answer' || (item.options && !item.options.includes(work.draft))) return work;
  const answers = [...work.answers, { at: Math.max(time, work.updated), text: work.draft, support: work.support }];
  const retry = matches(item, work.draft) === false && answers.length === 1;
  return { ...work, answers, draft: '', phase: retry ? 'answer' : item.follow ? 'follow' : 'review' };
}

export function finish(work: Work, reflection: Work['reflection'], time: number): Work {
  if (!reflection || work.phase !== 'review' || !work.draft.trim()) return work;
  return { ...work, phase: 'done', revisions: [...work.revisions, work.draft], draft: '', reflection,
    finished: work.finished ?? Math.max(time, work.updated) };
}

const timeOK = (n: number) => Number.isSafeInteger(n) && n > 0 && n < 8.64e15 - DAY;
const textOK = (s: string) => typeof s === 'string' && !!s.trim();
const supportOK = (flags: Support[]) => Array.isArray(flags) && new Set(flags).size === flags.length &&
  flags.every(s => ['guided', 'hint', 'transcript', 'replay', 'familiar'].includes(s));

function valid(w: Work, lesson: Lesson) {
  const item = lesson.items.find(i => i.id === w?.id);
  if (!item || (w.order && JSON.stringify(w.order) !== JSON.stringify(item.options?.map(text => optionId(item.id, 0, text)) ?? [])) ||
    !timeOK(w.opened) || !timeOK(w.updated) || w.updated < w.opened ||
    !['answer', 'follow', 'review', 'done'].includes(w.phase) || typeof w.draft !== 'string' || typeof w.notes !== 'string' ||
    !Number.isSafeInteger(w.plays) || w.plays < 0 || typeof w.playedThrough !== 'boolean' || (w.playedThrough && !w.plays) || !supportOK(w.support) ||
    (w.support.includes('guided') !== (item === lesson.items[0])) || (w.plays > 1 && !w.support.includes('replay')) ||
    !Array.isArray(w.revisions) || !w.revisions.every(textOK) || !Array.isArray(w.answers) || w.answers.length > 2 ||
    !w.answers.every(a => a && textOK(a.text) && timeOK(a.at) && a.at >= w.opened && a.at <= w.updated &&
      supportOK(a.support) && a.support.every(s => w.support.includes(s)) &&
      (!item.options || item.options.includes(a.text)))) return false;
  const miss = w.answers.length && matches(item, w.answers[0].text) === false;
  const pending = !w.answers.length || (miss && w.answers.length === 1);
  if ((w.answers.length === 2 && !miss) || pending !== (w.phase === 'answer')) return false;
  if (w.phase === 'answer' && item.options && w.draft && !item.options.includes(w.draft)) return false;
  if (w.phase === 'follow' && !item.follow) return false;
  const reviewed = w.phase === 'done' || w.phase === 'review';
  if (reviewed && item.follow ? !textOK(w.followUp!) : w.followUp !== undefined) return false;
  if (!w.revisions.length) return w.phase !== 'done' && w.finished === undefined && w.reflection === undefined;
  return reviewed && timeOK(w.finished!) && w.finished! >= w.answers.at(-1)!.at && w.finished! <= w.updated &&
    (w.reflection === 'checked' || w.reflection === 'unsure');
}

export function validBook(book: Book, lesson: Lesson) {
  return [undefined, 1, 2].includes(book.edition) && Array.isArray(book.entries) && book.entries.length <= 3 &&
    book.entries.every(w => w && (book.edition !== 2 || Array.isArray(w.order)) && valid(w, lesson)) &&
    new Set(book.entries.map(w => w.id)).size === book.entries.length && book.entries.some(w => w.id === book.current);
}

export function readBook(owner: string | null, lesson: Lesson): Snapshot {
  const empty: Snapshot = { book: { edition: 2, entries: [], current: '' }, token: '' };
  const snapshot = recoverySnapshot<Book>(owner, keyFor(lesson));
  if (snapshot === null) return empty;
  if (snapshot !== invalidRecovery) {
    const book = snapshot.data;
    if (validBook(book, lesson))
      return { book, token: snapshot.raw };
  }
  return { ...empty, damaged: true };
}

export function updateBook(book: Book, work: Work, now: number): Book {
  const updated = Math.max(now, work.updated, work.interruptedAt ?? 0, work.playback?.at(-1)?.at ?? 0, ...Object.values(work.helpAt ?? {}), work.finished ?? 0, work.answers.at(-1)?.at ?? 0);
  return { ...book, current: work.id, entries: [...book.entries.filter(w => w.id !== work.id), { ...work, updated }] };
}

// Detect an intervening save, sign-out or damaged record before replacing the browser copy.
export function persist(owner: string | null, lesson: Lesson, token: string, next: Book) {
  const disk = readBook(owner, lesson);
  if (!owner || disk.damaged || disk.token !== token) return 'conflict';
  const stamp = crypto.randomUUID();
  if (!next.entries.some(e => e.id === next.current) || !next.entries.every(e => valid(e, lesson)) ||
    new Set(next.entries.map(e => e.id)).size !== next.entries.length) return 'conflict';
  if (!writeExamRecovery(owner, keyFor(lesson), next, stamp)) return 'failed';
  const saved = readBook(owner, lesson);
  if (saved.damaged || !saved.token || JSON.parse(saved.token).revision !== stamp) return 'conflict';
  return saved;
}

export function suggest(lesson: Lesson, book: Book, now: number, seen?: Set<string>) {
  const unfinished = book.entries.filter(w => w.phase !== 'done').sort((a,b) => b.updated - a.updated)[0];
  const fresh = lesson.items.slice(1).find(item => !seen?.has(item.id) && !book.entries.some(w => w.id === item.id));
  const last = Math.max(0, ...book.entries.map(w => w.finished ?? 0));
  const due = last && fresh ? last + DAY : undefined;
  const marked = lesson.items.filter(item => book.entries.some(w =>
    w.id === item.id && w.phase === 'done' && w.reflection === 'unsure'));
  return { unfinished, fresh, due, ready: !!due && now >= due, marked };
}

// Use exposure time, never the submission date of a prompt already seen.
export function delayed(w: Work, book: Book) {
  const previous = book.entries.filter(e => e.id !== w.id && e.finished && e.finished <= w.opened);
  return !w.imported && !w.support.includes('guided') && previous.length > 0 &&
    w.opened - Math.max(...previous.map(e => e.finished!)) >= DAY;
}
