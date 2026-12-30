import { afterEach, describe, expect, test, vi } from 'vitest';
import { aggregateMediaCredits, getVocabularyIllustration, getVocabularyMedia, legacyVocabularyRecordings, vocabularyMediaShard, getVocabularyVisualConcept } from './media';
import { resolveVocabularyLearningContext } from './context';
import supplements from './contextSenseOverlay.json';
import type { VocabularyEntry } from './types';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { VocabularyMedia } from './media';
import { ensureVocabularyTeachingRegistered, getVocabularyCatalogData } from '../../../tests/helpers/vocabDataCache';
ensureVocabularyTeachingRegistered();
const core = { id: 've-7c70dbbe', term: 'core', senses: [supplements.bindings.find(item => item.entryId === 've-7c70dbbe' && item.unitId === 'ielts-vocabulary-chapter-01-group-01')!.originalSense] } as unknown as VocabularyEntry;
afterEach(() => vi.unstubAllGlobals());
describe('sense-bound vocabulary media', () => {
 test('a stalled audio metadata response times out for all waiters and the next play retries', async () => {
  vi.useFakeTimers();
  try {
   const entry = { id: 'timeout-pronunciation', term: 'say' } as VocabularyEntry;
   const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: () => new Promise(() => {}) })
    .mockResolvedValue({ ok: true, json: async () => ({ [entry.id]: { version: 'recovered', recordings: [] } }) });
   vi.stubGlobal('fetch', fetcher);
   const pending = [getVocabularyMedia(entry, {retry:true}), getVocabularyMedia(entry)];
   await vi.advanceTimersByTimeAsync(10_001);
   expect(fetcher).toHaveBeenCalledTimes(1);
   expect(fetcher.mock.calls[0][1]?.signal.aborted).toBe(true);
   expect((await Promise.all(pending)).every(result => result.loadError)).toBe(true);
   expect((await getVocabularyMedia(entry)).version).toBe('recovered');
   expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
 });
 test('drawn food concepts need the selected concrete noun definition', () => {
  const resolved = resolveVocabularyLearningContext(core);
  const as = (term: string, definition: string, pos = 'noun') => ({ ...resolved, entry: { ...resolved.entry, term }, sense: { ...resolved.sense!, definition, pos } });
  expect(getVocabularyVisualConcept(as('pea', 'A small green seed that grows in a pod.'))).toBe('pea');
  expect(getVocabularyVisualConcept(as('carrot', 'An edible orange root vegetable.'))).toBe('carrot');
  expect(getVocabularyVisualConcept(as('apple', 'A round edible fruit.'))).toBe('apple');
  expect(getVocabularyVisualConcept(as('apple', 'A software company that makes computers.'))).toBeUndefined();
  expect(getVocabularyVisualConcept(as('orange', 'A colour like that of the citrus fruit.'))).toBeUndefined();
  expect(getVocabularyVisualConcept(as('fruit', 'To produce fruit on a plant.', 'verb'))).toBeUndefined();
 });
 test('explicit media retry replaces a hanging shared request without stale rejection removing the newer cache', async () => {
  const entry = { id: 'hanging-media-retry' } as VocabularyEntry;
  let rejectOld!: (error: Error) => void;
  const fetcher = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; })).mockResolvedValue({ ok: true, json: async () => ({ [entry.id]: { version: 'fresh', recordings: [] } }) });
  vi.stubGlobal('fetch', fetcher);
  const old = getVocabularyMedia(entry, { retry: true });
  expect((await getVocabularyMedia(entry, { retry: true })).version).toBe('fresh');
  rejectOld(new Error('Old request failed late'));
  expect((await old).loadError).toBe(true);
  expect((await getVocabularyMedia(entry)).version).toBe('fresh');
  expect(fetcher).toHaveBeenCalledTimes(2);
 });
 test('food and geography core use different local images, unknown broad context has no image', () => {
  const earth = resolveVocabularyLearningContext(core, { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-01-group-01' });
  const food = resolveVocabularyLearningContext(core, { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-12-group-02' });
  expect(getVocabularyIllustration(earth)?.src).toContain('earth-layers');
  expect(getVocabularyIllustration(food)?.src).toContain('apple-section');
  expect(getVocabularyIllustration(resolveVocabularyLearningContext(core))).toBeUndefined();
 });
 test('a learner edit does not receive a public sense image', () => {
  const resolved = resolveVocabularyLearningContext({ ...core, senses: [{ ...core.senses[0], definition: 'My custom definition' }] }, { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-01-group-01' });
  expect(getVocabularyIllustration(resolved)).toBeUndefined();
 });
 test('on-demand shards share a request and failed requests retry instead of poisoning the cache', async () => {
  const entry = { id: 'media-test-entry' } as unknown as VocabularyEntry;
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ ok: true, json: async () => ({ [entry.id]: { version: 'test', recordings: [] } }) });
  vi.stubGlobal('fetch', fetcher);
  const first = await getVocabularyMedia(entry); expect(first.loadError).toBe(true);
  const [second, third] = await Promise.all([getVocabularyMedia(entry), getVocabularyMedia(entry)]);
  expect(second.version).toBe('test'); expect(third).toEqual(second); expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][0]).toBe(`/vocabulary-media/audio/${vocabularyMediaShard(entry.id)}.json`);
 });
 test('retains safe personal/backup URLs as unverified explicit candidates', () => {
  const legacy = legacyVocabularyRecordings({ pronunciation: { uk: 'https://example.org/voice.ogg?utm_source=1', us: 'javascript:alert(1)' } } as VocabularyEntry);
  expect(legacy).toHaveLength(1); expect(legacy[0]).toMatchObject({ url: 'https://example.org/voice.ogg', accent: 'unknown', status: 'unknown' });
  expect(legacyVocabularyRecordings({ pronunciation: { uk: 'https://user:password@example.org/audio.mp3' } } as VocabularyEntry)).toEqual([]);
 });
 test('preserves functional and signed query bytes while dropping only known tracking and fragments', () => {
  const legacy = legacyVocabularyRecordings({ pronunciation: { uk: 'https://example.org/pronounce?word=core&accent=uk&utm_source=commons&signature=a%2fb%20c&tracking=keep&gclid=drop#player' } } as VocabularyEntry);
  expect(legacy[0].url).toBe('https://example.org/pronounce?word=core&accent=uk&signature=a%2fb%20c&tracking=keep');
 });
 test.each([
  ['materialism', 'Steve Shives', 'CC0 1.0'],
  ['hierarchy', 'DroEsperanto', 'Public domain (released by the author)'],
 ])('uses the verified %s recording even when the external metadata is stale or unavailable', async (term, author, license) => {
  const catalog = getVocabularyCatalogData() as { entries: VocabularyEntry[] };
  const entry = catalog.entries.find(item => item.term === term)!;
  const shard = JSON.parse(readFileSync(`public/vocabulary-media/audio/${vocabularyMediaShard(entry.id)}.json`, 'utf8'));
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => shard })
    .mockRejectedValueOnce(new Error('Offline')));
  const online = await getVocabularyMedia(entry, { retry: true });
  const unavailable = await getVocabularyMedia(entry, { retry: true });
  expect(online.recordings).toHaveLength(1);
  expect(unavailable.recordings).toEqual(online.recordings);
  const [recording] = online.recordings;
  expect(recording).toMatchObject({ accent: 'us', status: 'verified', wordformConfirmed: true, author, license });
  const hash = createHash('sha256').update(readFileSync(`public${recording.url}`)).digest('hex').slice(0, 16);
  expect(recording.url).toBe(`/vocabulary-media/recordings/${term}-us.${hash}.mp3`);
 });
 test.each(['ve-eab4f1ac', 've-b8747f4'])('reconciles real rejected wordform aliases for %s without creating an unknown alternative', async id => {
  const catalog = getVocabularyCatalogData() as { entries: VocabularyEntry[] };
  const entry = catalog.entries.find(item => item.id === id)!;
  const shard = JSON.parse(readFileSync(`public/vocabulary-media/audio/${vocabularyMediaShard(id)}.json`, 'utf8')) as Record<string, VocabularyMedia>;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => shard }));
  const manifest = shard[id];
  const rejected = manifest.recordings.filter(item => item.wordformConfirmed === false);
  expect(rejected.length).toBeGreaterThan(0);
  expect(rejected.every(item => item.aliases?.length)).toBe(true);
  // Load this test's real shard even when a synthetic entry hashed to the same cache key.
  const resolved = await getVocabularyMedia(entry, { retry: true });
  expect(resolved.recordings).toEqual(manifest.recordings);
  expect(resolved.recordings.filter(item => item.wordformConfirmed !== false).some(item => /currant|baa/i.test(item.url))).toBe(false);
  // Looking up the original canonical URL also preserves the same rejected evidence.
  const canonicalEntry = { ...entry, pronunciation: { uk: rejected[0].url } };
  expect((await getVocabularyMedia(canonicalEntry)).recordings).toEqual(manifest.recordings);
  const personal = { ...entry, pronunciation: { uk: entry.pronunciation?.uk, us: 'https://example.org/pronounce?word=new' } };
  expect((await getVocabularyMedia(personal)).recordings.at(-1)).toMatchObject({ url: 'https://example.org/pronounce?word=new', status: 'unknown' });
 });
 test('credits retain author, license and change statement while deduplicating the same source', () => {
  const image = getVocabularyIllustration(resolveVocabularyLearningContext(core, { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-01-group-01' }))!;
  const credits = aggregateMediaCredits([], image);
  expect(credits).toHaveLength(1); expect(credits[0]).toMatchObject({ author: 'Surachit', license: 'CC BY-SA 3.0' }); expect(credits[0].changes).toContain('white');
 });
});
