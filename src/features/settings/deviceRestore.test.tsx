import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createProgressStore, readRewrite } from '../writing/lessons/progress';
import { tracks } from '../writing/lessons/catalog';
import { readWorkbook } from '../writing/lessons/course';
import { begin, updateBook, readBook } from '../guides/journal';
import { reading } from '../guides/reading';
import { begin as openWriting, editionSkill, readJournal } from '../writing/transfer/journal';
import { skills } from '../writing/transfer/materials';
import { listening } from '../guides/listening';
import { setAccountIdentity } from '../../storage/accountIdentity';
import { deviceFile, deviceKeys } from '../../storage/deviceWork';
import { clearAccountExamRecovery, writeExamRecovery } from '../../storage/examRecovery';
import { applyDevice, previewDevice } from './deviceRestore';

const key = 'guides:v1:r-facts';
const guide = reading[0];
function save(text: string) {
  const book = readBook('one', guide).book;
  const work = { ...begin(guide, guide.items[1], 12), notes: text };
  writeExamRecovery('one', key, updateBook(book, work, 13));
}
beforeEach(() => { setAccountIdentity('one'); save('original'); });
afterEach(() => { localStorage.clear(); setAccountIdentity(null); vi.restoreAllMocks(); });

test('preview binds owner and generation, rejects damage and preserves intervening work', () => {
  const text = deviceFile('one');
  const preview = previewDevice(text, 'one');
  setAccountIdentity('two');
  expect(() => previewDevice(text, 'two')).toThrow(/account/i);
  setAccountIdentity('one');
  expect(() => applyDevice(preview)).toThrow();
  expect(() => previewDevice('{"version":13}', 'one')).toThrow();
  expect(() => previewDevice('broken', 'one')).toThrow();
  expect(() => previewDevice('x'.repeat(7 * 1024 * 1024), 'one')).toThrow();
  for (const v of [text.replace('"answer"', '"done"'), text.replace('r-facts-b','unpublished'), text.replace('"edition":2','"edition":3')])
    expect(previewDevice(v, 'one').invalid).toBe(1);
  clearAccountExamRecovery('one');
  const pending = previewDevice(text, 'one');
  expect(pending.added).toBe(1);
  save('intervening');
  expect(() => applyDevice(pending)).toThrow(/changed/);
  const next = previewDevice(text, 'one');
  expect(next.conflicts).toBe(1);
  applyDevice(next);
  expect(readBook('one', guide).book.entries[0].notes).toBe('intervening');
  expect(deviceFile('one')).toContain('original');
  applyDevice(previewDevice(text, 'one'));
  expect(deviceKeys('one')).toHaveLength(2);
  const bundle = JSON.parse(deviceFile('one'));
  bundle.records.reverse();
  clearAccountExamRecovery('one');
  applyDevice(previewDevice(JSON.stringify(bundle),'one'));
  expect(deviceKeys('one')).toHaveLength(2);
  expect(readBook('one',guide).book.entries[0].notes).toBe('intervening');
  expect(previewDevice(JSON.stringify(bundle),'one').identical).toBe(2);
});

test('an interrupted restore can resume and preserves the original writing option index', () => {
  const legacy = { stamp: 'v1', current: 'bus-share', entries: [{ id: 'bus-share', opened: 10, phase: 'write',
    choices: [[0,1],[]], draft: 'Old script', revisions: [], hint: false, model: true, familiar: true }] };
  writeExamRecovery('one', 'writing:skills:v1:line', legacy);
  const text = deviceFile('one');
  clearAccountExamRecovery('one');
  const save = Storage.prototype.setItem;
  const fail = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(this: Storage, key, data) {
    if (key.includes('writing:skills')) throw new DOMException('Full','QuotaExceededError');
    save.call(this,key,data);
  });
  expect(() => applyDevice(previewDevice(text, 'one'))).toThrow(/again/);
  fail.mockRestore();
  const preview = previewDevice(text, 'one');
  expect(preview).toMatchObject({added:1, identical:1});
  applyDevice(preview);
  expect(readBook('one', guide).book.entries[0]).toMatchObject({imported:true, notes:'original'});
  const journal = readJournal('one','line');
  expect(journal.entries[0]).toMatchObject({...legacy.entries[0], imported:true});
  expect(editionSkill('line',journal).practice.decision.options[0]).toBe('It rose by 15%.');
  expect(previewDevice(text, 'one').identical).toBe(2);
});

test('full courses and timed rewrites survive a clean restore without unlocking later steps', () => {
  const store = createProgressStore('one');
  const courses = Object.values(tracks).flat();
  for (const course of courses) {
    const book = {...readWorkbook(course,null),sentence:'My first sentence'};
    const rewrite = {...readRewrite(course,null),phase:'paused' as const,text:'My timed draft',seconds:19};
    expect(store.save(course,{book,rewrite,support:'timed'})).toBeUndefined();
  }
  const text = deviceFile('one');
  clearAccountExamRecovery('one');
  const preview = previewDevice(text,'one');
  expect(preview).toMatchObject({added:1 + courses.length*3,invalid:0});
  applyDevice(preview);
  const restored = createProgressStore('one');
  for (const c of courses) expect(restored.initial[c.id]).toMatchObject({support:'timed',book:{step:0,sentence:'My first sentence'},
    rewrite:{text:'My timed draft',seconds:19,phase:'paused'}});
});

test('cancelled edits remain portable, while failed playback cannot count as a completed listen', () => {
  const item = skills.opinion.checks[0];
  const reviewed = {...openWriting(item,false,5),phase:'review',first:'One Sunday',draft:'One Sunday',
    completed:10,submitted:7,reflection:'checked',choices:[[item.decision.correct],[]]};
  writeExamRecovery('one','writing:skills:v1:opinion',{edition:2,stamp:'1',current:item.id,entries:[reviewed]});
  expect(previewDevice(deviceFile('one'),'one').invalid).toBe(0);
  const lesson = listening[0];
  const work = {...begin(lesson,lesson.items[1],4),plays:1,playedThrough:true,updated:7,
    playback:[{event:'start',at:5},{event:'failure',at:7}]};
  writeExamRecovery('one','guides:v1:l-choice',{edition:2,current:work.id,entries:[work]});
  expect(previewDevice(deviceFile('one'),'one').invalid).toBe(1);
});
