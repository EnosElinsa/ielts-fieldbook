import { beforeAll, expect, test, vi } from 'vitest';
import { buildVocabularyResources, vocabularyResourcesPlugin } from '../../scripts/vocabularyResources';
import { onRequest } from '../../functions/vocabulary-resources/[[path]]';

let currentOnly: ReturnType<typeof buildVocabularyResources>;

beforeAll(() => {
  currentOnly = buildVocabularyResources(process.cwd(), { includeHistory: false });
}, 30_000);

test('current-only vocabulary resource build emits the full current manifest and teaching packs without historical archives', () => {
  const current = currentOnly;
  expect(current.manifestUrl).toMatch(/^\/vocabulary-resources\/manifest\.[a-f0-9]{16}\.json$/);
  expect(current.teachingIndexUrl).toMatch(/^\/vocabulary-resources\/teaching-index\.[a-f0-9]{16}\.json$/);
  expect(current.resources.size).toBeLessThan(600);
  expect(current.resources.has(current.manifestUrl)).toBe(true);
  expect(current.resources.has(current.teachingIndexUrl)).toBe(true);
  expect(current.manifest.termIndexUrl).toBeTruthy();
  expect(current.resources.has(current.manifest.termIndexUrl!)).toBe(true);
  for (const url of [
    ...Object.values(current.manifest.entryResources),
    ...Object.values(current.manifest.entryTeachingResources),
    ...current.manifest.units.flatMap(unit => [unit.resource, unit.teachingResource]).filter(Boolean),
  ] as string[]) {
    expect(current.resources.has(url), url).toBe(true);
  }
});

test('vocabularyResourcesPlugin serves current resources in dev mode and lazily loads historical archives once on miss', () => {
  const historicUrl = '/vocabulary-resources/manifest.3ce90c4c5b58aa11.json';
  const historicPayload = Buffer.from(JSON.stringify({ version: 1, books: [], units: [] }), 'utf8');
  const buildSpy = vi.fn((_root: string, options?: { includeHistory?: boolean }) => {
    if (!options?.includeHistory) return currentOnly;
    const withHistory = {
      ...currentOnly,
      resources: {
        ...currentOnly.resources,
        getBytes: (url: string) => (url === historicUrl ? historicPayload : currentOnly.resources.getBytes(url)),
      },
    } as ReturnType<typeof buildVocabularyResources>;
    return withHistory;
  });
  const plugin = vocabularyResourcesPlugin(process.cwd(), buildSpy);
  (plugin.configResolved as (config: { command: string }) => void)({ command: 'serve' });
  (plugin.buildStart as () => void)();
  expect(buildSpy).toHaveBeenCalledTimes(1);
  expect(buildSpy).toHaveBeenLastCalledWith(process.cwd(), { includeHistory: false });
  const virtualModule = (plugin.load as (id: string) => string)('\0virtual:vocabulary-manifest');
  const manifestMatch = /export default "([^"]+)"/.exec(virtualModule);
  expect(manifestMatch?.[1]).toMatch(/^\/vocabulary-resources\/manifest\.[a-f0-9]{16}\.json$/);

  let middleware: ((req: { url?: string }, res: { setHeader: (k: string, v: string) => void; end: (body: Buffer) => void }, next: () => void) => void) | undefined;
  (plugin.configureServer as (server: { middlewares: { use: (fn: typeof middleware) => void } }) => void)({
    middlewares: { use(fn) { middleware = fn; } },
  });
  expect(middleware).toBeDefined();

  const headers: Record<string, string> = {};
  let body: Buffer | undefined;
  let passedNext = false;
  middleware!(
    { url: manifestMatch![1] },
    { setHeader(k, v) { headers[k] = v; }, end(b) { body = b; } },
    () => { passedNext = true; },
  );
  expect(passedNext).toBe(false);
  expect(headers['Cache-Control']).toBe('public, max-age=0, must-revalidate');
  expect(headers['Content-Type']).toBe('application/json; charset=utf-8');
  expect(JSON.parse(body!.toString('utf8')).version).toBe(1);
  expect(buildSpy).toHaveBeenCalledTimes(1);

  let nonVocabNext = false;
  middleware!(
    { url: '/assets/index.js' },
    { setHeader() {}, end() {} },
    () => { nonVocabNext = true; },
  );
  expect(nonVocabNext).toBe(true);
  expect(buildSpy).toHaveBeenCalledTimes(1);

  const historicHeaders: Record<string, string> = {};
  let historicBody: Buffer | undefined;
  let historicNext = false;
  middleware!(
    { url: historicUrl },
    { setHeader(k, v) { historicHeaders[k] = v; }, end(b) { historicBody = b; } },
    () => { historicNext = true; },
  );
  expect(historicNext).toBe(false);
  expect(historicHeaders['Cache-Control']).toBe('public, max-age=0, must-revalidate');
  expect(JSON.parse(historicBody!.toString('utf8')).version).toBe(1);
  expect(buildSpy).toHaveBeenCalledTimes(2);
  expect(buildSpy).toHaveBeenLastCalledWith(process.cwd(), { includeHistory: true });

  let missingNext = false;
  middleware!(
    { url: '/vocabulary-resources/does-not-exist.json' },
    { setHeader() {}, end() {} },
    () => { missingNext = true; },
  );
  expect(missingNext).toBe(true);
  expect(buildSpy).toHaveBeenCalledTimes(2);
}, 30_000);

test('vocabularyResourcesPlugin build emits only current active packs (< 600) by default and emits historical packs when FIELDBOOK_INCLUDE_RESOURCE_HISTORY=true', () => {
  const historicUrl = '/vocabulary-resources/manifest.3ce90c4c5b58aa11.json';
  const historicPayload = Buffer.from(JSON.stringify({ version: 1, books: [], units: [] }), 'utf8');

  const createBuildSpy = () => vi.fn((_root: string, options?: { includeHistory?: boolean }) => {
    if (!options?.includeHistory) return currentOnly;
    return {
      ...currentOnly,
      resources: {
        ...currentOnly.resources,
        getBytes: (url: string) => (url === historicUrl ? historicPayload : currentOnly.resources.getBytes(url)),
        byteEntries: () => [
          ...currentOnly.resources.byteEntries(),
          [historicUrl, historicPayload] as [string, Buffer],
        ],
      },
    } as unknown as ReturnType<typeof buildVocabularyResources>;
  });

  const runBuildPlugin = (buildFn: typeof buildVocabularyResources) => {
    const emitted: { fileName: string; source: unknown }[] = [];
    const plugin = vocabularyResourcesPlugin(process.cwd(), buildFn);
    (plugin.configResolved as (config: { command: string }) => void)({ command: 'build' });
    (plugin.buildStart as () => void)();
    const virtualModule = (plugin.load as (id: string) => string)('\0virtual:vocabulary-manifest');
    expect(virtualModule).toContain(currentOnly.manifestUrl);
    (plugin.generateBundle as (this: { emitFile: (asset: { type: 'asset'; fileName: string; source: unknown }) => void }) => void).call({
      emitFile(asset) {
        emitted.push({ fileName: asset.fileName, source: asset.source });
      },
    });
    return emitted;
  };

  const prevEnv = process.env.FIELDBOOK_INCLUDE_RESOURCE_HISTORY;
  const prevPages = process.env.CF_PAGES;
  try {
    delete process.env.CF_PAGES;
    delete process.env.FIELDBOOK_INCLUDE_RESOURCE_HISTORY;
    const defaultSpy = createBuildSpy();
    const defaultEmitted = runBuildPlugin(defaultSpy);
    const defaultResourceFiles = defaultEmitted.filter(item => item.fileName.startsWith('vocabulary-resources/'));
    expect(defaultSpy).toHaveBeenCalledWith(process.cwd(), { includeHistory: false });
    expect(defaultSpy).not.toHaveBeenCalledWith(process.cwd(), { includeHistory: true });
    expect(defaultResourceFiles.length).toBeLessThan(600);
    expect(defaultResourceFiles.length).toBe(currentOnly.resources.size);
    expect(defaultResourceFiles.some(item => item.fileName === historicUrl.slice(1))).toBe(false);
    expect(defaultEmitted.some(item => item.fileName === '_headers')).toBe(true);

    // Also verify the real default build without a spy stays under 600 files
    const realDefaultFiles = runBuildPlugin(buildVocabularyResources).filter(item => item.fileName.startsWith('vocabulary-resources/'));
    expect(realDefaultFiles.length).toBeLessThan(600);
    expect(realDefaultFiles.some(item => item.fileName === historicUrl.slice(1))).toBe(false);

    process.env.CF_PAGES = '1';
    const pages = runBuildPlugin(createBuildSpy());
    expect(pages.some(item => item.fileName === historicUrl.slice(1))).toBe(true);
    const headers = pages.find(item => item.fileName === '_headers')!.source;
    expect(headers).toContain('/vocabulary-resources/manifest.*\n  Cache-Control: public, max-age=0, must-revalidate');
    expect(headers).toContain('/vocabulary-resources/teaching-index.*\n  Cache-Control: public, max-age=0, must-revalidate');
    process.env.FIELDBOOK_INCLUDE_RESOURCE_HISTORY = 'false';
    expect(runBuildPlugin(createBuildSpy()).some(item => item.fileName === historicUrl.slice(1))).toBe(false);
    delete process.env.CF_PAGES;
    process.env.FIELDBOOK_INCLUDE_RESOURCE_HISTORY = 'true';
    const historySpy = createBuildSpy();
    const historyEmitted = runBuildPlugin(historySpy);
    const historyResourceFiles = historyEmitted.filter(item => item.fileName.startsWith('vocabulary-resources/'));
    expect(historySpy).toHaveBeenCalledWith(process.cwd(), { includeHistory: true });
    expect(historyResourceFiles.some(item => item.fileName === historicUrl.slice(1))).toBe(true);
    expect(historyResourceFiles.length).toBe(currentOnly.resources.size + 1);
  } finally {
    if (prevPages === undefined) delete process.env.CF_PAGES;
    else process.env.CF_PAGES = prevPages;
    if (prevEnv === undefined) delete process.env.FIELDBOOK_INCLUDE_RESOURCE_HISTORY;
    else process.env.FIELDBOOK_INCLUDE_RESOURCE_HISTORY = prevEnv;
  }
}, 30_000);

test('Pages archives preserve exact public paths and bytes, including conditional and HEAD requests', async () => {
  const first = '/vocabulary-resources/entries/0.ab0123456789abcd.json';
  const second = '/vocabulary-resources/teaching/groups/6161-6262.ab123456789abcde.json';
  const larger = '/vocabulary-resources/entries/1.ab23456789abcdef.json';
  const firstText = '{"label":"词典 · Montréal"}\n';
  const secondText = '{ "label": "second" }\n';
  const build = () => {
    const release = buildVocabularyResources(process.cwd(), { includeHistory: false });
    release.resources.setBytes(first, Buffer.from(firstText));
    release.resources.setBytes(second, Buffer.from(secondText));
    release.resources.setBytes(larger, Buffer.alloc(256 * 1024 + 1, 32));
    return release;
  };
  const assets = new Map<string, Buffer>();
  vi.stubEnv('CF_PAGES', '1');
  vi.stubEnv('FIELDBOOK_INCLUDE_RESOURCE_HISTORY', 'true');
  try {
    const plugin = vocabularyResourcesPlugin(process.cwd(), build);
    (plugin.generateBundle as (this: { emitFile: (asset: { type: 'asset'; fileName: string; source: unknown }) => void }) => void).call({
      emitFile({ fileName, source }) { if (Buffer.isBuffer(source)) assets.set('/' + fileName, source); },
    });
  } finally {
    vi.unstubAllEnvs();
  }
  for (const path of currentOnly.resources.keys()) expect(assets.has(path), path).toBe(true);
  expect(assets.has(first)).toBe(false);
  expect(assets.has(second)).toBe(false);
  expect(assets.has(larger)).toBe(true);
  expect(assets.has('/vocabulary-archive/ab.bin')).toBe(true);
  const env = { ASSETS: { fetch: async (input: Request | string) => {
    const req = new Request(input);
    const { pathname, search } = new URL(req.url);
    const asset = assets.get(pathname);
    if (!asset) return new Response('<html>SPA</html>', { headers: { 'Content-Type': 'text/html' } });
    expect(req.method).toBe('GET');
    expect(search).toBe('');
    for (const key of ['If-None-Match', 'Cookie', 'Range']) expect(req.headers.has(key)).toBe(false);
    return new Response(new Uint8Array(asset), { headers: { 'Content-Type': 'application/octet-stream' } });
  } } };
  const fetchPack = (path: string, init?: RequestInit) => onRequest({
    request: new Request('https://fieldbook.test' + path + '?reload=1', init), env,
  });
  expect(await (await fetchPack(first)).text()).toBe(firstText);
  const response = await fetchPack(second, { headers: { Cookie: 'test=1', Range: 'bytes=1-4' } });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(secondText);
  expect(response.headers.get('Content-Type')).toContain('application/json');
  expect(response.headers.get('Cache-Control')).toContain('immutable');
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  const etag = response.headers.get('ETag');
  expect(etag).toBe('"ab123456789abcde"');
  const head = await fetchPack(second, { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(head.headers.get('ETag')).toBe(etag);
  expect(head.body).toBeNull();
  const cached = await fetchPack(second, { headers: { 'If-None-Match': 'W/' + etag } });
  expect(cached.status).toBe(304);
  expect(cached.body).toBeNull();
  expect((await fetchPack(first.replace('/0.', '/1.'))).status).toBe(404);
  expect((await fetchPack(first.replace('.ab', '.ee'))).status).toBe(404);
}, 30_000);
