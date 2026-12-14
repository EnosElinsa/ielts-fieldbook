import { describe, expect, test, vi } from 'vitest';
import { onRequest } from '../../functions/vocabulary-resources/[[path]]';

type MockR2Object = {
  body: ReadableStream<Uint8Array>;
  httpEtag?: string;
};

function createMemoryR2(entries: Record<string, { payload: string; etag?: string }>) {
  const cancelledKeys: string[] = [];
  const get = vi.fn(async (key: string): Promise<MockR2Object | null> => {
    const item = entries[key];
    if (!item) return null;
    const encoded = new TextEncoder().encode(item.payload);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoded);
        controller.close();
      },
      cancel() {
        cancelledKeys.push(key);
      },
    });
    return {
      body: stream,
      ...(item.etag ? { httpEtag: item.etag } : {}),
    };
  });
  const head = vi.fn(async (key: string) => {
    const item = entries[key];
    if (!item) return null;
    return item.etag ? { httpEtag: item.etag } : {};
  });
  return { get, head, cancelledKeys };
}

describe('vocabulary-resources Pages Function contract', () => {
  test('returns ASSETS response directly when current pack exists without calling R2', async () => {
    const assetsFetch = vi.fn(async () => new Response('{"version":1,"current":true}', {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    }));
    const r2 = createMemoryR2({
      'vocabulary-resources/entries/a.1234567890abcdef.json': { payload: '{"fromR2":true}' },
    });

    const response = await onRequest({
      request: new Request('https://fieldbook.test/vocabulary-resources/entries/a.1234567890abcdef.json'),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 1, current: true });
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(r2.get).not.toHaveBeenCalled();
    expect(r2.head).not.toHaveBeenCalled();
  });

  test('falls back to R2 for historical content-addressed JSON with immutable cache headers', async () => {
    const assetsFetch = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const r2 = createMemoryR2({
      'vocabulary-resources/groups/g1.abcdef0123456789.json': {
        payload: '{"version":1,"historical":true}',
        etag: '"etag-historical-1"',
      },
    });

    const response = await onRequest({
      request: new Request('https://fieldbook.test/vocabulary-resources/groups/g1.abcdef0123456789.json'),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 1, historical: true });
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('ETag')).toBe('"etag-historical-1"');
    expect(r2.get).toHaveBeenCalledWith('vocabulary-resources/groups/g1.abcdef0123456789.json');
  });

  test('serves manifest and teaching-index JSON missing in ASSETS with must-revalidate headers', async () => {
    const assetsFetch = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const r2 = createMemoryR2({
      'vocabulary-resources/manifest.json': { payload: '{"version":1,"books":[]}' },
      'vocabulary-resources/teaching-index.1234567890abcdef.json': { payload: '{"version":1,"units":[]}' },
    });

    for (const path of [
      '/vocabulary-resources/manifest.json',
      '/vocabulary-resources/teaching-index.1234567890abcdef.json',
    ]) {
      const response = await onRequest({
        request: new Request(`https://fieldbook.test${path}`),
        env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=0, must-revalidate');
      expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }
  });

  test('HEAD requests use head() or cancel R2 stream cleanly with 200 and headers', async () => {
    const assetsFetch = vi.fn(async () => new Response(null, { status: 404 }));
    const key = 'vocabulary-resources/entries/b.0123456789abcdef.json';
    const r2WithHead = createMemoryR2({
      [key]: { payload: '{"entries":[]}', etag: '"head-etag"' },
    });

    const headResponse = await onRequest({
      request: new Request(`https://fieldbook.test/${key}`, { method: 'HEAD' }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2WithHead },
    });

    expect(headResponse.status).toBe(200);
    expect(headResponse.body).toBeNull();
    expect(headResponse.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(headResponse.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(headResponse.headers.get('ETag')).toBe('"head-etag"');
    expect(r2WithHead.head).toHaveBeenCalledWith(key);

    // Fallback when R2 bucket exposes get() without head(): stream body must be cancelled cleanly
    const r2GetOnly = createMemoryR2({
      [key]: { payload: '{"entries":[]}', etag: '"get-etag"' },
    });
    const getOnlyResponse = await onRequest({
      request: new Request(`https://fieldbook.test/${key}`, { method: 'HEAD' }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: { get: r2GetOnly.get } },
    });

    expect(getOnlyResponse.status).toBe(200);
    expect(getOnlyResponse.body).toBeNull();
    expect(getOnlyResponse.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(r2GetOnly.get).toHaveBeenCalledWith(key);
    expect(r2GetOnly.cancelledKeys).toEqual([key]);
  });

  test('returns 404 when asset is absent from both ASSETS and R2 or when R2 binding is missing', async () => {
    const assetsFetch = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const r2 = createMemoryR2({});

    const missingInR2 = await onRequest({
      request: new Request('https://fieldbook.test/vocabulary-resources/entries/missing.json'),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });
    expect(missingInR2.status).toBe(404);
    expect(missingInR2.headers.get('Cache-Control')).toBe('no-store');
    expect(missingInR2.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const noR2Binding = await onRequest({
      request: new Request('https://fieldbook.test/vocabulary-resources/entries/missing.json'),
      env: { ASSETS: { fetch: assetsFetch } },
    });
    expect(noR2Binding.status).toBe(404);
    expect(noR2Binding.headers.get('Cache-Control')).toBe('no-store');
  });

  test('rejects unsupported HTTP methods with 405 and Allow: GET, HEAD', async () => {
    const assetsFetch = vi.fn();
    const r2 = createMemoryR2({});
    const response = await onRequest({
      request: new Request('https://fieldbook.test/vocabulary-resources/manifest.json', { method: 'POST' }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });

    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD');
    expect(assetsFetch).not.toHaveBeenCalled();
    expect(r2.get).not.toHaveBeenCalled();
    expect(r2.head).not.toHaveBeenCalled();
  });

  test.each([
    '/vocabulary-resources/../secret.json',
    '/vocabulary-resources/entries/../../secret.json',
    '/vocabulary-resources//manifest.json',
    '/vocabulary-resources/./manifest.json',
    '/vocabulary-resources/entries/',
    '/vocabulary-resources/secret.txt',
    '/vocabulary-resources/index.html',
    '/vocabulary-resources/%ZZ.json',
    '/vocabulary-resources/%2e%2e/secret.json',
  ])('rejects path traversal and malformed path %s before touching ASSETS or R2', async invalidPath => {
    const assetsFetch = vi.fn(async () => new Response('unexpected', { status: 500 }));
    const r2 = createMemoryR2({});
    // Override request.url so the WHATWG Request constructor does not strip /./ or /../ before onRequest sees it.
    const request = new Request('https://fieldbook.test/vocabulary-resources/placeholder.json');
    Object.defineProperty(request, 'url', { value: `https://fieldbook.test${invalidPath}` });
    const response = await onRequest({
      request,
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });

    expect([400, 404]).toContain(response.status);
    expect(assetsFetch).not.toHaveBeenCalled();
    expect(r2.get).not.toHaveBeenCalled();
    expect(r2.head).not.toHaveBeenCalled();
  });
});
