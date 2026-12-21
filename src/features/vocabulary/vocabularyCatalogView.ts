import {
  VOCABULARY_CATALOG,
  type CatalogBook,
  type CatalogUnit,
} from '../../domain/vocabulary/catalog';
import type {
  VocabularyEntry,
  VocabularySense,
  VocabularyStore,
} from '../../domain/vocabulary/types';
import { vocabularyGroupProgress } from '../../domain/vocabulary/progress';

export const STATUS = [
  'new',
  'unfamiliar',
  'unstable',
  'active',
  'familiar',
  'mastered',
] as const;

export const DIMENSIONS = ['meaning', 'listening', 'spelling', 'usage'] as const;

export type BookWithEntries = CatalogBook & { entryIds: string[] };

export type UnitWithStudyEntries = CatalogUnit & {
  entryIds: string[];
  studyEntryIds: string[];
  archivedCount: number;
};

export type BookStudySummary = {
  hierarchy: UnitWithStudyEntries[];
  groups: UnitWithStudyEntries[];
  available: UnitWithStudyEntries[];
  studied: UnitWithStudyEntries[];
  studiedIds: Set<string>;
  next: UnitWithStudyEntries | undefined;
};

export const label = (value = '') =>
  String(value)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

export function books(state: Partial<Pick<VocabularyStore, 'vocabulary'>> = {}): BookWithEntries[] {
  return (VOCABULARY_CATALOG.books || []).map((book) => ({
    ...book,
    entryIds: [
      ...new Set([
        ...((book as CatalogBook & { entryIds?: string[] }).entryIds || []),
        ...(VOCABULARY_CATALOG.units || [])
          .filter((unit) => unit.bookId === book.id)
          .flatMap((unit) => unit.entryIds || []),
        ...(VOCABULARY_CATALOG.memberships || [])
          .filter((item) => item.bookId === book.id)
          .map((item) => item.entryId),
        ...(state.vocabulary || [])
          .filter((entry) =>
            (entry.sources || []).some((source) => source.bookId === book.id),
          )
          .map((entry) => entry.id),
      ]),
    ],
  }));
}

type UnitsCacheEntry = {
  sig: string;
  unitsRef: typeof VOCABULARY_CATALOG.units;
  membershipsRef: typeof VOCABULARY_CATALOG.memberships;
  entriesRef: typeof VOCABULARY_CATALOG.entries;
  value: UnitWithStudyEntries[];
};

const unitsCache = new WeakMap<readonly VocabularyEntry[], UnitsCacheEntry>();
const hierarchyCache = new WeakMap<UnitWithStudyEntries[], Map<string, UnitWithStudyEntries[]>>();
const EMPTY_VOCAB_ARRAY: VocabularyEntry[] = [];

export function units(
  state: Partial<Pick<VocabularyStore, 'vocabulary'>> = {},
): UnitWithStudyEntries[] {
  const vocabKey = Array.isArray(state.vocabulary) ? state.vocabulary : EMPTY_VOCAB_ARRAY;
  const sig = `${vocabKey.length}:${VOCABULARY_CATALOG.units?.length || 0}:${VOCABULARY_CATALOG.memberships?.length || 0}:${VOCABULARY_CATALOG.entries?.length || 0}`;
  const cached = unitsCache.get(vocabKey);
  if (
    cached &&
    cached.sig === sig &&
    cached.unitsRef === VOCABULARY_CATALOG.units &&
    cached.membershipsRef === VOCABULARY_CATALOG.memberships &&
    cached.entriesRef === VOCABULARY_CATALOG.entries
  ) {
    return cached.value;
  }
  const entries = new Map<string, Pick<VocabularyEntry, 'id' | 'tags'>>(
    [
      ...(VOCABULARY_CATALOG.entries || []),
      ...(state.vocabulary || []),
    ].map((entry) => [entry.id, entry]),
  );
  const memberships = new Map<string, string[]>();
  [...(VOCABULARY_CATALOG.memberships || [])]
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .forEach((item) => {
      const key = `${item.bookId}:${item.unitId}`;
      let list = memberships.get(key);
      if (!list) {
        list = [];
        memberships.set(key, list);
      }
      list.push(item.entryId);
    });
  const personal = new Map<string, string[]>();
  (state.vocabulary || []).forEach((entry) =>
    (entry.sources || []).forEach((source) => {
      const key = `${source.bookId}:${source.unitId}`;
      let list = personal.get(key);
      if (!list) {
        list = [];
        personal.set(key, list);
      }
      list.push(entry.id);
    }),
  );
  const value: UnitWithStudyEntries[] = (VOCABULARY_CATALOG.units || []).map((unit) => {
    const entryIds = [
      ...new Set([
        ...(memberships.get(`${unit.bookId}:${unit.id}`) || []),
        ...(unit.entryIds || []),
        ...(personal.get(`${unit.bookId}:${unit.id}`) || []),
      ]),
    ];
    const studyEntryIds = entryIds.filter((id) =>
      entries.has(id)
        ? !(entries.get(id)?.tags || []).includes('archived')
        : !(unit.archivedEntryIds || []).includes(id),
    );
    return {
      ...unit,
      entryIds,
      studyEntryIds,
      archivedCount: entryIds.length - studyEntryIds.length,
    };
  });
  unitsCache.set(vocabKey, {
    sig,
    unitsRef: VOCABULARY_CATALOG.units,
    membershipsRef: VOCABULARY_CATALOG.memberships,
    entriesRef: VOCABULARY_CATALOG.entries,
    value,
  });
  return value;
}

export function bookHierarchy(
  state: Partial<Pick<VocabularyStore, 'vocabulary'>> | undefined,
  bookId: string,
): UnitWithStudyEntries[] {
  const allUnits = units(state);
  let byBook = hierarchyCache.get(allUnits);
  if (byBook && byBook.has(bookId)) return byBook.get(bookId)!;
  const bookUnits = allUnits.filter((unit) => unit.bookId === bookId);
  // The bundled editorial starter only stands in for a book until its released groups are known.
  const released = bookUnits.some(
    (unit) => unit.kind !== 'starter' && unit.kind !== 'chapter' && unit.entryIds.length,
  );
  const rows = released
    ? bookUnits.filter((unit) => unit.kind !== 'starter')
    : bookUnits;
  const byParent = new Map<string, UnitWithStudyEntries[]>();
  rows.forEach((unit) => {
    const parentKey = unit.parentId || '';
    let list = byParent.get(parentKey);
    if (!list) {
      list = [];
      byParent.set(parentKey, list);
    }
    list.push(unit);
  });
  byParent.forEach((children) =>
    children.sort((a, b) => (a.order || 0) - (b.order || 0)),
  );
  const visited = new Set<string>();
  const ordered: UnitWithStudyEntries[] = [];
  const visit = (unit: UnitWithStudyEntries) => {
    if (visited.has(unit.id)) return;
    visited.add(unit.id);
    ordered.push(unit);
    (byParent.get(unit.id) || []).forEach(visit);
  };
  (byParent.get('') || []).forEach(visit);
  rows.forEach(visit);
  if (!byBook) {
    byBook = new Map();
    hierarchyCache.set(allUnits, byBook);
  }
  byBook.set(bookId, ordered);
  return ordered;
}

export function groupStudied(
  state: Partial<VocabularyStore>,
  unit: UnitWithStudyEntries,
  learnedIds?: Set<string>,
): boolean {
  return vocabularyGroupProgress(state, unit, learnedIds) === 'Studied';
}

export function bookStudy(
  state: Partial<VocabularyStore>,
  bookId: string,
  learnedIds?: Set<string>,
): BookStudySummary {
  const hierarchy = bookHierarchy(state, bookId);
  const groups = hierarchy.filter(
    (unit) =>
      !hierarchy.some((child) => child.parentId === unit.id) &&
      unit.kind !== 'chapter',
  );
  const available = groups.filter((unit) => unit.studyEntryIds.length);
  const studied = available.filter((unit) => groupStudied(state, unit, learnedIds));
  const studiedIds = new Set(studied.flatMap((unit) => unit.studyEntryIds));
  return {
    hierarchy,
    groups,
    available,
    studied,
    studiedIds,
    next: available.find((unit) => !groupStudied(state, unit, learnedIds)),
  };
}

/** One word total for a wordbook: the unique entries across its study groups. */
export function wordbookEntryIds(study: BookStudySummary): Set<string> {
  return new Set(study.groups.flatMap((unit) => unit.entryIds));
}

export function wordbookWordCount(study: BookStudySummary): number {
  return wordbookEntryIds(study).size;
}

export function unitPath(
  book: Pick<CatalogBook, 'title'>,
  unit: Pick<CatalogUnit, 'id' | 'title' | 'parentId'>,
  hierarchy: readonly CatalogUnit[],
): string {
  const names = [unit.title];
  const visited = new Set([unit.id]);
  let parent = unit.parentId;
  while (parent && !visited.has(parent)) {
    visited.add(parent);
    const row = hierarchy.find((item) => item.id === parent);
    if (!row) break;
    names.unshift(row.title);
    parent = row.parentId;
  }
  return [book.title, ...names].join(' / ');
}

export function descendants(
  unit: UnitWithStudyEntries,
  hierarchy: readonly UnitWithStudyEntries[],
): UnitWithStudyEntries[] {
  const ids = new Set([unit.id]);
  let grew = true;
  while (grew) {
    grew = false;
    hierarchy.forEach((row) => {
      if (row.parentId && ids.has(row.parentId) && !ids.has(row.id)) {
        ids.add(row.id);
        grew = true;
      }
    });
  }
  return hierarchy.filter((row) => ids.has(row.id));
}

const WORDBOOK_DESCRIPTIONS: Record<string, string> = {
  'ielts-vocabulary': 'Build topic vocabulary for clear IELTS writing and speaking.',
  'ielts-reading-keywords': 'Recognise key terms and paraphrases in reading passages.',
  'ielts-listening-vocabulary': 'Practise listening vocabulary across everyday and academic topics.',
  'ielts-listening-essentials': 'Strengthen essential listening words, phrases and irregular verbs.',
  'ielts-listening-practice-21': 'Prepare listening vocabulary in four tests, organised by part.',
  'ielts-listening-practice-20': 'Rehearse listening words and spelling through test-based groups.',
};

export const wordbookDescription = (book: Pick<CatalogBook, 'id' | 'description'>) =>
  WORDBOOK_DESCRIPTIONS[book.id] ||
  book.description ||
  'Develop useful English vocabulary one group at a time.';

export const studyLink = (unit: Pick<CatalogUnit, 'bookId' | 'id'>) =>
  `/vocabulary/wordbooks/${encodeURIComponent(unit.bookId)}/groups/${encodeURIComponent(unit.id)}/learn`;

export const assessmentLink = (unit: Pick<CatalogUnit, 'bookId' | 'id'>) =>
  `/vocabulary/study?bookId=${encodeURIComponent(unit.bookId)}&unitId=${encodeURIComponent(unit.id)}&dueOnly=false`;

export function savedDefinitionSense(
  entry: Pick<VocabularyEntry, 'senses'>,
): VocabularySense | undefined {
  return (entry.senses || []).find((sense) => sense.definition?.trim());
}
