import { expect, test } from 'vitest';
import { dictionaryExampleBatch } from '../../scripts/dictionary-example-batch';
import { buildQualityReport } from '../../scripts/vocabulary-quality';

const source = {
  id: 'water', definition: 'The land at the edge of a river.', pos: 'noun', example: '',
  sourceUrl: 'https://en.wiktionary.org/wiki/bank#English', collocations: ['river bank'],
};
const report = buildQualityReport({
  sources: [
    source,
    { ...source, id: 'business', definition: 'A financial institution.' },
    { ...source, id: 'existing', definition: 'A long heap.', example: 'A bank of snow blocked the road.' },
  ].map(sense => ({ entryId: 'bank', term: 'bank', originalSense: sense, displaySense: sense, reviewStatus: 'pending' })),
  lessons: [{ entryId: 'bank', term: 'bank', sense: { ...source, example: 'We sat on the bank.' }, scope: { kind: 'default' }, modes: [] }],
});
const candidate = (id: string, example: string) => {
  const item = report.work.find(row => row.senseId === id && !row.scopes.length)!;
  return { workItemId: item.workItemId, sourceHash: item.sourceHash, displayHash: item.displayHash,
    referenceUrl: source.sourceUrl, changes: { example } };
};

test('staging supplies one dictionary example without mutating the source, same-ID lesson or ledger', () => {
  const before = structuredClone(report);
  const row = candidate('water', 'The path follows the left bank of the river.');
  const [addition] = dictionaryExampleBatch(report, [row], '01');
  expect(addition).toMatchObject({
    originalSense: source, previousSenses: [source], contentVariant: {
      sourceView: true, sourceHash: row.sourceHash, beforeDisplayHash: row.displayHash,
      scopes: [{ kind: 'dictionary-source' }], beforeContent: { example: '' },
      afterContent: { example: row.changes.example, collocations: source.collocations },
    },
  });
  expect(report).toEqual(before);
});

test('staging rejects duplicates, stale candidates, existing examples and sibling changes', () => {
  const a = candidate('water', 'We climbed the bank.');
  const b = candidate('business', 'We climbed the bank.');
  for (const rows of [
    [a, a], [a, b], [{ ...a, sourceHash: 'stale' }], [{ ...a, displayHash: 'stale' }],
    [{ ...a, changes: { ...a.changes, definition: source.definition } }],
    [{ ...a, referenceUrl: 'https://en.wiktionary.org/wiki/other#English' }],
    [candidate('water', 'We sat on the bank.')], [candidate('water', 'A bank of snow blocked the road.')],
    [candidate('existing', 'A bank of clouds was gathering.')], [candidate('water', 'Synonym: shore.')],
    [candidate('water', 'the river bank')], [candidate('water', 'We paddled ashore.')],
    [candidate('water', 'A bank is a bank.')], [candidate('water', 'The bank lay between two grassy banks.')],
  ]) expect(() => dictionaryExampleBatch(report, rows, '02')).toThrow();
});
