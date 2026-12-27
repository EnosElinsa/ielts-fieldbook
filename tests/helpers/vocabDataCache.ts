import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CatalogBook, CatalogMembership, CatalogUnit, CatalogEntry } from '../../src/domain/vocabulary/catalog';
import {
  registerVocabularyTeaching,
  vocabularyTeachingRevision,
  type VocabularyTeachingData,
} from '../../src/domain/vocabulary/runtimeData';
import type { VocabularyEntry, VocabularySense } from '../../src/domain/vocabulary/types';

export type VocabularyCatalogData = {
  entries: CatalogEntry[];
  books: CatalogBook[];
  units: CatalogUnit[];
  memberships: CatalogMembership[];
  sourceVerifiedAt?: string;
};

export type DictionaryEntryData = {
  term: string;
  senses: VocabularySense[];
  pronunciation?: VocabularyEntry['pronunciation'];
  wordFamily?: string[];
  [key: string]: unknown;
};

type VocabDataStore = {
  catalog?: Readonly<VocabularyCatalogData>;
  catalogByTerm?: Map<string, Readonly<CatalogEntry>>;
  catalogById?: Map<string, Readonly<CatalogEntry>>;
  dictionaryIndex?: Readonly<Record<string, string>>;
  dictionaryEntries: Map<string, Readonly<DictionaryEntryData>>;
  teachingPayload?: Readonly<VocabularyTeachingData>;
};

const STORE_KEY = Symbol.for('ielts.test.vocabDataCache');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function getStore(): VocabDataStore {
  const host = globalThis as Record<symbol, VocabDataStore | undefined>;
  let store = host[STORE_KEY];
  if (!store) {
    store = { dictionaryEntries: new Map() };
    host[STORE_KEY] = store;
  }
  return store;
}

function deepFreeze<T>(value: T): Readonly<T> {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
  } else {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(path.join(ROOT, relativePath), 'utf8')) as T;
}

export function getVocabularyCatalogData(): Readonly<VocabularyCatalogData> {
  const store = getStore();
  if (!store.catalog) {
    store.catalog = deepFreeze(readJson<VocabularyCatalogData>('scripts/data/vocabulary-catalog.json'));
  }
  return store.catalog;
}

function ensureCatalogIndexes(store: VocabDataStore): { byTerm: Map<string, Readonly<CatalogEntry>>; byId: Map<string, Readonly<CatalogEntry>> } {
  if (!store.catalogByTerm || !store.catalogById) {
    const catalog = getVocabularyCatalogData();
    const byTerm = new Map<string, Readonly<CatalogEntry>>();
    const byId = new Map<string, Readonly<CatalogEntry>>();
    for (const entry of catalog.entries) {
      if (!byTerm.has(entry.term)) {
        byTerm.set(entry.term, entry);
      }
      if (!byId.has(entry.id)) {
        byId.set(entry.id, entry);
      }
    }
    store.catalogByTerm = byTerm;
    store.catalogById = byId;
  }
  return { byTerm: store.catalogByTerm, byId: store.catalogById };
}

export function getVocabularyCatalogEntryByTerm(term: string): Readonly<CatalogEntry> | undefined {
  return ensureCatalogIndexes(getStore()).byTerm.get(term);
}

export function getVocabularyCatalogEntryById(id: string): Readonly<CatalogEntry> | undefined {
  return ensureCatalogIndexes(getStore()).byId.get(id);
}

export function toVocabularyEntry(entry: CatalogEntry): VocabularyEntry {
  return {
    ...entry,
    createdAt: entry.createdAt ?? '',
    updatedAt: entry.updatedAt ?? '',
  };
}

export function cloneVocabularyCatalogData(): VocabularyCatalogData {
  return structuredClone(getVocabularyCatalogData()) as VocabularyCatalogData;
}

export function getDictionaryIndexData(): Readonly<Record<string, string>> {
  const store = getStore();
  if (!store.dictionaryIndex) {
    store.dictionaryIndex = deepFreeze(readJson<Record<string, string>>('public/dictionary/index.json'));
  }
  return store.dictionaryIndex;
}

export function getDictionaryEntryData(shardOrTerm: string): Readonly<DictionaryEntryData> {
  const store = getStore();
  const index = getDictionaryIndexData();
  const normalized = shardOrTerm.toLowerCase();
  const shard = Object.hasOwn(index, shardOrTerm)
    ? index[shardOrTerm]
    : Object.hasOwn(index, normalized)
      ? index[normalized]
      : shardOrTerm;
  let cached = store.dictionaryEntries.get(shard);
  if (!cached) {
    cached = deepFreeze(readJson<DictionaryEntryData>(`public/dictionary/${shard}`));
    store.dictionaryEntries.set(shard, cached);
  }
  return cached;
}

export function getVocabularyTeachingPayload(): Readonly<VocabularyTeachingData> {
  const store = getStore();
  if (!store.teachingPayload) {
    const data = <T>(name: string): T => readJson<T>(`src/domain/vocabulary/${name}.json`);
    const payload: VocabularyTeachingData = {
      senseBaselines: {},
      lessons: data('lessonRevisions'),
      curriculum: {
        common: data('groupCurriculumCommon'),
        topics: [
          ...data<VocabularyTeachingData['curriculum']['topics']>('groupCurriculumTopicsA'),
          ...data<VocabularyTeachingData['curriculum']['topics']>('groupCurriculumTopicsB'),
          ...data<VocabularyTeachingData['curriculum']['topics']>('groupCurriculumTopicsC'),
        ],
        source: data('groupCurriculumSource'),
        repairs: data('groupCurriculumRepairs'),
        modern: data('groupCurriculumModernDefaults'),
      },
      readiness: {
        core: [
          ...data<VocabularyTeachingData['readiness']['core']>('readinessContent0'),
          ...data<VocabularyTeachingData['readiness']['core']>('readinessContent1'),
          ...data<VocabularyTeachingData['readiness']['core']>('readinessContent2'),
        ],
        corrections: [
          ...data<VocabularyTeachingData['readiness']['corrections']>('readinessCorrections'),
          ...data<VocabularyTeachingData['readiness']['corrections']>('dictionaryDisplayRevisions'),
        ],
        defaults: data('readinessDefaults'),
      },
      learning: data('learningSenseOverlay'),
      tasks: data('taskSenseBindings'),
      context: data('contextSenseOverlay'),
    };
    store.teachingPayload = deepFreeze(payload);
  }
  return store.teachingPayload;
}

export function ensureVocabularyTeachingRegistered(): void {
  if (vocabularyTeachingRevision > 0) return;
  registerVocabularyTeaching(getVocabularyTeachingPayload() as VocabularyTeachingData);
}
