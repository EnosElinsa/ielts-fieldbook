import { STATE_VERSION } from '../domain/state';
import { ensureLegacyVocabularyIdentities, normalizeVocabularyIdentities, normalizeVocabularyScope } from '../domain/vocabulary/identities';
import { normalizeWritingQuestion } from '../domain/writingQuestions';
import { getSupabase, supabaseConfigured } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { cachedRead, readCacheKey, readSnapshot, subscribeRead } from '../lib/readCache';
import { accountGeneration, accountId } from './accountIdentity';
import { assertAccount, selectCatalog, type CatalogFilterQuery, type StorageRow } from './remoteStore';

export async function loadVocabularyCatalog(options: { bookId?: string; unitId?: string; entryIds?: string[]; term?: string; limit?: number; offset?: number } = {}) {
  options = normalizeVocabularyScope(options);
  if (!supabaseConfigured()) throw new Error('Vocabulary catalog is unavailable offline.');
  const supabase = getSupabase();
  const limit = Math.min(1000, Math.max(1, Math.floor(Number(options.limit) || 100)));
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
  async function page(table: string, filter?: (query: CatalogFilterQuery) => CatalogFilterQuery): Promise<Record<string, unknown>[]> {
    let query = supabase.from(table).select('id, payload').order('id', { ascending: true }) as unknown as CatalogFilterQuery;
    if (filter) query = filter(query);
    const { data, error } = await requestTimeout(Promise.resolve(query.range(offset, offset + limit - 1)), 15_000);
    if (error) throw new Error(`Could not load vocabulary catalog (${table}): ${error.message || 'request failed'}`);
    const rows = (data || []).map(row => Object.assign({}, row.payload || {}, { id: String(row.id) })) as Record<string, unknown>[];
    await ensureLegacyVocabularyIdentities(rows);
    return rows.map(row => normalizeVocabularyIdentities(row));
  }
  if (options.term?.trim()) {
    const term = options.term.normalize('NFKC').trim().toLocaleLowerCase('en').replace(/\s+/g, ' ');
    const entries = await page('word_entries', query => query.eq('payload->>term', term));
    return { entries, books: [], units: [], memberships: [], nextOffset: entries.length === limit ? offset + limit : null };
  }
  if (options.entryIds?.length) {
    const ids = [...new Set(options.entryIds.map(String))];
    const entries = (await Promise.all(Array.from({ length: Math.ceil(ids.length / 80) }, async (_, index) => {
      const chunk = ids.slice(index * 80, index * 80 + 80);
      const { data, error } = await requestTimeout(Promise.resolve(supabase.from('word_entries').select('id, payload').in('id', chunk).range(0, chunk.length - 1)), 15_000);
      if (error) throw error;
      return ((data || []) as StorageRow[]).map(row => ({ ...(row.payload || {}), id: String(row.id) }));
    }))).flat();
    return { entries, books: [], units: [], memberships: [], nextOffset: null };
  }
  if (options.bookId) {
    const bookId = String(options.bookId);
    const [books, units, memberships] = await Promise.all([
      page('wordbooks', query => query.eq('id', bookId)),
      page('wordbook_units', query => query.eq('payload->>bookId', bookId)),
      page('wordbook_memberships', query => {
        const scoped = query.eq('payload->>bookId', bookId);
        return options.unitId ? scoped.eq('payload->>unitId', String(options.unitId)) : scoped;
      }),
    ]);
    const ids = [...new Set(memberships.map(row => row.entryId).filter((id): id is string => typeof id === 'string' && Boolean(id)))];
    // The membership page bounds the entry fetch; the whole public catalogue is never loaded.
    const entries = ids.length ? (await Promise.all(Array.from({ length: Math.ceil(ids.length / 80) }, async (_, index) => {
      const chunk = ids.slice(index * 80, index * 80 + 80);
      const { data, error } = await requestTimeout(Promise.resolve(supabase.from('word_entries').select('id, payload').in('id', chunk).order('id', { ascending: true }).range(0, chunk.length - 1)), 15_000);
      if (error) throw new Error(`Could not load vocabulary catalog (word_entries): ${error.message || 'request failed'}`);
      return ((data || []) as StorageRow[]).map(row => Object.assign({}, row.payload || {}, { id: String(row.id) }));
    }))).flat() : [];
    return { entries, books, units, memberships, nextOffset: memberships.length === limit ? offset + limit : null };
  }
  const books = await page('wordbooks');
  return { entries: [], books, units: [], memberships: [], nextOffset: books.length === limit ? offset + limit : null };
}

export type QuestionBankRow = { id: string; [key: string]: unknown };
export type QuestionBankSnapshot = { rows?: QuestionBankRow[]; error?: unknown; loading: boolean };
const questionBankTable = (skill: 'writing' | 'speaking') => skill === 'writing' ? 'writing_questions' : 'speaking_topics';
const questionBankKey = (skill: 'writing' | 'speaking') => readCacheKey(accountId(), String(STATE_VERSION), questionBankTable(skill), accountGeneration());
const questionBankRows = (skill: 'writing' | 'speaking', rows: QuestionBankRow[]) => structuredClone(rows).map(row => skill === 'writing' ? normalizeWritingQuestion(row) : row);

/** Subscribe before reading to receive cached rows and subsequent background updates. */
export function subscribeQuestionBank(skill: 'writing' | 'speaking', listener: (snapshot: QuestionBankSnapshot) => void): () => void {
  const generation = accountGeneration();
  const id = accountId();
  const key = questionBankKey(skill);
  const publish = () => {
    if (generation !== accountGeneration() || id !== accountId()) return;
    const { data, error, loading } = readSnapshot<QuestionBankRow[]>(key);
    listener({ rows: data === undefined ? undefined : questionBankRows(skill, data), error, loading });
  };
  const unsubscribe = subscribeRead(key, publish);
  publish();
  return unsubscribe;
}

export async function ensureQuestionBank(skill: 'writing' | 'speaking', options: { force?: boolean } = {}) {
  const generation = accountGeneration();
  const id = accountId();
  const table = questionBankTable(skill);
  const data = await cachedRead(questionBankKey(skill), async () =>
    (await selectCatalog(table)).map(row => ({ ...(row.payload || {}), id: String(row.id) })), options);
  assertAccount(generation, id);
  return questionBankRows(skill, data);
}

export async function ensureSpeakingSample(topicId: string, options: { force?: boolean } = {}) {
  const generation = accountGeneration();
  const id = accountId();
  const sample = await cachedRead(readCacheKey(id, String(STATE_VERSION), 'speaking_samples', [generation, topicId]), async () => {
    const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from('speaking_samples').select('id, payload').eq('id', topicId).maybeSingle()), 15_000);
    if (error) throw error;
    const row = data as StorageRow | null;
    return row ? { ...(row.payload || {}), id: String(row.id) } : null;
  }, { staleWhileRevalidate: false, force: options.force });
  assertAccount(generation, id);
  return sample;
}
