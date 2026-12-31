import { archiveMember, vocabularyArchivePath } from '../../scripts/vocabularyArchive';

type AssetsBinding = {
  fetch: (input: Request | string) => Promise<Response>;
};

type R2Object = {
  httpEtag?: string;
  size?: number;
  body?: ReadableStream<Uint8Array> | null;
};

type R2ObjectBody = {
  body: ReadableStream<Uint8Array> | null;
  httpEtag?: string;
  size?: number;
};

type R2BucketBinding = {
  head?: (key: string) => Promise<R2Object | null>;
  get: (key: string) => Promise<R2ObjectBody | null>;
};

type Environment = {
  ASSETS?: AssetsBinding;
  VOCABULARY_RESOURCES?: R2BucketBinding;
};

const VALID_RESOURCE_PATH = /^\/vocabulary-resources\/[a-zA-Z0-9._/-]+\.json$/;
const RAW_URL_PATH = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]+([^?#]*)(?:[?#].*)?$/;
const HASHED_RESOURCE_PACK = /\.[0-9a-f]{8,}\.json$/;
const REVALIDATE = 'public, max-age=0, must-revalidate';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const CONDITIONAL_HEADERS = [
  'if-none-match',
  'if-modified-since',
  'if-match',
  'if-unmodified-since',
  'if-range',
];

function matchesIfNoneMatch(ifNoneMatch: string | null, etag: string | null | undefined): boolean {
  if (!ifNoneMatch || !etag) return false;
  const trimmed = ifNoneMatch.trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;
  const normalize = (tag: string) => tag.trim().replace(/^W\//, '');
  const target = normalize(etag);
  const tags = trimmed.match(/\*|(?:W\/)?"(?:[^"\\]|\\.)*"/g);
  if (!tags) return normalize(trimmed) === target;
  return tags.some(tag => tag === '*' || normalize(tag) === target);
}

async function cancelBody(body: ReadableStream<Uint8Array> | null | undefined): Promise<void> {
  if (!body) return;
  try {
    await body.cancel?.();
  } catch {
    /* Ignore stream cancellation failures on unconsumed responses. */
  }
}

function hasControlOrBackslash(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

function errorResponse(status: number, extraHeaders?: Record<string, string>): Response {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function parseValidatedUrl(requestUrl: string): URL | null {
  if (typeof requestUrl !== 'string' || hasControlOrBackslash(requestUrl)) {
    return null;
  }
  const rawMatch = RAW_URL_PATH.exec(requestUrl);
  if (!rawMatch) {
    return null;
  }
  const rawPathname = rawMatch[1];
  if (rawPathname.includes('..') || rawPathname.includes('//') || rawPathname.includes('/./')) {
    return null;
  }
  if (!VALID_RESOURCE_PATH.test(rawPathname)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return null;
  }
  if (parsed.pathname !== rawPathname || !VALID_RESOURCE_PATH.test(parsed.pathname)) {
    return null;
  }
  return parsed;
}

export async function onRequest({ request, env }: { request: Request; env: Environment }): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errorResponse(405, { Allow: 'GET, HEAD' });
  }

  const parsedUrl = parseValidatedUrl(request.url);
  if (!parsedUrl) {
    return errorResponse(400);
  }
  const pathname = parsedUrl.pathname;

  if (env.ASSETS) {
    const assetHeaders = new Headers(request.headers);
    for (const header of CONDITIONAL_HEADERS) {
      assetHeaders.delete(header);
    }
    const assetRequest = new Request(parsedUrl.href, {
      method: request.method,
      headers: assetHeaders,
    });
    const assetResponse = await env.ASSETS.fetch(assetRequest);
    const contentType = assetResponse?.headers?.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (assetResponse && assetResponse.ok && contentType === 'application/json') {
      const etag = assetResponse.headers.get('etag');
      if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) {
        await cancelBody(assetResponse.body);
        const notModifiedHeaders = new Headers();
        if (etag) notModifiedHeaders.set('ETag', etag);
        const cacheControl = assetResponse.headers.get('cache-control');
        if (cacheControl) notModifiedHeaders.set('Cache-Control', cacheControl);
        const vary = assetResponse.headers.get('vary');
        if (vary) notModifiedHeaders.set('Vary', vary);
        notModifiedHeaders.set('X-Content-Type-Options', assetResponse.headers.get('x-content-type-options') || 'nosniff');
        return new Response(null, { status: 304, headers: notModifiedHeaders });
      }
      return assetResponse;
    }
    await cancelBody(assetResponse?.body);

    const archive = vocabularyArchivePath(pathname);
    if (archive) {
      // Never pass a user's Range, cookies or conditional headers to the
      // shared archive. Apply validators to the individual resource instead.
      const response = await env.ASSETS.fetch(new Request(new URL(archive, parsedUrl)));
      if (response.status === 200 && response.headers.get('content-type')?.startsWith('application/octet-stream')) {
        const member = archiveMember(await response.arrayBuffer(), pathname);
        if (member) {
          const etag = `"${pathname.split('.').at(-2)}"`;
          const headers = {
            'Cache-Control': IMMUTABLE,
            'Content-Type': 'application/json; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            ETag: etag,
          };
          if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) {
            return new Response(null, { status: 304, headers });
          }
          return new Response(request.method === 'HEAD' ? null : member, { headers });
        }
      } else {
        await cancelBody(response.body);
      }
    }
  }

  const bucket = env.VOCABULARY_RESOURCES;
  if (!bucket) {
    return errorResponse(404);
  }

  const key = pathname.slice(1);
  let object: R2Object | null;
  if (request.method === 'HEAD') {
    if (typeof bucket.head === 'function') {
      object = await bucket.head(key);
    } else {
      const fetched = await bucket.get(key);
      if (fetched?.body) {
        try {
          await fetched.body.cancel?.();
        } catch {
          /* Ensure unconsumed R2 streams never leak on HEAD fallback. */
        }
      }
      object = fetched;
    }
  } else {
    object = await bucket.get(key);
  }

  if (!object) {
    return errorResponse(404);
  }

  const subpath = pathname.slice('/vocabulary-resources/'.length);
  const isDiscoveryManifest = subpath.startsWith('manifest.') || subpath.startsWith('teaching-index.');
  const isContentAddressed = HASHED_RESOURCE_PACK.test(subpath);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': isDiscoveryManifest || !isContentAddressed ? REVALIDATE : IMMUTABLE,
  };
  if (object.httpEtag) {
    headers.ETag = object.httpEtag;
  }

  if (matchesIfNoneMatch(request.headers.get('if-none-match'), object.httpEtag)) {
    await cancelBody(object.body);
    return new Response(null, {
      status: 304,
      headers: {
        ETag: object.httpEtag!,
        'Cache-Control': headers['Cache-Control'],
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  return new Response(request.method === 'HEAD' ? null : (object.body ?? null), {
    status: 200,
    headers,
  });
}
