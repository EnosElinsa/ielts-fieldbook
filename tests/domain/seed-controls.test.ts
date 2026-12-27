import { test, expect } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
// @ts-expect-error Administrator CLI shared adapter.
import { runSeed, seedOptions } from '../../scripts/lib/seed.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'fieldbook-seed-'));
const source = 'synthetic';
const tables = { writing_questions: [{ id: 'new', payload: { id: 'new', prompt: 'Test' } }] };
const opts = { source, endpoint: 'https://example.invalid', target: 'https://example.invalid' };
type Row = { id: string; payload: { id: string; prompt: string } };
function harness() {
  const rows = new Map<string, Row>();
  for (let i=0;i<1003;i++) rows.set('old'+i, { id: 'old'+i, payload: { id: 'old'+i, prompt: 'Prior' } });
  const trace:string[]=[];
  const adapter = {
    async page(_table:string, start:number, size:number) {
      trace.push('read');
      return { rows: [...rows.values()].slice(start,start+Math.min(77,size)), count: rows.size };
    },
    async write(_table:string, data:Row[]) { trace.push('write');data.forEach(row=>rows.set(row.id,row)); },
    async remove(_table:string, ids:string[]) { trace.push('delete');ids.forEach(id=>rows.delete(id)); },
  };
  const config = { kind:'bank', tables, source, connect:async()=>{trace.push('connect');return adapter;}, upload:async()=>{trace.push('upload');} };
  return { rows, trace, adapter, config };
}

test('seed mode is local by default, blocks conflicting switches and validates input before connection', async () => {
  const { config, trace }=harness();
  const local=await runSeed(config,seedOptions([]));
  expect(local.mode).toBe('dry-run');
  expect(()=>seedOptions(['--dry-run','--apply'])).toThrow();
  expect(()=>seedOptions(['--prune'])).toThrow();
  expect(()=>seedOptions(['--apply','--apply'])).toThrow();
  await expect(runSeed({...config,tables:{writing_questions:[...tables.writing_questions,...tables.writing_questions]}},{})).rejects.toThrow(/duplicate/i);
  await expect(runSeed(config,{...opts,compare:true,input:local.input,target:'https://wrong.invalid'})).rejects.toThrow(/target/i);
  await expect(runSeed(config,{...opts,apply:true,input:'changed'})).rejects.toThrow();
  expect(trace).toEqual([]);
});

test('comparison follows all pages and prune requires its own exact reviewed confirmation', async () => {
  const { config, trace, rows }=harness();
  const {input}=await runSeed(config,{});
  const diff=await runSeed(config,{ ...opts,input,compare:true });
  expect(diff.summary.writing_questions).toMatchObject({added:1,extra:1003});
  expect(trace.filter(action=>action==='read').length).toBeGreaterThan(10);
  await expect(runSeed(config,{...opts,input,apply:true,confirm:diff.confirm,prune:true})).rejects.toThrow();
  expect(trace).not.toContain('write');
  const apply={...opts,input,apply:true,confirm:diff.confirm,prune:true,confirmDelete:diff.confirmDelete};
  await runSeed(config,apply);
  expect([...rows.keys()]).toEqual(['new']);
  expect(trace.indexOf('write')).toBeLessThan(trace.indexOf('delete'));
  await expect(runSeed(config,apply)).rejects.toThrow(/diff/i);
  const next=await runSeed(config,{ ...opts,input,compare:true });
  expect(next.summary.writing_questions).toMatchObject({added:0,extra:0,changed:0});
  await runSeed(config,{...opts,input,apply:true,confirm:next.confirm});
  expect(trace.filter(action=>action==='write')).toHaveLength(1);
});

test.each(['upload','write','silent failure','difference','deletion'])('safe interruption at %s',async where=>{
  const { config, trace, adapter, rows }=harness();
  const {input}=await runSeed(config,{});
  const diff=await runSeed(config,{ ...opts,input,compare:true });
  const apply={...opts,input,apply:true,confirm:diff.confirm,prune:true,confirmDelete:diff.confirmDelete};
  const interrupt=async()=>{throw Error('interrupted');};
  if(where==='upload')config.upload=interrupt;
  if(where==='write')adapter.write=interrupt;
  if(where==='silent failure')adapter.write=async()=>{};
  if(where==='difference')rows.delete('old300');
  if(where==='deletion')adapter.remove=async()=>{rows.delete('old10');throw Error('partial deletion');};
  await expect(runSeed(config,apply)).rejects.toThrow();
  expect(trace).not.toContain('delete');
  expect(rows.has('old999')).toBe(true);
  if(where==='deletion'){
    const retry=await runSeed(config,{...opts,input,compare:true});
    expect(retry.confirmDelete).not.toBe(diff.confirmDelete);
    expect(retry.summary.writing_questions.extra).toBe(1002);
  }
});

test('bank command rejects missing, empty, public sample, malformed and duplicate input with no credentials', () => {
  const path=dir();
  const run=()=>execFileSync(process.execPath,['scripts/seed-bank.mjs','--source',path,'--dry-run'],{env:{},encoding:'utf8',stdio:'pipe'});
  const put=(key:string,value:unknown)=>writeFileSync(join(path,key+'.json'),JSON.stringify(value));
  try {
    expect(run).toThrow();
    put('questions',[]);
    put('speaking-questions',[{id:'topic',part:1,title:'Topic',questions:['Question?']}]);
    put('speaking-samples',{byId:{topic:{samples:['Example']}}});
    expect(run).toThrow();
    put('questions',[{id:'a'}]);expect(run).toThrow();
    const q={id:'a',type:'2',prompt:'Test question'};
    put('questions',[q,q]);expect(run).toThrow();
    put('questions',JSON.parse(readFileSync('public/sample/questions.json','utf8')));expect(run).toThrow();
    put('questions',[{...q,image:'question-assets/not-there.png'}]);mkdirSync(join(path,'question-assets'));expect(run).toThrow();
    put('questions',[q]);expect(run()).toContain('dry-run');
  } finally {rmSync(path,{recursive:true,force:true});}
});

test('bank preflight rejects public subsets and reordered samples even alongside valid private data', () => {
  const path = dir();
  const put = (file: string, value: unknown) => writeFileSync(join(path, file + '.json'), JSON.stringify(value));
  const read = (file: string) => JSON.parse(readFileSync('public/sample/' + file + '.json', 'utf8'));
  const run = () => execFileSync(process.execPath, ['scripts/seed-bank.mjs', '--source', path, '--dry-run'], { env: {}, encoding: 'utf8', stdio: 'pipe' });
  try {
    const q = { id: 'private', type: '2', prompt: 'Test question' };
    put('speaking-questions', [{ id: 'topic', part: 1, title: 'Topic', questions: ['Question?'] }]);
    put('speaking-samples', { byId: { topic: { samples: ['Example'] } } });
    put('questions', [q, read('questions').find((row: { type: string }) => row.type === '2')]);
    expect(run).toThrow(/public sample/i);
    put('questions', [q]);
    put('speaking-questions', read('speaking-questions').topics.reverse());
    put('speaking-samples', { byId: Object.fromEntries(Object.entries(read('speaking-samples').byId).reverse()) });
    expect(run).toThrow(/public sample/i);
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('speaking preflight checks each prompt and matching sample, preserving flagged incomplete topics', () => {
  const path = dir();
  const put = (file: string, value: unknown) => writeFileSync(join(path, file + '.json'), JSON.stringify(value));
  const run = () => execFileSync(process.execPath, ['scripts/seed-bank.mjs', '--source', path, '--dry-run'], { env: {}, encoding: 'utf8', stdio: 'pipe' });
  try {
    put('questions', [{ id: 'a', type: '2', prompt: 'Test question' }]);
    const topic = { id: 'topic', title: 'Topic', part: 1, incomplete: true };
    put('speaking-samples', { byId: { topic: { samples: ['Example'] } } });
    for (const questions of [[null], [' '], 'Question?', ['Question?', 'More?']]) {
      put('speaking-questions', [{ ...topic, questions }]);
      expect(run).toThrow();
    }
    put('speaking-questions', [{ ...topic, questions: ['Question?'] }]);
    for (const samples of [[null], [' '], 'Example']) {
      put('speaking-samples', { byId: { topic: { samples } } });
      expect(run).toThrow();
    }
    put('speaking-questions', [{ ...topic, part: 2, cueCard: 'Describe a trip.', part3: ['Why travel?'] }]);
    put('speaking-samples', { byId: { topic: { sampleAnswer: 'Example', part3Samples: [null] } } });
    expect(run).toThrow();
    put('speaking-samples', { byId: { topic: { sampleAnswer: 'Example', part3Samples: ['Reason.'] } } });
    expect(JSON.parse(run())).toMatchObject({ mode: 'dry-run', incompleteTopics: 1 });
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('dry-run CLIs accept complete synthetic vocabulary and exam input, then stop on lost references', () => {
  const path=dir();
  const put=(file:string,value:unknown)=>writeFileSync(join(path,file),JSON.stringify(value));
  const run=(kind:string,...args:string[])=>execFileSync(process.execPath,['scripts/seed-'+kind+'.mjs','--dry-run',...args],{env:{},encoding:'utf8',stdio:'pipe'});
  try {
    const vocabulary={
      entries:[{id:'new',term:'test',senses:[{id:'meaning',synonyms:['trial']}]}],
      books:[{id:'book'}],units:[{id:'unit',bookId:'book'}],
      memberships:[{id:'member',bookId:'book',entryId:'new',unitId:'unit'}],
    };
    const file=join(path,'words.json');
    put('words.json',vocabulary);
    expect(JSON.parse(run('vocabulary','--source',file)).mode).toBe('dry-run');
    put('words.json',{...vocabulary,memberships:[{...vocabulary.memberships[0],entryId:'other'}]});
    expect(()=>run('vocabulary','--source',file)).toThrow();
    put('words.json',{...vocabulary,books:[...vocabulary.books, { id: 'two' }],
      memberships:[{ ...vocabulary.memberships[0],bookId:'two' }]});
    expect(()=>run('vocabulary','--source',file)).toThrow(/unresolved reference/i);
    put('words.json',{...vocabulary,entries:[{...vocabulary.entries[0],history:['personal']}]});
    expect(()=>run('vocabulary','--source',file)).toThrow();

    const provenance={sourceUrl:'example',sourceVersion:'synthetic',contentHash:'test',authorization:'Synthetic'};
    const paper={id:'p',provenance};
    const common={paperId:'p',provenance};
    const section={ ...common,id:'s',skill:'reading',questionCount:1,status:'ready',sentences:[] };
    const catalog={schemaVersion:1,papers:[paper],sections:[section],questions:[{...common,id:'q',sectionId:'s',type:'gap',skill:'reading',number:1,answer:'test'}],
      passages:[{...common,id:'text',sectionId:'s',paragraphs:[{text:'Test passage.'}]}],
      assets:[{...common,id:'a',storagePath:'audio.wav',kind:'audio'}]};
    put('catalog.json',catalog);put('audit.json',{errors:[]});
    const wave=Buffer.alloc(46);
    wave.write('RIFF');wave.writeUInt32LE(38,4);wave.write('WAVEfmt ',8);wave.writeUInt32LE(16,16);
    wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);wave.writeUInt32LE(8000,24);wave.writeUInt32LE(16000,28);
    wave.writeUInt16LE(2,32);wave.writeUInt16LE(16,34);wave.write('data',36);wave.writeUInt32LE(2,40);
    writeFileSync(join(path,'audio.wav'),wave);
    const exam=()=>run('exams','--catalog',join(path,'catalog.json'),'--assets',path);
    expect(JSON.parse(exam()).answerSlots).toBe(1);
    put('catalog.json',{...catalog,questions:[]});
    expect(exam).toThrow();
  } finally {rmSync(path,{recursive:true,force:true});}
});

test('a missing or repeated page fails before writing and prune needs a stable second read',async()=>{
  const { config, trace, adapter }=harness();
  const {input}=await runSeed(config,{});
  const read=adapter.page;
  adapter.page=async(table,_start,size)=>read(table,0,size);
  await expect(runSeed(config,{...opts,input,compare:true})).rejects.toThrow(/repeated/);
  adapter.page=async()=>({rows:[],count:5});
  await expect(runSeed(config,{...opts,input,compare:true})).rejects.toThrow(/incomplete/i);
  expect(trace).not.toContain('write');
});
