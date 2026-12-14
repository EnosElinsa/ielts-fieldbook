import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath: string) => readFileSync(path.join(ROOT, relPath), 'utf8');

function parseRootHeaderBlock(headersFile: string) {
  const firstBlock = headersFile.trim().split(/\r?\n\r?\n/)[0] || '';
  const lines = firstBlock.split(/\r?\n/);
  expect(lines[0]?.trim()).toBe('/*');

  const map = new Map<string, string[]>();
  for (const line of lines.slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf(':');
    expect(at).toBeGreaterThan(0);
    const name = trimmed.slice(0, at).trim();
    const value = trimmed.slice(at + 1).trim();
    map.set(name, [...(map.get(name) || []), value]);
  }
  return map;
}

function parseCspDirectives(cspValue: string) {
  const directives = new Map<string, string[]>();
  for (const rawPart of cspValue.split(';')) {
    const part = rawPart.trim();
    if (!part) continue;
    const [name, ...tokens] = part.split(/\s+/);
    directives.set(name.toLowerCase(), tokens);
  }
  return directives;
}

describe('Phase 5D security headers (enforced CSP + HSTS progression)', () => {
  test('public/_headers /* block enforces strict Content-Security-Policy with zero Report-Only policy', () => {
    const headersText = readText('public/_headers');
    expect(headersText).not.toMatch(/^\s*Content-Security-Policy-Report-Only\s*:/im);

    const rootHeaders = parseRootHeaderBlock(headersText);
    const cspValues = rootHeaders.get('Content-Security-Policy') || [];
    expect(cspValues).toHaveLength(1);

    const directives = parseCspDirectives(cspValues[0]);
    expect(directives.get('default-src')).toEqual(["'self'"]);

    const html = readText('index.html');
    const headMatch = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
    expect(headMatch).not.toBeNull();
    const inlineScripts = [...headMatch![1].matchAll(/<script(?![^>]*\bsrc\b)(?![^>]*\btype\s*=\s*["']module["'])[^>]*>([\s\S]*?)<\/script>/gi)];
    expect(inlineScripts).toHaveLength(1);
    const expectedHash = `'sha256-${createHash('sha256').update(inlineScripts[0][1], 'utf8').digest('base64')}'`;

    const scriptSrc = directives.get('script-src') || [];
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).toContain(expectedHash);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");

    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('form-action')).toEqual(["'self'"]);
    expect(directives.get('report-uri')).toEqual(['/api/diagnostics']);

    const connectSrc = directives.get('connect-src') || [];
    expect(connectSrc).toContain("'self'");
    expect(connectSrc).toContain('https://*.supabase.co');
    expect(connectSrc).toContain('wss://*.supabase.co');
    expect(connectSrc).toContain('blob:');
    expect(connectSrc.some(token => token.includes('127.0.0.1') || token.includes('localhost'))).toBe(false);
  });

  test('public/_headers /* block sets HSTS max-age >= 2592000 without includeSubDomains', () => {
    const rootHeaders = parseRootHeaderBlock(readText('public/_headers'));
    const hstsValues = rootHeaders.get('Strict-Transport-Security') || [];
    expect(hstsValues).toHaveLength(1);

    const hsts = hstsValues[0];
    const maxAgeMatch = /\bmax-age=(\d+)\b/i.exec(hsts);
    expect(maxAgeMatch, `Expected max-age in Strict-Transport-Security: ${hsts}`).not.toBeNull();
    expect(Number(maxAgeMatch![1])).toBeGreaterThanOrEqual(2_592_000);
    expect(hsts).not.toMatch(/\bincludeSubDomains\b/i);
  });
});
