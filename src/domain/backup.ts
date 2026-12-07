// @ts-nocheck
/* eslint-disable @typescript-eslint/no-explicit-any */
import { migrateState, VOCABULARY_COLLECTIONS, EXAM_COLLECTIONS } from './state';

export function validateBackup(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { valid: false, reason: 'The backup is not a data file.' };
  const recognized = ['sessions', 'assessments', 'lexicon', 'errors', 'drafts', 'settings', 'plans', 'stories', ...VOCABULARY_COLLECTIONS, ...EXAM_COLLECTIONS].some(key => Object.prototype.hasOwnProperty.call(payload, key));
  if (!recognized) return { valid: false, reason: 'No study data found in this file.' };
  for (const key of ['sessions', 'assessments', 'lexicon', 'errors', 'plans', 'stories', ...VOCABULARY_COLLECTIONS, ...EXAM_COLLECTIONS]) {
    if (payload[key] !== undefined && !Array.isArray(payload[key])) return { valid: false, reason: `${key} is not a list.` };
  }
  const counts = {
    sessions: Array.isArray(payload.sessions) ? payload.sessions.length : 0,
    assessments: Array.isArray(payload.assessments) ? payload.assessments.length : 0,
    errors: Array.isArray(payload.errors) ? payload.errors.length : 0,
    plans: Array.isArray(payload.plans) ? payload.plans.length : 0,
    stories: Array.isArray(payload.stories) ? payload.stories.length : 0,
  };
  const migrated = migrateState(payload);
  VOCABULARY_COLLECTIONS.forEach(key => { counts[key] = migrated[key].length; });
  EXAM_COLLECTIONS.forEach(key => { counts[key] = migrated[key].length; });
  return { valid: true, counts };
}

export function mergeById(current, incoming) {
  const map = new Map();
  incoming.concat(current).forEach((item, index) => map.set(item.id || `legacy-${index}`, item));
  return Array.from(map.values());
}

function mergeVocabularyRows(current, incoming, immutable = false) {
  const map = new Map();
  current.forEach((row, index) => map.set(row.id || `current-${index}`, row));
  incoming.forEach((row, index) => {
    const id = row.id || `incoming-${index}`;
    const previous = map.get(id);
    const timestamp = value => Date.parse(value.updatedAt || value.date || value.createdAt || '') || 0;
    if (!previous || (!immutable && timestamp(row) > timestamp(previous))) map.set(id, row);
  });
  return Array.from(map.values());
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mergeSettings(currentSettings, incomingSettings) {
  const base = isPlainObject(currentSettings) ? currentSettings : {};
  if (!isPlainObject(incomingSettings)) return base;
  const merged = Object.assign({}, base, incomingSettings);
  if (isPlainObject(base.planning) || isPlainObject(incomingSettings.planning)) {
    const leftPlanning = isPlainObject(base.planning) ? base.planning : {};
    const rightPlanning = isPlainObject(incomingSettings.planning) ? incomingSettings.planning : {};
    merged.planning = Object.assign({}, leftPlanning, rightPlanning);
    if (isPlainObject(leftPlanning.weights) || isPlainObject(rightPlanning.weights)) {
      merged.planning.weights = Object.assign(
        {},
        isPlainObject(leftPlanning.weights) ? leftPlanning.weights : {},
        isPlainObject(rightPlanning.weights) ? rightPlanning.weights : {},
      );
    }
    if (isPlainObject(leftPlanning.week) || isPlainObject(rightPlanning.week)) {
      merged.planning.week = Object.assign(
        {},
        isPlainObject(leftPlanning.week) ? leftPlanning.week : {},
        isPlainObject(rightPlanning.week) ? rightPlanning.week : {},
      );
    }
  }
  if (isPlainObject(base.vocabulary) || isPlainObject(incomingSettings.vocabulary)) {
    merged.vocabulary = Object.assign(
      {},
      isPlainObject(base.vocabulary) ? base.vocabulary : {},
      isPlainObject(incomingSettings.vocabulary) ? incomingSettings.vocabulary : {},
    );
  }
  return merged;
}

export function mergeBackup(current, incoming, options) {
  const settings = Object.assign({ includeSettings: false }, options || {});
  const left = migrateState(current);
  const right = migrateState(incoming);
  left.questions = mergeById(left.questions, right.questions);
  left.sessions = mergeById(left.sessions, right.sessions);
  left.assessments = mergeById(left.assessments, right.assessments);
  VOCABULARY_COLLECTIONS.forEach(key => {
    left[key] = mergeVocabularyRows(left[key], right[key], ['vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities', 'vocabularyImportBatches', 'vocabularySessions'].includes(key));
  });
  EXAM_COLLECTIONS.forEach(key => { left[key] = mergeVocabularyRows(left[key], right[key]); });
  left.errors = mergeById(left.errors, right.errors);
  left.plans = mergeById(left.plans, right.plans);
  left.stories = mergeById(left.stories, right.stories);
  left.drafts = Object.assign({}, right.drafts, left.drafts);
  if (settings.includeSettings && isPlainObject(incoming) && isPlainObject(incoming.settings)) {
    left.settings = mergeSettings(left.settings, incoming.settings);
  }
  return migrateState(left);
}
