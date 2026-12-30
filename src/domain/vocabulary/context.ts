import { LESSON_EDITORIAL_SOURCE, contextRows, vocabularyTeaching, vocabularyTeachingRevision, type ContextBinding, type VocabularyContentScope } from './runtimeData';
import { catalogVocabularyEntry, catalogVocabularySenses, hasVocabularyLearningEdits, hasVocabularySenseEdits, restoreVocabularyPublicImport, reviewedEntry, VOCABULARY_CONTENT_VERSION } from './content';
import { exactVocabularyContent, applyVocabularyContentVariant, hasVocabularyContentVariant, hasVocabularyReadinessDefault, markVocabularyContentScope, supplementVocabularySense, vocabularyReadinessBaselines } from './readiness';
import { lessonRevisions, vocabularyCurriculum, vocabularyCurriculumBaselines, type VocabularyCurriculum } from './curriculum';
import type { VocabularyEntry, VocabularySense } from './types';
import { normalizeVocabularyScope } from './identities';
import {
  isVocabularyLearningContext,
  type VocabularyContextStatus,
  type VocabularyLearningContext,
} from './contextGuard';
export { isVocabularyLearningContext, type VocabularyContextStatus, type VocabularyLearningContext };

const supplements = vocabularyTeaching.context;
export const VOCABULARY_CONTEXT_VERSION = `${supplements.version}/curriculum-2026-12-29.1`;
export type VocabularyContextRequest = { bookId?: string; unitId?: string; senseId?: string };
export type ResolvedVocabularyLearningContext = {
  entry: VocabularyEntry; sense: VocabularySense | undefined; reviewed: boolean;
  contentReviewed: boolean;
  status: VocabularyContextStatus; context: VocabularyLearningContext | undefined; contentVersion: string;
  curriculum?: VocabularyCurriculum;
  curriculumCurrent?: boolean;
};
const bindings = new Map<string, ContextBinding>();
const unresolved = new Set<string>();
let revision = -1;
function ensureContexts() {
  if (revision === vocabularyTeachingRevision) return;
  revision = vocabularyTeachingRevision;
  bindings.clear(); unresolved.clear();
  for (const binding of supplements.bindings) bindings.set(key(binding), binding);
  for (const row of supplements.unresolved) unresolved.add(key(row));
}
function key(value: { bookId?: string; unitId?: string; entryId: string }) {
  return JSON.stringify([value.bookId, value.unitId, value.entryId]);
}

/** Pure display/task resolver. Explicit sense wins; group bindings never change learner data. */
export function resolveVocabularyLearningContext(entry: VocabularyEntry, request: VocabularyContextRequest = {}): ResolvedVocabularyLearningContext {
  entry = restoreVocabularyPublicImport(entry);
  request = normalizeVocabularyScope(request);
  ensureContexts();
  const membershipKey = key({ ...request, entryId: entry.id });
  const membershipBinding = bindings.get(membershipKey);
  const binding = membershipBinding || (!hasVocabularyReadinessDefault(entry.id) ? contextRows('defaults', entry.id)[0] : undefined);
  const fallback = reviewedEntry(entry);
  const publicSenses = catalogVocabularySenses(entry.id);
  const route: VocabularyContentScope = request.bookId && request.unitId
    ? { kind: 'group', bookId: request.bookId, unitId: request.unitId }
    : request.senseId
      ? { kind: 'dictionary-source' }
      : { kind: 'default' };
  const selectedBinding = binding && (!request.senseId || Boolean(membershipBinding) && request.senseId === binding.sense.id) ? binding : undefined;
  // A requested group may consult only its own binding and common defaults, never another book's binding.
  const inGroup = request.bookId && request.unitId;
  const explicitSupplement = !request.senseId ? undefined
    : inGroup && membershipBinding?.sense.id === request.senseId ? membershipBinding
    : contextRows('defaults', entry.id).find(item => item.sense.id === request.senseId)
      ?? (inGroup ? undefined : contextRows('bindings', entry.id).find(item => item.sense.id === request.senseId));
  const existing = selectedBinding && entry.senses.find(item => item.id === selectedBinding.sense.id);
  const catalogSense = selectedBinding && publicSenses.find(item => item.id === selectedBinding.sense.id);
  const userOverride = existing && hasVocabularyLearningEdits(entry.id, existing, [selectedBinding?.originalSense, catalogSense, selectedBinding?.sense, ...vocabularyReadinessBaselines(entry.id, existing.id), ...vocabularyCurriculumBaselines(entry.id, existing.id)]);
  const explicitSaved = request.senseId && !request.bookId ? entry.senses.find(item => item.id === request.senseId) : undefined;
  const selectedSense = (userOverride ? existing : selectedBinding?.sense) || (request.senseId ? explicitSaved || fallback.senses.find(item => item.id === request.senseId) || explicitSupplement?.sense : fallback.senses[0]);
  // Group teaching retains its context; a common default can receive a later same-sense review.
  const contextSource = selectedBinding || explicitSupplement;
  const scopedContext = Boolean(request.bookId && request.unitId && contextSource && 'bookId' in contextSource
    && contextSource.bookId === request.bookId && contextSource.unitId === request.unitId);
  const contextBaselines = contextSource ? [contextSource.sense, contextSource.originalSense].filter((s): s is VocabularySense => Boolean(s)) : [];
  const learnerPrimary=entry.senses[0];
  const publicEntry=catalogVocabularyEntry(entry.id);
  const publicBaseline=publicEntry || publicSenses.length ? reviewedEntry(publicEntry || {...entry,senses:publicSenses}) : undefined;
  const primaryBaselines=learnerPrimary ? [...(publicBaseline?.senses.filter(item=>item.id===learnerPrimary.id)||[]),...publicSenses.filter(item=>item.id===learnerPrimary.id),...vocabularyReadinessBaselines(entry.id,learnerPrimary.id),...vocabularyCurriculumBaselines(entry.id,learnerPrimary.id)] : [];
  // An unmodified dictionary meaning saved from a lookup must not masquerade as a personal edit over group teaching.
  const publicDictionaryPrimary = Boolean(learnerPrimary && !primaryBaselines.length && learnerPrimary.source && learnerPrimary.source !== 'Personal note'
    && /^(?:kaikki:|wiktionary:)/.test(learnerPrimary.id)
    && (learnerPrimary.sourceUrl?.includes('wiktionary.org/') || learnerPrimary.source.includes('Wiktionary') || learnerPrimary.source.includes('Fieldbook')));
  let sense = selectedSense ? structuredClone(scopedContext ? selectedSense : supplementVocabularySense(entry.id,selectedSense,[...publicSenses.filter(s=>s.id===selectedSense.id),...contextBaselines],hasVocabularySenseEdits,route)) : undefined;
  const curriculumFallback = request.bookId && request.unitId && !request.senseId && publicDictionaryPrimary && !selectedBinding && publicBaseline?.senses[0]
    ? publicBaseline.senses[0]
    : sense || fallback.senses[0];
  const plan=vocabularyCurriculum(entry,request,curriculumFallback);
  const publicChoices=plan?.curriculum.senses.map(candidate=>applyVocabularyContentVariant(entry.id,candidate,candidate,[candidate,...vocabularyCurriculumBaselines(entry.id,candidate.id)],()=>false,route));
  const choices=publicChoices?.map(candidate=>{
    const existing=entry.senses.find(item=>item.id===candidate.id);
    const baselines=[...publicSenses.filter(item=>item.id===candidate.id),...vocabularyCurriculumBaselines(entry.id,candidate.id),...vocabularyReadinessBaselines(entry.id,candidate.id),candidate];
    return existing && hasVocabularyLearningEdits(entry.id, existing, baselines) ? existing : candidate;
  });
  const learnerEdited = learnerPrimary && (primaryBaselines.length ? hasVocabularyLearningEdits(entry.id, learnerPrimary, primaryBaselines) : (publicSenses.length > 0 && !publicDictionaryPrimary));
  const curricular=request.senseId?(request.bookId && request.unitId?choices?.find(item=>item.id===request.senseId):undefined):!userOverride && !learnerEdited?choices?.[0]:undefined;
  const retiredCurricular=!curricular && !sense && request.senseId && request.bookId && request.unitId
    ? plan?.rows.flatMap(row=>[...(row.previousSenses || []).slice().reverse(),row.originalSense]).find((candidate): candidate is VocabularySense => Boolean(candidate && candidate.id === request.senseId))
    : undefined;
  if(curricular) sense=structuredClone(curricular);
  else if(retiredCurricular) sense=structuredClone(retiredCurricular);
  if(!request.senseId && learnerEdited) sense=structuredClone(learnerPrimary);
  // Curriculum/bindings may replace the earlier fallback. Repair only this final public selection.
  const selectedPublic=curricular?publicChoices?.find(item=>item.id===sense?.id):retiredCurricular?undefined:route.kind==='dictionary-source'?sense:selectedBinding?.sense || explicitSupplement?.sense || sense;
  const uneditedDefaultFallback = route.kind === 'dictionary-source' && !request.bookId && binding && !membershipBinding
    && sense && sense.id === binding.sense.id && sense.id === (publicEntry?.senses[0]?.id || publicSenses[0]?.id)
    && !hasVocabularyContentVariant(entry.id, selectedPublic || sense, route)
    && !hasVocabularyLearningEdits(entry.id, sense, [...publicSenses.filter(item => item.id === sense!.id), ...vocabularyReadinessBaselines(entry.id, sense!.id)]);
  if (uneditedDefaultFallback) {
    sense = structuredClone(binding!.sense);
  }
  const contentScope: VocabularyContentScope =
    route.kind === 'dictionary-source' && sense && sense.id === (publicEntry?.senses[0]?.id || publicSenses[0]?.id)
    && !hasVocabularyContentVariant(entry.id, selectedPublic || sense, route)
    && hasVocabularyContentVariant(entry.id, uneditedDefaultFallback ? sense : (selectedPublic || sense), { kind: 'default' })
      ? { kind: 'default' }
      : route;
  if(sense && selectedPublic?.id===sense.id) {
    const known=[...publicSenses.filter(item=>item.id===sense!.id),...contextBaselines,...vocabularyCurriculumBaselines(entry.id,sense.id),...vocabularyReadinessBaselines(entry.id,sense.id)];
    sense=applyVocabularyContentVariant(entry.id,uneditedDefaultFallback?sense:selectedPublic,sense,known,hasVocabularySenseEdits,contentScope);
  }
  // A new recommendation is scoped to this lesson. An explicit old ID still
  // opens its earlier text, even if the catalogue happens to share that ID.
  const changes = lessonRevisions(entry.id, request.bookId, request.unitId);
  // A dictionary lookup pins the chosen source text. A group pins its teaching
  // scope. Only an exact saved lesson can reopen that lesson outside a group.
  const explicitLesson = explicitSaved && changes.find(row => row.sense.id === request.senseId &&
    explicitSaved.source !== 'Personal note' && exactVocabularyContent(explicitSaved, row.sense));
  // Multiple releases can share the same ID. An ID-only link uses the most
  // recent published text in this group, while a saved lesson keeps its text.
  const retired = request.senseId && inGroup && !curricular
    ? changes.find(row => row.sense.id !== request.senseId && row.previousSenses.some(s => s.id === request.senseId))
    : undefined;
  if (retired) {
    const versions = retired.previousSenses.filter(s => s.id === request.senseId);
    const old = versions[versions.length - 1];
    const saved = entry.senses.find(item => item.id === old.id);
    const known = [...publicSenses.filter(item => item.id === old.id),
      ...vocabularyCurriculumBaselines(entry.id, old.id), ...vocabularyReadinessBaselines(entry.id, old.id)];
    const pinned = saved?.editorial?.source === LESSON_EDITORIAL_SOURCE && saved === entry.senses[0] &&
      versions.some(s => exactVocabularyContent(saved, s));
    sense = structuredClone(saved && (pinned || hasVocabularyLearningEdits(entry.id, saved, known)) ? saved : old);
  }
  const lesson = !request.bookId && !request.unitId ? changes[0] : undefined;
  const matchesDefault = lesson && (request.senseId ?
    Boolean(explicitLesson || (uneditedDefaultFallback || contentScope.kind === 'default') &&
      request.senseId === lesson.sense.id && sense && exactVocabularyContent(lesson.previousSenses[0], sense)) :
    (sense?.id === lesson.previousSenses[0].id || sense?.id === lesson.sense.id) && !learnerEdited && !userOverride);
  let currentDefault = false;
  if (matchesDefault) {
    const candidate = lesson.sense;
    const saved = entry.senses.find(item => item.id === candidate.id);
    const known = [...publicSenses.filter(item => item.id === candidate.id),
      ...vocabularyCurriculumBaselines(entry.id, candidate.id), ...vocabularyReadinessBaselines(entry.id, candidate.id)];
    const edited = saved && hasVocabularyLearningEdits(entry.id, saved, known);
    sense = structuredClone(edited ? saved : candidate);
    currentDefault = !edited;
  }
  // An explicitly cleared lesson example can otherwise be filled by an earlier
  // dictionary supplement. Compare against every published scope for this ID.
  if (explicitSaved?.editorial?.source === LESSON_EDITORIAL_SOURCE &&
      hasVocabularySenseEdits(explicitSaved, vocabularyCurriculumBaselines(entry.id, explicitSaved.id))) {
    sense = structuredClone(explicitSaved);
    currentDefault = false;
  }
  if(sense) markVocabularyContentScope(sense, currentDefault ? { kind: 'default' } : contentScope);
  const selectedCurriculumRow=plan?.rows.find(row=>row.sense.id===sense?.id);
  const curriculumEdited=Boolean(selectedCurriculumRow && sense && hasVocabularySenseEdits(sense,[selectedCurriculumRow.sense,...(publicChoices?.filter(item=>item.id===sense!.id)||[])]));
  const sourceConfirmed=Boolean(selectedCurriculumRow?.sectionId && selectedCurriculumRow.sentenceIds?.length && !curriculumEdited && !learnerEdited);
  const status: VocabularyContextStatus = sourceConfirmed ? 'reviewed' : selectedBinding && sense?.id===selectedBinding.sense.id && !userOverride && !learnerEdited && !curriculumEdited && (membershipBinding || !request.bookId) ? selectedBinding.status : unresolved.has(membershipKey) ? 'unresolved' : 'unreviewed';
  const resolved = sense ? { ...fallback, meaning: sense.definition, example: sense.example, senses: [sense, ...(choices || []).filter(item=>item.id!==sense.id), ...fallback.senses.filter(item => item.id !== sense.id && !choices?.some(candidate=>candidate.id===item.id))] } : fallback;
  return {
    entry: resolved, sense, reviewed: status === 'reviewed', contentReviewed: Boolean(currentDefault || (selectedBinding?.contentReviewed && sense?.id===selectedBinding.sense.id && !userOverride && !learnerEdited && !curriculumEdited) || curricular && selectedCurriculumRow && !curriculumEdited), status,
    ...(plan?{curriculum:{...plan.curriculum,senses:choices || plan.curriculum.senses}}:{}),
    ...(plan?{curriculumCurrent:Boolean(sense && plan.curriculum.senses.some(candidate=>candidate.id===sense.id) && !hasVocabularySenseEdits(sense,[...plan.curriculum.senses.filter(candidate=>candidate.id===sense.id),...(publicChoices?.filter(candidate=>candidate.id===sense.id)||[])]))}:{}),
    context: sense ? { entryId: entry.id, senseId: sense.id, ...(request.bookId ? { bookId: request.bookId } : {}), ...(request.unitId ? { unitId: request.unitId } : {}), version: VOCABULARY_CONTEXT_VERSION, status } : undefined,
    contentVersion: `${VOCABULARY_CONTENT_VERSION}/${VOCABULARY_CONTEXT_VERSION}`,
  };
}
