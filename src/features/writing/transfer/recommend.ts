import { result, unused, type Journal } from './journal';
import type { Skill } from './types';

export const day = 24 * 60 * 60 * 1000;
type Action = 'start' | 'resume' | 'try' | 'due' | 'wait' | 'guide' | 'revise' | 'mixed' | 'extend' | 'empty' | 'lesson';

export function recommend(skill: Skill, book: Journal, now: number) {
  const rows = book.entries.map(entry => ({ entry, outcome: result(entry, skill) }));
  const last = rows.find(row => row.entry.id === book.current);
  const pending = (row: typeof rows[number]) => row.entry.phase === 'revise' || row.outcome === 'pending';
  const unfinished = last && pending(last) ? last : rows.find(pending);
  const tried = rows.filter(row => row.outcome === 'accurate' || row.outcome === 'missed');
  const correct = tried.filter(row => row.outcome === 'accurate');
  const missed = tried.length - correct.length;
  // Opening early, leaving a tab idle and submitting tomorrow is not a delayed exposure.
  const delayed = correct.filter(row => rows.some(prior => prior.entry.completed &&
    prior.entry.completed + day <= row.entry.opened && row.entry.opened <= now)).length;
  const next = unused(skill, book);
  const plan = (action: Action, reason: string, item?: string) =>
    ({ action, reason, item, accurate: correct.length, independent: tried.length, delayed, remaining: Boolean(next) });
  if (book.damaged) return plan('lesson', 'Saved work is unavailable. Use the full lesson.');
  if (unfinished) return plan('resume', unfinished.entry.phase === 'revise' ? 'Finish revising your copy.'
    : unfinished.entry.first ? 'Your text is saved. Finish checking your decision.'
    : 'Finish your response before opening another topic.', unfinished.entry.id);
  if (!last) return plan('start', skill.reason, skill.practice.id);
  if (missed > 1) return plan('lesson', 'Both checks needed a retry. Revisit the full lesson and compare your first choices.');
  if (missed && correct.length) return plan('mixed', 'Your first choices differed across prompts. Compare the two explanations before trying another question.');
  if (last.entry.reflection === 'unsure') return plan('revise', 'You were unsure. Compare the examples, then revise just one point.', last.entry.id);
  if (correct.length === 2) return plan('extend', 'Two first choices were correct on different prompts. Try the skill in a full response. The writing itself still needs review.');
  if (!next) return plan('empty', 'Both checks have been opened. There is too little evidence to judge consistency. Revisit a version or choose a bank question.');
  if (last.outcome === 'missed') return plan('guide', 'Your first decision needed a retry. Revisit the worked example before the next prompt.', skill.practice.id);
  const first = correct[0]?.entry;
  const dueAt = first?.completed ? first.completed + day : undefined;
  if (dueAt && now >= dueAt) return plan('due', 'A day has passed since your first correct decision. Check it again on a different topic without hints.', next.id);
  if (dueAt) return plan('wait', 'One correct decision so far. For a delayed check, return in ' +
    Math.ceil((dueAt - now) / 3600000) + ' h or try the other prompt now.', next.id);
  return plan('try', 'This was supported or familiar practice. Try the skill on a different topic before looking at examples.', next.id);
}
