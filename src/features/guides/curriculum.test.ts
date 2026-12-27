import { expect, test } from 'vitest';
import { listening } from './listening';
import { vocabulary } from './vocabulary';
import { reading } from './reading';
import { speaking } from './speaking';

test('every lesson has a separate method, three different items and an unambiguous response mode', () => {
  const seen = new Set<string>();
  for (const lesson of [...listening, ...vocabulary, ...reading, ...speaking]) {
    expect(lesson.items.map(i => i.id)).toEqual(['a', 'b', 'c'].map(s => lesson.id + '-' + s));
    expect(lesson.steps.every(v => v.trim())).toBe(true);
    expect(new Set(lesson.items.map(i => [i.source, i.prompt].join(' '))).size).toBe(3);
    for (const item of lesson.items) {
      expect(seen.has(item.id)).toBe(false);
      seen.add(item.id);
      expect([item.options, item.accepted, item.example].filter(Boolean)).toHaveLength(1);
      if (item.options) {
        expect(item.options[item.correct!]).toBeTruthy();
        expect(new Set(item.options).size).toBe(item.options.length);
      } else expect(item.correct).toBeUndefined();
      expect([item.hint, item.check, item.retry, item.explain, item.prompt].every(v => v.trim())).toBe(true);
      if (item.visual) expect(item.visual.every(row => row.length === item.visual![0].length)).toBe(true);
    }
  }
});

test('listening scripts and audio have one-to-one coverage, including spelling, correction and directions', () => {
  const assets = Object.keys(import.meta.glob('./audio/*.mp3')).sort();
  const items = listening.flatMap(l => l.items);
  expect(assets).toEqual(items.map(i => './audio/' + i.id + '.mp3').sort());
  expect(new Set(items.map(i => i.source)).size).toBe(36);
  expect(items.map(i => i.accepted?.[0] ?? i.options?.[i.correct!])).toEqual([
    'Studio', 'Only a ticket', 'By taxi', 'Lunch and boat ride', 'Pencil and water', 'Reading room and kitchen',
    'Checked tickets', 'Keeping a record', 'Inspect the route', 'flooding', 'trucks', 'complaints',
    'bamboo', '6', 'chapel', 'towels', 'unstable', 'scan', 'B', 'A', 'C', 'soft shoes', 'courtyard',
    'August', '80', 'Woods', '13', 'on the', 'for a', 'of the', 'A practical response',
    'It limits the claim.', 'To illustrate a process', 'slice', 'filter', 'cool',
  ]);
  for (const i of items) {
    expect(i.source?.trim()).toBeTruthy();
    const value = i.accepted?.[0];
    if (value && !i.id.startsWith('l-form') && value !== '6') {
      expect(i.source?.toLowerCase()).toContain(value.toLowerCase());
      expect(value.split(' ')).toHaveLength(i.prompt.includes('TWO WORDS') ? 2 : 1);
    }
  }
});

test('vocabulary confines exact marking to specified forms and constrained decisions', () => {
  const items = vocabulary.flatMap(l => l.items);
  expect(items.filter(i => i.example)).toHaveLength(9);
  expect(items.flatMap(i => i.accepted ?? [])).toEqual(['difference', 'directly', 'advisers']);
  expect(items.flatMap(i => i.options ? i.options[i.correct!] : [])).toEqual([
    'The maximum it could hold', 'Removed them', 'Main', 'People renting council flats',
    'Peak-time waits could fall with the added bus.', 'There are places at no charge.',
    'draws', 'put', 'narrow', 'For example', 'Even so', 'As a result',
  ]);
});
