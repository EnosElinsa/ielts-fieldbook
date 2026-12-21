import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselineList = JSON.parse(fs.readFileSync(path.join(root, 'scripts/typecheck-baseline.json'), 'utf8'));
const baseline = new Set(baselineList);
const tsNoCheckPattern = /^\s*(?:\/\/|\/\*)\s*@ts-nocheck\b/m;
const current = [];

function scan(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) scan(absolute);
    else if (/\.tsx?$/.test(entry.name) && tsNoCheckPattern.test(fs.readFileSync(absolute, 'utf8'))) {
      current.push(path.relative(root, absolute).replaceAll('\\', '/'));
    }
  }
}

for (const directory of ['src', 'functions', 'e2e', 'scripts', 'tests']) {
  scan(path.join(root, directory));
}

if (fs.existsSync(path.join(root, 'playwright.config.ts')) && tsNoCheckPattern.test(fs.readFileSync(path.join(root, 'playwright.config.ts'), 'utf8'))) {
  current.push('playwright.config.ts');
}

const currentSet = new Set(current);
const added = current.filter(file => !baseline.has(file));
const stale = baselineList.filter(file => !currentSet.has(file));

if (added.length) {
  console.error(`New @ts-nocheck suppressions are prohibited:\n${added.join('\n')}`);
  process.exitCode = 1;
}
if (stale.length) {
  console.error(`Stale entries in scripts/typecheck-baseline.json must be removed:\n${stale.join('\n')}`);
  process.exitCode = 1;
}
if (!added.length && !stale.length) {
  console.log(`Type safety: ${current.length} grandfathered files; no new @ts-nocheck suppressions.`);
}
