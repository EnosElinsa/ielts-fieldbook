import scopeCompact from './identityScopeRuntime.json';
import type { VocabularyMembershipIdentity } from './identityMemberships';

export type VocabularyBookIdentity = { oldId: string; id: string; sourceBookId: string };
export type VocabularyUnitIdentity = {
  oldId: string;
  oldStorageId: string;
  id: string;
  bookId: string;
  sourceUnitId: string;
};
export type { VocabularyMembershipIdentity };

type ScopeBookTuple = [id: string, sourceBookId: string] | [id: string, sourceBookId: string, oldId: string];
type ScopeUnitTuple = [shortId: string, bookIndex: number, sourceUnitId: string, oldId?: string, oldStorageId?: string];

const booksList: VocabularyBookIdentity[] = (scopeCompact.books as ScopeBookTuple[]).map(([id, sourceBookId, oldId]) => ({
  oldId: oldId ?? `guixue:${sourceBookId}`,
  id,
  sourceBookId,
}));

const unitsList: VocabularyUnitIdentity[] = (scopeCompact.units as ScopeUnitTuple[]).map(
  ([shortId, bookIndex, sourceUnitId, oldId, oldStorageId]) => {
    const book = booksList[bookIndex];
    const resolvedOldId = oldId ?? sourceUnitId;
    return {
      oldId: resolvedOldId,
      oldStorageId: oldStorageId ?? `${book.oldId}:${resolvedOldId}`,
      id: shortId.startsWith('=') ? shortId.slice(1) : `${book.id}-${shortId}`,
      bookId: book.id,
      sourceUnitId,
    };
  },
);

const membershipsList: VocabularyMembershipIdentity[] = [];

const mapping = {
  version: scopeCompact.version,
  books: booksList,
  units: unitsList,
  memberships: membershipsList,
};

const books = new Map(mapping.books.flatMap(row => [[row.oldId, row.id], [row.sourceBookId, row.id]]));
const units = new Map(mapping.units.flatMap(row => [[row.oldId, row.id], [row.oldStorageId, row.id]]));
const memberships = new Map<string, string>();
const provenance = new Set(['sourceRecord', 'sourceReports', 'record', 'reports', 'answers', 'responses']);
const identityMaps = new Set(['booksById', 'unitsById', 'membershipsById']);

let membershipsLoaded = false;
let membershipsPromise: Promise<void> | null = null;

function isLegacyString(value: string, field: string): boolean {
  if (/guixue(?:%3a|:|-progress:)/i.test(value)) return true;
  if (value.startsWith('starter:')) return true;
  if (value.startsWith('import-enrollment:') && normalizeVocabularyRowId(value) !== value) return true;
  if (value.startsWith('/vocabulary') && normalizeVocabularyRoute(value) !== value) return true;
  if (
    (field === '' || field === 'id' || field === 'bookId' || field === 'unitId' || field === 'parentId' || field === 'units')
    && (books.has(value) || units.has(value))
  ) {
    return true;
  }
  return false;
}

function needsLegacyVocabularyIdentities(value: unknown, field = ''): boolean {
  if (provenance.has(field)) return false;
  if (typeof value === 'string') return isLegacyString(value, field);
  if (Array.isArray(value)) return value.some(row => needsLegacyVocabularyIdentities(row, field));
  if (value && typeof value === 'object') {
    const input = value as Record<string, unknown>;
    if (identityMaps.has(field)) {
      for (const key of Object.keys(input)) {
        if (books.has(key) || units.has(key) || /guixue:/i.test(key)) return true;
      }
    }
    for (const [key, row] of Object.entries(input)) {
      if (needsLegacyVocabularyIdentities(row, key)) return true;
    }
  }
  return false;
}

/** Lazily load the 9,205 legacy membership aliases only when legacy vocabulary forms appear. */
export async function ensureLegacyVocabularyIdentities(value?: unknown): Promise<void> {
  if (membershipsLoaded) return;
  if (arguments.length > 0 && value !== undefined && !needsLegacyVocabularyIdentities(value)) return;
  if (!membershipsPromise) {
    membershipsPromise = import('./identityMemberships')
      .then(({ buildLegacyMemberships }) => {
        if (membershipsLoaded) return;
        const rows = buildLegacyMemberships(mapping.units);
        membershipsList.push(...rows);
        for (const row of rows) memberships.set(row.oldId, row.id);
        membershipsLoaded = true;
      })
      .catch(error => {
        membershipsPromise = null;
        throw error;
      });
  }
  await membershipsPromise;
}

export const VOCABULARY_IDENTITIES = mapping;

export function normalizeVocabularyBookId(value: string): string {
  return books.get(value) || value;
}

export function normalizeVocabularyUnitId(value: string): string {
  if (value.startsWith('starter:')) return `${normalizeVocabularyBookId(value.slice(8))}-editorial-starter`;
  return units.get(value) || value;
}

export function normalizeVocabularyRowId(value: string): string {
  if (value.startsWith('import-enrollment:')) return `import-enrollment:${normalizeVocabularyBookId(value.slice(18))}`;
  const progress = value.match(/^guixue-progress:(.*):(\d+):(\d+)$/);
  if (progress && units.has(progress[3])) return `imported-progress:${progress[1]}:${normalizeVocabularyUnitId(progress[3])}`;
  const source = value.match(/^(guixue:\d+):(\d+):(ve-[^:]+)(:membership)?$/);
  if (source && books.has(source[1]) && units.has(source[2])) {
    return `${normalizeVocabularyBookId(source[1])}:${normalizeVocabularyUnitId(source[2])}:${source[3]}${source[4] || ''}`;
  }
  return memberships.get(value) || books.get(value) || units.get(value) || value;
}

export function normalizeVocabularyScope<T extends { bookId?: string; unitId?: string }>(value: T): T {
  return {
    ...value,
    ...(value.bookId ? { bookId: normalizeVocabularyBookId(value.bookId) } : {}),
    ...(value.unitId ? { unitId: normalizeVocabularyUnitId(value.unitId) } : {}),
  };
}

/** Convert structural references only. Provider records and human content are opaque. */
export function normalizeVocabularyIdentities<T>(value: T, field = ''): T {
  if (provenance.has(field)) return value;
  if (Array.isArray(value)) return value.map(row => normalizeVocabularyIdentities(row, field)) as T;
  if (value && typeof value === 'object') {
    const input = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(input).map(([key, row]) => {
        let next = normalizeVocabularyIdentities(row, key);
        if (key === 'id' && typeof row === 'string') {
          next =
            memberships.get(row) ||
            (row.startsWith('guixue:') ? books.get(row) : undefined) ||
            (input.bookId && ('parentId' in input || 'kind' in input) ? normalizeVocabularyUnitId(row) : row);
          if (row.startsWith('import-enrollment:') || row.startsWith('guixue-progress:') || input.type === 'wordbook') {
            next = normalizeVocabularyRowId(row);
          }
          if (field === 'units' && units.has(row)) next = normalizeVocabularyUnitId(row);
        }
        return [identityMaps.has(field) ? memberships.get(key) || books.get(key) || units.get(key) || key : key, next];
      }),
    ) as T;
  }
  if (typeof value === 'string') {
    if (field === 'bookId') return normalizeVocabularyBookId(value) as T;
    if (field === 'unitId' || field === 'parentId') return normalizeVocabularyUnitId(value) as T;
    if (field === 'membershipId' || field === 'sourceId') {
      return (memberships.has(value) || /^guixue:\d+:\d+:ve-/.test(value) ? normalizeVocabularyRowId(value) : value) as T;
    }
    if (field === 'returnTo' || field === 'href' || field === 'origin') return normalizeVocabularyRoute(value) as T;
  }
  return value;
}

export function normalizeVocabularyRoute(value: string): string {
  if (!value.startsWith('/vocabulary')) return value;
  try {
    const url = new URL(value, 'https://fieldbook.invalid');
    const parts = url.pathname.split('/');
    if (parts[2] === 'wordbooks' && parts[3]) {
      parts[3] = encodeURIComponent(normalizeVocabularyBookId(decodeURIComponent(parts[3])));
    }
    if (parts[4] === 'groups' && parts[5]) {
      parts[5] = encodeURIComponent(normalizeVocabularyUnitId(decodeURIComponent(parts[5])));
    }
    for (const field of ['bookId', 'unitId', 'returnTo']) {
      const current = url.searchParams.get(field);
      if (current) {
        url.searchParams.set(
          field,
          field === 'bookId'
            ? normalizeVocabularyBookId(current)
            : field === 'unitId'
              ? normalizeVocabularyUnitId(current)
              : normalizeVocabularyRoute(current),
        );
      }
    }
    return parts.join('/') + (url.search ? url.search : '') + url.hash;
  } catch {
    return value;
  }
}
