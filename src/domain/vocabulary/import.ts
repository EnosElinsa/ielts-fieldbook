import Papa from 'papaparse';
import { addVocabularyItem, recordVocabularyEvidence, normalizeAnswer } from './index';
import { VOCABULARY_CATALOG } from './catalog';
import { normalizeVocabularyIdentities, normalizeVocabularyBookId, normalizeVocabularyRowId, normalizeVocabularyUnitId } from './identities';
import type { VocabularyEntry, VocabularySense, VocabularyStore } from './types';

type ImportProvider = 'guixue' | 'csv' | 'dictionary';

type ImportHistoryItem = {
  id: string;
  hierarchyRecordId: string;
  sourceLabel: string;
  date: string | null;
  response: string;
  correct: boolean | null;
};

type ImportedBookUnit = {
  id: string;
  parentId: string | null;
  title: string;
  order: number;
  level: number;
  totalSourceWords: number | null;
  record: Record<string, unknown> | null;
};

type ImportedBook = {
  sourceBookId: string;
  title: string;
  totalSourceWords: number;
  importedEntryCount: number;
  coverage: string;
  units: ImportedBookUnit[];
  unitCoverage: { unitId: string; expected: number; imported: number; complete: boolean }[];
  reports: Record<string, unknown> | null;
};

type ImportedVocabularyRecord = {
  sourceBookId: string;
  unitId: string;
  sourceWordId: string;
  term: string;
  meaning: string;
  example: string;
  wrongCount: number;
  lastCorrect: string | null;
  repaired: boolean;
  currentlyWrong: boolean;
  pronunciation?: VocabularyEntry['pronunciation'];
  senses: VocabularySense[];
  avgRate: unknown;
  history: ImportHistoryItem[];
  index: number;
  provider: ImportProvider;
};

export type VocabularyImportBatch = {
  schemaVersion: 1;
  provider: ImportProvider;
  accountId: string;
  exportedAt?: string | null;
  books: ImportedBook[];
  records: ImportedVocabularyRecord[];
};

const text = (value: unknown) => (value == null ? '' : String(value).trim());
const flag = (value: unknown) => value === true || value === 1 || value === '1' || value === 'true';
const sourceDate = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(value) ? `${value.replace(' ', 'T')}+08:00` : value;
const meaningfulDate = (value: unknown): value is string =>
  typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}(?:T| )\d{2}:\d{2}/.test(value)
  && Number.isFinite(Date.parse(String(sourceDate(value))))
  && Date.parse(String(sourceDate(value))) > 946684800000;
const sourceKey = (accountId: string, record: Pick<ImportedVocabularyRecord, 'provider' | 'sourceBookId' | 'unitId' | 'sourceWordId' | 'term'>) =>
  JSON.stringify([record.provider || 'guixue', accountId, record.sourceBookId, record.unitId, record.sourceWordId || normalizeAnswer(record.term)]);
const hash = (value: string) => {
  let h = 2166136261;
  for (const c of value) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
};
const arrays = [
  'vocabulary',
  'vocabularyStates',
  'vocabularyEvidence',
  'vocabularyReviews',
  'vocabularyActivities',
  'wordbookProgress',
  'wordbookEnrollments',
  'vocabularyImportBatches',
] as const;
const englishText = (value: unknown) => (/[\u3400-\u9fff]/.test(text(value)) ? '' : text(value));

function safeBook(rawBook: unknown): ImportedBook {
  const book = (rawBook && typeof rawBook === 'object' ? rawBook : {}) as Record<string, unknown>;
  const sourceBookId = text(book.sourceBookId ?? book.id);
  const known = VOCABULARY_CATALOG.books.find(item => item.sourceBookId === sourceBookId);
  return {
    sourceBookId,
    title: known?.title || englishText(book.title) || `Imported book ${sourceBookId}`,
    totalSourceWords: Number(book.totalSourceWords || 0),
    importedEntryCount: Number(book.importedEntryCount || 0),
    coverage: typeof book.coverage === 'string' && ['complete', 'partial', 'pending'].includes(book.coverage) ? book.coverage : 'pending',
    units: (Array.isArray(book.units) ? book.units : []).map((rawUnit, index) => {
      const unit = (rawUnit && typeof rawUnit === 'object' ? rawUnit : {}) as Record<string, unknown>;
      return {
        id: text(unit.id),
        parentId: unit.parentId == null ? null : text(unit.parentId),
        title: englishText(unit.title) || `Group ${index + 1}`,
        order: Number(unit.order || index),
        level: Number(unit.level || 1),
        totalSourceWords: unit.totalSourceWords == null ? null : Number(unit.totalSourceWords),
        record: unit.record && typeof unit.record === 'object'
          ? JSON.parse(JSON.stringify(unit.record), (key, value) => (/token|cookie|authorization|password/i.test(key) ? undefined : typeof value === 'string' ? englishText(value) : value)) as Record<string, unknown>
          : null,
      };
    }),
    unitCoverage: (Array.isArray(book.unitCoverage) ? book.unitCoverage : []).map(rawUnit => {
      const unit = (rawUnit && typeof rawUnit === 'object' ? rawUnit : {}) as Record<string, unknown>;
      return { unitId: text(unit.unitId), expected: Number(unit.expected || 0), imported: Number(unit.imported || 0), complete: unit.complete === true };
    }),
    reports: book.reports && typeof book.reports === 'object'
      ? JSON.parse(JSON.stringify(book.reports), (key, value) => (/token|cookie|authorization|password/i.test(key) ? undefined : typeof value === 'string' ? englishText(value) : value)) as Record<string, unknown>
      : null,
  };
}

function normalizeRecord(rawInput: unknown, index: number, provider: ImportProvider): ImportedVocabularyRecord {
  const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const term = text(raw.term ?? raw.word ?? raw.en_word ?? raw.eng_word ?? raw.english);
  const repaired = flag(raw.is_fix ?? raw.repaired);
  const lastCorrect = raw.last_correct ?? raw.lastCorrect;
  const wrongCount = Number(raw.wrong_num ?? raw.wrongCount ?? 0);
  const history: ImportHistoryItem[] = Array.isArray(raw.history)
    ? raw.history.map(rawItem => {
        const item = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as Record<string, unknown>;
        const rawDate = item.date ?? item.occurredAt ?? item.create_time;
        return {
          id: text(item.id),
          hierarchyRecordId: text(item.hierarchyRecordId),
          sourceLabel: englishText(item.sourceLabel),
          date: rawDate == null ? null : String(rawDate),
          response: englishText(item.response ?? item.user_input),
          correct: item.correct === true || item.correct === false
            ? item.correct
            : item.is_correct === '1' || item.is_correct === 1
              ? true
              : item.is_correct === '2' || item.is_correct === 2
                ? false
                : null,
        };
      })
    : [];
  const rawPronunciation = raw.pronunciation;
  const pronunciation: VocabularyEntry['pronunciation'] | undefined = provider === 'dictionary'
    ? (Array.isArray(rawPronunciation)
        ? { ipa: englishText((rawPronunciation[0] as Record<string, unknown> | undefined)?.ipa) }
        : (rawPronunciation && typeof rawPronunciation === 'object' ? rawPronunciation as VocabularyEntry['pronunciation'] : undefined))
    : undefined;
  const senses: VocabularySense[] = provider === 'dictionary' && Array.isArray(raw.senses)
    ? raw.senses
        .map((rawSense, number) => {
          const sense = (rawSense && typeof rawSense === 'object' ? rawSense : {}) as Record<string, unknown>;
          const mappedFields = Object.fromEntries(
            (['distinctions', 'collocations', 'synonyms', 'antonyms'] as const)
              .filter(field => sense[field] !== undefined)
              .map(field => [field, (Array.isArray(sense[field]) ? sense[field] as unknown[] : []).map(englishText).filter(Boolean)]),
          );
          return {
            id: englishText(sense.id) || `dictionary:${number}`,
            definition: englishText(sense.definition),
            example: englishText(sense.example),
            pos: englishText(sense.pos) || 'expression',
            source: englishText(sense.source),
            license: englishText(sense.license),
            attribution: englishText(sense.attribution),
            sourceUrl: englishText(sense.sourceUrl),
            ...(sense.usage === undefined ? {} : { usage: englishText(sense.usage) }),
            ...mappedFields,
          } as VocabularySense;
        })
        .filter(sense => sense.definition)
    : [];
  return {
    sourceBookId: text(raw.sourceBookId ?? raw.book_id),
    unitId: text(raw.unitId ?? raw.book_hierarchy_id),
    sourceWordId: text(raw.sourceWordId ?? raw.word_id ?? raw.id),
    term,
    meaning: englishText(raw.meaning ?? raw.definition),
    example: englishText(raw.example),
    wrongCount,
    lastCorrect: lastCorrect == null ? null : text(lastCorrect),
    repaired,
    currentlyWrong: (text(lastCorrect) === '2' || lastCorrect === false) && !repaired,
    pronunciation,
    senses,
    avgRate: raw.avgRate ?? raw.avg_rate ?? null,
    history,
    index,
    provider,
  };
}

export function parseVocabularyImport(input: unknown, format = 'auto'): VocabularyImportBatch {
  if (typeof input !== 'string' && (!input || typeof input !== 'object')) throw new Error('Import must be JSON or CSV.');
  const json = typeof input === 'object' || format === 'json' || format === 'guixue' || (format === 'auto' && typeof input === 'string' && /^[\s\ufeff]*[\[{]/.test(input));
  if (json) {
    const snapshot = (typeof input === 'string' ? JSON.parse(input.replace(/^\ufeff/, '')) : input) as Record<string, unknown>;
    if (snapshot.provider === 'dictionary') {
      if (snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.entries)) throw new Error('Unsupported dictionary enrichment version.');
      const records = snapshot.entries.map((rawRow, index) => {
        const row = (rawRow && typeof rawRow === 'object' ? rawRow : {}) as Record<string, unknown>;
        const firstSense = Array.isArray(row.senses) ? row.senses[0] as Record<string, unknown> | undefined : undefined;
        return normalizeRecord({ ...row, meaning: firstSense?.definition, example: firstSense?.example }, index, 'dictionary');
      });
      if (records.some(record => !record.senses.length || record.senses.some(sense => sense.license !== 'CC-BY-SA-4.0' || !sense.source))) {
        throw new Error('Dictionary enrichment needs licensed, attributed English senses.');
      }
      return { schemaVersion: 1, provider: 'dictionary', accountId: 'public-dictionary', books: [], records };
    }
    if (snapshot.provider !== 'guixue') throw new Error('Unsupported import provider.');
    if (snapshot.schemaVersion !== 1) throw new Error('Unsupported snapshot version.');
    if (!text(snapshot.accountId)) throw new Error('Guixue account identity is required.');
    if (!Array.isArray(snapshot.records)) throw new Error('Snapshot records must be an array.');
    return {
      schemaVersion: 1,
      provider: 'guixue',
      accountId: text(snapshot.accountId),
      exportedAt: meaningfulDate(snapshot.exportedAt) ? new Date(String(sourceDate(snapshot.exportedAt))).toISOString() : null,
      books: Array.isArray(snapshot.books) ? snapshot.books.map(safeBook) : [],
      records: snapshot.records.map((row, index) => normalizeRecord(row, index, 'guixue')),
    };
  }
  const parsed = Papa.parse<Record<string, unknown>>(String(input).replace(/^\ufeff/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: value => value.trim() });
  if (parsed.errors.length) throw new Error(`Invalid CSV: ${parsed.errors[0].message}`);
  if (!parsed.meta.fields?.some(field => ['term', 'word', 'en_word', 'eng_word', 'english'].includes(field))) throw new Error('CSV needs a term column.');
  return { schemaVersion: 1, provider: 'csv', accountId: 'local', books: [], records: parsed.data.map((row, index) => normalizeRecord(row, index, 'csv')) };
}

function validate(batch: VocabularyImportBatch) {
  if (!batch || !Array.isArray(batch.records) || !['csv', 'guixue', 'dictionary'].includes(batch.provider) || !text(batch.accountId)) throw new Error('Invalid import batch.');
  const invalid = batch.records.filter(row => !row.term || /[\u3400-\u9fff]/.test(row.term) || !Number.isFinite(row.wrongCount) || row.wrongCount < 0 || (batch.provider === 'guixue' && (!row.sourceBookId || !row.unitId || !row.sourceWordId)));
  return invalid;
}

const eventKey = (accountId: string, record: ImportedVocabularyRecord, event: ImportHistoryItem) =>
  `${record.provider || 'guixue'}-event:${encodeURIComponent(sourceKey(accountId, record))}:${encodeURIComponent(event.id || JSON.stringify([event.date, event.response, event.correct]))}`;
const completeHistory = (row: ImportedVocabularyRecord) => row.history.filter(event => meaningfulDate(event.date) && typeof event.correct === 'boolean');
const recordFingerprint = (batch: VocabularyImportBatch, record: ImportedVocabularyRecord) =>
  JSON.stringify([sourceKey(batch.accountId, record), record.term, record.meaning, record.example, record.wrongCount, record.lastCorrect, record.repaired, record.avgRate, record.history, record.senses]);
const fingerprints = (batch: VocabularyImportBatch) => batch.records.map(record => recordFingerprint(batch, record)).sort();

export function previewVocabularyImport(state: Partial<VocabularyStore>, batch: VocabularyImportBatch) {
  const invalid = validate(batch);
  const known = new Set((state.vocabulary || []).map(item => normalizeAnswer(item.term)));
  const sourceRecords = new Set((state.vocabularyImportBatches || []).flatMap(item => Array.isArray(item.fingerprints) ? (item.fingerprints as string[]) : []));
  let matched = 0, imported = 0, duplicated = 0, missingEnrichment = 0, manualReviewRequired = 0;
  const seen = new Set<string>();
  batch.records.forEach(record => {
    const fingerprint = recordFingerprint(batch, record);
    if (sourceRecords.has(fingerprint) || seen.has(fingerprint)) duplicated++; else imported++;
    seen.add(fingerprint);
    if (known.has(normalizeAnswer(record.term))) matched++;
    const catalogue = VOCABULARY_CATALOG.entries.find(item => normalizeAnswer(item.term) === normalizeAnswer(record.term));
    if (!record.meaning && !catalogue) missingEnrichment++;
    if ((record.history.length > completeHistory(record).length) || (record.wrongCount > 0 && !completeHistory(record).length)) manualReviewRequired++;
  });
  const warnings = (batch.books || []).filter(book => book.coverage !== 'complete').map(book => `${book.title}: source coverage is ${book.coverage || 'pending'} (${book.importedEntryCount || 0}/${book.totalSourceWords || 0} entries).`);
  return { matched, imported, duplicated, missingEnrichment, manualReviewRequired, invalid: invalid.length, warnings };
}

export function mergeVocabularyImport(state: Partial<VocabularyStore>, batch: VocabularyImportBatch) {
  const report = previewVocabularyImport(state, batch);
  if (report.invalid) throw new Error(`Invalid import: ${report.invalid} records need correction.`);
  const batchPrints = fingerprints(batch);
  const batchId = `vocabulary-import:${batch.provider}:${hash(JSON.stringify([batch.accountId, batchPrints]))}`;
  if ((state.vocabularyImportBatches || []).some(item => item.id === batchId && JSON.stringify(item.fingerprints) === JSON.stringify(batchPrints))) {
    return { ...report, imported: 0, duplicated: batch.records.length };
  }
  // All validation happens before the working copy is changed or committed.
  const next = structuredClone(state) as VocabularyStore;
  arrays.forEach(key => { if (!Array.isArray(next[key])) (next as unknown as Record<string, unknown>)[key] = []; });
  const summaries: Record<string, unknown>[] = [];
  for (const record of batch.records) {
    const key = sourceKey(batch.accountId, record);
    const catalogue = VOCABULARY_CATALOG.entries.find(item => normalizeAnswer(item.term) === normalizeAnswer(record.term));
    const sourceType = batch.provider === 'guixue' ? 'wordbook' : 'personal';
    const bookId = batch.provider === 'guixue' ? normalizeVocabularyBookId(record.sourceBookId) : undefined;
    const skill = record.sourceBookId === '10176' ? 'reading' : record.sourceBookId === '10174' ? 'writing' : 'listening';
    const { item, invalid, reason } = addVocabularyItem(next, {
      ...(catalogue || {}),
      ...(record.senses.length ? { senses: record.senses } : {}),
      term: record.term,
      pronunciation: record.pronunciation,
      category: record.term.includes(' ') ? 'phrase' : 'word',
      meaning: record.meaning || catalogue?.meaning || '',
      example: record.example || catalogue?.example || '',
      enrichmentPending: !record.meaning && !catalogue,
      sources: [{
        type: sourceType,
        id: key,
        skill: batch.provider === 'guixue' ? skill : undefined,
        senseId: record.senses[0]?.id || catalogue?.senses[0]?.id,
        bookId,
        unitId: record.unitId || undefined,
        context: `${batch.provider} account ${batch.accountId}; source word ${record.sourceWordId}`,
      }],
    });
    if (invalid || !item) throw new Error(`Invalid import item: ${reason || record.term}`);
    const senseId = item.senses[0]?.id;
    const membership = item.sources.find(source => source.id === key);
    if (membership) membership.senseId = senseId;
    summaries.push({
      sourceKey: key,
      entryId: item.id,
      sourceWordId: record.sourceWordId,
      sourceBookId: record.sourceBookId,
      unitId: record.unitId,
      wrongCount: record.wrongCount,
      lastCorrect: record.lastCorrect,
      repaired: record.repaired,
      currentlyWrong: record.currentlyWrong,
      avgRate: record.avgRate,
      undatedHistory: record.history.filter(event => !completeHistory(record).includes(event)),
    });
    for (const event of completeHistory(record)) {
      const id = eventKey(batch.accountId, record, event);
      const occurredAt = new Date(String(sourceDate(event.date))).toISOString();
      for (const dimension of ['listening', 'spelling'] as const) {
        const evidenceId = `${id}:${dimension}`;
        if (next.vocabularyEvidence.some(evidence => evidence.id === evidenceId)) continue;
        recordVocabularyEvidence(next, {
          id: evidenceId,
          entryId: item.id,
          skill: 'listening',
          sourceType,
          sourceId: key,
          bookId,
          unitId: record.unitId || undefined,
          dimension,
          mode: 'dictation',
          result: event.correct ? 'success' : 'failure',
          response: event.response,
          occurredAt,
          imported: true,
          scheduling: false,
          verification: 'source-record',
        });
      }
      if (!next.vocabularyReviews.some(review => review.id === id)) {
        next.vocabularyReviews.push({
          id,
          entryId: item.id,
          senseId,
          mode: 'dictation',
          result: event.correct ? 'success' : 'failure',
          response: englishText(event.response),
          occurredAt,
          updatedAt: occurredAt,
          bookId,
          unitId: record.unitId || undefined,
          imported: true,
          verification: 'source-record',
        });
      }
    }
    const learning = next.vocabularyStates.find(entryState => entryState.entryId === item.id && entryState.senseId === senseId);
    for (const event of record.history.filter(event => !meaningfulDate(event.date) && typeof event.correct === 'boolean')) {
      const id = eventKey(batch.accountId, record, event);
      if (!next.vocabularyReviews.some(review => review.id === id)) {
        next.vocabularyReviews.push({
          id,
          entryId: item.id,
          senseId,
          mode: 'dictation',
          result: event.correct ? 'success' : 'failure',
          response: englishText(event.response),
          occurredAt: null,
          updatedAt: batch.exportedAt || item.updatedAt,
          bookId,
          unitId: record.unitId || undefined,
          sourceLabel: event.sourceLabel || `Source answer ${event.id}`,
          sourceHistoryId: event.hierarchyRecordId,
          imported: true,
          verification: 'source-record',
          scheduling: false,
        });
      }
    }
    const newerLocalEvidence = next.vocabularyEvidence.some(evidence => evidence.entryId === item.id && !evidence.imported && (!batch.exportedAt || Date.parse(evidence.occurredAt) > Date.parse(batch.exportedAt)));
    if (learning && record.currentlyWrong && !newerLocalEvidence) {
      learning.wrong.active = true;
      learning.wrong.reason = 'Imported Guixue summary; current wrong status';
      learning.wrong.modes.dictation = { ...learning.wrong.modes.dictation, active: true, successesSinceFailure: 0 };
    }
    if (batch.provider === 'guixue' && bookId && !next.wordbookEnrollments.some(enrollment => enrollment.bookId === bookId)) {
      next.wordbookEnrollments.push({ id: `import-enrollment:${bookId}`, bookId, updatedAt: batch.exportedAt || item.updatedAt });
    }
  }
  for (const book of batch.books) {
    for (const unit of book.units || []) {
      if (!unit.record) continue;
      const id = normalizeVocabularyRowId(`guixue-progress:${batch.accountId}:${book.sourceBookId}:${unit.id}`);
      const completedEntryIds = [...new Set(
        batch.records
          .filter(record => record.sourceBookId === book.sourceBookId && record.unitId === unit.id && record.history.length)
          .map(record => next.vocabulary.find(entry => normalizeAnswer(entry.term) === normalizeAnswer(record.term))?.id)
          .filter((entryId): entryId is string => Boolean(entryId)),
      )];
      const hierarchyTable = (book.reports?.hierarchy as { table?: { id?: unknown }[] } | undefined)?.table;
      const allCountTable = (book.reports?.allCount as { table?: { id?: unknown }[] } | undefined)?.table;
      const sourceReports = {
        hierarchy: hierarchyTable?.find(row => String(row.id) === String(unit.id)) || null,
        allCount: allCountTable?.find(row => String(row.id) === String(unit.id)) || null,
      };
      const summary = {
        id,
        bookId: normalizeVocabularyBookId(book.sourceBookId),
        unitId: normalizeVocabularyUnitId(unit.id),
        completedEntryIds,
        status: 'imported-summary',
        sourceRecord: unit.record,
        sourceReports,
        updatedAt: batch.exportedAt || 'source-time-unknown',
      };
      const existing = next.wordbookProgress.find(progress => progress.id === id) as (typeof next.wordbookProgress[number] & { sourceRecord?: unknown; sourceReports?: unknown }) | undefined;
      if (existing) {
        existing.completedEntryIds = [...new Set([...(existing.completedEntryIds || []), ...completedEntryIds])];
        existing.sourceRecord = unit.record;
        existing.sourceReports = sourceReports;
      } else {
        next.wordbookProgress.push(summary);
      }
    }
  }
  next.vocabularyImportBatches.push({
    id: batchId,
    provider: batch.provider,
    accountId: batch.accountId,
    exportedAt: batch.exportedAt || null,
    fingerprints: batchPrints,
    summaries,
    books: batch.books,
    report,
  });
  const stateRecord = state as unknown as Record<string, unknown>;
  for (const key of arrays) stateRecord[key] = normalizeVocabularyIdentities(next[key]);
  return report;
}

export const parseGuixueSnapshot = (input: unknown) => parseVocabularyImport(input, 'guixue');
