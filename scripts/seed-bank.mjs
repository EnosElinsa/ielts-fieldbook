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
  // Compare reserved IDs, so subsets, reordered samples and mixed banks
  // cannot pass as complete private inputs.
  const ids = data => {
    if (name === 'speaking-samples.json') return Object.keys(data?.byId ?? {});
    const rows = Array.isArray(data) ? data : data?.topics;
    return Array.isArray(rows) ? rows.map(row => row?.id) : [];
  };
  const reserved = new Set(ids(JSON.parse(await fs.readFile(path.join(samplesDir, name), 'utf8'))));
  if (ids(parsed).some(id => reserved.has(id))) throw Error('Public sample detected in ' + name);
  return parsed;
}
const writing = await read('questions.json');
const speaking = await read('speaking-questions.json');
const topics = Array.isArray(speaking) ? speaking : speaking?.topics;
const examples = (await read('speaking-samples.json'))?.byId;
const text = value => typeof value === 'string' && value.trim().length > 0;
const lines = value => Array.isArray(value) && value.length > 0 && value.every(text);
const pair = (questions, answers) => lines(questions) && lines(answers) && questions.length === answers.length;
if (!Array.isArray(writing) || writing.some(q => !text(q?.prompt) || ![1,2,'1','2'].includes(q.type)))
  throw Error('Incomplete writing bank.');
if (!Array.isArray(topics) || topics.some(q => !text(q?.id) || !text(q.title) || ![1,2,3,'1','2','3'].includes(q.part)))
  throw Error('Incomplete speaking bank.');
function covered(topic) {
  const item = examples[topic.id];
  if (!item || !Object.hasOwn(examples, topic.id)) return false;
  if (Number(topic.part) === 1) return pair(topic.questions, item.samples);
  if (Number(topic.part) === 3) return pair(topic.part3 ?? topic.questions, item.part3Samples ?? item.samples);
  if (!text(topic.cueCard) || !text(item.sampleAnswer)) return false;
  return (topic.part3 === undefined && item.part3Samples === undefined) || pair(topic.part3, item.part3Samples);
}
if (!examples || typeof examples !== 'object' || Array.isArray(examples) ||
    Object.keys(examples).length !== topics.length || !topics.every(covered))
  throw Error('Speaking samples do not cover the supplied topics.');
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
