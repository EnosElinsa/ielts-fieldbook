import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
// @ts-expect-error ESM script module without declaration file
import * as offloadModule from '../../scripts/offload-vocabulary-resources.mjs';

interface OffloadEntry {
  url: string;
  key: string;
  subpath: string;
  bytes: Uint8Array;
  byteLength: number;
  sha256: string;
  scope: 'current' | 'historical';
  cacheControl: string;
}

interface ParsedCliOptions {
  dryRun: boolean;
  upload: boolean;
  all: boolean;
  exportDir?: string;
  manifest?: string;
  bucket: string;
  concurrency: number;
  checkpoint?: string;
  headSkip: boolean;
  help: boolean;
}

interface UploadSummary {
  total: number;
  uploaded: number;
  skipped: number;
  headSkipped: number;
  checkpointSkipped: number;
  failed: number;
  uploadedBytes: number;
  totalBytes: number;
  elapsedMs: number;
  mode: 's3' | 'rest';
}

interface OffloadApi {
  parseArgs: (argv: string[]) => ParsedCliOptions;
  cacheControlForResource: (subpath: string) => string;
  assertValidBucketName: (bucket: string) => string;
  assertValidAccountId: (accountId: string) => string;
  assertValidObjectKey: (key: string) => string;
  encodePathSegments: (key: string) => string;
  computeMd5Hex: (bytes: Uint8Array) => string;
  buildR2RestUrl: (accountId: string, bucket: string, key: string, baseUrl?: string) => string;
  buildR2S3Url: (accountId: string, bucket: string, key: string, baseUrl?: string) => string;
  signAwsSigV4: (params: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    payloadSha256?: string;
    accessKeyId: string;
    secretAccessKey: string;
    region?: string;
    service?: string;
    now?: Date;
  }) => Record<string, string>;
  resolveR2TransportConfig: (
    env?: Record<string, string | undefined>,
    overrides?: Record<string, unknown>,
  ) => Record<string, unknown>;
  shouldSkipFromHead: (response: Response, entry: OffloadEntry) => boolean;
  parseRetryAfterMs: (headerValue: string | null, nowMs?: number) => number;
  computeRetryDelayMs: (params: {
    attempt: number;
    retryAfterMs?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    random?: () => number;
  }) => number;
  uploadEntriesToR2: (
    entries: OffloadEntry[],
    bucket: string,
    options?: Record<string, unknown>,
  ) => Promise<UploadSummary>;
}

const offload = offloadModule as OffloadApi;

const tempDirs: string[] = [];
const activeServers: http.Server[] = [];

afterEach(async () => {
  await Promise.all(
    activeServers.splice(0).map(
      server => new Promise<void>(resolve => server.close(() => resolve())),
    ),
  );
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempDir(prefix = 'fieldbook-offload-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeEntry(name: string, payload: unknown, scope: 'current' | 'historical' = 'historical'): OffloadEntry {
  const text = JSON.stringify(payload);
  const bytes = Buffer.from(text, 'utf8');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const shortHash = sha256.slice(0, 16);
  const subpath = `${name}.${shortHash}.json`;
  const url = `/vocabulary-resources/${subpath}`;
  return {
    url,
    key: url.slice(1),
    subpath,
    bytes,
    byteLength: bytes.byteLength,
    sha256,
    scope,
    cacheControl: offload.cacheControlForResource(subpath),
  };
}

interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

async function startMockServer(
  handler: (req: RecordedRequest, res: http.ServerResponse) => void | Promise<void>,
): Promise<{ baseUrl: string; requests: RecordedRequest[] }> {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const recorded: RecordedRequest = {
        method: req.method || 'GET',
        url: req.url || '/',
        headers: req.headers,
        body: Buffer.concat(chunks),
      };
      requests.push(recorded);
      Promise.resolve(handler(recorded, res)).catch(error => {
        res.statusCode = 500;
        res.end(error instanceof Error ? error.message : String(error));
      });
    });
  });
  activeServers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind local mock HTTP server');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
  };
}

function verifySigV4Request(
  req: RecordedRequest,
  accessKeyId: string,
  secretAccessKey: string,
): boolean {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('AWS4-HMAC-SHA256 ')) return false;
  const match = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=([a-f0-9]{64})$/.exec(auth);
  if (!match) return false;
  const [, keyId, dateStamp, region, service, signedHeadersStr, signature] = match;
  if (keyId !== accessKeyId) return false;
  const signedHeaders = signedHeadersStr.split(';');
  const canonicalHeaders = signedHeaders
    .map(name => `${name}:${String(req.headers[name] ?? '').trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const parsed = new URL(req.url, `http://${req.headers.host}`);
  const payloadHash = String(req.headers['x-amz-content-sha256'] ?? '');
  const canonicalRequest = [
    req.method.toUpperCase(),
    parsed.pathname || '/',
    '',
    canonicalHeaders,
    signedHeadersStr,
    payloadHash,
  ].join('\n');
  const amzDate = String(req.headers['x-amz-date'] ?? '');
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');
  const kDate = createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest();
  const kRegion = createHmac('sha256', kDate).update(region).digest();
  const kService = createHmac('sha256', kRegion).update(service).digest();
  const kSigning = createHmac('sha256', kService).update('aws4_request').digest();
  const expectedSig = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return expectedSig === signature;
}

describe('offload-vocabulary-resources R2 HTTP/S3 uploader', () => {
  test('parses CLI concurrency, checkpoint and --no-head-skip flags with strict validation', () => {
    const defaults = offload.parseArgs([]);
    expect(defaults.dryRun).toBe(true);
    expect(defaults.concurrency).toBe(16);
    expect(defaults.headSkip).toBe(true);
    expect(defaults.checkpoint).toBeUndefined();

    const parsed = offload.parseArgs([
      '--upload',
      '--concurrency',
      '32',
      '--checkpoint=/tmp/r2-checkpoint.jsonl',
      '--no-head-skip',
      '--bucket=custom-bucket-01',
    ]);
    expect(parsed.upload).toBe(true);
    expect(parsed.dryRun).toBe(false);
    expect(parsed.concurrency).toBe(32);
    expect(parsed.checkpoint).toBe('/tmp/r2-checkpoint.jsonl');
    expect(parsed.headSkip).toBe(false);
    expect(parsed.bucket).toBe('custom-bucket-01');

    expect(() => offload.parseArgs(['--concurrency', '0'])).toThrow(/between 1 and 64/);
    expect(() => offload.parseArgs(['--concurrency=65'])).toThrow(/between 1 and 64/);
    expect(() => offload.parseArgs(['--concurrency', 'abc'])).toThrow(/integer/);
    expect(() => offload.parseArgs(['--checkpoint'])).toThrow(/--checkpoint requires/);
  });

  test('validates bucket names, account IDs and object keys and encodes path segments safely', () => {
    expect(offload.assertValidBucketName('ielts-fieldbook-vocabulary-resources')).toBe('ielts-fieldbook-vocabulary-resources');
    expect(() => offload.assertValidBucketName('Bad_Bucket')).toThrow(/Invalid R2 bucket name/);
    expect(() => offload.assertValidBucketName('ab')).toThrow(/Invalid R2 bucket name/);

    expect(() => offload.assertValidAccountId('../escape')).toThrow(/CLOUDFLARE_ACCOUNT_ID/);
    expect(() => offload.assertValidAccountId('acct/slash')).toThrow(/CLOUDFLARE_ACCOUNT_ID/);

    expect(offload.encodePathSegments('vocabulary-resources/teaching/dir name/pack+1.json')).toBe(
      'vocabulary-resources/teaching/dir%20name/pack%2B1.json',
    );
    for (const badKey of ['../secret.json', 'a//b.json', '/leading.json', 'trailing/', 'a\\b.json', 'a?q=1', 'a#frag', 'a\nb']) {
      expect(() => offload.encodePathSegments(badKey)).toThrow(/Invalid R2 object key/);
    }

    expect(offload.buildR2RestUrl('acct123', 'my-bucket', 'vocabulary-resources/groups/g.json')).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct123/r2/buckets/my-bucket/objects/vocabulary-resources/groups/g.json',
    );
    expect(offload.buildR2S3Url('acct123', 'my-bucket', 'vocabulary-resources/groups/g.json')).toBe(
      'https://acct123.r2.cloudflarestorage.com/my-bucket/vocabulary-resources/groups/g.json',
    );
  });

  test('bounds in-flight HTTP upload concurrency and sets REST API v4 headers', async () => {
    const entries = Array.from({ length: 14 }, (_, index) => makeEntry(`groups/g-${index}`, { index, words: ['alpha', 'beta'] }));
    const manifestEntry = makeEntry('manifest', { version: 1 });
    entries.unshift(manifestEntry);

    let inFlight = 0;
    let maxInFlight = 0;
    const stored = new Map<string, { body: Buffer; headers: http.IncomingHttpHeaders }>();

    const { baseUrl } = await startMockServer(async (req, res) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(resolve => setTimeout(resolve, 15));
      try {
        expect(req.headers.authorization).toBe('Bearer super-secret-cf-token');
        const prefix = '/client/v4/accounts/acct-001/r2/buckets/test-bucket/objects/';
        expect(req.url.startsWith(prefix)).toBe(true);
        const key = decodeURIComponent(req.url.slice(prefix.length));
        if (req.method === 'HEAD') {
          res.statusCode = 404;
          res.end();
          return;
        }
        if (req.method === 'PUT') {
          stored.set(key, { body: req.body, headers: req.headers });
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ success: true }));
          return;
        }
        res.statusCode = 405;
        res.end();
      } finally {
        inFlight -= 1;
      }
    });

    const logs: string[] = [];
    const summary = await offload.uploadEntriesToR2(entries, 'test-bucket', {
      concurrency: 4,
      mode: 'rest',
      accountId: 'acct-001',
      apiToken: 'super-secret-cf-token',
      restBaseUrl: baseUrl,
      progressIntervalMs: 0,
      log: (line: string) => logs.push(line),
    });

    expect(summary.mode).toBe('rest');
    expect(summary.uploaded).toBe(entries.length);
    expect(summary.skipped).toBe(0);
    expect(summary.failed).toBe(0);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(stored.size).toBe(entries.length);

    const savedManifest = stored.get(manifestEntry.key)!;
    expect(savedManifest.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(savedManifest.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(savedManifest.headers['x-amz-meta-sha256']).toBeUndefined();
    expect(savedManifest.body.equals(manifestEntry.bytes)).toBe(true);

    const savedGroup = stored.get(entries[1].key)!;
    expect(savedGroup.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    expect(logs.some(line => line.includes('uploaded=15') && line.includes('skipped=0') && line.includes('failed=0') && line.includes('100.0%') && line.includes('MiB/s'))).toBe(true);
    expect(logs.join('\n')).not.toContain('super-secret-cf-token');
  });

  test('signs S3 SigV4 HEAD and PUT requests cleanly with x-amz-content-sha256 and x-amz-meta-sha256', async () => {
    const entry = makeEntry('teaching/entries/shard-0', { term: 'resilient' });
    const accessKeyId = 'AKIA_TEST_KEY';
    const secretAccessKey = 'SECRET_TEST_KEY_VALUE';

    const { baseUrl, requests } = await startMockServer((req, res) => {
      expect(verifySigV4Request(req, accessKeyId, secretAccessKey)).toBe(true);
      expect(req.url).toBe(`/s3-bucket/${entry.key}`);
      if (req.method === 'HEAD') {
        expect(req.headers['x-amz-content-sha256']).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
        res.statusCode = 404;
        res.end();
        return;
      }
      if (req.method === 'PUT') {
        expect(req.headers['x-amz-content-sha256']).toBe(entry.sha256);
        expect(req.headers['x-amz-meta-sha256']).toBe(entry.sha256);
        expect(req.headers['content-type']).toBe('application/json; charset=utf-8');
        expect(req.headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect(Number(req.headers['content-length'])).toBe(entry.byteLength);
        expect(req.body.equals(entry.bytes)).toBe(true);
        res.statusCode = 200;
        res.setHeader('ETag', `"${offload.computeMd5Hex(entry.bytes)}"`);
        res.end();
      }
    });

    const summary = await offload.uploadEntriesToR2([entry], 's3-bucket', {
      mode: 's3',
      accountId: 'acct-s3',
      accessKeyId,
      secretAccessKey,
      s3BaseUrl: baseUrl,
      progressIntervalMs: 0,
      log: () => {},
    });

    expect(summary.mode).toBe('s3');
    expect(summary.uploaded).toBe(1);
    expect(requests.map(r => r.method)).toEqual(['HEAD', 'PUT']);
  });

  test('verifies HEAD-skip rules (x-amz-meta-sha256, MD5 ETag, never SHA-256 ETag, 405/501 fallback) and --no-head-skip', async () => {
    const entryMetaMatch = makeEntry('groups/meta-match', { id: 1 });
    const entryMd5Match = makeEntry('groups/md5-match', { id: 2 });
    const entryShaAsEtag = makeEntry('groups/sha-etag', { id: 3 });
    const entryMultipartEtag = makeEntry('groups/multipart-etag', { id: 4 });
    const entryMetaMismatch = makeEntry('groups/meta-mismatch', { id: 5 });
    const entryLengthMismatch = makeEntry('groups/len-mismatch', { id: 6 });
    const entryHead405 = makeEntry('groups/head-405', { id: 7 });
    const entryHead501 = makeEntry('groups/head-501', { id: 8 });

    const putKeys: string[] = [];
    const headKeys: string[] = [];

    const { baseUrl } = await startMockServer((req, res) => {
      const prefix = '/s3-bucket/';
      const key = req.url.slice(prefix.length);
      if (req.method === 'HEAD') {
        headKeys.push(key);
        if (key === entryMetaMatch.key) {
          res.statusCode = 200;
          res.setHeader('Content-Length', String(entryMetaMatch.byteLength));
          res.setHeader('x-amz-meta-sha256', entryMetaMatch.sha256);
          res.end();
          return;
        }
        if (key === entryMd5Match.key) {
          res.statusCode = 200;
          res.setHeader('Content-Length', String(entryMd5Match.byteLength));
          res.setHeader('ETag', `"${offload.computeMd5Hex(entryMd5Match.bytes)}"`);
          res.end();
          return;
        }
        if (key === entryShaAsEtag.key) {
          res.statusCode = 200;
          res.setHeader('Content-Length', String(entryShaAsEtag.byteLength));
          res.setHeader('ETag', `"${entryShaAsEtag.sha256}"`);
          res.end();
          return;
        }
        if (key === entryMultipartEtag.key) {
          res.statusCode = 200;
          res.setHeader('Content-Length', String(entryMultipartEtag.byteLength));
          res.setHeader('ETag', `"${offload.computeMd5Hex(entryMultipartEtag.bytes)}-2"`);
          res.end();
          return;
        }
        if (key === entryMetaMismatch.key) {
          res.statusCode = 200;
          res.setHeader('Content-Length', String(entryMetaMismatch.byteLength));
          res.setHeader('x-amz-meta-sha256', '0'.repeat(64));
          res.setHeader('ETag', `"${offload.computeMd5Hex(entryMetaMismatch.bytes)}"`);
          res.end();
          return;
        }
        if (key === entryLengthMismatch.key) {
          res.statusCode = 200;
          res.setHeader('Content-Length', String(entryLengthMismatch.byteLength + 10));
          res.setHeader('x-amz-meta-sha256', entryLengthMismatch.sha256);
          res.end();
          return;
        }
        if (key === entryHead405.key) {
          res.statusCode = 405;
          res.end();
          return;
        }
        if (key === entryHead501.key) {
          res.statusCode = 501;
          res.end();
          return;
        }
      }
      if (req.method === 'PUT') {
        putKeys.push(key);
        res.statusCode = 200;
        res.end();
      }
    });

    const summary = await offload.uploadEntriesToR2(
      [
        entryMetaMatch,
        entryMd5Match,
        entryShaAsEtag,
        entryMultipartEtag,
        entryMetaMismatch,
        entryLengthMismatch,
        entryHead405,
        entryHead501,
      ],
      's3-bucket',
      {
        concurrency: 2,
        mode: 's3',
        accountId: 'acct-head',
        accessKeyId: 'KEY',
        secretAccessKey: 'SECRET',
        s3BaseUrl: baseUrl,
        progressIntervalMs: 0,
        log: () => {},
      },
    );

    expect(summary.headSkipped).toBe(2);
    expect(summary.skipped).toBe(2);
    expect(summary.uploaded).toBe(6);
    expect(putKeys.sort()).toEqual([
      entryShaAsEtag.key,
      entryMultipartEtag.key,
      entryMetaMismatch.key,
      entryLengthMismatch.key,
      entryHead405.key,
      entryHead501.key,
    ].sort());

    headKeys.length = 0;
    putKeys.length = 0;
    const noHeadSummary = await offload.uploadEntriesToR2([entryMetaMatch], 's3-bucket', {
      headSkip: false,
      mode: 's3',
      accountId: 'acct-head',
      accessKeyId: 'KEY',
      secretAccessKey: 'SECRET',
      s3BaseUrl: baseUrl,
      progressIntervalMs: 0,
      log: () => {},
    });
    expect(headKeys).toEqual([]);
    expect(putKeys).toEqual([entryMetaMatch.key]);
    expect(noHeadSummary.uploaded).toBe(1);
  });

  test('retries 429 with Retry-After and 503 with exponential backoff + jitter, and redacts secrets on error', async () => {
    const entry = makeEntry('groups/flaky', { retry: true });
    let putAttempts = 0;

    const { baseUrl } = await startMockServer((req, res) => {
      if (req.method === 'HEAD') {
        res.statusCode = 404;
        res.end();
        return;
      }
      putAttempts += 1;
      if (putAttempts === 1) {
        res.statusCode = 429;
        res.setHeader('Retry-After', '1');
        res.end('rate limited');
        return;
      }
      if (putAttempts === 2) {
        res.statusCode = 503;
        res.end('temporary outage');
        return;
      }
      res.statusCode = 200;
      res.end();
    });

    const sleepDelays: number[] = [];
    const summary = await offload.uploadEntriesToR2([entry], 'retry-bucket', {
      mode: 'rest',
      accountId: 'acct-retry',
      apiToken: 'VERY_SECRET_TOKEN_12345',
      restBaseUrl: baseUrl,
      baseDelayMs: 50,
      maxDelayMs: 5_000,
      random: () => 0.5,
      sleep: async (ms: number) => {
        sleepDelays.push(ms);
      },
      progressIntervalMs: 0,
      log: () => {},
    });

    expect(summary.uploaded).toBe(1);
    expect(putAttempts).toBe(3);
    expect(sleepDelays).toEqual([1000, 125]);

    const alwaysFail = makeEntry('groups/always-503', { fail: true });
    const { baseUrl: failUrl } = await startMockServer((req, res) => {
      if (req.method === 'HEAD') {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = 503;
      res.end('down');
    });

    await expect(
      offload.uploadEntriesToR2([alwaysFail], 'retry-bucket', {
        mode: 'rest',
        accountId: 'acct-retry',
        apiToken: 'VERY_SECRET_TOKEN_12345',
        restBaseUrl: failUrl,
        maxAttempts: 3,
        baseDelayMs: 1,
        sleep: async () => {},
        progressIntervalMs: 0,
        log: () => {},
      }),
    ).rejects.toThrow(/HTTP 503/);

    try {
      await offload.uploadEntriesToR2([alwaysFail], 'retry-bucket', {
        mode: 'rest',
        accountId: 'acct-retry',
        apiToken: 'VERY_SECRET_TOKEN_12345',
        restBaseUrl: failUrl,
        maxAttempts: 2,
        baseDelayMs: 1,
        sleep: async () => {},
        progressIntervalMs: 0,
        log: () => {},
      });
    } catch (error) {
      expect(error instanceof Error ? error.message : String(error)).not.toContain('VERY_SECRET_TOKEN_12345');
    }
  });

  test('persists JSONL checkpoint entries and skips verified keys on resume while re-uploading changed hashes', async () => {
    const tempDir = createTempDir();
    const checkpointPath = path.join(tempDir, 'nested', 'upload-checkpoint.jsonl');

    const entry1 = makeEntry('groups/one', { n: 1 });
    const entry2 = makeEntry('groups/two', { n: 2 });
    const entry3 = makeEntry('groups/three', { n: 3 });

    let failEntry3 = true;
    const requestedKeys: string[] = [];

    const { baseUrl } = await startMockServer((req, res) => {
      const key = req.url.slice('/cp-bucket/'.length);
      requestedKeys.push(`${req.method}:${key}`);
      if (req.method === 'HEAD') {
        res.statusCode = 404;
        res.end();
        return;
      }
      if (req.method === 'PUT') {
        if (key === entry3.key && failEntry3) {
          res.statusCode = 403;
          res.end('forbidden temporarily');
          return;
        }
        res.statusCode = 200;
        res.end();
      }
    });

    await expect(
      offload.uploadEntriesToR2([entry1, entry2, entry3], 'cp-bucket', {
        concurrency: 1,
        checkpoint: checkpointPath,
        mode: 's3',
        accountId: 'acct-cp',
        accessKeyId: 'KEY',
        secretAccessKey: 'SECRET',
        s3BaseUrl: baseUrl,
        progressIntervalMs: 0,
        log: () => {},
      }),
    ).rejects.toThrow(/failed for 1 of 3/);

    const checkpointLines = fs.readFileSync(checkpointPath, 'utf8').trim().split('\n');
    expect(checkpointLines).toHaveLength(2);

    requestedKeys.length = 0;
    failEntry3 = false;

    const resumed = await offload.uploadEntriesToR2([entry1, entry2, entry3], 'cp-bucket', {
      concurrency: 2,
      checkpoint: checkpointPath,
      mode: 's3',
      accountId: 'acct-cp',
      accessKeyId: 'KEY',
      secretAccessKey: 'SECRET',
      s3BaseUrl: baseUrl,
      progressIntervalMs: 0,
      log: () => {},
    });

    expect(resumed.checkpointSkipped).toBe(2);
    expect(resumed.uploaded).toBe(1);
    expect(requestedKeys).toEqual([`HEAD:${entry3.key}`, `PUT:${entry3.key}`]);

    // If a checkpointed key's SHA-256 or byteLength changes, it must NOT be skipped.
    const modifiedEntry1: OffloadEntry = {
      ...entry1,
      bytes: Buffer.from('{"n":1,"v":2}', 'utf8'),
      byteLength: 13,
      sha256: createHash('sha256').update('{"n":1,"v":2}').digest('hex'),
    };
    requestedKeys.length = 0;
    const reuploaded = await offload.uploadEntriesToR2([modifiedEntry1], 'cp-bucket', {
      checkpoint: checkpointPath,
      mode: 's3',
      accountId: 'acct-cp',
      accessKeyId: 'KEY',
      secretAccessKey: 'SECRET',
      s3BaseUrl: baseUrl,
      progressIntervalMs: 0,
      log: () => {},
    });
    expect(reuploaded.checkpointSkipped).toBe(0);
    expect(reuploaded.uploaded).toBe(1);
    expect(requestedKeys).toEqual([`HEAD:${modifiedEntry1.key}`, `PUT:${modifiedEntry1.key}`]);
  });
});
