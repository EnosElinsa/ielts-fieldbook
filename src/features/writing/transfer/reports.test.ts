import { expect, test } from 'vitest';
import { reports } from './reports';
import type { Decision, Material } from './types';

const answer = ({ options, correct }: Decision) => options[correct];
const set = (name: string) => [reports[name].practice, ...reports[name].checks];

test('each report skill offers a distinct rehearsal and two parallel items with reviewed answer keys', () => {
  const keys = {
    bar: ['42 registrations', 'last place to first', 'joint leaders'],
    pie: ['expected to halve', 'equal that of print', 'residential share'],
    table: ['48,000', 'Garden', 'West'],
    mixed: ['June', '2022', 'last quarter'],
    process: ['before', 'glaze', 'rinse'],
    cycle: ['nine days', 'new plants', 'evaporation'],
    map: ['west of', 'north of', 'south of'],
  };
  expect(new Set(Object.keys(reports))).toEqual(new Set(Object.keys(keys)));
  const ids = new Set<string>();
  for (const [lesson, expected] of Object.entries(keys)) {
    const items = set(lesson);
    expect(new Set(items.map(m => m.source)).size).toBe(3);
    expect(items[1].decision.correct).not.toBe(items[2].decision.correct);
    items.forEach((m, i) => {
      expect(m.id).toMatch(new RegExp('^' + lesson + '-.+-v1$'));
      ids.add(m.id);
      expect(answer(m.decision), m.id).toContain(expected[i]);
      expect(m.alternative).not.toBe(m.example);
      for (const text of [m.goal, m.hint, m.decision.retry, m.decision.why, m.check]) expect(text.trim()).toBeTruthy();
      if (m.table) {
        expect(m.table.rows.length).toBeGreaterThan(1);
        for (const row of m.table.rows) expect(row, m.id).toHaveLength(m.table.headings.length);
      }
    });
  }
  expect(ids.size).toBe(21);
});

function values(m: Material) {
  return m.table!.rows.map(row => row.slice(1).map(n => parseFloat(n)));
}

test('both snapshots match the claims about gains and ranks', () => {
  const [clubs, venues, districts] = set('bar').map(values);
  expect(clubs.map(([a, b]) => b - a)).toEqual([24, -8, 42]);
  const arena = venues[2];
  expect(venues.slice(0, 2).every(([a, b]) => a > arena[0] && b < arena[1])).toBe(true);
  expect(districts.map(row => row[1])).toEqual([24, 29, 29]);
});

test('each distribution is complete and preserves forecast status and ranking', () => {
  const items = set('pie');
  for (const item of items) {
    expect(item.table!.headings[2]).toContain('forecast');
    for (const column of [0, 1]) expect(values(item).reduce((sum, row) => sum + row[column], 0)).toBe(100);
  }
  const [fuel, loans, land] = items.map(values);
  expect(fuel[0][0] / fuel[0][1]).toBe(2);
  expect(loans[0][1]).toBe(loans[2][1]);
  expect(land[1][1]).toBe(Math.max(...land.map(row => row[1])));
});

test('post-writing checks address a different feature from the first choice', () => {
  const keys = {
    bar: 'six registrations behind', pie: '25 percentage points', table: 'half the average wait',
    mixed: 'above the starting level', process: 'fire at 950°C', cycle: 'adult emergence', map: 'both dates',
  };
  for (const [id, text] of Object.entries(keys)) {
    expect(answer(reports[id].practice.followUp!), id).toContain(text);
  }
});

test('totals, averages and individual breakdowns support the labelled comparisons', () => {
  const [trips, visits, parcels] = set('table').map(values);
  expect(trips[0][0] * 1000).toBe(48000);
  expect(trips[0][1] / trips[1][1]).toBe(0.5);
  expect(visits[0][0] - visits[1][0]).toBe(33);
  expect(visits[1][1] - visits[0][1]).toBe(50);
  expect(parcels[0][0] / parcels[1][0]).toBe(2);
  expect(parcels[1][1] - parcels[0][1]).toBe(3);
  const peaks = set('mixed').map(item => {
    const shares = [...item.source.matchAll(/(\d+)%/g)].map(m => Number(m[1]));
    expect(shares.reduce((sum, n) => sum + n, 0)).toBe(100);
    const rows = item.table!.rows;
    const largest = rows.reduce((a, b) => Number(a[1]) > Number(b[1]) ? a : b);
    return largest[0];
  });
  expect(peaks).toEqual(['June', '2022', 'Third']);
});

test('stage, duration and location evidence can be traced to the source', () => {
  const [tiles, bowls, baskets] = set('process').map(m => m.table!.rows);
  expect(tiles[1][1]).toContain('6 hours');
  expect(tiles[2][1]).toContain('950°C');
  expect(bowls[1][1]).toContain('Paint');
  expect(bowls[2][1]).not.toContain('Paint');
  expect(baskets[1].slice(1)).toEqual(['Rinse strips', '2 minutes']);
  const [beetle, meadow, lake] = set('cycle').map(m => m.table!.rows);
  expect(beetle.slice(0, 3).reduce((days, row) => days + parseInt(row[1]), 0)).toBe(20);
  expect(beetle[3][1]).toBe('Unknown');
  expect(meadow.at(-1)![1]).toContain('seeds in autumn');
  lake.forEach((row, i) => expect(row[2]).toBe(lake[(i + 1) % lake.length][0]));
  const [square, canal, library] = set('map').map(m => m.table!);
  expect(square.rows.map(row => row[square.headings.indexOf('West')])).toEqual(['Stalls', 'Café']);
  expect(canal.rows[0]).toEqual(['North bank', 'Mill', 'Flats']);
  expect(library.rows[1]).toEqual(['South of corridor', 'Storeroom', 'Reading room']);
  expect(library.headings[2]).toBe('Proposed');
});
