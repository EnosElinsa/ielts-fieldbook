import { inspectExamRecovery, invalidRecovery, writeExamRecovery } from '../../../storage/examRecovery';
import { skills, v1Skills } from './materials';
import { optionId, questionId } from '../../practiceEdition';
import type { Decision, Material, Skill } from './types';

export type Entry = {
  id: string;
  opened: number;
  supportAt?: Partial<Record<'hint' | 'model' | 'familiar', number>>;
  order?: { question: string; options: string[] }[];
  imported?: boolean;
  phase: 'decision' | 'write' | 'review' | 'revise' | 'done';
  draft: string;
  first?: string;
  submitted?: number;
  interruptedAt?: number;
  revisions: string[];
  choices: number[][];
  hint: boolean;
  model: boolean;
  familiar: boolean;
  reflection?: 'checked' | 'unsure';
  completed?: number;
};
export type Journal = { edition?: 1 | 2; stamp: string; current: string; entries: Entry[]; damaged?: boolean };
export const journalKey = (lesson: string) => 'writing:skills:v1:' + lesson;
const empty = (): Journal => ({ edition: 2, stamp: '', current: '', entries: [] });
const validTime = (time: unknown) => typeof time === 'number' && Number.isFinite(time) && time > 0;
const phases = ['decision', 'write', 'review', 'revise', 'done'];

export const editionSkill = (lesson: string, journal: Journal) =>
  (journal.edition === 2 ? skills : v1Skills)[lesson];

const displayOrder = (item: Material) => decisions(item).map((d, step) => ({
  question: questionId(item.id, step), options: d.options.map(text => optionId(item.id, step, text)),
}));

function validEntry(entry: Entry, skill: Skill) {
  const material = [skill.practice, ...skill.checks].find(m => m.id === entry?.id);
  if (!material) return false;
  if (entry.order && JSON.stringify(entry.order) !== JSON.stringify(displayOrder(material))) return false;
  const keys = decisions(material);
  const finished = ['review', 'done', 'revise'].includes(entry.phase);
  const guided = material === skill.practice;
  return entry && typeof entry.id === 'string' && validTime(entry.opened) && phases.includes(entry.phase)
    && typeof entry.draft === 'string' && [entry.model, entry.familiar, entry.hint].every(v => typeof v === 'boolean')
    && Array.isArray(entry.revisions) && entry.revisions.every(text => typeof text === 'string')
    && Array.isArray(entry.choices) && entry.choices.length === 2
    && entry.choices.every((list, n) => Array.isArray(list) && list.every(i => Number.isInteger(i) && !!keys[n]?.options[i]))
    && (!entry.choices[1].length || (entry.first && entry.choices[0].at(-1) === keys[0].correct))
    && (entry.first === undefined ? entry.submitted === undefined && !entry.revisions.length
      : typeof entry.first === 'string' && !!entry.first.trim() && validTime(entry.submitted) && entry.submitted! >= entry.opened)
    && (!guided || (entry.model && entry.familiar))
    && (entry.phase !== 'write' || (!entry.first && (guided ? entry.choices[0].at(-1) === keys[0].correct : !entry.choices[0].length)))
    && (entry.phase !== 'decision' || (guided || !!entry.first))
    && (!entry.reflection || ['checked', 'unsure'].includes(entry.reflection))
    && (finished ? !!entry.first && validTime(entry.completed) && entry.completed! >= entry.submitted!
      && keys.every((key, i) => entry.choices[i].at(-1) === key.correct) : entry.completed === undefined);
}

export function validJournal(raw: Journal, lesson: string) {
  const skill = editionSkill(lesson, raw);
  return !!skill && [undefined, 1, 2].includes(raw.edition) && typeof raw.stamp === 'string' && !!raw.stamp &&
    Array.isArray(raw.entries) && raw.entries.length <= 3 &&
    raw.entries.every(entry => entry && (raw.edition !== 2 || Array.isArray(entry.order)) && validEntry(entry, skill)) &&
    raw.entries.some(e => e.id === raw.current) && new Set(raw.entries.map(e => e.id)).size === raw.entries.length;
}

export function readJournal(owner: string | null, lesson: string): Journal {
  const raw = inspectExamRecovery<Journal>(owner, journalKey(lesson));
  if (raw === null) return empty();
  if (raw === invalidRecovery || !validJournal(raw, lesson)) return { ...empty(), damaged: true };
  return raw;
}

// Detect stale tabs before each synchronous write. A storage error keeps the in-memory draft editable.
export function persistJournal(owner: string | null, lesson: string, base: string, journal: Journal) {
  const disk = readJournal(owner, lesson);
  if (disk.damaged || disk.stamp !== base) return 'conflict';
  return writeExamRecovery(owner, journalKey(lesson), journal) ? 'saved' : 'failed';
}

export function begin(item: Material, guided: boolean, now: number): Entry {
  return { id: item.id, opened: now, order: displayOrder(item), supportAt: guided ? { model: now, familiar: now } : {}, phase: guided ? 'decision' : 'write', draft: '', revisions: [],
    choices: [[], []], hint: false, model: guided, familiar: guided };
}

export function decisions(item: Material): Decision[] {
  return item.followUp ? [item.decision, item.followUp] : [item.decision];
}

export function result(entry: Entry, skill: Skill) {
  const item = [skill.practice, ...skill.checks].find(m => m.id === entry.id);
  if (!item || !entry.first || !entry.completed || !validEntry(entry, skill)) return 'pending';
  if (entry.imported || entry.model || entry.hint || entry.familiar || item === skill.practice) return 'supported';
  const keys = decisions(item);
  if (keys.some((key, i) => !key.options[entry.choices[i][0]])) return 'pending';
  return keys.every((key, i) => key.correct === entry.choices[i][0]) ? 'accurate' : 'missed';
}

export function unused(skill: Skill, journal: Journal, seen?:Set<string>) {
  return skill.checks.find(m => !seen?.has(m.id) && !journal.entries.some(e => e.id === m.id));
}

export function recordChoice(entry: Entry, index: number, value: number): Entry {
  return { ...entry, choices: entry.choices.map((items, i) => i === index ? [...items, value] : items) };
}

export function submit(entry: Entry, item: Material, now: number): Entry {
  if (entry.phase !== 'write' || !entry.draft.trim()) return entry;
  now = Math.max(now, entry.opened);
  const needsDecision = !entry.choices[0].length || item.followUp;
  return { ...entry, first: entry.draft, submitted: now, phase: needsDecision ? 'decision' : 'review',
    completed: needsDecision ? undefined : now };
}

export function journalText(lesson: string, journal: Journal) {
  return JSON.stringify({ lesson, contentVersion: journal.edition ?? 1, ...journal }, null, 2);
}
