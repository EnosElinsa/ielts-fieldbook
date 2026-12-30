import { vocabularyTeaching, vocabularyTeachingRevision, type LessonRevision } from './runtimeData';
import { VOCABULARY_CATALOG } from './catalog';
import { normalizeVocabularyScope } from './identities';
import type { VocabularyEntry, VocabularySense } from './types';

export type VocabularyCurriculum = {
  basis: 'theme' | 'common' | 'multiple' | 'source';
  title: string;
  explanation: string;
  senses: VocabularySense[];
};
export type CurriculumRow = {bookId?:string;unitId?:string;entryId:string;term:string;sense:VocabularySense;originalSense?:VocabularySense;previousSenses?:VocabularySense[];reason:string;sectionId?:string;sentenceIds?:string[]};
const key = (bookId: string, unitId: string, entryId: string) => JSON.stringify([bookId,unitId,entryId]);
const topics = new Map<string,CurriculumRow>();
const sources = new Map<string,CurriculumRow>();
const repairRows=new Map<string,CurriculumRow>();
const modernRows=new Map<string,CurriculumRow>();
const commonRows = new Map<string,CurriculumRow[]>();
const baselines = new Map<string,VocabularySense[]>();
const lessons = new Map<string, LessonRevision[]>();
const lessonSnapshots = new Map<string, LessonRevision[]>();
let revision = -1;
function ensureCurriculum() {
 if (revision === vocabularyTeachingRevision) return;
 revision = vocabularyTeachingRevision;
 topics.clear(); sources.clear(); repairRows.clear(); modernRows.clear(); commonRows.clear(); baselines.clear();
 lessons.clear(); lessonSnapshots.clear();
 const {common,topics:topicData,source,repairs,modern} = vocabularyTeaching.curriculum;
 for (const row of source) sources.set(key(row.bookId!,row.unitId!,row.entryId),row);
 const activeLessons: LessonRevision[] = [];
 for (const row of vocabularyTeaching.lessons || []) {
   const scope = key(row.bookId || '', row.unitId || '', row.entryId);
   // A passage revision must cite the same section, ordered sentences and earlier meaning.
   // Ignore it on partial or older packs that lack its corresponding source row.
   const passage = sources.get(scope);
   if (passage || row.sectionId || row.sentenceIds) {
     const [prior] = row.previousSenses;
     if (!passage?.sectionId || passage.sectionId !== row.sectionId ||
       passage.sense.id !== prior.id || passage.sense.pos !== prior.pos ||
       passage.sense.definition !== prior.definition || passage.sense.example !== prior.example ||
       !passage.sentenceIds?.length ||
       passage.sentenceIds.length !== row.sentenceIds?.length ||
       !passage.sentenceIds.every((id, index) => id === row.sentenceIds?.[index])) continue;
   }
   activeLessons.push(row);
   const snapshots = lessonSnapshots.get(row.entryId);
   if (snapshots) snapshots.push(row);
   else lessonSnapshots.set(row.entryId, [row]);
   const list = lessons.get(scope);
   if (list) list.push(row);
   else lessons.set(scope, [row]);
 }
 for (const row of topicData) topics.set(key(row.bookId!,row.unitId!,row.entryId),row);
 for (const row of repairs) repairRows.set(JSON.stringify([row.entryId,row.sense.id]),row);
 for (const row of modern) modernRows.set(row.entryId,row);
for (const row of common) {
  const rows=commonRows.get(row.entryId)||[];
  if(!rows.some(item=>item.sense.id===row.sense.id)) rows.push(row);
  commonRows.set(row.entryId,rows);
}
for (const row of [...topicData,...sources.values(),...repairRows.values(),...modernRows.values(),...common,...activeLessons]) {
  for (const sense of [row.sense,row.originalSense,...(row.previousSenses || [])]) {
    if (!sense) continue;
    const id=JSON.stringify([row.entryId,sense.id]);
    baselines.set(id,[...(baselines.get(id)||[]),sense]);
  }
}
}
// Cloned session snapshots have no WeakMap route. Match the complete
// published teaching text, including the word class and source.
export function publishedLessonSnapshot(entryId: string, sense: VocabularySense) {
  ensureCurriculum();
  return lessonSnapshots.get(entryId)?.find(row => row.sense.id === sense.id &&
    row.sense.definition === sense.definition && row.sense.pos === sense.pos &&
    row.sense.example === sense.example && row.sense.source === sense.source);
}

export function lessonRevisions(entryId: string, bookId = '', unitId = ''): readonly LessonRevision[] {
  ensureCurriculum();
  return lessons.get(key(bookId, unitId, entryId)) || [];
}

const unitIndexes=new WeakMap<object,Map<string,typeof VOCABULARY_CATALOG.units[number]>>();
const membershipIndexes=new WeakMap<object,Set<string>>();

/** A teaching syllabus is distinct from a claim about the original source author. */
export function vocabularyCurriculum(entry:VocabularyEntry, request:{bookId?:string;unitId?:string}, fallback:VocabularySense|undefined): {curriculum:VocabularyCurriculum;rows:CurriculumRow[]}|undefined {
  ensureCurriculum();
  const {bookId,unitId}=normalizeVocabularyScope(request);
  if(!bookId||!unitId) return;
  let units=unitIndexes.get(VOCABULARY_CATALOG.units);
  if(!units){units=new Map(VOCABULARY_CATALOG.units.map(row=>[JSON.stringify([row.bookId,row.id]),row]));unitIndexes.set(VOCABULARY_CATALOG.units,units);}
  let memberships=membershipIndexes.get(VOCABULARY_CATALOG.memberships);
  if(!memberships){memberships=new Set(VOCABULARY_CATALOG.memberships.map(row=>key(row.bookId,row.unitId,row.entryId)));membershipIndexes.set(VOCABULARY_CATALOG.memberships,memberships);}
  const unit=units.get(JSON.stringify([bookId,unitId]));
  if(!unit||unit.kind==='chapter'||!memberships.has(key(bookId,unitId,entry.id))) return;
  const chapter=units.get(JSON.stringify([bookId,unit.parentId]));
  const sourceRow=sources.get(key(bookId,unitId,entry.id)),topicRow=topics.get(key(bookId,unitId,entry.id));
  const commonChoices=commonRows.get(entry.id)||[];
  const multiple=bookId==='ielts-listening-essentials'&&unit.parentId==='ielts-listening-essentials-chapter-04';
  const theme=bookId==='ielts-vocabulary';
  const repair=fallback && repairRows.get(JSON.stringify([entry.id,fallback.id]));
  const modernRow=modernRows.get(entry.id);
  const originalRows=sourceRow?[sourceRow]:topicRow?[topicRow]:!theme?multiple&&commonChoices.length?commonChoices:modernRow?[modernRow]:commonChoices.length?commonChoices:repair?[repair]:[]:[];
  // Keep attested passages and every position of a multiple-meaning unit.
  // Earlier corrections remain eligible for an explicit, learner-initiated update.
  const changes = lessonRevisions(entry.id, bookId, unitId);
  const rows: CurriculumRow[] = changes.length
    ? originalRows.length ? originalRows.map(row => {
        const change = changes.find(item => item.previousSenses[0].id === row.sense.id);
        if (!change) return row;
        return {
          ...change,
          reason: change.sense.id === row.sense.id ? row.reason : change.reason,
          previousSenses: [...(row.previousSenses || []), ...(row.originalSense ? [row.originalSense] : []), ...change.previousSenses],
        };
      }) : [...changes]
    : originalRows;
  const basis=sourceRow?'source':multiple?'multiple':theme?'theme':'common';
  // An explicitly requested curriculum sense need not exist in an older saved
  // entry. Resolve the syllabus first; only an empty syllabus needs a fallback.
  if(!rows.length&&!fallback) return;
  const senses=rows.length?(multiple?rows.map(row=>row.sense):[rows[0].sense]):[fallback!];
  const explanation=basis==='source'?'Selected from the listening passage. The example is written for practice.':basis==='theme'?`Recommended for the ${chapter?.title||unit.title} topic.`:basis==='multiple'?senses.length>1?'Each meaning has its own practice and review progress.':'A common everyday meaning for this word.':'A common everyday meaning for this word.';
  return {curriculum:{basis,title:[chapter?.title,unit.title].filter(Boolean).join(' · '),explanation,senses},rows};
}

export function vocabularyCurriculumBaselines(entryId:string,senseId:string):VocabularySense[] {
  ensureCurriculum();
  return baselines.get(JSON.stringify([entryId,senseId])) || [];
}
