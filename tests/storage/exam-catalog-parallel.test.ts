import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { clearReadCache } from '../../src/lib/readCache';
import { resetAccountIdentity } from '../../src/storage/accountIdentity';

const mock = vi.hoisted(() => ({
  rows: {} as Record<string, { id: string; payload: Record<string, unknown> }[]>,
  started: [] as string[],
  gates: {} as Record<string, { promise: Promise<void>; resolve: () => void }>,
}));

function makeGate() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

vi.mock('../../src/lib/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    from: (table: string) => ({
      select: () => {
        let rows = mock.rows[table] || [];
        const query = {
          eq: (key: string, value: unknown) => {
            rows = rows.filter(row => String(row.payload[key.replace('payload->>', '')]) === String(value));
            return query;
          },
          in: (key: string, values: string[]) => {
            rows = rows.filter(row => values.includes(key === 'id' ? row.id : String(row.payload[key.replace('payload->>', '')])));
            return query;
          },
          order: () => query,
          range: async (start: number, end: number) => {
            mock.started.push(table);
            if (mock.gates[table]) await mock.gates[table].promise;
            return { data: rows.slice(start, end + 1), error: null };
          },
        };
        return query;
      },
    }),
  }),
}));

beforeEach(() => {
  clearReadCache();
  resetAccountIdentity();
  mock.rows = {};
  mock.started = [];
  mock.gates = {};
});

afterEach(() => {
  vi.resetModules();
});

test('readExamCatalog issues exam_papers and exam_sections in parallel when book is omitted', async () => {
  mock.gates.exam_papers = makeGate();
  mock.rows = {
    exam_papers: [{ id: 'p1', payload: { id: 'p1', book: 18 } }],
    exam_sections: [
      { id: 's1', payload: { id: 's1', paperId: 'p1', skill: 'reading', sentences: [] } },
      { id: 's-orphan', payload: { id: 's-orphan', paperId: 'missing-paper', skill: 'reading', sentences: [] } },
    ],
  };

  const { loadExamCatalog } = await import('../../src/storage/examCatalog');
  const pending = loadExamCatalog('reading');
  await Promise.resolve();
  await Promise.resolve();

  // exam_sections must have started without waiting for exam_papers to resolve.
  expect(mock.started).toEqual(['exam_papers', 'exam_sections']);

  mock.gates.exam_papers.resolve();
  const catalog = await pending;
  expect(catalog.papers.map(p => p.id)).toEqual(['p1']);
  expect(catalog.sections.map(s => s.id)).toEqual(['s1']);
});

test('readExamSections starts exam_passages and exam_questions in parallel with exam_sections before fetching papers and assets', async () => {
  mock.gates.exam_sections = makeGate();
  mock.gates.exam_papers = makeGate();
  mock.rows = {
    exam_papers: [{ id: 'p1', payload: { id: 'p1', book: 18 } }],
    exam_sections: [{ id: 's1', payload: { id: 's1', paperId: 'p1', skill: 'reading', questionCount: 1, sentences: [] } }],
    exam_passages: [{ id: 'pas1', payload: { id: 'pas1', sectionId: 's1', paragraphs: [{ id: 'par1', text: 'Passage' }] } }],
    exam_questions: [{ id: 'q1', payload: { id: 'q1', sectionId: 's1', number: 1, type: 'gap' } }],
    exam_assets: [{ id: 'a1', payload: { id: 'a1', paperId: 'p1', sectionId: 's1', kind: 'image' } }],
  };

  const { loadExamSections } = await import('../../src/storage/examCatalog');
  const pending = loadExamSections(['s1']);
  await Promise.resolve();
  await Promise.resolve();

  // Passages and questions must start alongside exam_sections before exam_sections finishes.
  expect(mock.started).toEqual(['exam_sections', 'exam_passages', 'exam_questions']);

  mock.gates.exam_sections.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));

  // Papers and assets start together once paperIds arrive from exam_sections.
  expect(mock.started).toEqual(['exam_sections', 'exam_passages', 'exam_questions', 'exam_papers', 'exam_assets']);

  mock.gates.exam_papers.resolve();
  const result = await pending;
  expect(result.sections.map(s => s.id)).toEqual(['s1']);
  expect(result.passages.map(p => p.id)).toEqual(['pas1']);
  expect(result.questions.map(q => q.id)).toEqual(['q1']);
  expect(result.papers.map(p => p.id)).toEqual(['p1']);
  expect(result.assets.map(a => a.id)).toEqual(['a1']);
});
