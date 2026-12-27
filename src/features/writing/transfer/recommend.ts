import { result, unused, type Journal } from './journal';
import type { Skill } from './types';

export const day = 24 * 60 * 60 * 1000;
type Action = 'start' | 'resume' | 'try' | 'due' | 'wait' | 'guide' | 'revise' | 'mixed' | 'extend' | 'empty' | 'lesson';

export function recommend(skill: Skill, book: Journal, now: number, seen?:Set<string>) {
  const rows = book.entries.map(entry => ({ entry, outcome: result(seen?.has(entry.id) ? {...entry,imported:true} : entry, skill) }));
  const last = rows.find(row => row.entry.id === book.current);
  const pending = (row: typeof rows[number]) => row.entry.phase === 'revise' || row.outcome === 'pending';
  const unfinished = last && pending(last) ? last : rows.find(pending);
  const tried = rows.filter(row => row.outcome === 'accurate' || row.outcome === 'missed');
  const correct = tried.filter(row => row.outcome === 'accurate');
  const missed = tried.length - correct.length;
  // Opening early, leaving a tab idle and submitting tomorrow is not a delayed exposure.
  const delayed = correct.filter(({ entry }) => {
    const prior = rows.filter(row => row.entry.id !== entry.id && row.entry.completed && row.entry.completed <= entry.opened);
    return prior.length > 0 && entry.opened <= now &&
      entry.opened - Math.max(...prior.map(row => row.entry.completed!)) >= day;
  }).length;
  const checks = rows.filter(r => r.entry.id !== skill.practice.id);
  const assisted = checks.filter(r => r.outcome === 'supported' && !r.entry.imported && !seen?.has(r.entry.id) &&
    !r.entry.familiar && (r.entry.hint || r.entry.model)).length;
  const unanswered = checks.filter(r => !r.entry.first).length;
  const retried = checks.filter(r => r.entry.choices.some(c => c.length > 1)).length;
  const interrupted = checks.filter(r => r.entry.interruptedAt).length;
  const next = unused(skill, book, seen);
  const plan = (action: Action, reason: string, item?: string) =>
    ({ action, reason, item, assisted, unanswered, retried, interrupted, accurate: correct.length, independent: tried.length, delayed, remaining: Boolean(next) });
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
  const dueAt = correct.length ? Math.max(...rows.map(row => row.entry.completed ?? 0)) + day : undefined;
  if (dueAt && now >= dueAt) return plan('due', 'A day has passed since your last completed prompt. Check it again on a different topic without hints.', next.id);
  if (dueAt) return plan('wait', 'One correct decision so far. For a delayed check, return in ' +
    Math.ceil((dueAt - now) / 3600000) + ' h or try the other prompt now.', next.id);
  return plan('try', 'This was supported or familiar practice. Try the skill on a different topic before looking at examples.', next.id);
}
