import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const defaultDistDir = path.join(rootDir, 'dist');

const ENGINES = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function patternToRegex(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

export function parseHeadersFile(headersText) {
  const rules = [];
  let current = null;

  for (const rawLine of headersText.split(/\r?\n/)) {
    if (!rawLine.trim()) {
      current = null;
      continue;
    }
    if (!/^\s/.test(rawLine)) {
      const pattern = rawLine.trim();
      current = { pattern, regex: patternToRegex(pattern), headers: [] };
      rules.push(current);
      continue;
    }
    if (!current) continue;
    const trimmed = rawLine.trim();
    const at = trimmed.indexOf(':');
    if (at <= 0) continue;
    current.headers.push([trimmed.slice(0, at).trim(), trimmed.slice(at + 1).trim()]);
  }

  return rules;
}

export function resolveHeadersForPath(rules, pathname) {
  const resolved = new Map();
  for (const rule of rules) {
    if (!rule.regex.test(pathname)) continue;
    for (const [name, value] of rule.headers) {
      resolved.set(name.toLowerCase(), { name, value });
    }
  }
  const result = {};
  for (const { name, value } of resolved.values()) {
    result[name] = value;
  }
  return result;
}

function expectedPrePaintScriptHash(indexHtmlPath) {
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  const headMatch = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
  assert(headMatch, `${indexHtmlPath} must contain a <head>`);
  const scripts = [...headMatch[1].matchAll(/<script(?![^>]*\bsrc\b)(?![^>]*\btype\s*=\s*["']module["'])[^>]*>([\s\S]*?)<\/script>/gi)];
  assert(scripts.length === 1, `${indexHtmlPath} must contain exactly one synchronous pre-paint inline script`);
  return `'sha256-${createHash('sha256').update(scripts[0][1], 'utf8').digest('base64')}'`;
}

function detectSupabaseOrigin(distDir) {
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) return null;
  for (const name of fs.readdirSync(assetsDir)) {
    if (!name.endsWith('.js')) continue;
    const text = fs.readFileSync(path.join(assetsDir, name), 'utf8');
    const match = text.match(/https:\/\/([a-z0-9-]+)\.supabase\.co/i);
    if (match) {
      return {
        origin: `https://${match[1]}.supabase.co`,
        projectRef: match[1],
      };
    }
  }
  return null;
}

async function preparePreviewDist() {
  const indexPath = path.join(defaultDistDir, 'index.html');
  const headersPath = path.join(defaultDistDir, '_headers');
  if (fs.existsSync(indexPath) && fs.existsSync(headersPath)) {
    const detected = detectSupabaseOrigin(defaultDistDir);
    if (detected) {
      return {
        distDir: defaultDistDir,
        cleanupDir: null,
        ...detected,
      };
    }
  }

  // Fallback for environments where `npm run build` ran without VITE_SUPABASE_URL.
  const tempOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldbook-csp-dist-'));
  const prevUrl = process.env.VITE_SUPABASE_URL;
  const prevKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://fieldbook-audit.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'synthetic-public-fixture';
  try {
    const { build } = await import('vite');
    await build({
      root: rootDir,
      logLevel: 'silent',
      build: {
        outDir: tempOutDir,
        emptyOutDir: true,
      },
    });
  } finally {
    if (prevUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = prevKey;
  }

  return {
    distDir: tempOutDir,
    cleanupDir: tempOutDir,
    origin: 'https://fieldbook-audit.supabase.co',
    projectRef: 'fieldbook-audit',
  };
}

function createStaticPreviewServer(distDir, headerRules, wavBuffer) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  const server = http.createServer((req, res) => {
    const method = req.method || 'GET';
    const rawUrl = req.url || '/';
    let pathname;
    try {
      pathname = decodeURIComponent(rawUrl.split('?')[0]);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }

    if (pathname === '/api/diagnostics' && method === 'POST') {
      req.resume();
      req.on('end', () => {
        res.writeHead(204, {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end();
      });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }

    const customHeaders = resolveHeadersForPath(headerRules, pathname);
    if (pathname === '/__csp-probe.wav') {
      const rangeHeader = req.headers.range;
      if (typeof rangeHeader === 'string') {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
        const size = wavBuffer.byteLength;
        const start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2] || 0));
        const end = match?.[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
        if (!match || !Number.isFinite(start) || start < 0 || start > end || start >= size) {
          res.writeHead(416, { ...customHeaders, 'Content-Range': `bytes */${size}` });
          res.end();
          return;
        }
        const slice = wavBuffer.subarray(start, end + 1);
        res.writeHead(206, {
          ...customHeaders,
          'Content-Type': 'audio/wav',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Content-Length': String(slice.byteLength),
        });
        if (method === 'HEAD') res.end();
        else res.end(slice);
        return;
      }
      res.writeHead(200, {
        ...customHeaders,
        'Content-Type': 'audio/wav',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(wavBuffer.byteLength),
      });
      if (method === 'HEAD') res.end();
      else res.end(wavBuffer);
      return;
    }

    if (pathname.includes('..') || pathname.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }

    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidatePath = path.resolve(distDir, relative);
    if (candidatePath !== distDir && !candidatePath.startsWith(distDir + path.sep)) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }

    let filePath = null;
    if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
      filePath = candidatePath;
    } else if (!path.extname(pathname)) {
      filePath = indexHtmlPath;
    }

    if (!filePath) {
      res.writeHead(404, {
        ...customHeaders,
        'Content-Type': 'text/plain; charset=utf-8',
      });
      if (method === 'HEAD') {
        res.end();
      } else {
        res.end('Not found');
      }
      return;
    }

    const body = fs.readFileSync(filePath);
    res.writeHead(200, {
      ...customHeaders,
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': String(body.byteLength),
    });
    if (method === 'HEAD') {
      res.end();
    } else {
      res.end(body);
    }
  });

  return server;
}

function buildSilentWavBuffer() {
  const sampleRate = 8000;
  const samples = 800;
  const dataBytes = samples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  return buffer;
}

function assertStrictProductionHeaders(headers, expectedScriptHash, label) {
  assert(
    headers['content-security-policy-report-only'] === undefined,
    `${label}: Content-Security-Policy-Report-Only must be absent`,
  );

  const csp = headers['content-security-policy'] || '';
  assert(csp.length > 0, `${label}: Content-Security-Policy header must be present`);

  const directives = new Map();
  for (const part of csp.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...tokens] = trimmed.split(/\s+/);
    directives.set(name.toLowerCase(), tokens);
  }

  assert(
    JSON.stringify(directives.get('default-src')) === JSON.stringify(["'self'"]),
    `${label}: default-src must be 'self'`,
  );
  assert(
    JSON.stringify(directives.get('frame-ancestors')) === JSON.stringify(["'none'"]),
    `${label}: frame-ancestors must be 'none'`,
  );
  assert(
    JSON.stringify(directives.get('base-uri')) === JSON.stringify(["'none'"]),
    `${label}: base-uri must be 'none'`,
  );
  assert(
    JSON.stringify(directives.get('object-src')) === JSON.stringify(["'none'"]),
    `${label}: object-src must be 'none'`,
  );
  assert(
    JSON.stringify(directives.get('form-action')) === JSON.stringify(["'self'"]),
    `${label}: form-action must be 'self'`,
  );

  const scriptSrc = directives.get('script-src') || [];
  assert(
    scriptSrc.length === 2 && scriptSrc.includes("'self'") && scriptSrc.includes(expectedScriptHash),
    `${label}: script-src must contain strictly 'self' and ${expectedScriptHash} without dev hashes (got: ${scriptSrc.join(' ')})`,
  );
  assert(!scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"), `${label}: unsafe script-src token`);

  const connectSrc = directives.get('connect-src') || [];
  assert(
    !connectSrc.some(token => token.includes('127.0.0.1') || token.includes('localhost')),
    `${label}: connect-src must not contain localhost or 127.0.0.1`,
  );

  const hsts = headers['strict-transport-security'] || '';
  const maxAge = /\bmax-age=(\d+)\b/i.exec(hsts);
  assert(maxAge && Number(maxAge[1]) >= 2_592_000, `${label}: HSTS max-age must be >= 2592000 (got: ${hsts})`);
  assert(!/\bincludeSubDomains\b/i.test(hsts), `${label}: HSTS must omit includeSubDomains`);
}

function createSyntheticFixtures() {
  const user = {
    id: '00000000-0000-4000-8000-000000000099',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'audit@example.test',
    email_confirmed_at: '2026-01-01T00:00:00Z',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { display_name: 'Audit learner' },
    created_at: '2026-01-01T00:00:00Z',
    identities: [],
  };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const session = {
    access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, aud: 'authenticated', role: 'authenticated', exp: 4102444800, iat: 1760000000 })}.audit-only`,
    token_type: 'bearer',
    expires_in: 3600000,
    expires_at: 4102444800,
    refresh_token: 'synthetic-audit-token',
    user,
  };
  const rowify = rows => rows.map(payload => ({ id: String(payload.id), payload }));
  const questions = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/sample/questions.json'), 'utf8'));
  const speaking = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/sample/speaking-questions.json'), 'utf8'));
  const samplesRaw = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/sample/speaking-samples.json'), 'utf8'));
  const sampleRows = Array.isArray(samplesRaw)
    ? samplesRaw
    : samplesRaw.samples || samplesRaw.topics || Object.entries(samplesRaw)
        .filter(([, value]) => value && typeof value === 'object')
        .map(([id, payload]) => ({ id, ...payload }));
  const profile = {
    id: user.id,
    settings: {
      activeSkill: 'writing',
      skillMix: 'mixed',
      dailyMinutes: 30,
      days: [1, 2, 3, 4, 5],
      skills: ['listening', 'reading', 'writing', 'speaking'],
    },
    active_plan_id: null,
    reviewed_at: null,
  };
  const oldPlan = {
    id: 'audit-history-task',
    title: 'Completed historical overview',
    skill: 'writing',
    kind: '1',
    dateKey: '2026-11-10',
    status: 'completed',
    origin: 'manual',
    estimatedMinutes: 10,
    completedAt: '2026-11-10T18:00:00Z',
  };
  const tables = {
    profiles: [profile],
    writing_questions: rowify(questions),
    speaking_topics: rowify(speaking.topics || speaking),
    speaking_samples: rowify(sampleRows),
  };
  return { user, session, profile, oldPlan, tables };
}

async function installContextRoutes(context, options) {
  const { serverOrigin, authenticated, fixtures, cspReports, wavBuffer } = options;
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === serverOrigin) {
      if (url.pathname === '/api/diagnostics' && req.method() === 'POST') {
        const body = req.postData() || '';
        if (/csp-report|csp-violation|violated-directive|effective-directive|effectiveDirective|violatedDirective/i.test(body)) {
          cspReports.push(body);
        }
        return route.fulfill({ status: 204 });
      }
      return route.continue();
    }

    if (!url.hostname.endsWith('.supabase.co')) {
      return route.abort('blockedbyclient');
    }

    if (url.pathname.startsWith('/storage/v1/object/')) {
      const size = wavBuffer.byteLength;
      const rangeHeader = req.headers().range;
      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
        const start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2] || 0));
        const end = match?.[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
        if (!match || !Number.isFinite(start) || start < 0 || start > end || start >= size) {
          return route.fulfill({
            status: 416,
            headers: {
              'access-control-allow-origin': '*',
              'access-control-expose-headers': 'Content-Range, Content-Length, Accept-Ranges',
              'content-range': `bytes */${size}`,
            },
          });
        }
        const slice = wavBuffer.subarray(start, end + 1);
        return route.fulfill({
          status: 206,
          contentType: 'audio/wav',
          headers: {
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'Content-Range, Content-Length, Accept-Ranges',
            'accept-ranges': 'bytes',
            'content-range': `bytes ${start}-${end}/${size}`,
            'content-length': String(slice.byteLength),
          },
          body: slice,
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        headers: {
          'access-control-allow-origin': '*',
          'access-control-expose-headers': 'Content-Range, Content-Length, Accept-Ranges',
          'accept-ranges': 'bytes',
          'content-length': String(size),
        },
        body: wavBuffer,
      });
    }

    if (url.pathname.startsWith('/auth/v1/')) {
      if (!authenticated && url.pathname.endsWith('/user')) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ message: 'Unauthorized' }),
        });
      }
      const data = url.pathname.endsWith('/user') ? fixtures.user : fixtures.session;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(data),
      });
    }

    const name = url.pathname.replace('/rest/v1/', '');
    let data;
    let count = 0;
    if (name === 'rpc/account_deletion_status') {
      data = { state: 'active' };
    } else if (name === 'rpc/load_planning_workspace') {
      data = { profile: fixtures.profile, plans: [], planStamp: '0'.repeat(32), evidence: {} };
    } else if (name === 'rpc/load_planning_history') {
      data = { plans: [{ id: fixtures.oldPlan.id, payload: fixtures.oldPlan }], total: 1, offset: 0, planStamp: '0'.repeat(32) };
    } else if (name.startsWith('rpc/')) {
      const body = req.postDataJSON() || {};
      data = { id: body.batch?.id, alreadyCommitted: false, planStamp: '0'.repeat(32) };
    } else if (name === 'plans' && url.searchParams.get('select')?.includes('title:')) {
      data = [{ id: fixtures.oldPlan.id, title: fixtures.oldPlan.title, dateKey: fixtures.oldPlan.dateKey, status: fixtures.oldPlan.status }];
      count = 1;
    } else if (url.pathname.startsWith('/rest/v1/')) {
      const rows = fixtures.tables[name] || [];
      data = req.headers().accept?.includes('application/vnd.pgrst.object+json') ? rows[0] || null : rows;
      count = rows.length;
    } else {
      return route.abort('blockedbyclient');
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'Content-Range',
        'content-range': count ? `0-${count - 1}/${count}` : '*/0',
      },
      body: JSON.stringify(data),
    });
  });
}

function attachPageObservers(page) {
  const pageErrors = [];
  const assetHeaders = [];
  const vocabResourceResponses = [];

  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('response', res => {
    const pathname = new URL(res.url()).pathname;
    if (pathname.startsWith('/vocabulary-resources/')) {
      vocabResourceResponses.push({ url: pathname, status: res.status(), headers: res.headers() });
    } else if (pathname.startsWith('/assets/')) {
      assetHeaders.push({ url: pathname, status: res.status(), headers: res.headers() });
    }
  });

  return {
    async init() {
      await page.addInitScript(() => {
        window.__cspPreviewViolations = [];
        document.addEventListener('securitypolicyviolation', event => {
          window.__cspPreviewViolations.push({
            violatedDirective: event.violatedDirective,
            effectiveDirective: event.effectiveDirective,
            blockedURI: event.blockedURI,
          });
        });
      });
    },
    async assertClean(label, cspReports) {
      const violations = await page.evaluate(() => window.__cspPreviewViolations || []);
      assert(violations.length === 0, `${label}: securitypolicyviolation events observed: ${JSON.stringify(violations)}`);
      assert(cspReports.length === 0, `${label}: CSP reports posted to /api/diagnostics: ${JSON.stringify(cspReports)}`);
      assert(pageErrors.length === 0, `${label}: pageerror events observed: ${JSON.stringify(pageErrors)}`);
    },
    assetHeaders,
    vocabResourceResponses,
  };
}

async function verifyEngine(engineName, browserType, config) {
  const { serverOrigin, expectedScriptHash, storageKey, supabaseOrigin, traceRoot, fixtures, wavBuffer } = config;
  const launchOptions = engineName === 'chromium' && process.env.FIELDBOOK_CHROME
    ? { headless: true, channel: 'chrome' }
    : { headless: true };
  const browser = await browserType.launch(launchOptions);
  let unauthContext;
  let authContext;

  try {
    // 1. Unauthenticated login screen
    const unauthCspReports = [];
    unauthContext = await browser.newContext();
    await unauthContext.tracing.start({ screenshots: true, snapshots: true });
    await installContextRoutes(unauthContext, {
      serverOrigin,
      authenticated: false,
      fixtures,
      cspReports: unauthCspReports,
      wavBuffer,
    });
    const loginPage = await unauthContext.newPage();
    const loginObs = attachPageObservers(loginPage);
    await loginObs.init();
    const loginResponse = await loginPage.goto(`${serverOrigin}/`, { waitUntil: 'domcontentloaded' });
    assert(loginResponse, `${engineName} login: expected document response`);
    assertStrictProductionHeaders(loginResponse.headers(), expectedScriptHash, `${engineName} login /`);
    await loginPage.locator('.auth-card').waitFor({ state: 'visible', timeout: 20_000 });
    await loginObs.assertClean(`${engineName} login`, unauthCspReports);
    await unauthContext.tracing.stop();
    await unauthContext.close();
    unauthContext = undefined;

    // 2-4. Authenticated lazy workspace routes, vocabulary resources, speaking recording + signed audio
    const authCspReports = [];
    authContext = await browser.newContext();
    await authContext.tracing.start({ screenshots: true, snapshots: true });
    await authContext.addInitScript(({ key, session }) => {
      localStorage.setItem(key, JSON.stringify(session));

      function buildSilentWavBlob() {
        const sampleRate = 8000;
        const samples = 800;
        const dataBytes = samples * 2;
        const buffer = new ArrayBuffer(44 + dataBytes);
        const view = new DataView(buffer);
        const writeAscii = (offset, text) => {
          for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
        };
        writeAscii(0, 'RIFF');
        view.setUint32(4, 36 + dataBytes, true);
        writeAscii(8, 'WAVE');
        writeAscii(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeAscii(36, 'data');
        view.setUint32(40, dataBytes, true);
        return new Blob([buffer], { type: 'audio/wav' });
      }

      const fakeStream = {
        getTracks: () => [{ stop() {} }],
        getAudioTracks: () => [{ stop() {} }],
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: async () => fakeStream },
      });

      class SyntheticMediaRecorder {
        state = 'inactive';
        mimeType = 'audio/wav';
        ondataavailable = null;
        onstop = null;
        onerror = null;
        start() {
          this.state = 'recording';
        }
        stop() {
          if (this.state === 'inactive') return;
          this.state = 'inactive';
          const blob = buildSilentWavBlob();
          this.ondataavailable?.({ data: blob });
          queueMicrotask(() => this.onstop?.());
        }
      }
      Object.defineProperty(window, 'MediaRecorder', {
        configurable: true,
        writable: true,
        value: SyntheticMediaRecorder,
      });
    }, { key: storageKey, session: fixtures.session });

    await installContextRoutes(authContext, {
      serverOrigin,
      authenticated: true,
      fixtures,
      cspReports: authCspReports,
      wavBuffer,
    });

    const page = await authContext.newPage();
    const obs = attachPageObservers(page);
    await obs.init();

    for (const routePath of ['/today', '/progress', '/vocabulary', '/speak']) {
      const response = await page.goto(`${serverOrigin}${routePath}`, { waitUntil: 'domcontentloaded' });
      assert(response, `${engineName} ${routePath}: expected document response`);
      assertStrictProductionHeaders(response.headers(), expectedScriptHash, `${engineName} ${routePath}`);
      await page.locator('.view.active').first().waitFor({ state: 'visible', timeout: 30_000 });
      await page.waitForFunction(() => document.querySelectorAll('[aria-busy="true"]').length === 0, null, { timeout: 30_000 });
    }

    // 3. Dictionary / vocabulary resource pack load
    const learnPath = '/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn';
    const learnResponse = await page.goto(`${serverOrigin}${learnPath}`, { waitUntil: 'domcontentloaded' });
    assert(learnResponse, `${engineName} learn: expected document response`);
    assertStrictProductionHeaders(learnResponse.headers(), expectedScriptHash, `${engineName} ${learnPath}`);
    await page.locator('.view.active').first().waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForFunction(() => document.querySelectorAll('[aria-busy="true"]').length === 0, null, { timeout: 30_000 });
    assert(obs.vocabResourceResponses.length > 0, `${engineName}: expected /vocabulary-resources/* responses`);
    for (const entry of obs.vocabResourceResponses) {
      assert(entry.status === 200, `${engineName}: expected 200 for ${entry.url}, got ${entry.status}`);
      assertStrictProductionHeaders(entry.headers, expectedScriptHash, `${engineName} ${entry.url}`);
    }

    // Verify JS, CSS, and font assets received strict headers from dist/_headers
    const seenAssetExts = new Set();
    for (const asset of obs.assetHeaders) {
      assert(asset.status === 200, `${engineName}: expected 200 for ${asset.url}, got ${asset.status}`);
      assertStrictProductionHeaders(asset.headers, expectedScriptHash, `${engineName} ${asset.url}`);
      seenAssetExts.add(path.extname(asset.url).toLowerCase());
    }
    for (const ext of ['.js', '.css', '.woff2']) {
      assert(seenAssetExts.has(ext), `${engineName}: expected ${ext} asset response to be verified`);
    }

    // 4. Speaking recording + blob: media playback + synthetic HTTPS signed audio media-src check
    const speakResponse = await page.goto(`${serverOrigin}/speak`, { waitUntil: 'domcontentloaded' });
    assert(speakResponse, `${engineName} /speak: expected document response`);
    assertStrictProductionHeaders(speakResponse.headers(), expectedScriptHash, `${engineName} /speak`);
    const recordButton = page.getByRole('button', { name: 'Record', exact: true });
    await recordButton.waitFor({ state: 'visible', timeout: 30_000 });
    await recordButton.click();

    const stopButton = page.getByRole('button', { name: 'Stop', exact: true });
    await stopButton.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('.rec-label')?.textContent?.trim() === 'Recording', null, { timeout: 10_000 });
    await stopButton.click();

    await page.waitForFunction(() => document.querySelector('.rec-label')?.textContent?.trim() === 'Recording ready', null, { timeout: 10_000 });
    const audioSrc = await page.locator('.recording-player audio').getAttribute('src');
    assert(audioSrc && audioSrc.startsWith('blob:'), `${engineName}: expected blob: src on .recording-player audio, got ${audioSrc}`);

    // Verify blob: fetch (connect-src) works across all 3 engines
    const blobFetchBytes = await page.evaluate(async url => {
      const response = await fetch(url);
      if (!response.ok) return -1;
      const buffer = await response.arrayBuffer();
      return buffer.byteLength;
    }, audioSrc);
    assert(
      blobFetchBytes === wavBuffer.byteLength,
      `${engineName}: blob: recording fetch failed (got ${blobFetchBytes} bytes, expected ${wavBuffer.byteLength})`,
    );

    // Verify blob: audio element loads metadata cleanly (Windows WebKit MediaFoundation
    // lacks a blob: scheme decoder and reports MEDIA_ERR_SRC_NOT_SUPPORTED code 4 while
    // still enforcing synchronous CSP media-src + fetch(blob:) above)
    const blobAudioResult = await page.evaluate(() => {
      const el = document.querySelector('.recording-player audio');
      if (!(el instanceof HTMLAudioElement)) return { ok: false, reason: 'missing audio element' };
      if (el.error) return { ok: false, code: el.error.code, reason: 'existing MediaError' };
      if (el.readyState >= 1) return { ok: true };
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 5000);
        el.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve({ ok: true }); }, { once: true });
        el.addEventListener('canplay', () => { clearTimeout(timer); resolve({ ok: true }); }, { once: true });
        el.addEventListener('error', () => { clearTimeout(timer); resolve({ ok: false, code: el.error?.code, reason: 'error event' }); }, { once: true });
      });
    });
    const allowWinWebkitBlobUnsupported =
      engineName === 'webkit' && process.platform === 'win32' && blobAudioResult.code === 4;
    assert(
      blobAudioResult.ok || allowWinWebkitBlobUnsupported,
      `${engineName}: blob: recording audio failed metadata load (${JSON.stringify(blobAudioResult)})`,
    );

    // Verify https://*.supabase.co signed audio fetch (connect-src) works across all engines
    const signedAudioUrl = `${supabaseOrigin}/storage/v1/object/sign/exam-assets/audit.wav?token=synthetic`;
    const signedFetchBytes = await page.evaluate(async url => {
      const response = await fetch(url);
      if (!response.ok) return -1;
      const buffer = await response.arrayBuffer();
      return buffer.byteLength;
    }, signedAudioUrl);
    assert(
      signedFetchBytes === wavBuffer.byteLength,
      `${engineName}: signed audio fetch failed (got ${signedFetchBytes} bytes, expected ${wavBuffer.byteLength})`,
    );

    // Verify 'self' media-src audio load against local HTTP server on all engines
    const selfAudioOk = await page.evaluate(url => new Promise(resolve => {
      const audio = new Audio();
      audio.preload = 'metadata';
      const timer = setTimeout(() => { audio.removeAttribute('src'); resolve(false); }, 5000);
      const done = ok => {
        clearTimeout(timer);
        audio.removeAttribute('src');
        resolve(ok);
      };
      audio.addEventListener('loadedmetadata', () => done(true), { once: true });
      audio.addEventListener('canplay', () => done(true), { once: true });
      audio.addEventListener('error', () => done(false), { once: true });
      audio.src = url;
    }), `${serverOrigin}/__csp-probe.wav`);
    assert(selfAudioOk, `${engineName}: same-origin audio URL failed media load`);

    // Verify https: media-src allowance:
    // Chromium/Firefox route HTMLMediaElement through context.route(); Windows WebKit
    // MediaFoundation bypasses context.route() for https:// media, so probe an RFC 2606
    // .invalid URL (zero external network traffic) to exercise synchronous CSP media-src.
    if (engineName === 'webkit') {
      await page.evaluate(() => new Promise(resolve => {
        const audio = new Audio();
        audio.preload = 'metadata';
        const timer = setTimeout(() => { audio.removeAttribute('src'); resolve(); }, 1500);
        const done = () => {
          clearTimeout(timer);
          audio.removeAttribute('src');
          resolve();
        };
        audio.addEventListener('loadedmetadata', done, { once: true });
        audio.addEventListener('error', done, { once: true });
        audio.src = 'https://fieldbook-audit.invalid/storage/v1/object/sign/exam-assets/audit.wav?token=synthetic';
      }));
    } else {
      const signedAudioOk = await page.evaluate(url => new Promise(resolve => {
        const audio = new Audio();
        audio.preload = 'metadata';
        const timer = setTimeout(() => { audio.removeAttribute('src'); resolve(false); }, 5000);
        const done = ok => {
          clearTimeout(timer);
          audio.removeAttribute('src');
          resolve(ok);
        };
        audio.addEventListener('loadedmetadata', () => done(true), { once: true });
        audio.addEventListener('canplay', () => done(true), { once: true });
        audio.addEventListener('error', () => done(false), { once: true });
        audio.src = url;
      }), signedAudioUrl);
      assert(signedAudioOk, `${engineName}: signed audio URL failed media load`);
    }

    await obs.assertClean(`${engineName} authenticated workspace`, authCspReports);
    await authContext.tracing.stop();
  } catch (error) {
    fs.mkdirSync(traceRoot, { recursive: true });
    if (unauthContext) {
      await unauthContext.tracing.stop({ path: path.join(traceRoot, `${engineName}-login-failure-trace.zip`) }).catch(() => {});
    }
    if (authContext) {
      await authContext.tracing.stop({ path: path.join(traceRoot, `${engineName}-workspace-failure-trace.zip`) }).catch(() => {});
    }
    throw error;
  } finally {
    await unauthContext?.close().catch(() => {});
    await authContext?.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function main() {
  const traceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldbook-csp-preview-'));
  let preview;
  let server;
  let failed = false;

  try {
    preview = await preparePreviewDist();
    const headersText = fs.readFileSync(path.join(preview.distDir, '_headers'), 'utf8');
    const headerRules = parseHeadersFile(headersText);
    const expectedScriptHash = expectedPrePaintScriptHash(path.join(preview.distDir, 'index.html'));
    const storageKey = `sb-${preview.projectRef}-auth-token`;
    const fixtures = createSyntheticFixtures();
    const wavBuffer = buildSilentWavBuffer();

    server = createStaticPreviewServer(preview.distDir, headerRules, wavBuffer);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    assert(address && typeof address === 'object', 'Preview server failed to bind an ephemeral port');
    const serverOrigin = `http://127.0.0.1:${address.port}`;

    for (const [engineName, browserType] of ENGINES) {
      console.log(`Verifying enforced production CSP + HSTS on ${engineName}...`);
      await verifyEngine(engineName, browserType, {
        serverOrigin,
        expectedScriptHash,
        storageKey,
        supabaseOrigin: preview.origin,
        traceRoot,
        fixtures,
        wavBuffer,
      });
      console.log(`  PASS ${engineName}`);
    }
    console.log('All 3 browser engines passed strict production CSP + HSTS verification.');
  } catch (error) {
    failed = true;
    console.error(`CSP preview verification failed (traces in ${traceRoot}):`, error instanceof Error ? error.stack || error.message : String(error));
    process.exitCode = 1;
  } finally {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    if (preview?.cleanupDir) {
      fs.rmSync(preview.cleanupDir, { recursive: true, force: true });
    }
    if (!failed) {
      fs.rmSync(traceRoot, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
