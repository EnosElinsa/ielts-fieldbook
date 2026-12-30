import { beforeAll, expect, test } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildVocabularyResources, vocabularyResourceHeaders } from '../../scripts/vocabularyResources';
// @ts-expect-error ESM helper script without declaration file
import { parseHeadersFile, resolveHeadersForPath } from '../../scripts/verify-csp-preview.mjs';
import { getVocabularyCatalogData } from '../helpers/vocabDataCache';

let release: ReturnType<typeof buildVocabularyResources>;
const resourceBuildTimeout = 120_000;
// Build the complete corpus twice with independent caches. Keep only the first
// build's digests so both historical byte stores need not be resident together.
let firstBuild: { manifestUrl: string; hashes: Map<string, string> };
beforeAll(() => {
  const { manifestUrl, resources } = buildVocabularyResources(process.cwd());
  const hashes = new Map<string, string>();
  for (const [url, bytes] of resources.byteEntries()) {
    hashes.set(url, createHash('sha256').update(bytes).digest('hex'));
  }
  firstBuild = { manifestUrl, hashes };
}, resourceBuildTimeout);
beforeAll(() => { release = buildVocabularyResources(process.cwd()); }, resourceBuildTimeout);

test.each([
  [54, '0a6ed65abf229499', '330a017421f3a1cc', '7fd6d6dc04a45451'],
  [55, 'c90176234607fa97', '697a37d5328e37a3', '16649bcaae781385'],
  [56, '21c8f5c8012525ca', '70e41da834c7d122', '9e0cd7e8616cd805'],
  [57, '069eebcb9adeb676', 'b56b6d10663a738d', '3d3fc0811e92512b'],
  [58, '40e34bba8e65d751', 'c4cd9a98703e939e', '63b2ee171375c1b2'],
  [59, '06161a2b4518748a', '384e90a5eda8fa80', 'b5fa4cd10002f108'],
  [60, '523e8a5fff220621', '5f81eb0701d52d0c', 'e2c3c694918cdd55'],
  [61, '1bdc918598a14a38', 'e5bdc30c3094a9a0', '88e87f088afb27f1'],
  [62, '614f0a2723f8a821', '02bb69e93322dc44', '698b567540724ca1'],
  [63, '676a321cea00c1d3', '6bce19804a6b0bd0', '71169b0cf6c9a93c'],
  [64, '8e92a62258ea5f27', '4c656dbbadb60c9f', '6129b984a5af059b'],
  [65, 'e9623dfde59c2849', '560be1bcd13c1e94', 'abebc24740df8fae'],
] as const)('open PR %i clients retain both exact manifests, the teaching index and every referenced pack', (_, manifest, earlier, index) => {
  const url = `/vocabulary-resources/manifest.${manifest}.json`;
  const previous = JSON.parse(release.resources.get(url)!);
  expect(release.manifestUrl).not.toBe(url);
  const paths = new Set<string>([
    url, `/vocabulary-resources/manifest.${earlier}.json`,
    `/vocabulary-resources/teaching-index.${index}.json`,
    previous.termIndexUrl,
    ...Object.values(previous.entryResources) as string[],
    ...Object.values(previous.entryTeachingResources) as string[],
    ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean),
  ]);
  for (const resource of paths) {
    const bytes = release.resources.getBytes(resource);
    expect(bytes, resource).toBeDefined();
    expect(resource).toContain('.' + createHash('sha256').update(bytes!).digest('hex').slice(0, 16) + '.json');
  }
});

test('the review-pass group context audit retains the preceding PR #44 production manifest and all its resources', () => {
  const url = '/vocabulary-resources/manifest.3ce90c4c5b58aa11.json';
  const bytes = release.resources.getBytes(url);
  expect(bytes).toBeDefined();
  expect(createHash('sha256').update(bytes!).digest('hex').slice(0, 16)).toBe('3ce90c4c5b58aa11');
  const previous = JSON.parse(bytes!.toString('utf8'));
  for (const resource of [
    previous.termIndexUrl,
    ...Object.values(previous.entryResources),
    ...Object.values(previous.entryTeachingResources),
    ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean),
  ] as string[]) {
    expect(release.resources.has(resource), resource).toBe(true);
  }
  expect(release.manifestUrl).not.toBe(url);
});

test('the follow-up group context audit retains the preceding PR #43 production manifest and all its resources', () => {
  const url = '/vocabulary-resources/manifest.1d6deca143999e5d.json';
  const bytes = release.resources.getBytes(url);
  expect(bytes).toBeDefined();
  expect(createHash('sha256').update(bytes!).digest('hex').slice(0, 16)).toBe('1d6deca143999e5d');
  const previous = JSON.parse(bytes!.toString('utf8'));
  for (const resource of [
    previous.termIndexUrl,
    ...Object.values(previous.entryResources),
    ...Object.values(previous.entryTeachingResources),
    ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean),
  ] as string[]) {
    expect(release.resources.has(resource), resource).toBe(true);
  }
  expect(release.manifestUrl).not.toBe(url);
});

test('the whole-wordbook review retains the previous production manifest and its group resources', () => {
  const url = '/vocabulary-resources/manifest.071037ee1dd3e5f9.json';
  const original = JSON.parse(release.resources.get(url)!);
  for (const unit of original.units) {
    if (!unit.resource) continue;
    expect(release.resources.has(unit.resource), unit.id).toBe(true);
    expect(release.resources.has(unit.teachingResource), unit.id).toBe(true);
  }
  expect(release.manifestUrl).not.toBe(url);
});

test('the travel teaching revision retains the published manifest and its resources', () => {
  const url = '/vocabulary-resources/manifest.b7d154e9cb664848.json';
  const bytes = release.resources.getBytes(url)!;
  expect(createHash('sha256').update(bytes).digest('hex').slice(0, 16)).toBe('b7d154e9cb664848');
  const previous = JSON.parse(bytes.toString('utf8'));
  for (const resource of [previous.termIndexUrl, ...Object.values(previous.entryResources), ...Object.values(previous.entryTeachingResources), ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) {
    expect(release.resources.has(resource), resource).toBe(true);
  }
});

test('the preceding term-index manifest and its complete resources survive a group teaching revision', () => {
  const previousUrl = '/vocabulary-resources/manifest.423452d22bb3b576.json';
  const bytes = release.resources.getBytes(previousUrl);
  expect(bytes).toBeDefined();
  expect(createHash('sha256').update(bytes!).digest('hex').slice(0,16)).toBe('423452d22bb3b576');
  const previous = JSON.parse(bytes!.toString('utf8'));
  expect(previous.termIndexUrl).toBeTruthy();
  for (const url of [previous.termIndexUrl, ...Object.values(previous.entryResources), ...Object.values(previous.entryTeachingResources), ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
});

test('learning priority is delivered in scoped teaching while the preceding complete release keeps its original bytes', () => {
  const baseline = JSON.parse(readFileSync('src/domain/vocabulary/resourceDictionaryRound19Baseline.json', 'utf8'));
  const before = JSON.parse(readFileSync('src/domain/vocabulary/resourceDictionaryRound18Baseline.json', 'utf8'));
  expect(baseline.restoreCorrections).toHaveLength(33);
  expect(baseline.restoreCorrections.every((row: { learningPriority?: string }) => row.learningPriority === undefined)).toBe(true);
  const entryId = baseline.restoreCorrections[0].entryId;
  // The latest previous manifest is reconstructed by reversing the priority-only batch.
  // Each entry belongs to one shard. Inspect that shard instead of reparsing
  // every unrelated teaching pack from every retained release.
  const previous = [...release.resources.keys()].filter(url => url.startsWith('/vocabulary-resources/manifest.')).map(url => JSON.parse(release.resources.get(url)!)).find(value =>
    value.entryTeachingResources && value.entryShards && [value.entryTeachingResources[value.entryShards[entryId]]].some(url => {
      if (!url) return false;
      const rows = JSON.parse(release.resources.get(url)!).teaching.readiness.corrections;
      return rows.some((row: { entryId: string; senseId: string; definition?: string; learningPriority?: string }) => row.entryId === entryId && row.senseId === 'kaikki:b1a831f5de690f1a08' && row.definition === baseline.restoreCorrections[0].definition && row.learningPriority === undefined);
    }));
  expect(previous).toBeDefined();
  const currentRows = JSON.parse(release.resources.get(release.manifest.entryTeachingResources[release.manifest.entryShards[entryId]])!).teaching.readiness.corrections;
  expect(currentRows.find((row: { entryId: string; senseId: string }) => row.entryId === entryId && row.senseId === baseline.restoreCorrections[0].senseId).learningPriority).toBe('general');
  expect(before.removeCorrections.length).toBe(33);
  for (const url of [...Object.values(previous.entryResources), ...Object.values(previous.entryTeachingResources), ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
});

test('the fight and grey audit fixes serve the corrected packs and retain the previous immutable packs', () => {
  const fightId = 've-a34f2f1', greyId = 've-7c6ebecc';
  const oldFight = { definition: 'A physical conflict in which people or animals try to hurt one another.', example: 'The argument ended in a fight outside the station.' };
  const oldGrey = { definition: 'A neutral colour between black and white.', example: 'The jacket is a pale shade of grey.' };
  const newFight = { definition: 'To take part in a physical struggle or battle against an opponent.', example: 'Soldiers fought the invading army for three days.' };
  const newGrey = { definition: 'Of a neutral colour between black and white.', example: 'She chose a pale grey jacket for the interview.' };
  const fightRow = (manifest: typeof release.manifest) => JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards[fightId]])!).teaching.readiness.corrections.find((row: { entryId: string }) => row.entryId === fightId);
  const unit = release.manifest.units.find(row => row.id === 'ielts-vocabulary-chapter-11-group-02')!;
  const greyRow = (url: string) => JSON.parse(release.resources.get(url)!).teaching.curriculum.topics.find((row: { entryId: string }) => row.entryId === greyId);
  expect(fightRow(release.manifest)).toMatchObject({ ...newFight, pos: 'verb' });
  expect(greyRow(unit.teachingResource!).sense).toMatchObject(newGrey);
  const currentFightPackUrl = release.manifest.entryTeachingResources[release.manifest.entryShards[fightId]];
  const priorFight: string[] = [], priorGrey: string[] = [];
  for (const hash of ['c90176234607fa97', '21c8f5c8012525ca', '069eebcb9adeb676', '40e34bba8e65d751', '06161a2b4518748a', '523e8a5fff220621', '1bdc918598a14a38', '614f0a2723f8a821', '676a321cea00c1d3', '8e92a62258ea5f27', 'e9623dfde59c2849']) {
    const prior: typeof release.manifest = JSON.parse(release.resources.get(`/vocabulary-resources/manifest.${hash}.json`)!);
    const grey = prior.units.find(row => row.id === unit.id)!.teachingResource!;
    priorFight.push(prior.entryTeachingResources[prior.entryShards[fightId]]);
    priorGrey.push(grey);
    expect(fightRow(prior)).toMatchObject(newFight);
    expect(greyRow(grey).sense).toMatchObject(newGrey);
  }
  const lessonsManifest = JSON.parse(release.resources.get('/vocabulary-resources/manifest.0a6ed65abf229499.json')!);
  const lessonsFight = lessonsManifest.entryTeachingResources[lessonsManifest.entryShards[fightId]];
  const lessonsGrey = lessonsManifest.units.find((row: { id: string }) => row.id === unit.id)!.teachingResource!;
  expect(fightRow(lessonsManifest)).toMatchObject(newFight);
  expect(greyRow(lessonsGrey).sense).toMatchObject(newGrey);
  const compactManifest = JSON.parse(release.resources.get('/vocabulary-resources/manifest.c5d5268a5217c70d.json')!);
  const compactFight = compactManifest.entryTeachingResources[compactManifest.entryShards[fightId]];
  const compactGrey = compactManifest.units.find((row: { id: string }) => row.id === unit.id)!.teachingResource!;
  expect(fightRow(compactManifest)).toMatchObject(newFight);
  expect(greyRow(compactGrey).sense).toMatchObject(newGrey);
  const postFixManifest = JSON.parse(release.resources.get('/vocabulary-resources/manifest.3ce90c4c5b58aa11.json')!);
  const postFixFightUrl = postFixManifest.entryTeachingResources[postFixManifest.entryShards[fightId]];
  const postFixGreyUrl = postFixManifest.units.find((row: { id: string }) => row.id === unit.id)!.teachingResource!;
  // Pre-fix packs keep pre-fix content without newFight/newGrey (current & post-fix packs also hold previousSenses for learner history upgrades).
  // Compare bytes: decoding the whole retained corpus into strings exhausts the heap.
  const packs = (prefix: string, excludeUrls: string[], ...needles: string[]) => [...release.resources.byteEntries()]
    .filter(([url, bytes]) => url.startsWith(prefix) && !excludeUrls.includes(url) && needles.every(needle => bytes.includes(needle)));
  const previousFight = packs('/vocabulary-resources/teaching/entries/', [currentFightPackUrl, ...priorFight, postFixFightUrl, compactFight, lessonsFight], JSON.stringify(oldFight.example), JSON.stringify(oldFight.definition));
  expect(previousFight.length).toBeGreaterThan(0);
  expect(previousFight.every(([, bytes]) => !bytes.includes(JSON.stringify(newFight.definition)))).toBe(true);
  const previousGrey = packs('/vocabulary-resources/teaching/groups/', [unit.teachingResource!, ...priorGrey, postFixGreyUrl, compactGrey, lessonsGrey], JSON.stringify(oldGrey.example), JSON.stringify(oldGrey.definition));
  expect(previousGrey.length).toBeGreaterThan(0);
  expect(previousGrey.every(([, bytes]) => !bytes.includes(JSON.stringify(newGrey.definition)))).toBe(true);
});

test('the light right left table batch retains the entire preceding teaching release', () => {
  const previous = JSON.parse(release.resources.get('/vocabulary-resources/manifest.ceba35ae9f9890bc.json')!);
  const light = (manifest: typeof release.manifest) => JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards['ve-a5291fb']])!).teaching;
  expect(light(previous).readiness.corrections.some((row: { entryId: string }) => row.entryId === 've-a5291fb')).toBe(false);
  expect(light(release.manifest).readiness.corrections.some((row: { entryId: string; senseId?: string }) => row.entryId === 've-a5291fb' && row.senseId === 'kaikki:31db74460c03ff1195')).toBe(true);
  for (const url of [...Object.values(previous.entryResources), ...Object.values(previous.entryTeachingResources), ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
});

test('the common fair default preserves the preceding complete teaching release', () => {
  const previous = JSON.parse(release.resources.get('/vocabulary-resources/manifest.24951e93b8e57f5f.json')!);
  const teaching = (manifest: typeof release.manifest) => JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards['ve-7c6e1439']])!).teaching;
  expect(teaching(previous).readiness.defaults.some((row: { entryId: string }) => row.entryId === 've-7c6e1439')).toBe(false);
  expect(teaching(release.manifest).readiness.defaults.find((row: { entryId: string }) => row.entryId === 've-7c6e1439').sense.id).toBe('kaikki:437a461019b8d883c3');
  for (const url of [...Object.values(previous.entryResources), ...Object.values(previous.entryTeachingResources), ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
});

test('correcting a case-sensitive choice retains the preceding immutable teaching pack', () => {
  const preceding = JSON.parse(release.resources.get('/vocabulary-resources/manifest.6e9b003dc89eac70.json')!);
  const task = (manifest: typeof release.manifest) => JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards['ve-a672296']])!).teaching.readiness.corrections.find((row: { senseId: string }) => row.senseId === 'kaikki:885f1d39d5197848fe').distinctionTask;
  expect(task(preceding).options).toEqual(['AB', 'Ab']);
  expect(task(release.manifest).options).toEqual(['AB (both letters uppercase)', 'Ab (second letter lowercase)']);
});

test('the concrete fine default retains the previous complete teaching release', () => {
  const previous = JSON.parse(release.resources.get('/vocabulary-resources/manifest.b6144fe901eb7de7.json')!);
  const teaching = (manifest: typeof release.manifest) => JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards['ve-7c6e3401']])!).teaching;
  expect(teaching(previous).readiness.defaults.some((row: { entryId: string }) => row.entryId === 've-7c6e3401')).toBe(false);
  expect(teaching(previous).readiness.corrections.some((row: { entryId: string }) => row.entryId === 've-7c6e3401')).toBe(false);
  expect(teaching(release.manifest).readiness.defaults.find((row: { entryId: string }) => row.entryId === 've-7c6e3401').sense.definition).toBe('Of very good or excellent quality.');
  for (const url of [...Object.values(previous.entryResources), ...Object.values(previous.entryTeachingResources), ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
});

test('changing the address default preserves the preceding release and all earlier discovery resources', () => {
  const previousUrl = '/vocabulary-resources/manifest.25780c3fa8522230.json';
  const previous = JSON.parse(release.resources.get(previousUrl)!);
  const addressPack = (manifest: typeof release.manifest) => JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards['ve-4955373']])!).teaching;
  expect(addressPack(previous).readiness.defaults.some((row: { entryId: string }) => row.entryId === 've-4955373')).toBe(false);
  expect(addressPack(release.manifest).readiness.defaults.find((row: { entryId: string }) => row.entryId === 've-4955373').sense.id).toBe('wiktionary:restored:5371986fc8a7a05d49');
  for (const url of [...Object.values(previous.entryResources), ...Object.values(previous.entryTeachingResources), ...previous.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
});

test('the second dictionary batch remains intact after restoring nested meanings', () => {
  const manifestUrl = '/vocabulary-resources/manifest.a03965af94647481.json';
  expect(release.resources.has(manifestUrl)).toBe(true);
  const manifest = JSON.parse(release.resources.get(manifestUrl)!);
  for (const url of [...Object.values(manifest.entryResources), ...Object.values(manifest.entryTeachingResources), ...manifest.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
  const pack = JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards['ve-18c82a44']])!);
  expect(pack.teaching.readiness.corrections.filter((row: { entryId: string }) => row.entryId === 've-18c82a44')).toHaveLength(13);
  expect(pack.teaching.readiness.corrections.some((row: { dictionaryParentSenseId?: string }) => row.dictionaryParentSenseId)).toBe(false);
});

test('the first dictionary review release retains its complete immutable teaching packs', () => {
  const manifestUrl = '/vocabulary-resources/manifest.75bcfefaa9b04417.json';
  expect(release.resources.has(manifestUrl)).toBe(true);
  const manifest = JSON.parse(release.resources.get(manifestUrl)!);
  for (const url of [...Object.values(manifest.entryResources), ...Object.values(manifest.entryTeachingResources), ...manifest.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
  const bankPack = JSON.parse(release.resources.get(manifest.entryTeachingResources[manifest.entryShards['ve-7c704483']])!);
  expect(bankPack.teaching.readiness.corrections.some((row: { senseId: string; collocations: string[] }) => row.senseId === 'kaikki:c130710755a265600e' && row.collocations.includes('river bank'))).toBe(true);
});

test('the release before additional-sense expansion remains available with its immutable manifest', () => {
  const previous = release.resources.get('/vocabulary-resources/manifest.877ae53793cdeac8.json');
  expect(previous).toBeDefined();
  const manifest = JSON.parse(previous!);
  for (const url of [...Object.values(manifest.entryResources), ...Object.values(manifest.entryTeachingResources), ...manifest.units.flatMap((unit: { resource?: string; teachingResource?: string }) => [unit.resource, unit.teachingResource]).filter(Boolean)] as string[]) expect(release.resources.has(url), url).toBe(true);
});

test('manifest and group packs preserve the released membership order and complete teaching content', () => {
  const catalog = getVocabularyCatalogData();
  const { manifest, resources } = release;
  expect(manifest.books).toEqual(catalog.books);
  expect(manifest.entryCount).toBe(catalog.entries.length);
  expect(Object.keys(manifest.entryShards)).toHaveLength(catalog.entries.length);
  for (const unit of manifest.units) {
    const members = catalog.memberships.filter((row) => row.bookId === unit.bookId && row.unitId === unit.id).sort((a, b) => a.order - b.order);
    expect(unit.entryIds).toEqual([...new Set(members.map((row) => row.entryId))]);
    expect(unit.entryCount).toBe(unit.entryIds.length);
    if (!unit.resource) continue;
    const pack = JSON.parse(resources.get(unit.resource)!);
    expect(pack.memberships).toEqual(members);
    expect(pack.entries).toEqual(unit.entryIds.map((id: string) => catalog.entries.find((entry) => entry.id === id)));
    expect(pack.teaching.context.version).toBe('context-2026-10-10.2');
    const teaching = JSON.parse(resources.get(unit.teachingResource!)!);
    expect(teaching.teaching).toEqual(pack.teaching);
    expect(teaching.memberships).toEqual(members);
  }
// This checks the complete released corpus, not a runtime performance budget.
// CI repeatedly exceeded five seconds; keep every assertion with a bounded allowance.
}, 15_000);

test('deployment headers revalidate discovery indexes and cache hashed packs immutably', () => {
  const generated = release;
  const headers = vocabularyResourceHeaders(generated.manifestUrl, generated.teachingIndexUrl, generated.previousManifestUrl);
  expect(headers).toContain(`${generated.manifestUrl}\n  Cache-Control: public, max-age=0, must-revalidate`);
  expect(headers).toContain(`${generated.previousManifestUrl}\n  Cache-Control: public, max-age=0, must-revalidate`);
  expect(headers).toContain(`${generated.teachingIndexUrl}\n  Cache-Control: public, max-age=0, must-revalidate`);
  expect(headers).toContain('/vocabulary-resources/groups/*\n  Cache-Control: public, max-age=31536000, immutable');
  expect(headers).toContain('/vocabulary-resources/entries/*\n  Cache-Control: public, max-age=31536000, immutable');
  expect(headers).toContain('/vocabulary-resources/teaching/*\n  Cache-Control: public, max-age=31536000, immutable');
  expect(headers).toContain('/vocabulary-resources/term-index.*\n  Cache-Control: public, max-age=31536000, immutable');
  expect(vocabularyResourceHeaders(generated.manifestUrl, generated.teachingIndexUrl, generated.manifestUrl).split(generated.manifestUrl)).toHaveLength(2);

  const staticRules = parseHeadersFile(readFileSync('public/_headers', 'utf8'));
  expect(resolveHeadersForPath(staticRules, '/vocabulary-media/recordings/apple-uk.1234567890abcdef.mp3')['Cache-Control']).toBe('public, max-age=31536000, immutable');
  expect(resolveHeadersForPath(staticRules, '/vocabulary-media/audio/0.json')['Cache-Control']).toBe('public, max-age=3600, stale-while-revalidate=86400');
  expect(resolveHeadersForPath(staticRules, '/dictionary/0123456789abcdef01234567.json')['Cache-Control']).toBe('public, max-age=31536000, immutable');
  expect(resolveHeadersForPath(staticRules, '/dictionary/index.json')['Cache-Control']).toBe('public, max-age=0, must-revalidate');
});

test('active release compaction strips authoring-only metadata while preserving edit detection and retirement reasons', () => {
  const { manifest, resources } = release;
  const unit = manifest.units.find(item => item.teachingResource)!;
  const groupTeaching = JSON.parse(resources.get(unit.teachingResource!)!).teaching;
  for (const bucket of ['common', 'topics', 'source', 'repairs', 'modern'] as const) {
    for (const row of groupTeaching.curriculum[bucket]) {
      expect(row.term).toBeUndefined();
      const expectsReason = Boolean((row.originalSense && row.originalSense.id !== row.sense.id) || row.previousSenses?.length);
      if (!expectsReason) expect(row.reason).toBeUndefined();
    }
  }
  const retired = groupTeaching.curriculum.topics.find((row: { originalSense?: { id: string }; sense: { id: string } }) => row.originalSense && row.originalSense.id !== row.sense.id);
  if (retired) expect(typeof retired.reason).toBe('string');
  for (const shardUrl of Object.values(manifest.entryTeachingResources)) {
    const teaching = JSON.parse(resources.get(shardUrl)!).teaching;
    for (const row of teaching.readiness.corrections) {
      if (row.contentVariant) {
        expect(Object.keys(row.contentVariant).sort()).toEqual(['afterContent', 'beforeContent', 'scopes', 'sourceView']);
      }
      if (row.previousSenses) {
        const serialized = row.previousSenses.map((item: unknown) => JSON.stringify(item));
        expect(new Set(serialized).size).toBe(serialized.length);
      }
    }
  }
});

test('resources use deterministic content-addressed URLs', () => {
  expect(release.manifestUrl).toBe(firstBuild.manifestUrl);
  expect(release.manifestUrl).toMatch(/manifest\.[a-f0-9]{16}\.json$/);
  expect(release.resources.size).toBe(firstBuild.hashes.size);
  for (const [url, content] of release.resources.byteEntries()) {
    const hash = createHash('sha256').update(content).digest('hex');
    expect(hash, url).toBe(firstBuild.hashes.get(url));
    expect(url.endsWith(`.${hash.slice(0, 16)}.json`)).toBe(true);
    // Pages decodes paths before looking up files. A request must continue to
    // name the emitted file after one or more URL decoding passes.
    expect(url).toMatch(/^\/[a-zA-Z0-9._/-]+$/);
    expect(decodeURIComponent(url)).toBe(url);
  }
}, resourceBuildTimeout);

test('shared serialized sections preserve native JSON bytes in manifests and source/teaching packs', () => {
  const manifest = release.manifest;
  const unit = manifest.units.find(unit => unit.resource)!;
  const urls = [release.manifestUrl, release.teachingIndexUrl, unit.resource!, unit.teachingResource!,
    ...Object.values(manifest.entryResources), ...Object.values(manifest.entryTeachingResources)];
  for (const url of urls) {
    const text = release.resources.get(url)!;
    expect(JSON.stringify(JSON.parse(text)), url).toBe(text);
  }
});

test('previously released discovery and teaching URLs remain available with legacy identities', () => {
  const generated = release;
  const manifestUrl='/vocabulary-resources/manifest.594ea6a804861668.json';
  const teachingIndexUrl='/vocabulary-resources/teaching-index.61322c9fd3ccb3d1.json';
  expect(generated.resources.has(manifestUrl)).toBe(true);
  expect(generated.resources.has(teachingIndexUrl)).toBe(true);
  const legacy=JSON.parse(generated.resources.get(manifestUrl)!);
  expect(legacy.books.map((book: {id: string})=>book.id)).toContain('guixue:10174');
  expect(generated.manifest.books.map(book=>book.id)).not.toContain('guixue:10174');
  for(const unit of legacy.units) {
    if(!unit.resource) continue;
    const pack=JSON.parse(generated.resources.get(unit.resource)!);
    expect(pack.memberships.every((row: {bookId: string;unitId: string})=>row.bookId===unit.bookId && row.unitId===unit.id)).toBe(true);
    expect(generated.resources.has(unit.teachingResource)).toBe(true);
  }
  for(const url of [...Object.values(legacy.entryResources),...Object.values(legacy.entryTeachingResources)] as string[]) expect(generated.resources.has(url)).toBe(true);
});

test('the October 16 UI release keeps all of its immutable packs after content expansion', () => {
  const generated=release;
  const previous=JSON.parse(generated.resources.get('/vocabulary-resources/manifest.c12cb3c08c34cfa9.json')!);
  expect(previous.entryCount).toBe(7021);
  for(const unit of previous.units) {
    if(unit.resource) expect(generated.resources.has(unit.resource),unit.resource).toBe(true);
    if(unit.teachingResource) expect(generated.resources.has(unit.teachingResource),unit.teachingResource).toBe(true);
  }
  for(const url of [...Object.values(previous.entryResources),...Object.values(previous.entryTeachingResources)] as string[]) expect(generated.resources.has(url),url).toBe(true);
});

test.skipIf(!process.env.LEGACY_VOCABULARY_RESOURCE_DIRECTORY)('all archived release assets retain their exact bytes and URLs', () => {
  const archive=process.env.LEGACY_VOCABULARY_RESOURCE_DIRECTORY!;
  const generated=release;
  const files=readdirSync(archive,{recursive:true,withFileTypes:true}).filter(item=>item.isFile());
  expect(files).toHaveLength(460);
  for(const item of files) {
    const absolute=path.join(item.parentPath,item.name);
    const url='/vocabulary-resources/'+path.relative(archive,absolute).split(path.sep).join('/');
    expect(generated.resources.get(url),url).toBe(readFileSync(absolute,'utf8'));
  }
});

test('all 462 assets from the compact release before lesson revisions retain their exact bytes', () => {
  const urls = new Set([
    '/vocabulary-resources/manifest.c5d5268a5217c70d.json',
    '/vocabulary-resources/manifest.4c9c8bed07f187b0.json',
    '/vocabulary-resources/teaching-index.f838243802dcc425.json',
  ]);
  const manifest = JSON.parse(release.resources.get([...urls][0])!) as typeof release.manifest;
  urls.add(manifest.termIndexUrl!);
  for (const unit of manifest.units) {
    if (unit.resource) urls.add(unit.resource);
    if (unit.teachingResource) urls.add(unit.teachingResource);
  }
  for (const resource of [manifest.entryResources, manifest.entryTeachingResources]) {
    for (const url of Object.values(resource)) urls.add(url);
  }
  expect(urls.size).toBe(462);
  for (const url of urls) {
    const bytes = release.resources.getBytes(url);
    expect(bytes, url).toBeDefined();
    const hash = createHash('sha256').update(bytes!).digest('hex').slice(0, 16);
    expect(url.endsWith(`.${hash}.json`), url).toBe(true);
  }
});
