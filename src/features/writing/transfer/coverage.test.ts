import { test, expect } from 'vitest';
import { tracks } from '../lessons/catalog';
import { revisionPrompt } from '../lessons/course';
import { skills } from './materials';
import { decisions } from './journal';

test('each workbook has three distinct parallel sources with complete explanations', () => {
  expect(Object.keys(skills).sort()).toEqual(Object.values(tracks).flat().map(c => c.id).sort());
  const all = Object.values(skills).flatMap(s => [s.practice, ...s.checks]);
  expect(new Set(all.map(item => item.id)).size).toBe(39);
  expect(new Set(all.map(item => item.source)).size).toBe(39);
  for (const m of all) {
    expect(m.example).not.toBe(m.alternative);
    expect(m.check && m.hint && m.goal).toBeTruthy();
    for (const d of decisions(m)) {
      expect(d.options[d.correct]).toBeTruthy();
      expect(d.retry && d.why).toBeTruthy();
    }
  }
});
test('a denial, a paraphrased span and a valid forecast should not trigger surface warnings', () => {
  const [line, bar, pie] = tracks['1'];
  expect(revisionPrompt(bar, 4, 'The chart does not show whether enrolment rose steadily.')).not.toMatch(/two observations/);
  expect(revisionPrompt(line, 2, 'The graph covers travel in the twelve years ending in 2022.')).not.toMatch(/time span/);
  expect(revisionPrompt(pie, 2, 'The share is set to fall.')).not.toMatch(/predictions/);
});
test('the independent graph is internally consistent across series, totals and units', () => {
  const [sales, supply] = skills.line.checks;
  for (const item of [sales, supply]) {
    for (const row of item.table!.rows) expect(row.slice(1).reduce((a, v) => a + parseFloat(v), 0)).toBe(100);
  }
  expect(sales.followUp!.options[sales.followUp!.correct]).toContain('36 percentage points');
  expect(supply.followUp!.options[supply.followUp!.correct]).toContain('26 percentage points');
});
