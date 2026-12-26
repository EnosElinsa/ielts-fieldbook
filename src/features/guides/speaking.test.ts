import { expect, test } from 'vitest';
import { speaking } from './speaking';

const parts = {
  'Part 1': ['s-direct', 's-time', 's-paraphrase'],
  'Part 2': ['s-story', 's-recover', 's-stress'],
  'Part 3': ['s-reason', 's-compare', 's-register'],
};
const items = (id: string) => speaking.find(lesson => lesson.id === id)!.items;

test('three speaking parts use the actual bank filters, including discussion cards under Part 2', () => {
  for (const [group, ids] of Object.entries(parts)) {
    const lessons = speaking.filter(lesson => lesson.group === group);
    expect(lessons.map(lesson => lesson.id)).toEqual(ids);
    for (const lesson of lessons) {
      expect(lesson.target).toBe(group === 'Part 1' ? '/speak/questions?part=1' : '/speak/questions?part=2');
      if (group === 'Part 3') expect(lesson.targetLabel).toContain('Part 3');
    }
  }
});

test('each speaking prompt elicits new open speech with a possible example and no answer key', () => {
  const prompts = new Set<string>();
  for (const lesson of speaking) {
    expect(lesson.items.map(item => item.id)).toEqual(['a', 'b', 'c'].map(suffix => lesson.id + '-' + suffix));
    for (const item of lesson.items) {
      expect(item.options).toBeUndefined();
      expect(item.correct).toBeUndefined();
      expect(item.accepted).toBeUndefined();
      expect(item.example?.trim()).toBeTruthy();
      expect(lesson.demo).not.toContain(item.prompt);
      prompts.add(item.prompt);
    }
  }
  expect(prompts.size).toBe(27);
});

test('Part 1 examples address the right question, time frame or missing word', () => {
  const examples = (id: string) => items(id).map(item => item.example);
  expect(examples('s-direct')).toEqual([expect.stringContaining('Saturdays'), expect.stringContaining('twice'), expect.stringContaining('balcony')]);
  expect(examples('s-time')).toEqual([expect.stringContaining('yesterday'), expect.stringContaining('used to'), expect.stringContaining('would')]);
  for (const [i, word] of ['colander', 'thermos', 'stapler'].entries()) {
    const item = items('s-paraphrase')[i];
    expect(item.prompt.toLowerCase()).toContain(word);
    expect(item.example!.toLowerCase()).not.toContain(word);
  }
});

test('Part 2 distinguishes full long turns from excerpts and requires sound for sound judgements', () => {
  for (const item of items('s-story')) {
    expect(item.prompt).toMatch(/explain/i);
    expect(item.example!.split(/\s+/).length).toBeGreaterThan(110);
  }
  for (const id of ['s-recover', 's-stress']) {
    for (const item of items(id)) expect(item.prompt).toMatch(/excerpt/i);
  }
  const stress = speaking.find(lesson => lesson.id === 's-stress')!;
  expect(stress.trap).toMatch(/transcript/i);
  expect(stress.items[0].example).toContain('maps');
  expect(stress.items[1].check).toMatch(/stress/i);
  expect(stress.items[2].check).toMatch(/pause/i);
});

test('discussion examples acknowledge the new condition in a distinct second turn', () => {
  const discussions = speaking.filter(lesson => lesson.group === 'Part 3').flatMap(lesson => lesson.items);
  expect(new Set(discussions.map(item => item.follow)).size).toBe(9);
  const pivots = ['loan', 'bus', 'weather', 'night', 'children', 'internet', 'beginners', 'rural', 'volunteers'];
  discussions.forEach((item, i) => {
    const [answer, response] = item.example!.split('Follow-up');
    expect(answer.trim()).toBeTruthy();
    expect(item.follow?.toLowerCase()).toContain(pivots[i]);
    expect(response?.toLowerCase()).toContain(pivots[i]);
  });
});
