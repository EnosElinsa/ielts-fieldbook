import { practiceIndex } from './guides/practiceIndex';
import { createHash } from 'node:crypto';
import { optionId, questionId } from './practiceEdition';
import { reading, v1Reading } from './guides/reading';
import { listening, v1Listening } from './guides/listening';
import { speaking, v1Speaking } from './guides/speaking';
import { expect, test } from 'vitest';
import { skills, v1Skills } from './writing/transfer/materials';
import type { Decision, Skill } from './writing/transfer/types';
import { vocabulary, v1Vocabulary } from './guides/vocabulary';

test('the small practice index points to each real lesson and its guided item', () => {
  expect(Object.keys(practiceIndex)).toHaveLength(58);
  for (const l of [...reading,...listening,...speaking,...vocabulary])
    expect(practiceIndex[l.id]).toEqual({title:l.title,minutes:l.minutes,guided:l.items[0].id});
  for (const [id,s] of Object.entries(skills))
    expect(practiceIndex[id]).toMatchObject({title:s.title,guided:s.practice.id});
});

test('a previous key or character count cannot solve a complete writing subset', () => {
  const reports = ['line', 'bar', 'pie', 'table', 'mixed', 'process', 'cycle', 'map'];
  const sections = [true, false].map(isReport => Object.entries(skills)
    .filter(([name]) => reports.includes(name) === isReport).map(([, skill]) => skill));
  for (const section of sections) {
    const first = section.flatMap(skill => skill.checks.map(m => m.decision));
    const flips = section.filter(({ checks: [a, b] }) => a.decision.correct === 1 - b.decision.correct);
    expect.soft(flips.length).toBeLessThan(section.length);
    expect.soft(flips.length).toBeGreaterThan(0);
    for (const questions of [first, section.map(s => s.practice.decision), section.map(s => s.practice.followUp!)]) {
      const lengths = (d: Decision) => d.options.map(o => o.length);
      expect.soft(questions.every(d => lengths(d)[d.correct] === Math.max(...lengths(d)))).toBe(false);
      expect.soft(questions.every(d => lengths(d)[d.correct] === Math.min(...lengths(d)))).toBe(false);
      expect.soft(questions.every((d, index) => d.correct === index % 2)).toBe(false);
      expect.soft(questions.every((d, index) => d.correct === 1 - index % 2)).toBe(false);
    }
    const switched = ({ practice: m }: Skill) => m.decision.correct !== m.followUp!.correct;
    expect.soft(section.every(switched)).toBe(false);
    expect.soft(section.some(switched)).toBe(true);
  }
});

test('word partners, cost and logical links require using the sentence', () => {
  const item = (id: string) => vocabulary.flatMap(l => l.items).find(row => row.id === id)!;
  expect.soft(item('v-partners-c').options).not.toContain('lower');
  expect.soft(item('v-scope-c').source).toMatch(/fee|ticket|pay|charge/i);
  for (const letter of ['a', 'b', 'c']) {
    expect.soft(item('v-function-' + letter).prompt).not.toMatch(/illustration|unexpected|consequence/);
  }
});

// Complete catalogue fingerprints include display order, prompts, distractors,
// feedback and examples. Introduce another edition to change a released row.
test('original catalogues still match #53 and the second edition is locked', () => {
  const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const old = [v1Skills, v1Reading, v1Listening, v1Speaking, v1Vocabulary].map(digest);
  expect(old).toEqual([
    'dc8026a55d15338a81bf7842f8f6b42d61cc5dedddd4d7d621221bc9490425e3',
    'f8d5d0200ce1b420d127f9968a485511907a10eb798cece9c416dc456d88afed',
    'da4a49eaf3cb8b780864eaaa143b6d1c3d8c31e6b15c0229fb011b1696a75343',
    'a1a32dee58b4cea5e12509a8c6829c148d9a687be05283ce523591489c728af5',
    '24d34d527272c025a0c58a5b2005a5850656643bbef9c901e4f584637ddad8b1',
  ]);
  expect([skills, reading, listening, speaking, vocabulary].map(digest)).toEqual([
    '1e5f1a7506d720dd893773ba7b9f302a43f00b57f0eac23a8fd729a3078de76a',
    'f96586c452ad729ec0be7231ae1a3123f4bf85d2c59bba550f925744a3f81671',
    old[2], old[3],
    '248f58dce07e90715d13019d171722e87ad5621dc1ac4496e8708c04015e7b38',
  ]);
});

test('each edition has 174 reachable contexts with stable question and option identities', () => {
  const editions = [
    { writing: v1Skills, guides: [...v1Reading, ...v1Listening, ...v1Speaking, ...v1Vocabulary] },
    { writing: skills, guides: [...reading, ...listening, ...speaking, ...vocabulary] },
  ];
  const identities = editions.map(({ writing, guides }) => {
    const ids = new Set<string>();
    const questions = new Set<string>();
    const choices = new Set<string>();
    const verify = (material: string, step: number, options: string[] = []) => {
      ids.add(material);
      const question = questionId(material, step);
      expect(questions.has(question)).toBe(false);
      questions.add(question);
      for (const text of options) {
        const id = optionId(material, step, text);
        expect(id.startsWith(question + '/')).toBe(true);
        expect(choices.has(id)).toBe(false);
        choices.add(id);
      }
    };
    for (const skill of Object.values(writing)) {
      for (const item of [skill.practice, ...skill.checks]) {
        verify(item.id, 0, item.decision.options);
        if (item.followUp) verify(item.id, 1, item.followUp.options);
      }
    }
    for (const lesson of guides) {
      expect(lesson.target).toMatch(/^\/(reading|listening|speak|vocabulary|write)([/?]|$)/);
      for (const item of lesson.items) {
        verify(item.id, 0, item.options);
        if (item.follow) verify(item.id, 1);
      }
    }
    expect(new Set([...guides.map(l => l.id), ...Object.keys(writing)]).size).toBe(58);
    expect(ids.size).toBe(174);
    expect(questions.size).toBe(174 + 15 + 9);
    return Array.from(questions);
  });
  expect(identities[1]).toEqual(identities[0]);
});

test('writing decisions agree with independent reading of all 39 contexts, including the clarified cycle', () => {
  const keys: Record<string, number[][]> = {
    line: [[1, 0], [0, 1], [1, 0]],
    bar: [[0, 0], [1], [1]],
    pie: [[1, 1], [0], [0]],
    table: [[2, 0], [1], [1]],
    mixed: [[1, 1], [0], [0]],
    process: [[0, 0], [1], [0]],
    cycle: [[1, 1], [0], [1]],
    map: [[1, 1], [0], [2]],
    discussion: [[1, 0], [0], [1]],
    opinion: [[0, 0], [0], [1]],
    tradeoffs: [[1, 1], [0], [0]],
    solutions: [[0, 1], [1], [1]],
    questions: [[0, 0], [1], [0]],
  };
  expect(Object.keys(skills).sort()).toEqual(Object.keys(keys).sort());
  for (const [id, skill] of Object.entries(skills)) {
    const responses = [skill.practice, ...skill.checks].map(item =>
      [item.decision, item.followUp].flatMap(d => d ? [d.correct] : []));
    expect(responses, id).toEqual(keys[id]);
  }
  expect(skills.cycle.checks[1].decision.question).toMatch(/different starting point/);
});
