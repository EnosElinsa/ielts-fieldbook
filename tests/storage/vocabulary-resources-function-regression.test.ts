import { describe, expect, test, vi } from 'vitest';
import { onRequest } from '../../functions/vocabulary-resources/[[path]]';

function createMemoryR2(entries: Record<string, { payload: string; etag?: string }>) {
  const get = vi.fn(async (key: string) => {
    const item = entries[key];
    if (!item) return null;
    const encoded = new TextEncoder().encode(item.payload);
    return {
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoded);
          controller.close();
        },
      }),
      ...(item.etag ? { httpEtag: item.etag } : {}),
    };
  });
  const head = vi.fn(async (key: string) => {
    const item = entries[key];
    if (!item) return null;
    return item.etag ? { httpEtag: item.etag } : {};
  });
  return { get, head };
}

describe('vocabulary-resources Pages Function regression checks', () => {
  test('does not leak SPA HTML fallback from ASSETS and still falls back to R2', async () => {
    let htmlFallbackCancelled = false;
    const assetsFetch = vi.fn(async () => new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('<!doctype html><html><body>SPA</body></html>'));
          controller.close();
        },
        cancel() {
          htmlFallbackCancelled = true;
        },
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      },
    ));

    const key = 'vocabulary-resources/entries/historical.1234567890abcdef.json';
    const r2 = createMemoryR2({
      [key]: { payload: '{"version":1,"historical":true}', etag: '"hist-1"' },
    });

    const hitResponse = await onRequest({
      request: new Request(`https://fieldbook.test/${key}`),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });

    expect(hitResponse.status).toBe(200);
    expect(hitResponse.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(await hitResponse.json()).toEqual({ version: 1, historical: true });
    expect(r2.get).toHaveBeenCalledWith(key);
    expect(htmlFallbackCancelled).toBe(true);

    const missResponse = await onRequest({
      request: new Request('https://fieldbook.test/vocabulary-resources/entries/missing.1234567890abcdef.json'),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });

    expect(missResponse.status).toBe(404);
    expect(missResponse.headers.get('Cache-Control')).toBe('no-store');
    expect(missResponse.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  test.each([
    '/vocabulary-resources\\secret.json',
    '/vocabulary-resources/manifest.json\0',
    '/vocabulary-resources/manifest.json\t',
    '/vocabulary-resources/manifest.json\n',
  ])('rejects raw path %j with 400 before URL normalization or backend lookup', async rawPath => {
    const assetsFetch = vi.fn(async () => new Response('{"leaked":true}', {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }));
    const r2 = createMemoryR2({
      'vocabulary-resources/secret.json': { payload: '{"secret":true}' },
      'vocabulary-resources/manifest.json': { payload: '{"version":1}' },
    });

    const request = new Request('https://fieldbook.test/vocabulary-resources/placeholder.json');
    Object.defineProperty(request, 'url', { value: `https://fieldbook.test${rawPath}` });
    const response = await onRequest({
      request,
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });

    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(assetsFetch).not.toHaveBeenCalled();
    expect(r2.get).not.toHaveBeenCalled();
    expect(r2.head).not.toHaveBeenCalled();
  });

  test('strips conditional headers before ASSETS fetch so manifest 304 never falls back to R2 404', async () => {
    const manifestUrl = 'https://fieldbook.test/vocabulary-resources/manifest.1234567890abcdef.json';
    let cancelledBodies = 0;
    const assetsFetch = vi.fn(async (input: Request | string) => {
      const req = input instanceof Request ? input : new Request(input);
      if (req.headers.has('If-None-Match') || req.headers.has('If-Modified-Since')) {
        return new Response(null, { status: 304, headers: { ETag: '"m1"' } });
      }
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"version":1,"current":true}'));
            controller.close();
          },
          cancel() {
            cancelledBodies += 1;
          },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=0, must-revalidate',
            ETag: '"m1"',
          },
        },
      );
    });
    const r2 = createMemoryR2({});

    // Matching If-None-Match returns 304 and cancels the unconsumed 200 body without touching R2
    const notModified = await onRequest({
      request: new Request(manifestUrl, {
        headers: {
          'If-None-Match': '"m1"',
          'If-Modified-Since': 'Wed, 21 Oct 2026 07:28:00 GMT',
        },
      }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });
    expect(notModified.status).toBe(304);
    expect(notModified.body).toBeNull();
    expect(notModified.headers.get('ETag')).toBe('"m1"');
    expect(cancelledBodies).toBe(1);
    expect(r2.get).not.toHaveBeenCalled();
    expect(r2.head).not.toHaveBeenCalled();

    // Mismatched If-None-Match serves 200 JSON without falling back to R2
    const staleEtag = await onRequest({
      request: new Request(manifestUrl, {
        headers: {
          'If-None-Match': '"old"',
          'If-Modified-Since': 'Wed, 21 Oct 2026 07:28:00 GMT',
        },
      }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });
    expect(staleEtag.status).toBe(200);
    expect(staleEtag.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(await staleEtag.json()).toEqual({ version: 1, current: true });
    expect(r2.get).not.toHaveBeenCalled();
    expect(r2.head).not.toHaveBeenCalled();

    // If-Modified-Since alone serves 200 JSON without falling back to R2
    const modifiedSinceOnly = await onRequest({
      request: new Request(manifestUrl, {
        headers: { 'If-Modified-Since': 'Wed, 21 Oct 2026 07:28:00 GMT' },
      }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });
    expect(modifiedSinceOnly.status).toBe(200);
    expect(await modifiedSinceOnly.json()).toEqual({ version: 1, current: true });
    expect(r2.get).not.toHaveBeenCalled();
    expect(r2.head).not.toHaveBeenCalled();
  });

  test('conditional request for historical or missing asset ignores SPA HTML fallback and falls back to R2 or 404', async () => {
    let htmlCancelled = 0;
    const assetsFetch = vi.fn(async (input: Request | string) => {
      const req = input instanceof Request ? input : new Request(input);
      if (req.headers.has('If-None-Match') || req.headers.has('If-Modified-Since')) {
        return new Response(null, { status: 304, headers: { ETag: '"spa-index"' } });
      }
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('<!doctype html><html><body>SPA</body></html>'));
            controller.close();
          },
          cancel() {
            htmlCancelled += 1;
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        },
      );
    });

    const key = 'vocabulary-resources/entries/historical.abcdef0123456789.json';
    const r2 = createMemoryR2({
      [key]: { payload: '{"version":1,"historical":true}', etag: '"hist-2"' },
    });

    const r2Hit = await onRequest({
      request: new Request(`https://fieldbook.test/${key}`, {
        headers: {
          'If-None-Match': '"spa-index"',
          'If-Modified-Since': 'Wed, 21 Oct 2026 07:28:00 GMT',
        },
      }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });
    expect(r2Hit.status).toBe(200);
    expect(r2Hit.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(await r2Hit.json()).toEqual({ version: 1, historical: true });
    expect(r2.get).toHaveBeenCalledWith(key);
    expect(htmlCancelled).toBe(1);

    const r2Miss = await onRequest({
      request: new Request('https://fieldbook.test/vocabulary-resources/entries/absent.abcdef0123456789.json', {
        headers: { 'If-None-Match': '"spa-index"' },
      }),
      env: { ASSETS: { fetch: assetsFetch }, VOCABULARY_RESOURCES: r2 },
    });
    expect(r2Miss.status).toBe(404);
    expect(r2Miss.headers.get('Cache-Control')).toBe('no-store');
    expect(r2Miss.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(htmlCancelled).toBe(2);
  });
});
