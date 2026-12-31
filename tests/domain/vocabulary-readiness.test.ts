import { afterEach, beforeEach, expect, test } from 'vitest';
import { VOCABULARY_CATALOG } from '../../src/domain/vocabulary/catalog';
import { resolveVocabularyLearningContext } from '../../src/domain/vocabulary/context';
import { buildUnitPracticeQueue } from '../../src/domain/vocabulary/selection';
import { learningTask } from '../../src/domain/vocabulary/content';
import { isVocabularyMeaningGroup } from '../../src/domain/vocabulary/readiness';
import { createVocabularySession, buildVocabularySessionCommit, updateVocabularySessionAnswer } from '../../src/domain/vocabulary/session';
import { getVocabularyReviewQueue } from '../../src/domain/vocabulary';
import type { VocabularyEntry } from '../../src/domain/vocabulary/types';
import { cloneVocabularyCatalogData, getDictionaryEntryData, getVocabularyCatalogData, getVocabularyCatalogEntryByTerm, toVocabularyEntry } from '../helpers/vocabDataCache';
const original={...VOCABULARY_CATALOG};
const released=getVocabularyCatalogData();
const byTerm=(term:string):VocabularyEntry=>toVocabularyEntry(getVocabularyCatalogEntryByTerm(term)!);
beforeEach(()=>Object.assign(VOCABULARY_CATALOG,cloneVocabularyCatalogData()));
afterEach(()=>{Object.assign(VOCABULARY_CATALOG,original);delete (VOCABULARY_CATALOG as Record<string,unknown>).sourceVerifiedAt;});

test.each([
 ['staff','kaikki:daf17bc0e811ca1e04',/employed|employees/],
 ['dietary','kaikki:013e39baa133945b80',/eat|food|diet/],
 ['cashier','kaikki:85c64ad17f4f3f30ea',/payments/],
 ['shuttle','kaikki:67a110dd3d5d48e2de',/transport/],
 ['flyover','kaikki:ec1c81776117ccd8fc',/road|railway/],
 ['aisle','kaikki:4511cb5c4fa45b7021',/passage|seating/],
 ['club','kaikki:7ea59b1b96c7ed8ef4',/members|association/],
 ['determine','kaikki:3542aeddc929695a96',/find|investigat/],
 ['administer','kaikki:9a1e9aad64907c7a72',/manage|organis/],
 ['strategy','kaikki:2fa5eadcb42c15ab57',/plan/],
 ['conference','kaikki:814204adfc9d8b50e9',/research|academic/],
 ['technique','kaikki:7a7f5f7e8e5421f6e7',/method/],
 ['unit','kaikki:ccbdcd385564a53bec',/measure/],
 ['accuse','kaikki:24331ec34c786d34ce',/crime|offence/],
])('modern default for %s is useful for study and keeps the original dictionary meaning accessible', (term,id,definition) => {
 const raw=structuredClone(byTerm(term));
 const before=structuredClone(raw);
 const general=released.memberships.find(row=>row.entryId===raw.id&&row.bookId!=='ielts-vocabulary'&&!row.bookId.startsWith('ielts-listening-practice'));
 for(const request of [{}, ...(general?[general]:[])]) {
  const resolved=resolveVocabularyLearningContext(raw,request);
  if (term === 'unit' && 'unitId' in request && request.unitId === 'ielts-listening-essentials-chapter-02-group-03') {
   expect(resolved.sense?.id).toBe('kaikki:288abf3e6592023cf1');
   expect(resolved.sense?.definition).toMatch(/home/);
   expect(resolveVocabularyLearningContext(raw, { bookId: general!.bookId, unitId: general!.unitId, senseId: id }).sense?.definition).toMatch(definition);
  } else if (term === 'shuttle' && 'unitId' in request && request.unitId === 'ielts-listening-vocabulary-chapter-03-group-12') {
   expect(resolved.sense?.id).toBe('kaikki:cb26220300fc029f5e');
   expect(resolved.sense?.definition).toMatch(/thread.*loom/);
   const earlier=resolveVocabularyLearningContext(raw,{bookId:'ielts-listening-vocabulary',unitId:request.unitId,senseId:id});
   expect(earlier.sense?.id).toBe(id);
   expect(earlier.sense?.definition).toMatch(definition);
  } else {
   expect(resolved.sense?.id).toBe(id);
   expect(resolved.sense?.definition).toMatch(definition);
  }
  expect(resolved.sense?.example.length).toBeLessThan(160);
  expect(resolved.entry.senses.some(s=>s.id===raw.senses[0].id)).toBe(true);
 }
 expect(raw).toEqual(before);
 raw.senses[0].example='My own example from class.';
 expect(resolveVocabularyLearningContext(raw,general).sense?.example).toBe('My own example from class.');
});

test.each([
 ['electricity','The building uses solar panels to generate electricity.'],
 ['demonstration','The instructor gave a demonstration of the safety equipment.'],
 ['grandfather','My grandfather taught me how to grow vegetables.'],
 ['personal trainer','The personal trainer designed an exercise programme for the client.'],
])('the %s learning example replaces an unsuitable quotation in standalone and group study', (term,example) => {
 const raw=structuredClone(byTerm(term));
 for(const scope of [{},...released.memberships.filter(row=>row.entryId===raw.id)]) {
  const resolved=resolveVocabularyLearningContext(raw,scope);
  if(resolved.sense?.id===raw.senses[0].id) expect(resolved.sense.example).toBe(example);
 }
 const saved=structuredClone(resolveVocabularyLearningContext(raw).entry);
 saved.senses[0].example='';
 expect(resolveVocabularyLearningContext(saved).sense?.example).toBe('');
});

test.each([
 ['field work','kaikki:0295461999c1952d87',/research|data/i,'The students carried out field work along the river.',
  'During their field work, the students measured water depth at six points along the river.'],
 ['equipment','kaikki:8d82739194a584c438',/tools|machines/i,'The laboratory needs new safety equipment.'],
 ['adult','kaikki:af051e9f8856aca835',/person.*legal age of majority/i,'As a legal adult, she could sign the lease in her own name.'],
 ['information','kaikki:ad01edc92fe290ea33',/knowledge.*communicated/i,'Please send us information about the course fees.'],
 ['leave','kaikki:928e340320239c3229',/depart|go away/i,'The train leaves the station at six.',
  'The last train left the station at midnight.'],
 ['boring','kaikki:89438881f91bb113ab',/not interesting/i,'The lecture was boring, so it was difficult to concentrate.'],
 ['insane','kaikki:f8feb09013eb41108c',/unreasonable|impractical/i,'It would be insane to spend the entire budget on one event.',
  'Given how exhausted she was, it seemed insane to expect her to work another full shift.'],
])('the common %s meaning and example use the same modern dictionary sense', (term,id,definition,example,groupExample = example) => {
 const raw=structuredClone(byTerm(term));
 const membership=released.memberships.find(row=>row.entryId===raw.id&&row.bookId!=='ielts-vocabulary'&&row.bookId!=='ielts-listening-practice-21'&&row.bookId!=='ielts-listening-practice-20') || released.memberships.find(row=>row.entryId===raw.id);
 expect(membership).toBeDefined();
 const before=structuredClone(raw);
 for(const request of [{},membership]) {
  const result=resolveVocabularyLearningContext(raw,request);
  expect(result.sense?.id).toBe(id);
  expect(result.sense?.definition).toMatch(definition);
  const expectedExample = request === membership ? groupExample : example;
  expect(result.sense?.example).toBe(expectedExample);
  if(term==='information') {
   const originalMeaning=result.entry.senses.find(sense=>sense.id===raw.senses[0].id);
   expect(originalMeaning?.definition).toMatch(/describes.*attributes/);
   expect(originalMeaning?.example).toContain('specimen');
  } else expect(result.entry.senses).toContainEqual(raw.senses[0]);
 }
 expect(raw).toEqual(before);
 raw.senses[0].definition='My own course meaning.';
 raw.senses[0].example='My own example for this course.';
 expect(resolveVocabularyLearningContext(raw,membership).sense?.example).toBe('My own example for this course.');
});

test.each([
 ['delete','Please delete the duplicate file from the folder.'],
 ['effectively','The new system processes applications more effectively.'],
 ['cream','Whip the cream until it forms soft peaks.'],
 ['supplement','Her weekend job provides a useful supplement to her pension.'],
])('the %s example illustrates its definition without a fragment or unrelated quotation', (term,example) => {
 const raw=byTerm(term);
 expect(resolveVocabularyLearningContext(raw).sense?.example).toBe(example);
});

test('all public words have a complete core definition and usable example',()=>{
 const failures:string[]=[];
 for (const rawEntry of released.entries) {
  const entry=toVocabularyEntry(rawEntry);
  const sense=resolveVocabularyLearningContext(entry).sense;
  if (!sense?.definition.trim() || !sense.example.trim() || /\ufffd|:\s*$/.test(sense.definition)) failures.push(`${entry.term}: ${sense?.definition || 'missing'} / ${sense?.example || 'missing'}`);
 }
 expect(failures).toEqual([]);
});

test('all groups keep membership order and all words with legacy sense-scoped sources',()=>{
 const entriesById=new Map<string,VocabularyEntry>(released.entries.map(e=>[e.id,toVocabularyEntry(e)]));
 const membersByScope=new Map<string,(typeof released.memberships)[number][]>();
 for (const m of released.memberships) {
  const key=`${m.bookId}\0${m.unitId}`;
  const list=membersByScope.get(key);
  if (list) list.push(m);
  else membersByScope.set(key,[m]);
 }
 for (const unit of released.units.filter(u=>u.kind==='group')) {
  const members=(membersByScope.get(`${unit.bookId}\0${unit.id}`)??[]).slice().sort((a,b)=>a.order-b.order);
  const ids=[...new Set<string>(members.map(m=>m.entryId))];
  const vocabulary=ids.map(id=>entriesById.get(id)).filter((e):e is VocabularyEntry=>Boolean(e)).map(e=>({...e,sources:[{type:'wordbook' as const,id:'legacy',bookId:unit.bookId,unitId:unit.id,senseId:e.senses[0].id}]}));
  const queue=buildUnitPracticeQueue({vocabulary},unit.bookId,unit.id,'dictation');
  expect(queue.cards.map(card=>card.entryId),`${unit.bookId}/${unit.id}`).toEqual(ids);
 }
},15_000);

test('new public core content preserves original IDs and learner edits without mutating records',()=>{
 const raw=structuredClone(byTerm('short-day'));
 const before=structuredClone(raw);
 const updated=resolveVocabularyLearningContext(raw);
 expect(updated.sense?.id).toBe(raw.senses[0].id);
 expect(updated.sense?.definition).toContain('flower');
 expect(updated.status).toBe('unreviewed');
 expect(raw).toEqual(before);
 const saved=structuredClone(updated.entry);
 saved.senses[0].definition='My greenhouse note.';
 saved.senses[0].example='My own example.';
 const edited=resolveVocabularyLearningContext(saved);
 expect(edited.sense?.definition).toBe('My greenhouse note.');
 expect(edited.sense?.example).toBe('My own example.');
 expect(learningTask(edited.entry,edited.sense!,'definition')).toBeUndefined();
});
test('an existing pending word receives its core content before the full public catalog loads',()=>{
 const raw=structuredClone(byTerm('short-day'));
 Object.assign(VOCABULARY_CATALOG,original);
 delete (VOCABULARY_CATALOG as Record<string,unknown>).sourceVerifiedAt;
 expect(resolveVocabularyLearningContext(raw).sense?.definition).toContain('flower');
});
test('an unloaded catalog distinguishes original blanks from edits and cleared published examples',()=>{
 const raw=structuredClone(byTerm('short-day'));
 const published=resolveVocabularyLearningContext(raw).entry;
 const originalSense=structuredClone(raw.senses[0]);
 Object.assign(VOCABULARY_CATALOG,original);
 delete (VOCABULARY_CATALOG as Record<string,unknown>).sourceVerifiedAt;
 expect(resolveVocabularyLearningContext(raw).sense).toEqual(published.senses[0]);
 expect(raw.senses[0]).toEqual(originalSense);
 for(const edit of [{definition:'My garden note.'},{example:'An example from class.'},{usage:'My note.'},{usage:''},{source:'Personal note'}]){
  const saved={...originalSense,...edit};
  expect(resolveVocabularyLearningContext({...raw,senses:[saved]}).sense).toEqual(saved);
 }
 const cleared={...published.senses[0],example:''};
 expect(resolveVocabularyLearningContext({...published,senses:[cleared]}).sense).toEqual(cleared);
});
test('same-ID example supplements work before catalog loading while protecting notes',()=>{
 const raw=structuredClone(byTerm('hydrosphere'));
 Object.assign(VOCABULARY_CATALOG,original);
 delete (VOCABULARY_CATALOG as Record<string,unknown>).sourceVerifiedAt;
 const resolved=resolveVocabularyLearningContext(raw);
 expect(resolved.sense?.example.trim()).toBeTruthy();
 raw.senses[0].definition='My special definition.';
 expect(resolveVocabularyLearningContext(raw).sense?.definition).toBe('My special definition.');
});

test('a learner-edited primary sense remains the standalone default when public curation adds another sense',()=>{
 const raw=structuredClone(byTerm('topic'));
 raw.senses[0].definition='My course-specific topic meaning.';raw.senses[0].example='My course example.';
 const result=resolveVocabularyLearningContext(raw);
 expect(result.sense?.id).toBe(raw.senses[0].id);
 expect(result.sense?.definition).toBe('My course-specific topic meaning.');
});
test('a raw dictionary sense already saved by a learner is supplemented rather than mistaken for a personal edit',()=>{
 const raw=structuredClone(byTerm('fresher'));
 const dictionary=getDictionaryEntryData('fresher');
 raw.senses.unshift(dictionary.senses.find(s=>s.id==='kaikki:ddce4eb4f3da3f28ee')!);
 const result=resolveVocabularyLearningContext(raw);
 expect(result.sense?.id).toBe('kaikki:ddce4eb4f3da3f28ee');
 expect(result.sense?.example.trim()).toBeTruthy();
});
test.each([['topic','subject'],['expire','validity'],['wit','amusing'],['relax','rest']])('common default for %s uses its real stable dictionary sense', (term,meaning)=>{
 const raw=byTerm(term);
 const resolved=resolveVocabularyLearningContext(raw);
 expect(resolved.sense?.id).toMatch(/^kaikki:/);
 expect(resolved.sense?.definition.toLowerCase()).toContain(meaning);
 expect(resolved.entry.senses).toContainEqual(raw.senses[0]);
});

test('draft keeps the writing sense as its default and preserves the original flow heading as a reference',()=>{
 const raw=byTerm('draft');
 const before=structuredClone(raw);
 const resolved=resolveVocabularyLearningContext(raw);
 expect(resolved.sense).toMatchObject({
  id:'kaikki:4c98f4bf3c55decfdc',pos:'noun',
  definition:'An early version of a piece of writing that may be revised.',
  example:'Please send me the first draft of your report.',
 });
 const heading=resolved.entry.senses.find(s=>s.id==='kaikki:ffb086d4c58df025a7')!;
 expect(heading).toEqual({...raw.senses[0],editorial:{
  source:'Fieldbook core content review',license:'CC-BY-4.0',attribution:'Fieldbook editorial contributors',
 }});
 expect(isVocabularyMeaningGroup(raw.id,heading)).toBe(true);
 expect(learningTask(resolved.entry,heading,'cloze')).toBeUndefined();
 expect(raw).toEqual(before);
});

test.each(['Adelaide','Boston','Victoria','widow','introverted','lemon tree'])('new editorial default for %s can submit with an existing legacy learner entry',term=>{
 const raw=structuredClone(byTerm(term));
 const card=getVocabularyReviewQueue({vocabulary:[raw]},{mode:'dictation',dueOnly:false})[0];
 expect(card.senseId).toMatch(/^editorial:/);
 const state={vocabulary:[raw],vocabularyStates:[],vocabularyEvidence:[],vocabularyReviews:[],vocabularyActivities:[],wordbookProgress:[],wordbookEnrollments:[],vocabularyImportBatches:[],vocabularySessions:[]};
 const draft=updateVocabularySessionAnswer(createVocabularySession([card],'dictation',{}),card.id,term);
 const commit=buildVocabularySessionCommit(state,draft,[card]);
 expect(commit.results[0].result).toBe('success');
 expect(commit.state.vocabulary[0].senses.some(s=>s.id===card.senseId)).toBe(true);
 expect(commit.state.vocabulary[0].senses.some(s=>s.id===raw.senses[0].id)).toBe(true);
});

test('normalizedVocabularyContent reuses cached canonical representations and invalidates on in-place edits', async () => {
 const { hasVocabularyContentVariant, getVocabularyLearningPriority } = await import('../../src/domain/vocabulary/readiness');
 const raw = structuredClone(byTerm('field work'));
 const scope = { kind: 'default' as const };
 const resolved = resolveVocabularyLearningContext(raw);
 const targetSense = resolved.sense!;
 const hasVariantFirst = hasVocabularyContentVariant(raw.id, targetSense, scope);
 const priorityFirst = getVocabularyLearningPriority(raw.id, targetSense);
 expect(hasVocabularyContentVariant(raw.id, targetSense, scope)).toBe(hasVariantFirst);
 expect(getVocabularyLearningPriority(raw.id, targetSense)).toBe(priorityFirst);

 const copy = structuredClone(targetSense);
 copy.definition = targetSense.definition;
 expect(hasVocabularyContentVariant(raw.id, copy, scope)).toBe(hasVariantFirst);
 copy.definition = 'Completely custom user definition.';
 expect(hasVocabularyContentVariant(raw.id, copy, scope)).toBe(false);
});
