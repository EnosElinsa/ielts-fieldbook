import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { hasVocabularySenseEdits, learningTask, reviewedExampleForm } from '../../src/domain/vocabulary/content';
import { isVocabularyPracticeReference, isVocabularyReadingNote, isVocabularyUsageReference, markVocabularyContentScope, previousDictionaryExample, supplementVocabularySense } from '../../src/domain/vocabulary/readiness';
import { vocabularySensePresentation } from '../../src/domain/vocabulary/dictionaryPresentation';
import type { ReadinessSupplement } from '../../src/domain/vocabulary/runtimeData';
import { getDictionaryEntryData, getVocabularyCatalogEntryById, toVocabularyEntry } from '../helpers/vocabDataCache';

const revisions = JSON.parse(readFileSync('src/domain/vocabulary/dictionaryDisplayRevisions.json', 'utf8')) as ReadinessSupplement[];

test('incomplete imports keep the reading indicated by the original evidence', () => {
  const byId = (id: string) => revisions.find(row => row.senseId === 'kaikki:' + id);
  const slang = byId('ae39d35db068219eaf');
  expect(slang?.originalSense?.register).toContain('transitive');
  expect(slang?.definition).toContain('sexual activity with a first-year student');
  expect(slang?.exampleKind).toBe('reading-note');
  expect(byId('d1a2c857e0039fdb14')?.definition).toContain('four inches');
  expect(byId('8c9332c35c0056884d')?.example).toContain('8–0 run');
  expect(byId('c476d6c9b19bd49f10')?.definition).toContain('route');
  expect(byId('066d45f1bae54d66da')?.definition).toContain('work');
  expect(byId('318fbc7b7fc0b49996')?.definition).toContain('become');
  for (const row of revisions) {
    if (row.meaningGroup) {
      expect(row.definition).toBe(row.originalSense!.definition);
      expect(row.example).toBe(row.senseId === 'kaikki:ae1fe4e4fc125cca67' ? 'Meronym: pipestave' : '');
      expect(revisions.some(child => child.entryId === row.entryId && child.dictionaryParentSenseId === row.senseId)).toBe(true);
      continue;
    }
    expect(row.definition, row.senseId).not.toMatch(/(?:[:;,]|\b(?:such as|of))\s*$/i);
  }
});

test('dictionary wording changes stay with one source and leave explicit learner edits intact', () => {
  expect(revisions.filter(row => row.variantId?.startsWith('vq:'))).toHaveLength(1196);
  expect(revisions.filter(row => row.meaningGroup)).toHaveLength(53);
  expect(revisions.filter(row => row.dictionaryParentSenseId)).toHaveLength(176);
  expect(revisions).toHaveLength(14369);
  // The bird-song source row contains only the heading shared by two narrower meanings.
  expect(revisions.some(row => row.senseId === 'kaikki:7a625c8c8964c994bd')).toBe(false);
  for (const row of revisions) {
    const source = row.originalSense!;
    const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
    if (row.contentVariant) {
      expect(current, row.senseId).toMatchObject(row.contentVariant.afterContent);
    } else {
      expect(row.dictionaryParentSenseId || row.meaningGroup).toBeTruthy();
      expect(current, row.senseId).toMatchObject({ id: row.senseId, definition: row.definition, example: row.example });
    }
    const presentation = vocabularySensePresentation(current);
    expect(presentation.example, row.senseId).toBe(row.meaningGroup ? '' : current.example);
    if (row.meaningGroup) {
      expect(isVocabularyPracticeReference(row.entryId, current), row.senseId).toBe(true);
      if (row.senseId === 'kaikki:ae1fe4e4fc125cca67') {
        expect(presentation.relations).toContainEqual({ label: 'Meronym', values: ['pipestave'] });
      }
    }
    const note = row.exampleKind === 'reading-note';
    expect(isVocabularyReadingNote(row.entryId, current), row.senseId).toBe(note);
    if (note) {
      const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
      expect(learningTask({ ...entry, senses: [current] }, current, 'cloze'), row.senseId).toBeUndefined();
    }
    for (const scope of [{ kind: 'default' }, { kind: 'group', bookId: 'other', unitId: 'other' }] as const) {
      // Restored source meanings can already have editorial credit before a new example.
      if (!row.contentVariant) {
        expect(supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits, scope)).toEqual(current);
        continue;
      }
      const prior = row.senseId.startsWith('wiktionary:restored:') ? row.previousSenses![0] : source;
      expect(supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits, scope)).toEqual(prior);
    }
    for (const edit of [{ source: 'Personal note' }, { definition: 'My own meaning.' }, { example: 'My own sentence.' },
      ...(source.example ? [{ example: '' }] : [])]) {
      const edited = { ...source, ...edit };
      expect(supplementVocabularySense(row.entryId, edited, [source], hasVocabularySenseEdits, { kind: 'dictionary-source' }, source)).toEqual(edited);
    }
  }
});

test.each([
  ['kaikki:62217996750878f54f', /delegates from five countries/, /ceasefire/],
  ['kaikki:814204adfc9d8b50e9', /researchers/i, /child development/],
  ['kaikki:9a0f59970d730aed3e', /photograph the stars/, /expose the film for several minutes/],
  ['kaikki:f4ab4bf4a026df14a1', /revenue from its gift shop/, /fund school visits/],
  ['kaikki:f197b561c9659a777b', /layers of ash and clay/, /vertical section/],
  ['kaikki:826ae9decd53231106', /contact details/, /certificates/],
  ['kaikki:e23c54cc18bc619dbf', /trim-cut/, /hedges/],
  ['kaikki:14edf0efdfdf71ffc3', /narrow red laser/, /far wall/],
] as const)('keeps the example specific to dictionary sense %s', (senseId, context, use) => {
  const row = revisions.find(item => item.senseId === senseId)!;
  const source = row.originalSense!;
  const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
  const { example } = vocabularySensePresentation(current);
  expect(example).toMatch(context);
  expect(example).toMatch(use);
});

test('the restored trigonometric meaning keeps its attribution and only gains a dictionary example', () => {
  const row = revisions.find(item => item.senseId === 'wiktionary:restored:5b201df8bc7e65f30d')!;
  const source = row.originalSense!;
  const before = row.previousSenses![0];
  expect(source.sourceUrl).toBe('https://en.wiktionary.org/w/index.php?title=natural&oldid=93709359');
  expect(source.example).toBe('');
  expect(before).toEqual({
    ...source, editorial: { source: 'Fieldbook core content review', license: 'CC-BY-4.0', attribution: 'Fieldbook editorial contributors' },
  });
  const current = supplementVocabularySense(row.entryId, before, [source], hasVocabularySenseEdits);
  expect(current).toEqual({ ...before, example: row.example });
  expect(current.example).toContain('natural sine');
  const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
  const task = learningTask({ ...entry, senses: [current] }, current, 'cloze');
  expect(task?.acceptedAnswers).toEqual(['natural']);
  expect(task?.prompt.replace('_____', 'natural')).toBe(row.example);
  const edited = { ...before, example: 'My own example of a natural sine.' };
  expect(supplementVocabularySense(entry.id, edited, [source], hasVocabularySenseEdits, { kind: 'dictionary-source' }, before)).toEqual(edited);
});

test('dictionary sentences preserve the relations and usage previously shown in place of examples', () => {
  const metadata = revisions.slice(7753).filter(row => row.previousSenses?.[0].example && !row.exampleKind && !row.meaningGroup);
  expect(metadata).toHaveLength(213);
  let relations = 0;
  for (const row of metadata) {
    const source = row.originalSense!;
    const before = vocabularySensePresentation(row.previousSenses![0]);
    expect(before.example, row.senseId).toBe('');
    const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
    const previous = previousDictionaryExample(row.entryId, current);
    const after = vocabularySensePresentation(current, previous);
    expect(after.relations, row.senseId).toEqual(before.relations);
    expect(after.usage, row.senseId).toBe(before.usage);
    expect(after.example).toBe(row.example);
    if (before.relations.length) relations++;
    expect(previousDictionaryExample(row.entryId, { ...current, source: 'Personal note' })).toBeUndefined();
    expect(previousDictionaryExample(row.entryId, { ...current, usage: 'My own note.' })).toBeUndefined();
    expect(previousDictionaryExample(row.entryId, markVocabularyContentScope({ ...current }, { kind: 'default' }))).toBeUndefined();
    expect(previousDictionaryExample('other', current)).toBeUndefined();
    const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
    const task = learningTask({ ...entry, senses: [current] }, current, 'cloze');
    expect(task?.acceptedAnswers, entry.term).toEqual([entry.term]);
    expect(task?.prompt.replace('_____', entry.term).toLowerCase()).toBe(current.example.toLowerCase());
  }
  expect(relations).toBe(198);
});

test('a dictionary of phrases is a reading reference for both old and updated source text', () => {
  const rows = revisions.filter(row => row.usageReference);
  expect(rows.map(row => row.usageReference!.sourceGloss)).toEqual([
    '# {{used in phrasal verbs|drink down|drink in|drink off|drink out|drink to|drink up|lang=en}}',
    '# {{used in phrasal verbs|take in|take off|take on|take out|take to|take something to|take up|lang=en}}',
  ]);
  for (const row of rows) {
    const source = row.originalSense!;
    const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
    const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
    expect(current.collocations?.join(', ') + '.').toBe(source.definition.replace('Used in phrasal verbs: ', ''));
    expect(isVocabularyReadingNote(row.entryId, current)).toBe(true);
    expect(isVocabularyUsageReference(row.entryId, { ...current, source: 'Personal note' })).toBe(false);
    for (const sense of [source, current]) {
      expect(isVocabularyUsageReference(row.entryId, sense)).toBe(true);
      expect(isVocabularyPracticeReference(row.entryId, sense)).toBe(true);
      for (const mode of ['cloze', 'synonym', 'definition', 'distinction']) {
        expect(learningTask({ ...entry, senses: [sense] }, sense, mode)).toBeUndefined();
      }
    }
  }
});

test('spelling errors remain readable without assigning the error as an answer to new cards', () => {
  const rows = revisions.filter(row => row.referenceOnly);
  expect(rows).toHaveLength(21);
  for (const row of rows) {
    const source = row.originalSense!;
    const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
    const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
    expect(current.example).toBe(row.example);
    for (const sense of [source, current]) {
      expect(isVocabularyPracticeReference(entry.id, sense), row.senseId).toBe(true);
      for (const mode of ['cloze', 'synonym', 'definition', 'distinction']) {
        expect(learningTask({ ...entry, senses: [sense] }, sense, mode)).toBeUndefined();
      }
      for (const change of [{ source: 'Personal note' }, { definition: 'An independent meaning.' },
        { example: 'A different example I wrote myself.' }, { id: 'unrelated' }]) {
        expect(isVocabularyPracticeReference(entry.id, { ...sense, ...change })).toBe(false);
      }
      const group = markVocabularyContentScope({ ...sense }, { kind: 'group', bookId: 'book', unitId: 'group' });
      expect(isVocabularyPracticeReference(entry.id, group)).toBe(false);
    }
  }
});

test.each([
  ['kaikki:00331bfc6a503ca774', '“thou cleanest” means “you clean”'],
  ['kaikki:a89eb92fb04f24b8bb', '“thou earnest” means “you earn”'],
])('the archaic verb %s has a form note separate from the modern adjective', (id, text) => {
  const row = revisions.find(item => item.senseId === id)!;
  const source = row.originalSense!;
  const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
  expect(current.pos).toBe('verb');
  expect(current.register).toContain('archaic');
  expect(current.example).toContain(text);
  expect(isVocabularyReadingNote(row.entryId, current)).toBe(true);
  expect(isVocabularyReadingNote(row.entryId, { ...current, pos: 'adj' })).toBe(false);
  expect(isVocabularyReadingNote(row.entryId, { ...current, example: 'My own example.' })).toBe(false);
});

const examples = revisions.filter(row => row.variantId?.startsWith('dictionary-sentence:'));
const batches = [
  ['01', 360], ['02', 165], ['03', 128], ['04', 139], ['05', 150], ['06', 135],
  ['07', 140], ['08', 150], ['09', 150], ['10', 150], ['11', 116], ['12', 115],
  ['13', 140], ['14', 150], ['15', 150], ['16', 149], ['17', 147],
  ['18', 150], ['19', 150], ['20', 150], ['21', 150], ['22', 114],
  ['23', 150], ['24', 114], ['25', 150], ['26', 150],
  ['27', 96], ['28', 126], ['29', 140], ['30', 130],
  ['31', 102], ['32', 128], ['33', 133], ['34', 146], ['35', 163], ['36', 167],
  ['37', 154], ['38', 151], ['39', 169], ['40', 165], ['41', 172], ['42', 164],
  ['43', 168], ['44', 172], ['45', 176], ['46', 202], ['47', 195], ['48', 197],
  ['49', 184], ['50', 201], ['51', 190], ['52', 196],
  ['53', 204], ['54', 199], ['55', 195], ['56', 207],
  ['57', 205], ['58', 200], ['59', 207], ['60', 219],
  ['61', 209], ['62', 218], ['63', 201], ['64', 212],
  ['65', 114], ['66', 154], ['67', 99], ['68', 126],
  ['69', 128], ['70', 110], ['71', 124], ['72', 108],
  ['73', 120], ['74', 127], ['75', 103], ['76', 107],
  ['77', 104], ['78', 112], ['79', 85], ['80', 115],
  ['81', 96], ['82', 102], ['83', 82], ['84', 107],
  ['85', 85], ['86', 64],
] as const;

test('dictionary examples belong to a known batch and stay unique across all batches', () => {
  expect(examples).toHaveLength(batches.reduce((sum, [, count]) => sum + count, 0));
  expect(new Set(examples.map(row => row.example)).size).toBe(examples.length);
});

test.each(batches)('batch %s fills blanks and supports a gap without changing any other field', (id, count) => {
  const batch = examples.filter(row => row.variantId?.startsWith('dictionary-sentence:' + id + ':'));
  expect(batch).toHaveLength(count);
  for (const row of batch) {
    const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
    const source = getDictionaryEntryData(entry.term.toLowerCase()).senses.find(sense => sense.id === row.senseId)!;
    expect(source, entry.term).toEqual(row.originalSense);
    expect(source.example, entry.term).toBe('');
    const current = supplementVocabularySense(entry.id, source, [source], hasVocabularySenseEdits);
    expect(current, entry.term).toEqual({
      ...source, example: row.example,
      editorial: { source: 'Fieldbook core content review', license: 'CC-BY-4.0', attribution: 'Fieldbook editorial contributors' },
    });
    const task = learningTask({ ...entry, senses: [current] }, current, 'cloze');
    expect(task?.acceptedAnswers, entry.term).toEqual([entry.term]);
    expect(task?.prompt.replace('_____', entry.term).toLowerCase(), entry.term).toBe(row.example.toLowerCase());
    const cleared = { ...current, source: 'Personal note', example: '' };
    expect(supplementVocabularySense(entry.id, cleared, [source], hasVocabularySenseEdits, { kind: 'dictionary-source' }, source)).toEqual(cleared);
  }
});

test.each([
  ['case study', '706ad7a7834ccbcb44', /chosen for detailed research/, /chose a coastal village/],
  ['physical therapy', '1ebf182efbe163e061', /field of health care/, /studied physical therapy/],
  ['hibernation', '8367eca1d9eb4f9ac6', /memory to storage/, /memory to disk/],
  ['ambition', 'e2ee5c3d5ae77a9e89', /someone else/, /her daughter/],
  ['dominant', 'b643dfed1a3a52e1ce', /fifth note/, /G is the dominant/],
  ['mantle', 'f04bc72e93f643e8c0', /to spread its wings/, /hawk mantle/],
  ['slide', '4a93288626117cb3ca', /tubing/, /extended the slide/],
  ['shear', '16c843ef5bb5d6f844', /machine used for cutting sheet metal/, /hydraulic shear cuts steel sheets/],
  ['central', '0a9df6c9647db18d2c', /centre of an algebraic structure/, /commutes with every element/],
  ['flat', '58e3d53637db53a9f5', /tensoring preserves exact sequences/, /free module is flat/],
  ['cancel', 'bea426ffe9015fd031', /replacement leaf/, /title leaf was a cancel/],
  ['comedy', 'f0682b02c1f89e783e', /humour or satire/, /silent comedy/],
  ['domain', '45b91e4d4bd04b287d', /magnetised region/, /a tiny magnetised domain/],
  ['embryo', 'f89564e6bc00b2eb44', /eight weeks after fertilisation/, /six weeks of pregnancy/],
  ['layer', '9cb30d27642a06d806', /Open Systems Interconnection/, /transport layer/],
  ['loom', '95216b06d59550b8da', /distorted appearance/, /loom of a distant headland/],
  ['monsoon', '4df8dca991e614280b', /winds change direction/, /seasonal wind reversals/],
  ['overlap', '26aaf5e438b9b6610e', /overlaps or is overlapped/, /overlap between the two metal sheets/],
  ['passage', '857873bab1a200a86a', /tight brushwork/, /short brushstrokes/],
  ['spectrum', '78789b0c55d84b0b1b', /Zariski topology/, /prime ideals/],
  ['stake', '71002c00d2b88bf92a', /upright post/, /side of the trailer/],
] as const)('pairs the corrected %s meaning with just one source-bound example', (term, id, definition, example) => {
  const matches = revisions.filter(row => row.senseId === 'kaikki:' + id);
  expect(matches).toHaveLength(1);
  const row = matches[0];
  const source = getDictionaryEntryData(term).senses.find(item => item.id === row.senseId)!;
  expect(source).toEqual(row.originalSense);
  expect(source.example).toBe('');
  const sense = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
  expect(sense.definition).toMatch(definition);
  expect(sense.example).toMatch(example);
  if (term === 'slide' || term === 'dominant') expect(sense.synonyms).toEqual([]);
  if (term === 'mantle') expect(sense.wordFamily).toEqual([]);
  if (term === 'loom' || term === 'overlap') expect(sense.register).toBe('');
  const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
  const task = learningTask({ ...entry, senses: [sense] }, sense, 'cloze');
  expect(task?.acceptedAnswers).toEqual([term]);
  expect(task?.prompt.replace('_____', term).toLowerCase()).toBe(sense.example.toLowerCase());
});

test('the algebraic sense of natural retains the source credit and has a single usable gap', () => {
  const row = revisions.find(item => item.senseId === 'wiktionary:restored:5294edd65fa478fd90')!;
  const source = row.originalSense!;
  const prior = row.previousSenses![0];
  expect(source.sourceUrl).toBe('https://en.wiktionary.org/w/index.php?title=natural&oldid=93709359');
  expect(prior.definition).toContain('injective hulls');
  expect(prior.example).toBe('');
  const sense = supplementVocabularySense(row.entryId, prior, [source], hasVocabularySenseEdits);
  expect(sense).toEqual({ ...prior, example: row.example });
  expect(sense.example).toContain('natural class of modules');
  const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
  const task = learningTask({ ...entry, senses: [sense] }, sense, 'cloze');
  expect(task?.acceptedAnswers).toEqual(['natural']);
  expect(task?.prompt.replace('_____', 'natural')).toBe(sense.example);
});

test.each([
  ['parcel', 'kaikki:57b3c4951a7adbeffb', 'parcels', 'a bill of _____ showing the price'],
  ['power', 'kaikki:c4297b6f1c0d090aac', 'Powers', 'the _____ as a choir of angels'],
])('the dictionary gap for %s uses only the reviewed plural in the original sentence', (term, id, form, excerpt) => {
  const row = revisions.find(item => item.senseId === id)!;
  const source = row.originalSense!;
  const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
  const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
  expect(entry.term).toBe(term);
  expect(reviewedExampleForm(row.entryId, entry.term, current)).toBe(form);
  const gap = learningTask({ ...entry, senses: [current] }, current, 'cloze')!;
  expect(gap.prompt).toContain(excerpt);
  expect(gap.acceptedAnswers).toEqual([form]);
  expect(reviewedExampleForm(row.entryId, term, source)).toBeUndefined();
  expect(reviewedExampleForm('other', term, current)).toBeUndefined();
  expect(reviewedExampleForm(row.entryId, 'other', current)).toBeUndefined();
  for (const edit of [{ id: 'other' }, { definition: 'A different meaning.' }, { pos: 'verb' },
    { example: 'I wrote a separate example.' }, { source: 'Personal note' }]) {
    expect(reviewedExampleForm(row.entryId, term, { ...current, ...edit })).toBeUndefined();
  }
});

test.each([
  ['kaikki:20911c4f78e377eed8', 'air', 'the word for what we breathe', 'nonstandard'],
  ['kaikki:0f7a94c88daa605cde', 'mark', 'from 10 metres to 15 metres', 'Australian rules football'],
  ['kaikki:0fe69288c6002807e4', 'wind', '1913', 'regional English'],
])('the specialised use of %s carries a precise cue and register', (id, answer, clue, label) => {
  const row = revisions.find(item => item.senseId === id)!;
  const source = row.originalSense!;
  const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
  const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
  const task = learningTask({ ...entry, senses: [current] }, current, 'cloze')!;
  expect(current.register).toContain(label);
  expect(current.wordFamily).toEqual([]);
  expect(task.acceptedAnswers).toEqual([answer]);
  expect(answer === 'air' ? task.prompt : current.usage).toContain(clue);
});
