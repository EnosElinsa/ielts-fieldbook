import { expect, test } from 'vitest';
import { essays } from './essays';
import type { Decision } from './types';

const answer = ({ options, correct }: Decision) => options[correct];

test('essay decisions match the question and change position on the next material', () => {
  const keys = {
    opinion: ['offer gardening', 'first Sunday', 'A week'],
    tradeoffs: ['same month', 'cost of delivering', 'one lapse'],
    solutions: ['ingredients', 'clear plastic', 'wheelchairs'],
    questions: ['decide whether', 'quiet weekends', 'breakfast food'],
  };
  const ids = new Set<string>();
  for (const [id, expected] of Object.entries(keys)) {
    const { practice, checks } = essays[id];
    const materials = [practice, ...checks];
    expect(new Set(materials.map(m => m.source)).size).toBe(3);
    expect(checks[0].decision.correct).not.toBe(checks[1].decision.correct);
    materials.forEach((material, i) => {
      expect(material.id).toMatch(new RegExp('^' + id + '-.+-v1$'));
      ids.add(material.id);
      expect(answer(material.decision)).toContain(expected[i]);
      expect(material.alternative).not.toBe(material.example);
    });
  }
  expect(ids.size).toBe(12);
});

test('the follow-up asks for a consistent recommendation, a matched remedy or a challenge to always', () => {
  expect(answer(essays.opinion.practice.followUp!)).toContain('let pupils decide');
  expect(answer(essays.solutions.practice.followUp!)).toContain('plan portions');
  expect(answer(essays.questions.practice.followUp!)).toContain('gas leak');
});

test('the effect of a £40 pass changes direction as the student travels more often', () => {
  const exercise = essays.tradeoffs.practice;
  const price = 40;
  expect(answer(exercise.followUp!)).toBe(`The pass costs £${price - 12 * 3} more.`);
  expect(exercise.example).toContain(`£${12 * 3}`);
  expect(exercise.alternative).toContain(`save £${20 * 3 - price}`);
  const farm = essays.tradeoffs.checks[0];
  expect(farm.example).toContain(`£${20 * 2 - 15} more`);
  expect(farm.alternative).toContain(`loses £${15 - 5 * 2}`);
});
