import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_BUCKET = 'ielts-fieldbook-vocabulary-resources';
const DEFAULT_CONCURRENCY = 16;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 64;
const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_BASE_DELAY_MS = 250;
const DEFAULT_MAX_DELAY_MS = 30_000;
const DEFAULT_PROGRESS_INTERVAL_MS = 5_000;
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const VALID_RESOURCE_URL = /^\/vocabulary-resources\/([a-zA-Z0-9._/-]+\.([a-f0-9]{16})\.json)$/;
const VALID_BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const VALID_ACCOUNT_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const REVALIDATE = 'public, max-age=0, must-revalidate';
const IMMUTABLE = 'public, max-age=31536000, immutable';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(scriptDir, '..');

async function loadVocabularyResourcesModule(root) {
  const moduleUrl = pathToFileURL(path.join(scriptDir, 'vocabularyResources.ts')).href;
  try {
    return await import(moduleUrl);
  } catch (error) {
    if (error && typeof error === 'object' && error.code !== 'ERR_UNKNOWN_FILE_EXTENSION') {
      throw error;
    }
    const { createServer } = await import('vite');
    const server = await createServer({
      root,
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'custom',
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent',
    });
    try {
      return await server.ssrLoadModule('/scripts/vocabularyResources.ts');
    } finally {
      await server.close();
    }
  }
}

function parseConcurrency(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new Error(`--concurrency must be an integer between ${MIN_CONCURRENCY} and ${MAX_CONCURRENCY} (got: ${raw}).`);
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(value) || value < MIN_CONCURRENCY || value > MAX_CONCURRENCY) {
    throw new Error(`--concurrency must be between ${MIN_CONCURRENCY} and ${MAX_CONCURRENCY} (got: ${value}).`);
  }
  return value;
}

export function parseArgs(argv) {
  const options = {
    dryRun: false,
    upload: false,
    all: false,
    exportDir: undefined,
    manifest: undefined,
    bucket: process.env.VOCABULARY_RESOURCES_BUCKET || DEFAULT_BUCKET,
    concurrency: DEFAULT_CONCURRENCY,
    checkpoint: undefined,
    headSkip: true,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--upload') {
      options.upload = true;
    } else if (arg === '--all') {
      options.all = true;
    } else if (arg === '--no-head-skip') {
      options.headSkip = false;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg.startsWith('--export-dir=')) {
      options.exportDir = arg.slice('--export-dir='.length);
      if (!options.exportDir) throw new Error('--export-dir requires a directory path.');
    } else if (arg === '--export-dir') {
      options.exportDir = argv[++index];
      if (!options.exportDir) throw new Error('--export-dir requires a directory path.');
    } else if (arg.startsWith('--manifest=')) {
      options.manifest = arg.slice('--manifest='.length);
      if (!options.manifest) throw new Error('--manifest requires a file path.');
    } else if (arg === '--manifest') {
      options.manifest = argv[++index];
      if (!options.manifest) throw new Error('--manifest requires a file path.');
    } else if (arg.startsWith('--bucket=')) {
      options.bucket = arg.slice('--bucket='.length);
      if (!options.bucket) throw new Error('--bucket requires a bucket name.');
    } else if (arg === '--bucket') {
      options.bucket = argv[++index];
      if (!options.bucket) throw new Error('--bucket requires a bucket name.');
    } else if (arg.startsWith('--concurrency=')) {
      options.concurrency = parseConcurrency(arg.slice('--concurrency='.length));
    } else if (arg === '--concurrency') {
      const value = argv[++index];
      if (value === undefined) throw new Error('--concurrency requires a number.');
      options.concurrency = parseConcurrency(value);
    } else if (arg.startsWith('--checkpoint=')) {
      options.checkpoint = arg.slice('--checkpoint='.length);
      if (!options.checkpoint) throw new Error('--checkpoint requires a file path.');
    } else if (arg === '--checkpoint') {
      options.checkpoint = argv[++index];
      if (!options.checkpoint) throw new Error('--checkpoint requires a file path.');
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!options.upload && !options.exportDir && !options.manifest) {
    options.dryRun = true;
  }
  return options;
}

export function cacheControlForResource(subpath) {
  return subpath.startsWith('manifest.') || subpath.startsWith('teaching-index.')
    ? REVALIDATE
    : IMMUTABLE;
}

export function assertValidBucketName(bucket) {
  if (typeof bucket !== 'string' || !VALID_BUCKET_NAME.test(bucket)) {
    throw new Error(`Invalid R2 bucket name: ${bucket}`);
  }
  return bucket;
}

export function assertValidAccountId(accountId) {
  if (typeof accountId !== 'string' || !VALID_ACCOUNT_ID.test(accountId)) {
    throw new Error('Invalid or missing CLOUDFLARE_ACCOUNT_ID.');
  }
  return accountId;
}

function hasControlChars(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function assertValidObjectKey(key) {
  if (
    typeof key !== 'string'
    || key.length === 0
    || key.startsWith('/')
    || key.endsWith('/')
    || key.includes('\\')
    || key.includes('//')
    || key.includes('?')
    || key.includes('#')
    || hasControlChars(key)
  ) {
    throw new Error(`Invalid R2 object key: ${String(key)}`);
  }
  const segments = key.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      throw new Error(`Invalid R2 object key segment in: ${key}`);
    }
  }
  return key;
}

export function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function encodePathSegments(key) {
  assertValidObjectKey(key);
  return key.split('/').map(encodeRfc3986).join('/');
}

export function computeMd5Hex(bytes) {
  return createHash('md5').update(bytes).digest('hex');
}

export function computeSha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function buildR2RestUrl(accountId, bucket, key, baseUrl = 'https://api.cloudflare.com') {
  assertValidAccountId(accountId);
  assertValidBucketName(bucket);
  const encodedKey = encodePathSegments(key);
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  return `${normalizedBase}/client/v4/accounts/${encodeRfc3986(accountId)}/r2/buckets/${encodeRfc3986(bucket)}/objects/${encodedKey}`;
}

export function buildR2S3Url(accountId, bucket, key, baseUrl) {
  assertValidAccountId(accountId);
  assertValidBucketName(bucket);
  const encodedKey = encodePathSegments(key);
  const normalizedBase = (baseUrl || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, '');
  return `${normalizedBase}/${encodeRfc3986(bucket)}/${encodedKey}`;
}

function formatAmzDate(date) {
  const iso = date.toISOString();
  // YYYY-MM-DDTHH:mm:ss.sssZ -> YYYYMMDDTHHMMSSZ
  const amzDate = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

export function signAwsSigV4({
  method,
  url,
  headers = {},
  payloadSha256,
  accessKeyId,
  secretAccessKey,
  region = 'auto',
  service = 's3',
  now = new Date(),
}) {
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('Missing R2 S3 credentials (R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY).');
  }
  const parsedUrl = new URL(url);
  const { amzDate, dateStamp } = formatAmzDate(now);
  const resolvedPayloadHash = payloadSha256 || EMPTY_SHA256;

  const headerEntries = new Map();
  for (const [rawName, rawValue] of Object.entries(headers)) {
    if (rawValue === undefined || rawValue === null) continue;
    const lowerName = rawName.toLowerCase();
    if (lowerName === 'authorization') continue;
    const normalizedValue = String(rawValue).trim().replace(/\s+/g, ' ');
    headerEntries.set(lowerName, { name: rawName, value: normalizedValue });
  }
  headerEntries.set('host', { name: 'Host', value: parsedUrl.host });
  headerEntries.set('x-amz-content-sha256', { name: 'x-amz-content-sha256', value: resolvedPayloadHash });
  headerEntries.set('x-amz-date', { name: 'x-amz-date', value: amzDate });

  const sortedLowerNames = [...headerEntries.keys()].sort();
  const canonicalHeaders = sortedLowerNames
    .map(name => `${name}:${headerEntries.get(name).value}\n`)
    .join('');
  const signedHeaders = sortedLowerNames.join(';');

  const canonicalUri = parsedUrl.pathname || '/';
  const queryParams = [...parsedUrl.searchParams.entries()]
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort((left, right) => (left[0] === right[0] ? left[1].localeCompare(right[1]) : left[0].localeCompare(right[0])));
  const canonicalQuery = queryParams.map(([k, v]) => `${k}=${v}`).join('&');

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    resolvedPayloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    computeSha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const outputHeaders = {};
  for (const [lowerName, entry] of headerEntries.entries()) {
    if (lowerName === 'host') continue;
    outputHeaders[entry.name] = entry.value;
  }
  outputHeaders.Authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return outputHeaders;
}

export function resolveR2TransportConfig(env = process.env, overrides = {}) {
  const bucket = assertValidBucketName(overrides.bucket ?? env.VOCABULARY_RESOURCES_BUCKET ?? DEFAULT_BUCKET);
  const accountId = overrides.accountId ?? env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = overrides.apiToken ?? env.CLOUDFLARE_API_TOKEN;
  const accessKeyId = overrides.accessKeyId ?? env.R2_ACCESS_KEY_ID;
  const secretAccessKey = overrides.secretAccessKey ?? env.R2_SECRET_ACCESS_KEY;
  const requestedMode = overrides.mode ?? 'auto';
  const region = overrides.region ?? 'auto';

  const hasS3 = Boolean(accessKeyId && secretAccessKey);
  const hasRest = Boolean(apiToken);

  if (requestedMode !== 'auto' && requestedMode !== 's3' && requestedMode !== 'rest') {
    throw new Error(`Unsupported R2 transport mode: ${requestedMode}`);
  }

  let selectedMode;
  if (requestedMode === 's3') {
    if (!hasS3) {
      throw new Error(
        `Cannot run live R2 S3 upload to "${bucket}": R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY must be set.`,
      );
    }
    selectedMode = 's3';
  } else if (requestedMode === 'rest') {
    if (!hasRest) {
      throw new Error(
        `Cannot run live R2 REST upload to "${bucket}": CLOUDFLARE_API_TOKEN must be set.`,
      );
    }
    selectedMode = 'rest';
  } else if (hasS3) {
    selectedMode = 's3';
  } else if (hasRest) {
    selectedMode = 'rest';
  } else {
    throw new Error(
      [
        `Cannot run live R2 upload to "${bucket}": missing Cloudflare R2 credentials.`,
        'Provide CLOUDFLARE_ACCOUNT_ID with either (R2_ACCESS_KEY_ID + R2_SECRET_ACCESS_KEY) or CLOUDFLARE_API_TOKEN,',
        'or re-run with --dry-run / --export-dir=<dir-outside-checkout>.',
      ].join('\n'),
    );
  }

  assertValidAccountId(accountId);

  if (selectedMode === 's3') {
    return {
      mode: 's3',
      bucket,
      accountId,
      accessKeyId,
      secretAccessKey,
      region,
      baseUrl: (overrides.s3BaseUrl || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, ''),
    };
  }

  return {
    mode: 'rest',
    bucket,
    accountId,
    apiToken,
    baseUrl: (overrides.restBaseUrl || 'https://api.cloudflare.com').replace(/\/+$/, ''),
  };
}

export async function collectVocabularyResourceInventory(root = defaultRoot) {
  const { buildVocabularyResources } = await loadVocabularyResourcesModule(root);
  const current = buildVocabularyResources(root, { includeHistory: false });
  const complete = buildVocabularyResources(root, { includeHistory: true });

  const entries = [];
  let currentCount = 0;
  let currentBytes = 0;
  let historicalCount = 0;
  let historicalBytes = 0;

  for (const [url, bytes] of complete.resources.byteEntries()) {
    const match = VALID_RESOURCE_URL.exec(url);
    if (!match || url.includes('..') || url.includes('//') || url.includes('/./')) {
      throw new Error(`Invalid vocabulary resource URL: ${url}`);
    }
    const subpath = match[1];
    const expectedHash = match[2];
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256.slice(0, 16) !== expectedHash) {
      throw new Error(`SHA-256 prefix mismatch for ${url}: expected ${expectedHash}, got ${sha256.slice(0, 16)}`);
    }
    const scope = current.resources.has(url) ? 'current' : 'historical';
    if (scope === 'current') {
      currentCount += 1;
      currentBytes += bytes.byteLength;
    } else {
      historicalCount += 1;
      historicalBytes += bytes.byteLength;
    }
    entries.push({
      url,
      key: url.slice(1),
      subpath,
      bytes,
      byteLength: bytes.byteLength,
      sha256,
      scope,
      cacheControl: cacheControlForResource(subpath),
    });
  }

  entries.sort((left, right) => left.url.localeCompare(right.url));

  return {
    manifestUrl: complete.manifestUrl,
    teachingIndexUrl: complete.teachingIndexUrl,
    entries,
    summary: {
      currentCount,
      currentBytes,
      historicalCount,
      historicalBytes,
      totalCount: currentCount + historicalCount,
      totalBytes: currentBytes + historicalBytes,
    },
  };
}

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function assertSafeExportDir(root, targetDir) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(targetDir);
  if (resolvedTarget === resolvedRoot) {
    throw new Error(`Refusing to export directly into repository root: ${resolvedTarget}`);
  }
  const protectedDirs = ['src', 'public', 'functions', 'scripts', 'tests', 'docs', 'e2e', '.git'].map(dir => path.join(resolvedRoot, dir));
  for (const protectedDir of protectedDirs) {
    if (resolvedTarget === protectedDir || resolvedTarget.startsWith(protectedDir + path.sep)) {
      throw new Error(`Refusing to export into tracked project directory: ${resolvedTarget}`);
    }
  }
  return resolvedTarget;
}

function exportEntriesToDir(entries, exportDir) {
  fs.mkdirSync(exportDir, { recursive: true });
  for (const entry of entries) {
    const destination = path.join(exportDir, entry.key);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, entry.bytes);
  }
  return entries.length;
}

function writeManifestFile(entries, manifestPath) {
  const resolved = path.resolve(manifestPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const payload = Object.fromEntries(
    entries.map(entry => [
      entry.url,
      { bytes: entry.byteLength, sha256: entry.sha256, scope: entry.scope },
    ]),
  );
  fs.writeFileSync(resolved, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return resolved;
}

export function loadCheckpoint(checkpointPath) {
  const resolved = path.resolve(checkpointPath);
  const records = new Map();
  if (!fs.existsSync(resolved)) {
    return records;
  }
  const raw = fs.readFileSync(resolved, 'utf8').trim();
  if (!raw) {
    return records;
  }

  const addRecord = record => {
    if (!record || typeof record !== 'object' || typeof record.key !== 'string' || typeof record.sha256 !== 'string') {
      return;
    }
    records.set(record.key, {
      key: record.key,
      sha256: record.sha256,
      byteLength: typeof record.byteLength === 'number' ? record.byteLength : undefined,
      bucket: typeof record.bucket === 'string' ? record.bucket : undefined,
      status: typeof record.status === 'string' ? record.status : 'verified',
    });
  };

  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) addRecord(item);
        return records;
      }
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.key === 'string') {
          addRecord(parsed);
          return records;
        }
        if (Array.isArray(parsed.entries)) {
          for (const item of parsed.entries) addRecord(item);
          return records;
        }
        for (const [key, value] of Object.entries(parsed)) {
          if (value && typeof value === 'object') {
            addRecord({ key, ...value });
          }
        }
        return records;
      }
    } catch {
      // Multi-line JSONL falls through to line-by-line parsing below.
    }
  }

  for (const line of lines) {
    const parsed = JSON.parse(line);
    addRecord(parsed);
  }
  return records;
}

export function isCheckpointMatch(checkpointMap, entry, bucket) {
  const record = checkpointMap.get(entry.key);
  if (!record) return false;
  if (record.sha256.toLowerCase() !== entry.sha256.toLowerCase()) return false;
  if (record.byteLength !== entry.byteLength) return false;
  if (record.bucket && record.bucket !== bucket) return false;
  return true;
}

export function shouldSkipFromHead(response, entry) {
  if (!response || response.status !== 200) {
    return false;
  }
  const contentLengthHeader = response.headers.get('content-length');
  if (!contentLengthHeader || !/^\d+$/.test(contentLengthHeader.trim())) {
    return false;
  }
  const remoteLength = Number.parseInt(contentLengthHeader.trim(), 10);
  if (remoteLength !== entry.byteLength) {
    return false;
  }

  const metaSha256 = response.headers.get('x-amz-meta-sha256')?.trim().toLowerCase();
  if (metaSha256) {
    return metaSha256 === entry.sha256.toLowerCase();
  }

  const etag = response.headers.get('etag')?.trim();
  if (!etag) {
    return false;
  }
  const md5Hex = (entry.md5 ?? computeMd5Hex(entry.bytes)).toLowerCase();
  // Single-part R2/S3 ETags are quoted 32-hex MD5 digests; never compare ETag against SHA-256.
  return etag.toLowerCase() === `"${md5Hex}"`;
}

export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (!headerValue || typeof headerValue !== 'string') {
    return 0;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return 0;
  }
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10) * 1000;
  }
  const parsedTime = Date.parse(trimmed);
  if (Number.isFinite(parsedTime)) {
    return Math.max(0, parsedTime - nowMs);
  }
  return 0;
}

export function computeRetryDelayMs({
  attempt,
  retryAfterMs = 0,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  random = Math.random,
}) {
  const exponent = Math.max(0, attempt - 1);
  const expBackoff = Math.min(maxDelayMs, baseDelayMs * (2 ** exponent));
  const jitter = Math.floor(random() * Math.max(1, Math.min(baseDelayMs, expBackoff)));
  const backoffDelay = Math.min(maxDelayMs, expBackoff + jitter);
  if (retryAfterMs > 0) {
    return Math.min(maxDelayMs, Math.max(backoffDelay, retryAfterMs));
  }
  return backoffDelay;
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

async function drainResponse(response) {
  if (!response?.body) return;
  try {
    await response.body.cancel();
  } catch {
    /* Ignore stream cancellation errors on discarded bodies. */
  }
}

function buildSignedOrAuthHeaders({ transport, method, url, headers = {}, payloadSha256, now }) {
  if (transport.mode === 's3') {
    return signAwsSigV4({
      method,
      url,
      headers,
      payloadSha256,
      accessKeyId: transport.accessKeyId,
      secretAccessKey: transport.secretAccessKey,
      region: transport.region,
      service: 's3',
      now,
    });
  }
  return {
    ...headers,
    Authorization: `Bearer ${transport.apiToken}`,
  };
}

function objectUrlForEntry(transport, key) {
  return transport.mode === 's3'
    ? buildR2S3Url(transport.accountId, transport.bucket, key, transport.baseUrl)
    : buildR2RestUrl(transport.accountId, transport.bucket, key, transport.baseUrl);
}

async function sendWithRetry({
  method,
  url,
  buildHeaders,
  body,
  fetchImpl,
  maxAttempts,
  baseDelayMs,
  maxDelayMs,
  sleep,
  random,
  now,
  stopRetryOnStatuses,
}) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      const headers = buildHeaders();
      response = await fetchImpl(url, { method, headers, body });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt >= maxAttempts) {
        throw lastError;
      }
      const delayMs = computeRetryDelayMs({ attempt, baseDelayMs, maxDelayMs, random });
      await sleep(delayMs);
      continue;
    }

    if (stopRetryOnStatuses && stopRetryOnStatuses.has(response.status)) {
      return response;
    }

    if (isRetryableStatus(response.status)) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), now().getTime());
      await drainResponse(response);
      lastError = new Error(`${method} ${new URL(url).pathname} failed with HTTP ${response.status}`);
      if (attempt >= maxAttempts) {
        throw lastError;
      }
      const delayMs = computeRetryDelayMs({ attempt, retryAfterMs, baseDelayMs, maxDelayMs, random });
      await sleep(delayMs);
      continue;
    }

    return response;
  }
  throw lastError ?? new Error(`${method} request failed after ${maxAttempts} attempts`);
}

export function formatUploadProgress({
  total,
  uploaded,
  skipped,
  failed,
  uploadedBytes,
  elapsedMs,
}) {
  const completed = uploaded + skipped + failed;
  const pct = total > 0 ? ((completed / total) * 100).toFixed(1) : '100.0';
  const elapsedSeconds = Math.max(elapsedMs / 1000, 0.001);
  const mibPerSec = (uploadedBytes / (1024 * 1024)) / elapsedSeconds;
  return `Upload progress: ${completed}/${total} (${pct}%) | uploaded=${uploaded} skipped=${skipped} failed=${failed} | ${mibPerSec.toFixed(2)} MiB/s`;
}

export async function uploadEntriesToR2(entries, bucket, rawOptions = {}) {
  const options = typeof rawOptions === 'string' ? {} : rawOptions;
  const resolvedBucket = assertValidBucketName(bucket);
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  if (!Number.isInteger(concurrency) || concurrency < MIN_CONCURRENCY || concurrency > MAX_CONCURRENCY) {
    throw new Error(`Concurrency must be an integer between ${MIN_CONCURRENCY} and ${MAX_CONCURRENCY} (got: ${concurrency}).`);
  }

  const transport = options.transport ?? resolveR2TransportConfig(options.env ?? process.env, {
    ...options,
    bucket: resolvedBucket,
  });

  const headSkip = options.headSkip !== false;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const progressIntervalMs = options.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable; Node 18+ fetch is required for R2 upload.');
  }
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? console.log;

  const checkpointPath = options.checkpoint ? path.resolve(options.checkpoint) : undefined;
  const checkpointMap = checkpointPath ? loadCheckpoint(checkpointPath) : new Map();
  if (checkpointPath) {
    fs.mkdirSync(path.dirname(checkpointPath), { recursive: true });
  }
  let checkpointWriteChain = Promise.resolve();
  const recordCheckpoint = (entry, status) => {
    if (!checkpointPath) return Promise.resolve();
    const record = {
      key: entry.key,
      sha256: entry.sha256,
      byteLength: entry.byteLength,
      bucket: resolvedBucket,
      status,
      updatedAt: now().toISOString(),
    };
    checkpointMap.set(entry.key, record);
    const line = `${JSON.stringify(record)}\n`;
    checkpointWriteChain = checkpointWriteChain.then(() => fsp.appendFile(checkpointPath, line, 'utf8'));
    return checkpointWriteChain;
  };

  const startedAtMs = now().getTime();
  const stats = {
    total: entries.length,
    uploaded: 0,
    skipped: 0,
    headSkipped: 0,
    checkpointSkipped: 0,
    failed: 0,
    uploadedBytes: 0,
    totalBytes: entries.reduce((sum, entry) => sum + entry.byteLength, 0),
  };

  const emitProgress = () => {
    log(formatUploadProgress({
      total: stats.total,
      uploaded: stats.uploaded,
      skipped: stats.skipped,
      failed: stats.failed,
      uploadedBytes: stats.uploadedBytes,
      elapsedMs: Math.max(0, now().getTime() - startedAtMs),
    }));
  };

  const progressTimer = entries.length > 0 && progressIntervalMs > 0
    ? setInterval(emitProgress, progressIntervalMs)
    : undefined;
  progressTimer?.unref?.();

  const failures = [];
  let nextIndex = 0;

  async function processEntry(entry) {
    assertValidObjectKey(entry.key);
    if (checkpointPath && isCheckpointMatch(checkpointMap, entry, resolvedBucket)) {
      stats.skipped += 1;
      stats.checkpointSkipped += 1;
      return;
    }

    const url = objectUrlForEntry(transport, entry.key);

    if (headSkip) {
      const headResponse = await sendWithRetry({
        method: 'HEAD',
        url,
        buildHeaders: () => buildSignedOrAuthHeaders({
          transport,
          method: 'HEAD',
          url,
          headers: {},
          payloadSha256: EMPTY_SHA256,
          now: now(),
        }),
        fetchImpl,
        maxAttempts,
        baseDelayMs,
        maxDelayMs,
        sleep,
        random,
        now,
        stopRetryOnStatuses: new Set([405, 501]),
      });

      const headStatus = headResponse.status;
      const skip = shouldSkipFromHead(headResponse, entry);
      await drainResponse(headResponse);

      if (skip) {
        stats.skipped += 1;
        stats.headSkipped += 1;
        await recordCheckpoint(entry, 'head-skipped');
        return;
      }

      if (headStatus !== 200 && headStatus !== 404 && headStatus !== 405 && headStatus !== 501) {
        throw new Error(`HEAD ${entry.key} failed with HTTP ${headStatus}`);
      }
    }

    const putHeaders = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': entry.cacheControl,
      'Content-Length': String(entry.byteLength),
    };
    if (transport.mode === 's3') {
      putHeaders['x-amz-meta-sha256'] = entry.sha256;
    }

    const putResponse = await sendWithRetry({
      method: 'PUT',
      url,
      buildHeaders: () => buildSignedOrAuthHeaders({
        transport,
        method: 'PUT',
        url,
        headers: putHeaders,
        payloadSha256: entry.sha256,
        now: now(),
      }),
      body: entry.bytes,
      fetchImpl,
      maxAttempts,
      baseDelayMs,
      maxDelayMs,
      sleep,
      random,
      now,
    });

    await drainResponse(putResponse);
    if (!putResponse.ok) {
      throw new Error(`PUT ${entry.key} failed with HTTP ${putResponse.status}`);
    }

    stats.uploaded += 1;
    stats.uploadedBytes += entry.byteLength;
    await recordCheckpoint(entry, 'uploaded');
  }

  async function worker() {
    while (true) {
      const index = nextIndex;
      if (index >= entries.length) return;
      nextIndex += 1;
      const entry = entries[index];
      try {
        await processEntry(entry);
      } catch (error) {
        stats.failed += 1;
        failures.push({
          key: entry.key,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  try {
    const workerCount = Math.min(concurrency, entries.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    await checkpointWriteChain;
  } finally {
    if (progressTimer) {
      clearInterval(progressTimer);
    }
  }

  const elapsedMs = Math.max(0, now().getTime() - startedAtMs);
  if (entries.length > 0) {
    emitProgress();
  }

  if (failures.length > 0) {
    const sample = failures.slice(0, 5).map(item => `${item.key}: ${item.message}`).join('; ');
    throw new Error(`R2 upload failed for ${failures.length} of ${entries.length} object(s): ${sample}`);
  }

  return {
    ...stats,
    elapsedMs,
    mode: transport.mode,
  };
}

function printSummary(inventory, bucket) {
  const { summary } = inventory;
  const pct = summary.totalBytes > 0 ? ((summary.historicalBytes / summary.totalBytes) * 100).toFixed(1) : '0.0';
  console.log(`Vocabulary resource inventory (verified ${summary.totalCount} SHA-256 content-addressed packs):`);
  console.log(`  Active (dist/vocabulary-resources): ${summary.currentCount} files (${formatMiB(summary.currentBytes)})`);
  console.log(`  Historical-only (R2 offload savings): ${summary.historicalCount} files (${formatMiB(summary.historicalBytes)}, ${pct}% of full corpus bytes)`);
  console.log(`  Full retained corpus: ${summary.totalCount} files (${formatMiB(summary.totalBytes)})`);
  console.log(`  Target R2 bucket: ${bucket}`);
}

export async function runCli(argv = process.argv.slice(2), root = defaultRoot) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log([
      'Usage: node scripts/offload-vocabulary-resources.mjs [options]',
      '',
      'Options:',
      '  --dry-run            Verify SHA-256 integrity and print active vs historical savings (default)',
      '  --export-dir <dir>   Write historical-only packs under <dir>/vocabulary-resources/ (outside checkout)',
      '  --manifest <path>    Write JSON manifest of URL -> { bytes, sha256, scope }',
      '  --all                Include active current packs in --export-dir / --upload as well as historical',
      '  --bucket <name>      Target R2 bucket name (default: ielts-fieldbook-vocabulary-resources)',
      '  --upload             Upload target packs concurrently via Cloudflare R2 HTTP/S3 API',
      `  --concurrency <n>    Concurrent HTTP uploads (${MIN_CONCURRENCY}..${MAX_CONCURRENCY}, default: ${DEFAULT_CONCURRENCY})`,
      '  --checkpoint <path>  Optional JSONL/JSON checkpoint file to skip verified keys on resume',
      '  --no-head-skip       Upload without pre-PUT HEAD verification',
    ].join('\n'));
    return;
  }

  const inventory = await collectVocabularyResourceInventory(root);
  printSummary(inventory, options.bucket);

  const selectedEntries = options.all
    ? inventory.entries
    : inventory.entries.filter(entry => entry.scope === 'historical');

  if (options.manifest) {
    const written = writeManifestFile(inventory.entries, options.manifest);
    console.log(`Wrote resource manifest (${inventory.entries.length} entries) to ${written}`);
  }

  const exportDir = options.exportDir ? assertSafeExportDir(root, options.exportDir) : undefined;
  if (exportDir) {
    const count = exportEntriesToDir(selectedEntries, exportDir);
    console.log(`Exported ${count} ${options.all ? 'total' : 'historical-only'} resource files to ${exportDir}`);
  }

  if (options.upload && !options.dryRun) {
    const result = await uploadEntriesToR2(selectedEntries, options.bucket, {
      concurrency: options.concurrency,
      checkpoint: options.checkpoint,
      headSkip: options.headSkip,
    });
    console.log(
      `R2 upload complete (${result.mode}): ${result.uploaded} uploaded, ${result.skipped} skipped, 0 failed in ${(result.elapsedMs / 1000).toFixed(2)}s.`,
    );
  } else if (!options.exportDir && !options.manifest) {
    console.log('Dry run complete: no files written and no live R2 upload attempted.');
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runCli().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
