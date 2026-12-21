import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
// @ts-expect-error jsdom does not ship bundled TypeScript declarations.
import { JSDOM } from 'jsdom';
import { describe, expect, test } from 'vitest';
import { applyTheme, type Theme } from '../src/context/ThemeContext';

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath: string) => readFileSync(path.join(ROOT, relPath), 'utf8');
const stripCssComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function extractPrePaintScript(html: string): string {
  const headMatch = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
  expect(headMatch, 'index.html should have a <head>').not.toBeNull();
  const scripts = [...headMatch![1].matchAll(/<script(?![^>]*\bsrc\b)(?![^>]*\btype\s*=\s*["']module["'])[^>]*>([\s\S]*?)<\/script>/gi)];
  expect(scripts, 'index.html <head> should contain one synchronous inline pre-paint script').toHaveLength(1);
  return scripts[0][1];
}

function runPrePaintScript(
  html: string,
  options: { storedTheme?: string | null; throwOnStorage?: boolean; prefersDark: boolean },
) {
  const dom = new JSDOM(html, {
    url: 'https://fieldbook.local/',
    runScripts: 'outside-only',
    beforeParse(window: Window) {
      if (options.throwOnStorage) {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('Storage disabled', 'SecurityError');
          },
        });
      } else if (options.storedTheme != null) {
        window.localStorage.setItem('fieldbook-theme-v1', options.storedTheme);
      } else {
        window.localStorage.removeItem('fieldbook-theme-v1');
      }
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (query: string) => ({
          matches: query.includes('prefers-color-scheme: dark') ? options.prefersDark : false,
          media: query,
          addEventListener() {},
          removeEventListener() {},
        }),
      });
    },
  });
  const scriptBody = extractPrePaintScript(html);
  vm.runInContext(scriptBody, dom.getInternalVMContext());
  return {
    dataTheme: dom.window.document.documentElement.dataset.theme,
    colorScheme: dom.window.document.documentElement.style.colorScheme,
    themeColors: [...dom.window.document.querySelectorAll('meta[name="theme-color"]')].map(meta =>
      meta.getAttribute('content'),
    ),
    dom,
  };
}

describe('Phase 3A: pre-paint theme script, CSP hash, and CSS architecture', () => {
  test.each<{
    label: string;
    storedTheme?: string | null;
    throwOnStorage?: boolean;
    prefersDark: boolean;
    expectedTheme: Theme;
  }>([
    { label: 'explicit dark overrides light OS', storedTheme: 'dark', prefersDark: false, expectedTheme: 'dark' },
    { label: 'explicit light overrides dark OS', storedTheme: 'light', prefersDark: true, expectedTheme: 'light' },
    { label: 'system follows dark OS', storedTheme: 'system', prefersDark: true, expectedTheme: 'dark' },
    { label: 'system follows light OS', storedTheme: 'system', prefersDark: false, expectedTheme: 'light' },
    { label: 'unset follows dark OS', storedTheme: null, prefersDark: true, expectedTheme: 'dark' },
    { label: 'throwing localStorage falls back to dark OS', throwOnStorage: true, prefersDark: true, expectedTheme: 'dark' },
    { label: 'throwing localStorage falls back to light OS', throwOnStorage: true, prefersDark: false, expectedTheme: 'light' },
  ])('index.html pre-paint script matches ThemeContext ($label)', ({ storedTheme, throwOnStorage, prefersDark, expectedTheme }) => {
    const html = readText('index.html');
    const prePaint = runPrePaintScript(html, { storedTheme, throwOnStorage, prefersDark });

    const originalMatchMedia = window.matchMedia;
    try {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (query: string) => ({
          matches: query.includes('prefers-color-scheme: dark') ? prefersDark : false,
          media: query,
          addEventListener() {},
          removeEventListener() {},
        }),
      });
      document.head.innerHTML = '<meta name="theme-color" content="#f6f7f9" /><meta name="theme-color" content="#18191c" />';
      const appliedTheme: Theme = storedTheme === 'dark' || storedTheme === 'light' ? storedTheme : 'system';
      applyTheme(appliedTheme);
      const expectedDataTheme = document.documentElement.dataset.theme;
      const expectedColorScheme = document.documentElement.style.colorScheme;
      const expectedMetaContents = [...document.querySelectorAll('meta[name="theme-color"]')].map(meta =>
        meta.getAttribute('content'),
      );

      expect(prePaint.dataTheme).toBe(expectedDataTheme);
      expect(expectedDataTheme).toBe(expectedTheme);
      expect(prePaint.colorScheme).toBe(expectedColorScheme);
      expect(prePaint.themeColors).toEqual(expectedMetaContents);
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
      prePaint.dom.window.close();
    }
  });

  test('public/_headers Content-Security-Policy script-src includes exact SHA-256 of index.html inline script', () => {
    const html = readText('index.html');
    const scriptBody = extractPrePaintScript(html);
    const expectedHash = `'sha256-${createHash('sha256').update(scriptBody, 'utf8').digest('base64')}'`;

    const headers = readText('public/_headers');
    const cspLine = headers
      .split(/\r?\n/)
      .find(line => line.trim().startsWith('Content-Security-Policy:'));
    expect(cspLine, 'Content-Security-Policy header must exist').toBeDefined();

    const scriptSrc = cspLine!
      .split(';')
      .map(directive => directive.trim())
      .find(directive => directive.startsWith('script-src'));
    expect(scriptSrc, 'script-src directive must exist').toBeDefined();
    expect(scriptSrc!.split(/\s+/)).toContain(expectedHash);
  });

  test('CSS architecture removes global letter-spacing override, deduplicates dark tokens, and avoids light-dark()', () => {
    const styleFiles = readdirSync(path.join(ROOT, 'src/styles')).filter(name => name.endsWith('.css'));
    for (const file of styleFiles) {
      const css = stripCssComments(readText(`src/styles/${file}`));
      expect(css, `${file} must not declare * { letter-spacing: 0 !important }`).not.toMatch(
        /\*\s*\{[^}]*letter-spacing\s*:\s*0\s*!important/i,
      );
    }

    const tokensCss = stripCssComments(readText('src/styles/tokens.css'));
    expect(tokensCss).not.toMatch(/light-dark\(/i);
    expect(tokensCss).not.toMatch(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{\s*:root:not\(\[data-theme=light\]\)/i);

    const darkBlocks = [...tokensCss.matchAll(/:root\[data-theme=(?:"|')?dark(?:"|')?\]\s*\{([^}]*)\}/g)];
    expect(darkBlocks).toHaveLength(1);
    const darkBlockBody = darkBlocks[0][1];
    expect(darkBlockBody).toMatch(/color-scheme\s*:\s*dark/i);
    for (const token of ['--bg', '--sheet', '--ink', '--muted', '--rule', '--input-border', '--blue']) {
      expect(darkBlockBody, `dark block must define concrete hex for ${token}`).toMatch(
        new RegExp(`${token}\\s*:\\s*#[0-9a-f]{3,8}\\b`, 'i'),
      );
    }

    const recordingPlayerCss = stripCssComments(readText('src/styles/recording-player.css'));
    expect(recordingPlayerCss).not.toMatch(/\.recording-player\s+audio\s*\{[^}]*color-scheme\s*:\s*light\s+dark/i);
  });

  test('assessment.css, today.css, and shell.css eliminate hardcoded light-surface hexes', () => {
    const assessmentCss = stripCssComments(readText('src/styles/assessment.css'));
    for (const bad of ['#fffefa', '#59666c', '#4f5f66', '#f3f0e9']) {
      expect(assessmentCss.toLowerCase()).not.toContain(bad);
    }

    const todayCss = stripCssComments(readText('src/styles/today.css'));
    for (const bad of ['#eee9df', '#75684e', '#3c6d58', '#e4e2dc', '#b7aea0', '#6d3b2e']) {
      expect(todayCss.toLowerCase()).not.toContain(bad);
    }
    expect(todayCss).not.toMatch(/background\s*:\s*#fff(?:fff)?(?=[;\s}])/i);

    const shellCss = stripCssComments(readText('src/styles/shell.css'));
    for (const bad of ['#ece9e1', '#e8ecea', 'rgba(241,238,231', 'rgba(250,249,245']) {
      expect(shellCss.toLowerCase().replace(/\s+/g, '')).not.toContain(bad.replace(/\s+/g, ''));
    }
  });

  test('all CSS z-index values use --z-* tokens and --z-sticky-sub < --z-sticky', () => {
    const tokensCss = stripCssComments(readText('src/styles/tokens.css'));
    const stickySubMatch = tokensCss.match(/--z-sticky-sub\s*:\s*(\d+)\s*;/);
    const stickyMatch = tokensCss.match(/--z-sticky\s*:\s*(\d+)\s*;/);
    expect(stickySubMatch, '--z-sticky-sub must be defined in tokens.css').not.toBeNull();
    expect(stickyMatch, '--z-sticky must be defined in tokens.css').not.toBeNull();
    expect(Number(stickySubMatch![1])).toBeLessThan(Number(stickyMatch![1]));

    const cssPaths = [
      ...readdirSync(path.join(ROOT, 'src/styles'))
        .filter(name => name.endsWith('.css'))
        .map(name => `src/styles/${name}`),
      'src/features/exam/source-annotations.css',
    ];
    for (const relPath of cssPaths) {
      const css = stripCssComments(readText(relPath));
      const rawZIndex = [...css.matchAll(/z-index\s*:\s*([^;}\n]+)/gi)]
        .map(match => match[1].trim())
        .filter(value => value !== '0' && !/^var\(--z-[a-z0-9-]+\)$/i.test(value));
      expect(rawZIndex, `${relPath} has raw ad-hoc z-index values`).toEqual([]);
    }
  });

  test('WCAG 1.4.11 var(--input-border) is enforced on inputs/textareas/selects', () => {
    const deskCss = stripCssComments(readText('src/styles/desk.css'));
    const speakingCss = stripCssComments(readText('src/styles/speaking.css'));
    const intensiveCss = stripCssComments(readText('src/styles/intensive.css'));
    const sourceAnnotationsCss = stripCssComments(readText('src/features/exam/source-annotations.css'));
    const workbenchCss = stripCssComments(readText('src/styles/workbench.css'));
    const polishCss = stripCssComments(readText('src/styles/component-polish.css'));

    const combinedTextareas = `${deskCss}\n${speakingCss}\n${workbenchCss}\n${polishCss}`;
    expect(combinedTextareas).toMatch(/textarea[^}]*var\(--input-border\)/i);
    expect(deskCss).not.toMatch(/(?:^|[},])\s*textarea\s*\{[^}]*border[^:]*:[^;]*var\(--rule\)/i);
    expect(speakingCss).not.toMatch(/(?:\.notes-area|\.speaking-workspace\s+\.editor\s*>\s*textarea)\s*\{[^}]*border[^:]*:[^;]*var\(--rule\)/i);
    expect(workbenchCss).not.toMatch(/textarea\s*\{[^}]*border-color\s*:\s*var\(--rule\)/i);

    const hasNotesAreaBorder =
      /(?:\.notes-area|textarea)[^{]*\{[^}]*var\(--input-border\)/i.test(combinedTextareas);
    expect(hasNotesAreaBorder).toBe(true);

    expect(intensiveCss).toMatch(/\.intensive-step\s+textarea[^{]*\{[^}]*var\(--input-border\)/i);
    expect(intensiveCss).not.toMatch(/\.intensive-step\s+textarea[^{]*\{[^}]*var\(--rule\)/i);

    expect(sourceAnnotationsCss).toMatch(/\.source-note-field\s+textarea\s*\{[^}]*var\(--input-border\)/i);
    expect(sourceAnnotationsCss).toMatch(/\.source-evidence-tools\s+select\s*\{[^}]*var\(--input-border\)/i);

    const allCssFiles = [
      ...readdirSync(path.join(ROOT, 'src/styles'))
        .filter(name => name.endsWith('.css'))
        .map(name => `src/styles/${name}`),
      'src/features/exam/source-annotations.css',
    ];
    const offendingRules: string[] = [];
    for (const relPath of allCssFiles) {
      const css = stripCssComments(readText(relPath));
      for (const match of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
        const selectorList = match[1].trim();
        const body = match[2];
        if (!/border(?:-color|-top-color|-right-color|-bottom-color|-left-color)?\s*:[^;]*var\(--rule\)/i.test(body)) continue;
        // Split top-level selector list and strip :has(...) / :is(...) wrappers only for subject checks
        const selectors = selectorList.split(',');
        const hasControlSubject = selectors.some(rawSel => {
          const sel = rawSel.replace(/:has\([^)]*\)/gi, '').trim();
          if (/\[type\s*=\s*["']?(?:checkbox|radio|range|file|hidden)["']?\]/i.test(sel)) return false;
          if (/\.command-input\s+input\b/i.test(sel)) return false;
          if (/:disabled\b|\[disabled\]/i.test(sel)) return false;
          const tail = sel.split(/[\s>+~]+/).pop() || sel;
          return /^(?:input|textarea|select|\.filter-trigger)(?:$|[.#[:])/i.test(tail);
        });
        if (hasControlSubject) {
          offendingRules.push(`${relPath}: ${selectorList}`);
        }
      }
    }
    expect(offendingRules, 'All input/textarea/select/.filter-trigger rules must use var(--input-border), not var(--rule)').toEqual([]);
  });

  test('speaking.css preserves word count at <=380px and has non-contradictory .editor-foot; modals.css keeps .toast without .modal-bg; login.css suppresses transitions under reduced motion', () => {
    const speakingCss = stripCssComments(readText('src/styles/speaking.css'));
    expect(speakingCss).not.toMatch(/\.speaking-workspace\s+\.editor-bar\s*>\s*\.count\s*\{[^}]*display\s*:\s*none/i);
    const hasStickyFoot = /\.speaking-workspace\s+\.editor-foot\s*\{[^}]*position\s*:\s*sticky/i.test(speakingCss);
    const hasStaticFoot = /\.speaking-workspace\s+\.editor-foot\s*\{[^}]*position\s*:\s*static/i.test(speakingCss);
    expect(hasStickyFoot && hasStaticFoot).toBe(false);
    expect(hasStaticFoot).toBe(true);

    const modalsCss = stripCssComments(readText('src/styles/modals.css'));
    expect(modalsCss).toMatch(/\.toast\s*\{/);
    expect(modalsCss).toMatch(/\.toast\.show\s*\{/);
    expect(modalsCss).not.toMatch(/\.modal-bg/);

    const loginCss = stripCssComments(readText('src/styles/login.css'));
    expect(loginCss).toMatch(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{[\s\S]*transition\s*:\s*none\s*!important/i);
  });
});
