import { expect, test } from 'vitest';
import { begin, decisions, submit, type Entry } from './journal';
import { skills } from './materials';
import { recommend, day } from './recommend';

const skill = skills.line;
const time = 10000;
function answer(n: number, missed = false, at = time): Entry {
  const source = n < 0 ? skill.practice : skill.checks[n];
  const choices = decisions(source).map((key, i) => missed && !i ? [1 - key.correct, key.correct] : [key.correct]);
  while (choices.length < 2) choices.push([]);
  return { ...begin(source, n < 0, at), first: 'One version', draft: 'One version', submitted: at, completed: at, phase: 'review', choices };
}
const ask = (entries: Entry[], now = time) => recommend(skill, { stamp: '', current: entries.at(-1)?.id || '', entries }, now);

test('a demonstration is not an answer and unfinished work wins over an older due item', () => {
  expect(ask([]).action).toBe('start');
  const demo = begin(skill.practice, true, time);
  expect(ask([demo]).action).toBe('resume');
  expect(ask([answer(-1)]).action).toBe('try');
  const work = submit({ ...begin(skill.checks[1], false, time), draft: 'My text' }, skill.checks[1], time);
  expect(ask([work, answer(0)], time + day)).toMatchObject({ action: 'resume', item: work.id, accurate: 1 });
});

test('one observation is limited, due status uses the first decision time and exposure precedes the submitted text', () => {
  expect(ask([answer(0)], time + day - 1)).toMatchObject({ action: 'wait', accurate: 1, delayed: 0 });
  expect(ask([answer(0)], time + day)).toMatchObject({ action: 'due', accurate: 1, delayed: 0 });
  expect(ask([answer(0), answer(1, false, time + day)], time + day)).toMatchObject({ action: 'extend', delayed: 1 });
  expect(ask([answer(0), { ...answer(1, false, time + day), opened: time }], time + day).delayed).toBe(0);
});

test('distinguish uncertainty, support, repeated misses, conflicting decisions and an exhausted pool', () => {
  expect(ask([{ ...answer(-1), reflection: 'unsure' }]).action).toBe('revise');
  expect(ask([{ ...answer(0), hint: true, reflection: 'checked' }])).toMatchObject({ accurate: 0, action: 'try' });
  expect(ask([answer(0, true)]).action).toBe('guide');
  expect(ask([answer(0, true), answer(1, true)]).action).toBe('lesson');
  expect(ask([answer(0), answer(1, true)]).action).toBe('mixed');
  expect(ask([{ ...answer(0), familiar: true }, { ...answer(1), model: true }])).toMatchObject({ action: 'empty', accurate: 0 });
});

test('a guided output followed by a later independent decision is counted once regardless of revisions', () => {
  const original = answer(0, false, time + day);
  const revised = { ...original, revisions: ['Draft B', 'Draft C'], draft: 'Draft C' };
  expect(ask([answer(-1), revised], time + day)).toMatchObject({ accurate: 1, independent: 1, delayed: 1 });
});

test('a recent response resets the spacing after an older example', () => {
  const second = time + day * 2;
  const justNow = answer(0, false, second - 300_000);
  const guided = answer(-1, false, time);
  expect(ask([guided, justNow, answer(1, false, second)], second)).toMatchObject({ accurate: 2, delayed: 1 });
  expect(ask([guided, justNow, answer(1, false, second + day - 300_000)], second + day).delayed).toBe(2);
  const after = answer(-1, false, second);
  expect(ask([answer(0), after], second).action).toBe('wait');
  expect(ask([answer(0), after], second + day).action).toBe('due');
});

test('a separate imported copy preserves both exposures and excludes duplicate first decisions', () => {
  const entry = answer(0);
  const plan = recommend(skill,{stamp:'s',current:entry.id,entries:[entry]},time+day,new Set(skill.checks.map(c=>c.id)));
  expect(plan).toMatchObject({accurate:0,independent:0,remaining:false});
});
