#!/usr/bin/env node
import { readFile, realpath } from 'node:fs/promises';
import { asRows, runSeed, seedOptions } from './lib/seed.mjs';

const flags = seedOptions(process.argv.slice(2));
if (flags.help) {
  console.log('seed-vocabulary [--source FILE] [--dry-run | --compare | --apply] [--target ORIGIN --input DIGEST --confirm DIGEST]. See docs/evidence/exam.md.');
  process.exit(0);
}
const source = await realpath(flags.source || new URL('./data/vocabulary-catalog.json',import.meta.url));
const text = await readFile(source,'utf8');
let catalogue;
try { catalogue = JSON.parse(text); } catch { throw Error('Invalid vocabulary JSON.'); }
const {entries,books,units,memberships}=catalogue;
if (![entries,books,units,memberships].every(rows=>Array.isArray(rows) && rows.length)) throw Error('Incomplete vocabulary source.');
const ids=rows=>new Set(rows.map(row=>row.id));
const wordIds=ids(entries), bookIds=ids(books), unitBooks=new Map(units.map(unit=>[unit.id,unit.bookId]));
if (entries.some(entry=>!entry.term || !entry.senses?.length || entry.senses.some(s=>!s.id))
  || units.some(unit=>!bookIds.has(unit.bookId))
  || memberships.some(m=>!bookIds.has(m.bookId) || !wordIds.has(m.entryId) || unitBooks.get(m.unitId)!==m.bookId))
  throw Error('Missing vocabulary data or unresolved reference.');
if(entries.some(entry=>entry.sources?.some(source=>source.accountId||source.type==='assessment')) || entries.some(entry=>entry.history||entry.wrongCount||entry.records))throw new Error('A public catalogue cannot contain personal learning records.');
const senses=entries.flatMap(entry=>entry.senses.map(sense=>({...sense,id:`${entry.id}:${sense.id}`,entryId:entry.id})));
if (senses.some(sense=>sense.definition && !['CC-BY-4.0','CC-BY-SA-4.0'].includes(sense.license))) throw new Error('Public definitions must retain a supported open license.');
const relations=senses.flatMap(sense=>['synonyms','antonyms','collocations','distinctions'].flatMap(kind=>(sense[kind] || []).map((value,index)=>({id:`${sense.id}:${kind}:${index}`,entryId:sense.entryId,senseId:sense.id,kind,value,source:sense.source,license:sense.license}))));
const enrichments=entries.map(entry=>({id:entry.id,entryId:entry.id,status:entry.enrichmentPending?'pending':'available',source:entry.senses?.[0]?.source,license:entry.senses?.[0]?.license,enrichmentPending:Boolean(entry.enrichmentPending)}));
const tables={word_entries:entries,word_senses:senses,word_relations:relations,word_enrichments:enrichments,wordbooks:books,wordbook_units:units,wordbook_memberships:memberships};
const result = await runSeed({
  kind: 'vocabulary', source,
  tables: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, asRows(rows)])),
}, flags);
console.log(JSON.stringify(result, null, 2));
