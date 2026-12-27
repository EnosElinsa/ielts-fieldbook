#!/usr/bin/env node
/** Administrator-only shared catalog seed. Dry run is the default; never deletes rows. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { asRows, runSeed, seedOptions } from './lib/seed.mjs';
import { reviewedQuestion } from '../src/domain/exam/questionRevisions.ts';
import { validateCatalog } from './lib/exam-import.mjs';
import { readPrivateExamImage, verifyImageBytes } from './lib/exam-images.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flags = seedOptions(process.argv.slice(2), true);
if (flags.help) {
  console.log('seed-exams [--dry-run | --compare | --apply] [--catalog FILE --assets DIR --audit FILE --manifest FILE] [--target ORIGIN --input DIGEST --confirm DIGEST]. See docs/evidence/exam.md.');
  process.exit(0);
}
const options = {
  ...flags, catalog: path.resolve(flags.catalog || path.join(root, 'local/data/exams/bank/catalog.json')),
  assets: path.resolve(flags.assets || path.join(root, 'local/data/exams/bank/assets')),
};
if ((flags.compare || flags.apply) && !(flags.catalog && flags.assets && flags.audit))
  throw Error('Specify --catalog, --assets and --audit for remote operations.');
if ((flags.compare || flags.apply) && flags.manifest) throw Error('Write a local manifest only in dry-run mode.');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const bytes = await fs.readFile(options.catalog);
let catalog;
try { catalog = JSON.parse(bytes.toString('utf8')); } catch { throw Error('Invalid exam JSON.'); }
catalog.questions = catalog.questions.map(reviewedQuestion);
const validation = validateCatalog(catalog);
if (validation.errors.length) throw new Error(`Catalog has ${validation.errors.length} audit errors; inspect its audit.json before seeding.`);
let savedAudit;
try { savedAudit = JSON.parse(await fs.readFile(options.audit || path.join(path.dirname(options.catalog), 'audit.json'), 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if ((flags.compare || flags.apply) && !Array.isArray(savedAudit?.errors)) throw Error('Missing the matching saved audit.');
if (savedAudit?.errors?.length) throw new Error(`Saved audit has ${savedAudit.errors.length} errors; rebuild the bank before seeding.`);
const tables = { exam_papers: catalog.papers, exam_sections: catalog.sections, exam_passages: catalog.passages, exam_questions: catalog.questions, exam_assets: catalog.assets };
const paperIds = new Set(catalog.papers.map(paper => paper.id));
const sectionIds = new Set(catalog.sections.map(section => section.id));
const assetIds = new Set(catalog.assets.map(asset => asset.id));
const mandatory = [];
if (!catalog.papers.length || !catalog.sections.length || !catalog.questions.length) mandatory.push('Catalog has no practice content.');
for (const [table, records] of Object.entries(tables)) {
  const ids = new Set();
  for (const row of records) {
    if (!row.id || ids.has(row.id)) mandatory.push(`Missing/duplicate identifier in ${table}.`);
    ids.add(row.id);
    if (!row.provenance?.sourceUrl || !row.provenance?.contentHash || !row.provenance?.authorization) mandatory.push(`Missing provenance in ${table}.`);
  }
}
for (const section of catalog.sections) {
  if (!paperIds.has(section.paperId)) mandatory.push(`Missing paper for ${section.id}.`);
  if (section.status !== 'ready') mandatory.push(`Section ${section.id} is incomplete.`);
  const questions = catalog.questions.filter(question => question.sectionId === section.id);
  if (!questions.length || questions.reduce((total, question) => total + (question.points || 1), 0) !== section.questionCount) mandatory.push(`Question-count mismatch in ${section.id}.`);
  if (section.skill === 'listening' && (!section.assetId || !assetIds.has(section.assetId) || !section.sentences?.length)) mandatory.push(`Missing listening audio/transcript in ${section.id}.`);
  if (section.skill === 'reading' && !catalog.passages.some(passage => passage.sectionId === section.id && passage.paragraphs?.some(paragraph => paragraph.text?.trim()))) mandatory.push(`Missing reading passage in ${section.id}.`);
}
for (const row of [...catalog.questions, ...catalog.passages, ...catalog.assets]) {
  if (row.paperId && !paperIds.has(row.paperId)) mandatory.push(`Missing paper for ${row.id}.`);
  if (row.sectionId && !sectionIds.has(row.sectionId)) mandatory.push(`Missing section for ${row.id}.`);
}
// Learning records and exported browser credentials must never enter a shared bank.
function personal(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => ['cookie', 'cookies', 'access_token', 'refresh_token', 'service_role_key', 'user_id', 'uid', 'mobile', 'responses', 'transcriptInput', 'selfRating', 'user_audio', 'select_answer', 'evaluate_result'].includes(key) || personal(child));
}
if (personal(catalog)) mandatory.push('Shared catalog contains account data or credentials.');
if (mandatory.length) throw new Error(`${mandatory.length} missing/invalid mandatory content records. ${mandatory.slice(0, 8).join(' ')}`);

const contentTypes = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
const assets = [];
const paths = new Set();
for (const asset of catalog.assets) {
  if (asset.unavailable) throw new Error(`Asset ${asset.id} is marked unavailable.`);
  const relative = asset.storagePath;
  if (!relative || path.isAbsolute(relative) || relative.includes('\\') || relative.split('/').some(part => !part || part === '..' || part === '.')) throw new Error(`Unsafe storage path for ${asset.id}.`);
  const filename = path.resolve(options.assets, relative);
  const contentType = contentTypes[path.extname(filename).toLowerCase()];
  if (!contentType || !contentType.startsWith(`${asset.kind}/`)) throw new Error(`Unsupported asset type for ${asset.id}.`);
  const realRoot = await fs.realpath(options.assets), realFile = await fs.realpath(filename);
  if (!realFile.startsWith(realRoot + path.sep)) throw new Error(`Asset ${asset.id} escapes the asset directory.`);
  const buffer = await fs.readFile(filename);
  if (!buffer.length) throw new Error(`Asset ${asset.id} is empty.`);
  if (paths.has(relative)) continue;
  paths.add(relative);
  if (asset.kind === 'image') verifyImageBytes(buffer, asset.id);
  assets.push({ id:asset.id, storagePath: relative, file: filename, contentType, bytes: buffer.length, sha256: sha256(buffer) });
}
const manifest = { schemaVersion: 1, catalogSha256: sha256(bytes),
  counts: Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length])),
  answerSlots: catalog.questions.reduce((sum, question) => sum + (question.points || 1), 0),
  assets: { count: assets.length, bytes: assets.reduce((sum, asset) => sum + asset.bytes, 0), sha256: sha256(JSON.stringify(assets.map(({ storagePath, sha256: digest }) => ({ storagePath, sha256: digest })).sort((a, b) => a.storagePath.localeCompare(b.storagePath)))) },
  warnings: validation.warnings,
};
async function workers(items, action) {
  let index = 0, stopped = false;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (!stopped && index < items.length) {
      const item = items[index++];
      try { await action(item); } catch (error) { stopped = true; throw error; }
    }
  }));
}
async function upload(client) {
  let assetCount = 0, reusedCount = 0;
  await workers(assets, async asset => {
    const bucket = client.storage.from('exam-assets');
    const { data: existing } = await bucket.info(asset.storagePath);
    if (existing?.metadata?.sha256 === asset.sha256 && existing.size === asset.bytes) reusedCount++;
    else {
      const buffer = await fs.readFile(asset.file);
      if (sha256(buffer) !== asset.sha256) throw Error('Asset changed after validation.');
      for (let attempt = 0; ; attempt++) {
        const { error } = await bucket.upload(asset.storagePath, buffer, { contentType: asset.contentType, upsert: true, metadata: { sha256: asset.sha256 } });
        if (!error) break;
        const status = Number(error.statusCode || 0);
        if (attempt >= 3 || (status >= 400 && status < 500 && status !== 408 && status !== 429)) throw new Error(`Exam asset upload failed (${status || 'storage error'}). Catalog rows were not seeded; retry is safe.`);
        await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
      }
    }
    if (asset.contentType.startsWith('image/')) await readPrivateExamImage(bucket, asset, asset.sha256);
    assetCount++;
    if (assetCount % 10 === 0 || assetCount === assets.length) console.log(`Assets ready: ${assetCount}/${assets.length} (${reusedCount} verified unchanged).`);
  });
}
const result = await runSeed({
  kind: 'exams', source: [await fs.realpath(options.catalog), await fs.realpath(options.assets), manifest.catalogSha256, savedAudit],
  tables: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, asRows(rows)])),
  assets: assets.map(({ storagePath, sha256 }) => ({ storagePath, sha256 })),
  upload,
}, options);
const report = { ...result, ...manifest };
if (options.manifest) {
  await fs.mkdir(path.dirname(options.manifest), { recursive: true });
  await fs.writeFile(options.manifest, JSON.stringify(report, null, 2), { flag:'wx' });
}
console.log(JSON.stringify(report, null, 2));
