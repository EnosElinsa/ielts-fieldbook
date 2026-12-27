import { expect, test } from 'vitest';
import { reading } from './reading';

const keys: Record<string, string[]> = {
  'r-facts': ['False', 'Not Given', 'True'],
  'r-views': ['Yes', 'No', 'Not Given'],
  'r-headings': ['A widening range of loans', 'Correcting an inflated estimate', 'The difficulty of transporting tiles'],
  'r-information': ['B', 'C', 'B'],
  'r-features': ['Lopez', 'Chen', 'Lewis'],
  'r-endings': ['admit more sunlight.', 'more people could read the letters.', 'nobody was on site overnight.'],
  'r-choice': ['Fewer people arrived during the busiest hour.', 'It could provide a link when reception failed.', 'Salt was present at the sampled farms.'],
  'r-multiple': ['Providing herbs and teaching science', 'A locker key and evening talks', 'Metal recycled and plastic discarded'],
  'r-short': ['basement', 'Arctic fox', '6 weeks'],
  'r-sentence': ['straw', 'walking distance', 'self-service'],
  'r-summary': ['shorter', 'twigs', 'constant'],
  'r-table': ['12', 'wood', 'screen printing'],
  'r-flow': ['sieve', 'cool cellar', 'Verify sizes'],
  'r-diagram': ['outlet', 'tool shed', 'gravel'],
  'r-locate': ['July', 'B', 'Before dawn'],
  'r-context': ['Cloudy', 'Reduce', 'Irregular'],
};
const lesson = (id: string) => reading.find(row => row.id === id)!;
const allItems = reading.flatMap(row => row.items);

test('each Academic Reading decision and extraction has its reviewed answer on a distinct passage', () => {
  expect(reading.map(row => row.id).sort()).toEqual(Object.keys(keys).sort());
  expect(new Set(allItems.map(item => item.source)).size).toBe(48);
  for (const row of reading) {
    expect(row.items.map(item => item.id)).toEqual(['a', 'b', 'c'].map(suffix => row.id + '-' + suffix));
    row.items.forEach((item, i) => {
      expect(item.source?.trim()).toBeTruthy();
      if (item.options) {
        expect(new Set(item.options).size).toBe(item.options.length);
        expect(item.options[item.correct!], item.id).toBe(keys[row.id][i]);
        expect(item.accepted).toBeUndefined();
      } else {
        expect(item.accepted, item.id).toEqual([keys[row.id][i]]);
        expect(item.correct).toBeUndefined();
      }
    });
  }
});

test('all free answers occur verbatim in the passage and fit the precise word and number instruction', () => {
  const extraction = allItems.filter(item => item.accepted);
  expect(extraction).toHaveLength(15);
  for (const item of extraction) {
    const answer = item.accepted![0];
    expect(item.source, item.id).toContain(answer);
    const limit = item.prompt.match(/(?:Write|with) (ONE NUMBER AND ONE WORD|ONE WORD|TWO WORDS|ONE NUMBER) from the passage\./)?.[1];
    if (limit === 'ONE NUMBER') expect(answer).toMatch(/^\d+$/);
    else if (limit === 'ONE NUMBER AND ONE WORD') expect(answer).toMatch(/^\d+ [a-z]+$/);
    else {
      expect(limit).toMatch(/^(ONE WORD|TWO WORDS)$/);
      expect(answer.split(/\s+/)).toHaveLength(limit === 'ONE WORD' ? 1 : 2);
      expect(answer).toMatch(/^[a-z -]+$/i);
    }
  }
});

test('facts and views use different labels and give a specific reason for missing evidence', () => {
  for (const item of lesson('r-facts').items) expect(item.options).toEqual(['True', 'False', 'Not Given']);
  for (const item of lesson('r-views').items) expect(item.options).toEqual(['Yes', 'No', 'Not Given']);
  expect(lesson('r-facts').items[1].explain).toContain('age comparisons');
  expect(lesson('r-views').items[2].explain).toContain('ownership');
  for (const item of lesson('r-multiple').items) {
    expect(item.options).toHaveLength(4);
    for (const option of item.options!) expect(option.split(' and ')).toHaveLength(2);
  }
});

test('complete one labelled cell per visual using a row, column or direction cue', () => {
  for (const id of ['r-table', 'r-flow', 'r-diagram']) {
    for (const item of lesson(id).items) {
      const visual = item.visual!;
      expect(visual.length).toBeGreaterThan(1);
      expect(visual.every(row => row.length === visual[0].length)).toBe(true);
      expect(visual.flat().filter(cell => cell.includes('____'))).toHaveLength(1);
    }
  }
  expect(lesson('r-table').items.map(item => item.visual!.slice(1).find(row => row.includes('____'))![0]))
    .toEqual(['Birch', 'North', 'Morning']);
  const [dryer, site, tower] = lesson('r-diagram').items;
  expect(dryer.visual![1].slice(-2)).toEqual(['heating coil', '____']);
  expect(site.visual![2].slice(-3)).toEqual(['____', 'courtyard', 'well']);
  expect(tower.visual!.slice(-3).map(row => row[1])).toEqual(['sand', '____', 'tank']);
});

test('lesson links select matching Reading sections or an existing review surface without starting an attempt', () => {
  const routes: Record<string, string[]> = {
    '/reading?type=true-false': ['r-facts'],
    '/reading?type=yes-no': ['r-views'],
    '/reading?type=heading': ['r-headings'],
    '/reading?type=matching': ['r-information', 'r-features', 'r-endings'],
    '/reading?type=single': ['r-choice'],
    '/reading?type=multiple': ['r-multiple'],
    '/reading?type=gap': ['r-short', 'r-sentence', 'r-table'],
    '/reading?type=summary': ['r-summary'],
    '/reading?type=flow': ['r-flow'],
    '/reading': ['r-diagram', 'r-locate'],
    '/reading/review': ['r-context'],
  };
  expect(Object.values(routes).flat().sort()).toEqual(Object.keys(keys).sort());
  for (const [target, ids] of Object.entries(routes)) {
    for (const id of ids) expect(lesson(id).target).toBe(target);
  }
});
