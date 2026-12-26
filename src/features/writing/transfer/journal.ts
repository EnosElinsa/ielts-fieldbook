import { readExamRecovery, writeExamRecovery } from '../../../storage/examRecovery';
import type { Decision, Material, Skill } from './types';

export type Entry = {
  id: string;
  opened: number;
  phase: 'decision' | 'write' | 'review' | 'revise' | 'done';
  draft: string;
  first?: string;
  submitted?: number;
  revisions: string[];
  choices: number[][];
  hint: boolean;
  model: boolean;
  familiar: boolean;
  reflection?: 'checked' | 'unsure';
  completed?: number;
};
export type Journal = { stamp: string; current: string; entries: Entry[]; damaged?: boolean };
export const journalKey = (lesson: string) => 'writing:skills:v1:' + lesson;
const empty = (): Journal => ({ stamp: '', current: '', entries: [] });
const validTime = (time: unknown) => typeof time === 'number' && Number.isFinite(time) && time > 0;
const phases = ['decision', 'write', 'review', 'revise', 'done'];

function validEntry(entry: Entry) {
  return entry && typeof entry.id === 'string' && validTime(entry.opened) && phases.includes(entry.phase)
    && typeof entry.draft === 'string' && [entry.model, entry.familiar, entry.hint].every(v => typeof v === 'boolean')
    && Array.isArray(entry.revisions) && entry.revisions.every(text => typeof text === 'string')
    && Array.isArray(entry.choices) && entry.choices.length === 2
    && entry.choices.every(list => Array.isArray(list) && list.every(i => Number.isInteger(i) && i >= 0 && i < 3))
    && (entry.first === undefined || (typeof entry.first === 'string' && !!entry.first.trim() && validTime(entry.submitted)))
    && (entry.phase === 'write' || entry.phase === 'decision' || (entry.first && validTime(entry.completed)));
}

export function readJournal(owner: string | null, lesson: string): Journal {
  const raw = readExamRecovery<Journal>(owner, journalKey(lesson));
  if (raw === null) return empty();
  if (typeof raw.stamp !== 'string' || !raw.stamp || !Array.isArray(raw.entries)
    || !raw.entries.every(validEntry) || !raw.entries.some(e => e.id === raw.current)
    || new Set(raw.entries.map(e => e.id)).size !== raw.entries.length) return { ...empty(), damaged: true };
  return raw;
}

// Detect stale tabs before each synchronous write. A storage error keeps the in-memory draft editable.
export function persistJournal(owner: string | null, lesson: string, base: string, journal: Journal) {
  const disk = readJournal(owner, lesson);
  if (disk.damaged || disk.stamp !== base) return 'conflict';
  return writeExamRecovery(owner, journalKey(lesson), journal) ? 'saved' : 'failed';
}

export function begin(item: Material, guided: boolean, now: number): Entry {
  return { id: item.id, opened: now, phase: guided ? 'decision' : 'write', draft: '', revisions: [],
    choices: [[], []], hint: false, model: guided, familiar: guided };
}

export function decisions(item: Material): Decision[] {
  return item.followUp ? [item.decision, item.followUp] : [item.decision];
}

export function result(entry: Entry, skill: Skill) {
  const item = [skill.practice, ...skill.checks].find(m => m.id === entry.id);
  if (!item || !entry.first || !entry.completed) return 'pending';
  if (entry.model || entry.hint || entry.familiar || item === skill.practice) return 'supported';
  const keys = decisions(item);
  if (keys.some((key, i) => !key.options[entry.choices[i][0]])) return 'pending';
  return keys.every((key, i) => key.correct === entry.choices[i][0]) ? 'accurate' : 'missed';
}

export function unused(skill: Skill, journal: Journal) {
  return skill.checks.find(m => !journal.entries.some(e => e.id === m.id));
}

export function recordChoice(entry: Entry, index: number, value: number): Entry {
  return { ...entry, choices: entry.choices.map((items, i) => i === index ? [...items, value] : items) };
}

export function submit(entry: Entry, item: Material, now: number): Entry {
  if (entry.phase !== 'write' || !entry.draft.trim()) return entry;
  const needsDecision = !entry.choices[0].length || item.followUp;
  return { ...entry, first: entry.draft, submitted: now, phase: needsDecision ? 'decision' : 'review',
    completed: needsDecision ? undefined : now };
}

export function journalText(lesson: string, journal: Journal) {
  return JSON.stringify({ lesson, contentVersion: 1, ...journal }, null, 2);
}
