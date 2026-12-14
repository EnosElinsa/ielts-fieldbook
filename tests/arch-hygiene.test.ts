import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath: string) => readFileSync(path.join(ROOT, relPath), 'utf8');

function listCodeFiles(relDir: string): string[] {
  const dir = path.join(ROOT, relDir);
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      results.push(...listCodeFiles(rel));
    } else if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
      results.push(rel);
    }
  }
  return results;
}

describe('Phase 5 architectural & build hygiene (R5.1 / R5.2)', () => {
  test('removes unused motion dependency from package.json and vite.config.ts', () => {
    const pkg = JSON.parse(readText('package.json')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.motion).toBeUndefined();
    expect(pkg.devDependencies?.motion).toBeUndefined();

    const viteConfig = readText('vite.config.ts');
    expect(viteConfig).not.toMatch(/['"`](?:motion|framer-motion)['"`]/);
  });

  test('removes dead pages/modals and any remaining imports of deleted symbols', () => {
    for (const removed of [
      'src/features/exam/ExamTodayPage.tsx',
      'src/features/modals/SettingsModal.tsx',
      'src/features/modals/SettingsModal.test.tsx',
    ]) {
      expect(existsSync(path.join(ROOT, removed)), `${removed} should be deleted`).toBe(false);
    }

    const forbidden = /\b(?:ExamTodayPage|SettingsModal|VocabularyWrongPage|deriveVocabularyStatus)\b/;
    const files = [
      ...listCodeFiles('src'),
      ...listCodeFiles('tests'),
      ...listCodeFiles('functions'),
      ...listCodeFiles('e2e'),
    ].filter(rel => rel !== 'tests/arch-hygiene.test.ts');

    const matches: string[] = [];
    for (const rel of files) {
      if (forbidden.test(readText(rel))) {
        matches.push(rel);
      }
    }
    expect(matches, 'Deleted dead-code symbols must have zero remaining references').toEqual([]);
  });

  test('typecheck-baseline.json reduces grandfathered @ts-nocheck files below 33 and clears priority core files', () => {
    const baseline = JSON.parse(readText('scripts/typecheck-baseline.json')) as string[];
    expect(Array.isArray(baseline)).toBe(true);
    expect(baseline.length).toBeLessThan(33);

    const checkScript = readText('scripts/check-type-safety.mjs');
    expect(checkScript).toContain('typecheck-baseline.json');

    const baselineSet = new Set(baseline);
    const priorityCore = [
      'src/domain/backup.ts',
      'src/domain/stories.ts',
      'src/domain/speaking.ts',
      'src/domain/state.ts',
      'src/domain/assessment.ts',
      'src/domain/plans.ts',
      'src/storage/remote.ts',
    ];
    for (const coreFile of priorityCore) {
      expect(baselineSet.has(coreFile), `${coreFile} should be removed from typecheck-baseline.json`).toBe(false);
      expect(readText(coreFile), `${coreFile} must not contain @ts-nocheck`).not.toMatch(/@ts-nocheck\b/);
    }
  });
});
