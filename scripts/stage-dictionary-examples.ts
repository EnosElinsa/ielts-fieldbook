import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dictionaryExampleBatch } from './dictionary-example-batch';

// Generate a complete, reviewable import outside versioned source. The editor decides when to apply it.
const [batch, input, output, ...extra] = process.argv.slice(2);
if (!batch || !input || !output || extra.length || !path.resolve(output).startsWith(path.resolve('local') + path.sep)) {
  throw new Error('Usage: vite-node scripts/stage-dictionary-examples.ts 01 candidates.jsonl local/work/examples/new.json');
}
const file = 'src/domain/vocabulary/dictionaryDisplayRevisions.json';
const original = fs.readFileSync(file, 'utf8');
const installed = JSON.parse(original) as { variantId: string }[];
if (installed.some(row => row.variantId.startsWith('dictionary-sentence:' + batch + ':'))) {
  throw new Error('This batch number has already been used.');
}
const candidates = fs.readFileSync(input, 'utf8').split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
execFileSync(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/audit-vocabulary-quality.ts', '--check'], {
  stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true,
});
const report = JSON.parse(fs.readFileSync('local/audits/vocabulary-quality.json', 'utf8'));
if (!report.sourceSnapshot || !fs.readFileSync('docs/vocabulary-quality-report.md', 'utf8').includes('`' + report.sourceSnapshot + '`') ||
    fs.readFileSync(file, 'utf8') !== original) throw new Error('Stale snapshot. Run npm run vocabulary:quality.');
const rows = dictionaryExampleBatch(report, candidates, batch);
fs.mkdirSync(path.dirname(output), { recursive: true });
const staged = '[\n' + [...installed, ...rows].map(row => '  ' + JSON.stringify(row)).join(',\n') + '\n]\n';
fs.writeFileSync(output, staged, { flag: 'wx' });
console.log(JSON.stringify({ sourceSnapshot: report.sourceSnapshot, batch, staged: rows.length, output, status: 'review-required' }));
