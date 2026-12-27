#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asRows, digest, runSeed, seedOptions } from './lib/seed.mjs';

const options = seedOptions(process.argv.slice(2));
if (options.help) {
  console.log('seed-bank [--source DIRECTORY] [--dry-run | --compare | --apply] [--target ORIGIN --input DIGEST --confirm DIGEST] [--prune --confirm-delete DIGEST]. See docs/evidence/exam.md.');
  process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = await fs.realpath(options.source || path.join(root, 'local/data/banks'));
const samplesDir = path.join(root, 'public/sample');
if (source === samplesDir) throw Error('Public samples cannot be seeded.');
async function read(name) {
  const file = await fs.realpath(path.join(source, name));
  if (path.dirname(file) !== source) throw Error('Input leaves the source directory.');
  const text = await fs.readFile(file, 'utf8');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw Error('Invalid JSON in ' + name); }
  const sample = JSON.parse(await fs.readFile(path.join(samplesDir, name), 'utf8'));
  if (JSON.stringify(sample) === JSON.stringify(parsed)) throw Error('Public sample detected in ' + name);
  return parsed;
}
const writing = await read('questions.json');
const speaking = await read('speaking-questions.json');
const topics = Array.isArray(speaking) ? speaking : speaking.topics;
const examples = (await read('speaking-samples.json')).byId;
if (!Array.isArray(writing) || writing.some(q => !q?.prompt?.trim() || !['1','2'].includes(String(q.type))))
  throw Error('Incomplete writing bank.');
if (!Array.isArray(topics) || topics.some(q => !q?.title?.trim() || !(q.questions?.length || q.cueCard?.length)))
  throw Error('Incomplete speaking bank.');
if (!examples || Object.keys(examples).length !== topics.length || topics.some(({id}) => {
  const item = examples[id];
  return !item?.samples?.length && !item?.sampleAnswer?.length;
})) throw Error('Speaking samples do not cover the supplied topics.');
const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
const assets = [];
for (const image of new Set(writing.map(row => row.image).filter(Boolean))) {
  const contentType = types[path.extname(image).toLowerCase()];
  if (!contentType || !/^question-assets\/[\w .-]+$/.test(image)) throw Error('Unexpected asset reference.');
  const file = await fs.realpath(path.join(source, image));
  if (file !== path.join(source, image)) throw Error('Asset outside the reviewed input.');
  const bytes = await fs.readFile(file);
  if (!bytes.length) throw Error('Empty asset.');
  assets.push({ name: path.basename(file), digest: digest(bytes), bytes: bytes.length, contentType });
}
const tables = {
  writing_questions: asRows(writing.map(q => q.image ? { ...q,
    image: (options.target || '') + '/storage/v1/object/public/question-assets/' + encodeURIComponent(path.basename(q.image)),
  } : q)),
  speaking_topics: asRows(topics),
  speaking_samples: Object.entries(examples).map(([id,payload]) => ({id,payload})),
};
const upload = async ({ storage }) => {
  for (const asset of assets) {
    const bytes = await fs.readFile(path.join(source, 'question-assets', asset.name));
    if (digest(bytes) !== asset.digest) throw Error('Asset has changed since validation.');
    const { error } = await storage.from('question-assets').upload(asset.name, bytes, {
      upsert: true, contentType: asset.contentType, metadata: { sha256: asset.digest },
    });
    if (error) throw Error('Asset upload interrupted. No rows removed.');
  }
};
const result = await runSeed({ kind: 'bank', source, tables, assets, upload }, options);
console.log(JSON.stringify({ ...result, incompleteTopics: topics.filter(t=>t.incomplete).length }, null, 2));
