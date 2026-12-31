import { afterEach, expect, test, vi } from 'vitest';
import { buildVocabularyResources } from '../../scripts/vocabularyResources';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const generated = buildVocabularyResources(process.cwd(), { includeHistory: false });

test('loadReleasedVocabulary releases pack.teaching after registration and succeeds on cached repeat calls', async () => {
  vi.resetModules();
  const { loadReleasedVocabulary } = await import('../../src/storage/vocabularyCatalog');
  const { vocabularyTeaching } = await import('../../src/domain/vocabulary/runtimeData');

  const unitId = 'ielts-vocabulary-chapter-01-group-01';
  const group = generated.manifest.units.find(
    unit => unit.bookId === 'ielts-vocabulary' && unit.id === unitId,
  )!;
  const parsedPacks = new Map<string, Record<string, unknown>>();
  const fetches: string[] = [];

  vi.stubGlobal('fetch', async (url: string) => {
    fetches.push(url);
    const body = url.endsWith('manifest.test.json')
      ? JSON.stringify(generated.manifest)
      : generated.resources.get(url);
    const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : undefined;
    if (parsed && url === group.resource) parsedPacks.set(url, parsed);
    return {
      ok: Boolean(body),
      status: body ? 200 : 404,
      json: async () => parsed,
    };
  });

  const first = await loadReleasedVocabulary({ bookId: 'ielts-vocabulary', unitId });
  expect(first.entries).toHaveLength(55);
  expect(first.memberships).toHaveLength(55);
  expect(vocabularyTeaching.curriculum.topics.some(row => row.unitId === unitId)).toBe(true);

  const retainedPack = parsedPacks.get(group.resource!)!;
  expect(retainedPack).toBeDefined();
  expect(retainedPack.teaching).toBeUndefined();

  // Cached second call (without force: true) must succeed with 0 extra fetches even though pack.teaching was released.
  const second = await loadReleasedVocabulary({ bookId: 'ielts-vocabulary', unitId });
  expect(second.entries).toHaveLength(55);
  expect(second.memberships).toHaveLength(55);
  expect(fetches.filter(url => url === group.resource)).toHaveLength(1);
});

test('loadReleasedVocabularyTeaching releases pack.teaching after registration and succeeds on cached repeat calls', async () => {
  vi.resetModules();
  const { loadReleasedVocabularyTeaching } = await import('../../src/storage/vocabularyCatalog');

  const entryId = Object.keys(generated.manifest.entryShards)[0];
  const teachingUrl = generated.manifest.entryTeachingResources[generated.manifest.entryShards[entryId]];
  const parsedPacks = new Map<string, Record<string, unknown>>();
  const fetches: string[] = [];

  vi.stubGlobal('fetch', async (url: string) => {
    fetches.push(url);
    const body = url.endsWith('manifest.test.json')
      ? JSON.stringify(generated.manifest)
      : generated.resources.get(url);
    const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : undefined;
    if (parsed && url === teachingUrl) parsedPacks.set(url, parsed);
    return {
      ok: Boolean(body),
      status: body ? 200 : 404,
      json: async () => parsed,
    };
  });

  const first = await loadReleasedVocabularyTeaching({ entryIds: [entryId] });
  expect(first.memberships.some(row => row.entryId === entryId)).toBe(true);

  const retainedPack = parsedPacks.get(teachingUrl)!;
  expect(retainedPack).toBeDefined();
  expect(retainedPack.teaching).toBeUndefined();

  const second = await loadReleasedVocabularyTeaching({ entryIds: [entryId] });
  expect(second.memberships).toEqual(first.memberships);
  expect(fetches.filter(url => url === teachingUrl)).toHaveLength(1);
});
