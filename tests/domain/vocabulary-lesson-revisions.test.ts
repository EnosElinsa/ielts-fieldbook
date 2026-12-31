import { afterEach, beforeEach, expect, test } from 'vitest';
import { isDeepStrictEqual } from 'node:util';
import { VOCABULARY_CATALOG } from '../../src/domain/vocabulary/catalog';
import { resolveVocabularyLearningContext as resolve } from '../../src/domain/vocabulary/context';
import { learningTask, vocabularyInflectedPattern } from '../../src/domain/vocabulary/content';
import { currentGroupLearningRef, previewLearningMeaningUpdate } from '../../src/domain/vocabulary/learningMeaningUpdate';
import { getVocabularyReviewQueue } from '../../src/domain/vocabulary';
import { buildVocabularySessionCommit, createVocabularySession, evaluateVocabularySessionAnswer } from '../../src/domain/vocabulary/session';
import { isVocabularyReadingNote } from '../../src/domain/vocabulary/readiness';
import { resolveVocabularyRetry } from '../../src/domain/vocabulary/retry';
import { emptyState } from '../../src/domain/state';
import { vocabularyTeaching } from '../../src/domain/vocabulary/runtimeData';
import { getVocabularyCatalogData, getVocabularyCatalogEntryById, toVocabularyEntry } from '../helpers/vocabDataCache';

const original = { ...VOCABULARY_CATALOG };
const lessons = vocabularyTeaching.lessons!;
// The catalog is deeply frozen. Each case creates its own account and edited entries.
beforeEach(() => Object.assign(VOCABULARY_CATALOG, getVocabularyCatalogData()));
afterEach(() => {
  Object.assign(VOCABULARY_CATALOG, original);
  if (!('sourceVerifiedAt' in original)) delete (VOCABULARY_CATALOG as Record<string, unknown>).sourceVerifiedAt;
});

test('every revised public lesson resolves in its own scope, retains frozen IDs and honours saved edits', () => {
  const failures: string[] = [];
  const seen = new Set<string>();
  const examples = new Map<string, typeof lessons>();
  for (const row of lessons) {
    const key = JSON.stringify([row.entryId, row.sense.id]);
    examples.set(key, [...(examples.get(key) || []), row]);
  }
  expect(lessons.length).toBeGreaterThan(5000);
  for (const row of lessons) {
    const { bookId, unitId, entryId, sense, term } = row;
    const scope = { bookId, unitId };
    const key = JSON.stringify([bookId, unitId, entryId, sense.id]);
    const fail = (reason: string) => failures.push([term, unitId || 'default', reason].join(' / '));
    if (seen.has(key)) fail('duplicate');
    seen.add(key);
    const raw = toVocabularyEntry(getVocabularyCatalogEntryById(entryId)!);
    const initial = resolve(raw, scope);
    const first = initial.curriculum?.basis === 'multiple' && initial.sense?.id !== sense.id
      ? resolve(raw, { ...scope, senseId: sense.id }) : initial;
    if (!isDeepStrictEqual(first.sense, sense) || !first.contentReviewed || unitId && !first.curriculumCurrent) fail('public');
    if (first.entry.meaning !== sense.definition || first.entry.example !== sense.example ||
      first.entry.senses[0]?.id !== sense.id || first.context?.senseId !== sense.id) fail('summary');
    const explicit = { ...scope, senseId: sense.id };
    const reopened = resolve(first.entry, explicit);
    if (!isDeepStrictEqual(reopened.sense, sense)) fail('reopened');
    if (unitId) {
      for (const other of examples.get(JSON.stringify([entryId, sense.id])) || []) {
        if (other === row) continue;
        const fromElsewhere = { ...raw, senses: [other.sense] };
        const inGroup = resolve(fromElsewhere, explicit);
        if (!inGroup.curriculumCurrent || !isDeepStrictEqual(inGroup.sense, sense)) fail('shared ID across lessons');
      }
    }
    const saved = { ...raw, senses: [{ ...sense, example: '' }] };
    const cleared = resolve(saved, explicit);
    if (resolve(saved, scope).sense?.example !== '') fail('automatic clear');
    if (cleared.sense?.example !== '' || cleared.entry.example !== '') fail('clear');
    const personal = resolve({ ...raw, senses: [{ ...sense, source: 'Personal note', definition: 'My own definition.' }] }, scope);
    if (personal.sense?.definition !== 'My own definition.') fail('personal');
    const changed = resolve({ ...raw, senses: [{ ...sense, usage: 'My own note.' }] }, explicit);
    if (changed.sense?.usage !== 'My own note.') fail('note');
    // A pinned ID without a snapshot opens its latest published wording in this group.
    const retired = new Map(row.previousSenses.map(old => [old.id, old]));
    for (const old of retired.values()) {
      if (old.id === sense.id || !bookId || !unitId) continue;
      const earlier = resolve(first.entry, { ...scope, senseId: old.id });
      if (!isDeepStrictEqual(earlier.sense, old) || earlier.curriculumCurrent) fail('frozen');
      const ref = { entryId, senseId: old.id };
      if (currentGroupLearningRef({}, { bookId, unitId }, ref).senseId !== sense.id) fail('preview');
      const edited = { ...raw, senses: [{ ...old, example: 'An example from my class.' }] };
      if (currentGroupLearningRef({ vocabulary: [edited] }, { bookId, unitId }, ref).senseId !== old.id) fail('edited preview');
    }
    if (row.readingNote && !isVocabularyReadingNote(entryId, structuredClone(first.sense!))) fail('cloned note');
    const cloze = learningTask(first.entry, first.sense!, 'cloze');
    if (row.form && (cloze?.acceptedAnswers[0] !== row.form || cloze.prompt !== sense.example.replace(row.form, '_____'))) fail('form');
    if (row.substitution) {
      const task = learningTask(first.entry, first.sense!, 'synonym');
      if (!task?.prompt.includes(sense.example) || !isDeepStrictEqual(task.acceptedAnswers, row.substitution.answers)) fail('substitution');
      if (learningTask(first.entry, { ...sense, example: 'My sentence.' }, 'synonym')) fail('edited substitution');
    }
    if (cloze && (row.readingNote || !cloze.prompt.includes('_____') ||
      cloze.acceptedAnswers.some(answer => vocabularyInflectedPattern(answer, sense.pos).test(cloze.prompt)))) fail('cloze');
  }
  expect(failures.slice(0, 30), `${failures.length} lesson checks failed`).toEqual([]);
}, 120_000);

test('payment receipts keep their distinction task while medical recipes stay separate', () => {
  const receipt = toVocabularyEntry(getVocabularyCatalogEntryById('vocab:receipt')!);
  for (const scope of [{}, { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-16-group-01' }]) {
    const { entry, sense } = resolve(receipt, scope);
    expect(sense?.id).toBe('general');
    expect(learningTask(entry, sense!, 'distinction')).toEqual({
      prompt: 'Keep the _____ as proof that you paid.',
      acceptedAnswers: ['receipt'],
      options: ['receipt', 'recipe'],
      explanation: 'Receipt is proof of payment. Recipe gives cooking instructions.',
    });
    const personal = { ...sense!, definition: 'My own definition.', source: 'Personal note' };
    delete personal.distinctionTask;
    const edited = resolve({ ...receipt, senses: [personal] }, scope);
    expect(edited.sense?.definition).toBe(personal.definition);
    expect(learningTask(edited.entry, edited.sense!, 'distinction')).toBeUndefined();
  }
  const recipe = toVocabularyEntry(getVocabularyCatalogEntryById('ve-7e9f49ed')!);
  const medical = resolve(recipe, {
    bookId: 'ielts-listening-vocabulary', unitId: 'ielts-listening-vocabulary-chapter-01-group-07',
  });
  expect(medical.sense?.definition).toContain('medicine');
  expect(learningTask(medical.entry, medical.sense!, 'distinction')).toBeUndefined();
  const food = resolve(recipe, { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-12-group-01' });
  expect(learningTask(food.entry, food.sense!, 'distinction')).toMatchObject({
    prompt: 'The chef followed a _____ for vegetable soup.', acceptedAnswers: ['recipe'],
  });
});

test.each([
  ['ve-90e9d9c7', '01-group-02', 'two maps', 'researchers'],
  ['ve-2fc2ebdf', '03-group-03', 'article', 'ship crossed'],
  ['ve-148e6ea0', '03-group-03', 'warehouse', 'librarian'],
  ['ve-9d9d5fc7', '03-group-03', 'report details', 'full details'],
  ['ve-9fcebee8', '01-group-03', 'chemical elements', 'successful partnership'],
  ['ve-328a5ea', '03-group-05', 'preparing meals', 'old clock'],
  ['ve-51042b7d', '01-group-04', 'Most birds', 'train to the airport'],
  ['ve-a57268c', '01-group-05', 'cut the metal', 'outline of a star'],
  ['ve-57869798', '01-group-05', 'sound waves', 'local news'],
  ['ve-a67c48a', '01-group-05', 'her portrait', 'scale model'],
  ['ve-f39215ff', '03-group-08', 'go on sale tomorrow', 'down from the usual price'],
  ['ve-7c75de36', '01-group-06', 'emergency exits', 'reduce food waste'],
  ['ve-e291a897', '03-group-12', 'the steep slopes', 'terraced garden'],
  ['ve-aca1d37a', '03-group-11', 'top-shelf service', 'box on the top shelf'],
  ['ve-2068578e', '03-group-11', 'grinds small food scraps', 'household waste disposal'],
])('listening and default examples resolve to distinct senses for %s', (id, group, ordinary, listening) => {
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById(id)!);
  const main = resolve(raw);
  const scoped = resolve(main.entry, {
    bookId: 'ielts-listening-vocabulary', unitId: 'ielts-listening-vocabulary-chapter-' + group,
  });
  expect(main.sense?.example).toContain(ordinary);
  expect(scoped.sense?.example).toContain(listening);
  expect(scoped.sense?.id).not.toBe(main.sense?.id);
  expect(scoped.curriculumCurrent).toBe(true);
});

test.each([
  ['ve-9cd6849', 'drove'], ['ve-194cbdc2', 'dropped out'], ['ve-879708a7', 'employee'],
  ['ve-5a36a136', 'first-come, first-served'], ['ve-50d3fd77', 'fix me up'],
  ['ve-a789adea', 'got hold of'], ['ve-496f4599', 'give me the money in fives'],
  ['ve-18d5db27', 'has difficulty understanding'],
  ['ve-5857760b', 'lost his temper'], ['ve-51ac088', 'make and model'],
  ['ve-7574285c', 'number of exposures'], ['ve-a1f39962', 'on my own'],
  ['ve-999085b2', 'pick your brain'], ['ve-232f08e', 'pick you up'],
  ['ve-ae544f1c', 'took advantage of'], ['ve-43b89963', 'twinkling'],
  ['ve-4c0be531', 'take your blood pressure'], ['ve-e554e241', 'take my blood pressure'],
])('the current sentence for %s determines the exact answer form', (id, form) => {
  const { entry, sense } = resolve(toVocabularyEntry(getVocabularyCatalogEntryById(id)!));
  const task = learningTask(entry, sense!, 'cloze');
  expect(task?.acceptedAnswers).toEqual([form]);
  expect(task?.prompt.replace('_____', form)).toEqual(sense?.example);
});

test('practice scores the grammatical form and substitutions of the actual sentence', () => {
  const lesson = lessons.find(row => row.term === 'increase' && !row.unitId)!;
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById(lesson.entryId)!);
  const { entry } = resolve(raw);
  const cards = getVocabularyReviewQueue({ vocabulary: [entry] }, {
    entryId: entry.id, senseId: lesson.sense.id, dueOnly: false, modes: ['cloze', 'synonym'],
  });
  expect(cards).toHaveLength(2);
  for (const card of cards) {
    const gap = card.mode === 'cloze';
    expect(card.task?.prompt).toContain('Demand for electricity');
    expect(evaluateVocabularySessionAnswer(card, gap ? 'increased' : 'rose').result).toBe('success');
    expect(evaluateVocabularySessionAnswer(card, gap ? 'increase' : 'rise').result).toBe('failure');
  }
});

const replaced = lessons.filter(row => row.unitId && row.previousSenses.length > 1 && row.previousSenses.at(-1)!.id !== row.sense.id);

test('retired group coverage includes every previously replaced selection', () => {
  expect(replaced.length).toBeGreaterThanOrEqual(185);
});

test.each(replaced)('retired $term in $unitId keeps its last released text and update preview on a fresh account', row => {
  const old = row.previousSenses.at(-1)!;
  const scope = { bookId: row.bookId!, unitId: row.unitId! };
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
  expect(resolve(raw, { ...scope, senseId: old.id }).sense, row.term).toEqual(old);
  const cards = [{ entryId: row.entryId, senseId: old.id }];
  const preview = previewLearningMeaningUpdate({}, { kind: 'learning-batch', ...scope, batchIndex: 0, batchSize: 10, cards }, 'definition');
  expect(preview?.changes[0]?.from, row.term).toEqual({ senseId: old.id, pos: old.pos, definition: old.definition });
  expect(cards[0].senseId).toBe(old.id);
});

test('both retired crazy meanings keep their own text, edits and optional upgrade path', () => {
  const scope = { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-21-group-07' };
  const row = lessons.find(item => item.term === 'crazy' && item.unitId === scope.unitId)!;
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
  const current = resolve(raw, scope);
  expect(current.sense?.id).toBe('editorial:crazy:unreasonable-action');
  expect(row.previousSenses.map(s => s.id)).toEqual(['kaikki:1ef053d9ac11491612', 'kaikki:30e388ccef99cbbe89']);
  for (const old of row.previousSenses) {
    const request = { ...scope, senseId: old.id };
    const ref = { entryId: raw.id, senseId: old.id };
    const frozen = resolve(current.entry, request);
    expect(frozen.sense).toEqual(old);
    expect(frozen.curriculumCurrent).toBe(false);
    expect(currentGroupLearningRef({}, scope, ref).senseId).toBe(row.sense.id);
    const edited = { ...raw, senses: [{ ...old, example: '', usage: 'A personal reminder.' }] };
    expect(resolve(edited, request).sense).toEqual(edited.senses[0]);
    expect(currentGroupLearningRef({ vocabulary: [edited] }, scope, ref)).toEqual(ref);
  }
});

test('a different public lesson with a shared sense ID is not a personal override', () => {
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById('ve-3dc0c915')!);
  const saved = resolve(raw).entry;
  expect(saved.example).toContain('test produced an abnormal result');
  const scope = { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-01-group-04' };
  const expected = resolve(raw, scope);
  const explicit = { ...scope, senseId: saved.senses[0].id };
  expect(expected.sense?.example).toContain('abnormal rise in sea temperature');
  expect(resolve(saved, explicit).sense).toEqual(expected.sense);
  expect(resolve(saved, explicit).curriculumCurrent).toBe(true);
  const personal = structuredClone(saved);
  personal.senses[0].example = 'The reading was abnormal.';
  expect(resolve(personal, explicit).sense?.example).toBe(personal.senses[0].example);
});

test('fresh submissions recognise restored teaching and reject unrelated text under the same ID', () => {
  const checked = new Set<string>();
  const descend = lessons.find(row => row.term === 'descend' && row.unitId === 'ielts-vocabulary-chapter-16-group-02')!;
  const series = descend.previousSenses.at(-1)!;
  expect(series.id).toBe('wiktionary:restored:48ccd117b63e9e223d');
  expect(series.example).toBe('The figures in the table descend from 95 to 60.');
  expect(descend.sense.id).toBe('editorial:curriculum:family-descent:ve-9e3cc11b:verb');
  const restored = lessons.filter(row => row.sense.id.startsWith('wiktionary:restored:'));
  for (const row of [...restored, { ...descend, sense: series }]) {
    const { bookId, unitId, entryId, sense, term } = row;
    const raw = toVocabularyEntry(getVocabularyCatalogEntryById(entryId)!);
    if (raw.senses.some(item => item.id === sense.id)) continue;
    const entry = resolve(raw, { bookId, unitId, senseId: sense === series ? series.id : undefined }).entry;
    if (bookId && unitId) entry.sources = [...entry.sources, { type: 'wordbook', bookId, unitId, id: unitId }];
    const cards = getVocabularyReviewQueue({ vocabulary: [entry] },
      { entryId, bookId, unitId, senseId: sense.id, mode: 'dictation', dueOnly: false });
    expect(cards, term).toHaveLength(1);
    const session = createVocabularySession(cards, 'dictation', {});
    session.answers[cards[0].id] = { response: term, answeredAt: session.startedAt, durationMs: 1100 };
    if (sense === series) {
      expect(cards[0].entry.senses[0]).toEqual(series);
      for (const edit of [{ example: 'A different example.' }, { source: 'Personal note' }, { pos: 'noun' }]) {
        const altered = structuredClone(session);
        Object.assign(altered.cardSnapshots![0].entry.senses.find(item => item.id === series.id)!, edit);
        expect(() => buildVocabularySessionCommit(emptyState(), altered, cards)).toThrow(/stale/);
      }
    }
    const committed = buildVocabularySessionCommit(emptyState(), session, cards);
    expect(committed.sessionRecord.results[0].senseId).toBe(sense.id);
    expect(committed.state.vocabulary[0].senses).toContainEqual(sense);
    const failed = structuredClone(committed.sessionRecord);
    failed.results[0].result = 'failure';
    expect(resolveVocabularyRetry(emptyState(), failed).cards[0]?.senseId, term).toBe(sense.id);
    failed.cardSnapshots![0].entry.senses.find(item => item.id === sense.id)!.definition = 'Another meaning.';
    expect(resolveVocabularyRetry(emptyState(), failed).unavailable, term).toHaveLength(1);
    const other = structuredClone(session);
    other.cardSnapshots![0].entry.senses.find(item => item.id === sense.id)!.definition = 'Another meaning.';
    expect(() => buildVocabularySessionCommit(emptyState(), other, cards)).toThrow(/stale/);
    checked.add(term);
  }
  expect([...checked]).toEqual(expect.arrayContaining(['cater', 'cotton', 'descend', 'metal']));
});

test.each([
  ['grey', 'ielts-vocabulary-chapter-11-group-02', 'She chose a pale grey jacket for the interview.', 'dark grey coat'],
  ['carriage', 'ielts-vocabulary-chapter-14-group-01', 'We found seats in the front carriage.', 'A quiet carriage'],
  ['airline', 'ielts-vocabulary-chapter-14-group-01', 'The airline added a direct flight to Madrid.', 'between Dublin and Rome'],
  ['vehicle', 'ielts-vocabulary-chapter-14-group-01', 'Only emergency vehicles can use this road.', 'carry ten crates of apples'],
  ['steward', 'ielts-vocabulary-chapter-14-group-01', 'The steward arranged meals for the passengers.', 'chief steward checked the food supplies'],
  ['community', 'ielts-vocabulary-chapter-15-group-01', 'The local community shares a strong tradition of music and dance.', 'Spanish-speaking community'],
])('%s recognises the previous group text without overwriting a personal example', (term, unitId, oldExample, newExcerpt) => {
  const scope = { bookId: 'ielts-vocabulary', unitId };
  const row = lessons.find(item => item.term === term && item.unitId === unitId)!;
  const previous = structuredClone(row.previousSenses.at(-1)!);
  expect(previous.example).toBe(oldExample);
  expect(previous.id).toBe(row.sense.id);
  const saved = { ...toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!), senses: [previous] };
  const current = resolve(saved, { ...scope, senseId: previous.id });
  expect(current.sense?.example).toContain(newExcerpt);
  expect(saved.senses[0].example).toBe(oldExample);
  const edited = { ...previous, example: 'My own example for ' + term + '.' };
  expect(resolve({ ...saved, senses: [edited] }, { ...scope, senseId: previous.id }).sense?.example).toBe(edited.example);
});

test('a pinned transport cycle keeps the parked bicycle while the group teaches the verb', () => {
  const scope = { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-14-group-01' };
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById('ve-a95f035')!);
  const current = resolve(raw, scope);
  expect(current.sense).toMatchObject({ id: 'kaikki:66fb1db7200c634040', pos: 'verb', example: 'Most of my classmates cycle to university along the canal.' });
  const pinned = resolve(current.entry, { ...scope, senseId: 'kaikki:2b754fd8c7cae60643' });
  expect(pinned.curriculumCurrent).toBe(false);
  expect(pinned.sense).toMatchObject({ id: 'kaikki:2b754fd8c7cae60643', pos: 'noun', example: 'The cycle was parked beside the station.' });
});

test('the previous cream example upgrades in the default but a saved edit stays personal', () => {
  const row = lessons.find(item => item.term === 'cream' && !item.unitId)!;
  const previous = structuredClone(row.previousSenses.at(-1)!);
  const saved = { ...toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!), senses: [previous] };
  expect(previous.example).toBe('Add the cream to the soup and stir gently.');
  expect(resolve(saved).sense?.example).toBe('Whip the cream until it forms soft peaks.');
  const edited = { ...previous, example: 'I like a little cream with my tea.' };
  expect(resolve({ ...saved, senses: [edited] }).sense?.example).toBe(edited.example);
  expect(saved.senses[0]).toEqual(row.previousSenses.at(-1));
});

test('the two China and china lessons stay separate from tableware and the retired source selection', () => {
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById('ve-a8d9e88')!);
  const scope = { bookId: 'ielts-listening-essentials', unitId: 'ielts-listening-essentials-chapter-04-group-01' };
  const country = resolve(raw, { ...scope, senseId: 'editorial:curriculum:china:country' });
  const material = resolve(country.entry, { ...scope, senseId: 'kaikki:354cf374ae6ff6cd10' });
  expect(country.curriculum?.basis).toBe('multiple');
  expect(country.curriculum?.senses).toHaveLength(2);
  expect(country.sense?.example).toContain('capital of China');
  expect(material.sense?.example).toContain('made of fine china');
  expect(resolve(raw).sense?.example).toContain('packed the china');
  const retired = resolve(material.entry, { ...scope, senseId: 'kaikki:899613efdc2b75ddca' });
  expect(retired.curriculumCurrent).toBe(false);
  expect(retired.sense?.example).toContain('decorative china and glassware');
});

test('the listening chain keeps its own lesson without claiming a registered passage', () => {
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById('ve-a8dbfe8')!);
  const programme = resolve(raw, {
    bookId: 'ielts-listening-practice-20', unitId: 'ielts-listening-practice-20-chapter-02-group-04',
  });
  expect(programme.sense?.example).toContain('coffee chain');
  expect(programme.contentReviewed).toBe(true);
  expect(programme.curriculum?.basis).toBe('common');
  expect(programme.reviewed).toBe(false);
  const retail = resolve(programme.entry, { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-16-group-01' });
  expect(retail.sense?.example).toContain('supermarket chain');
  expect(retail.sense?.id).not.toBe(programme.sense?.id);
  expect(resolve(raw).sense?.example).toContain('gold chain');
});

test('the passage for admission still recognises the previous museum wording and respects edits', () => {
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById('ve-6f00f92c')!);
  const scope = { bookId: 'ielts-listening-practice-20', unitId: 'ielts-listening-practice-20-chapter-04-group-02' };
  const old = vocabularyTeaching.readiness.corrections.find(row =>
    row.senseId === 'editorial:source-curriculum:admission:noun' && row.contentVariant?.scopes.some(route =>
      route.kind === 'group' && route.unitId === scope.unitId))!;
  const earlier = { ...old.previousSenses![0], ...old.contentVariant!.afterContent };
  const latest = resolve({ ...raw, senses: [earlier] }, scope);
  expect(earlier.example).toContain('museum');
  expect(latest.reviewed).toBe(true);
  expect(latest.sense?.example).toContain('every home game');
  const edited = { ...earlier, example: 'My own admission example.' };
  expect(resolve({ ...raw, senses: [edited] }, { ...scope, senseId: earlier.id }).sense?.example).toBe(edited.example);
});

test('the two insure selections preserve both the certainty and financial meanings', () => {
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById('ve-5fb41413')!);
  const scope = { bookId: 'ielts-listening-essentials', unitId: 'ielts-listening-essentials-chapter-04-group-01' };
  const certainty = resolve(raw, { ...scope, senseId: 'kaikki:dd8f02aed548fb1c79' });
  const theft = resolve(certainty.entry, { ...scope, senseId: 'kaikki:f3398db12f594c7807' });
  expect(certainty.curriculum?.basis).toBe('multiple');
  expect(certainty.curriculum?.senses).toHaveLength(2);
  expect(certainty.sense?.usage).toContain('Ensure');
  expect(certainty.sense?.example).toContain('remains safe');
  expect(theft.sense?.example).toContain('against theft');
  expect(theft.sense?.register).toBe('transitive');
  expect(resolve(raw).sense?.example).toContain('damage from fire');
});
