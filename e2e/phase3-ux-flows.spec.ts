import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixture';

const USER_ID = '00000000-0000-4000-8000-000000000099';
const FIXED_NOW = '2026-11-17T10:00:00Z';
const TODAY_KEY = '2026-11-17';

const PROVENANCE = {
  sourceUrl: 'https://example.test/exam',
  sourceVersion: 'fixture',
  fetchedAt: '2026-11-17T00:00:00Z',
  contentHash: 'synthetic-exam',
  authorization: 'public fixture',
};

function createSilentWav(durationSeconds = 3, sampleRate = 44100): Buffer {
  const numSamples = durationSeconds * sampleRate;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

const SILENT_WAV = createSilentWav(10);

const EXAM_PAPER = {
  id: 'audit-paper',
  book: 21,
  test: 1,
  title: 'Cambridge IELTS 21 · Test 1',
  provenance: PROVENANCE,
};

const EXAM_SECTIONS = [
  {
    id: 'audit-reading-1',
    paperId: EXAM_PAPER.id,
    skill: 'reading',
    part: 1,
    title: 'Passage 1',
    questionTypes: ['gap'],
    questionCount: 1,
    status: 'ready',
    sentences: [],
    provenance: PROVENANCE,
  },
  {
    id: 'audit-reading-2',
    paperId: EXAM_PAPER.id,
    skill: 'reading',
    part: 2,
    title: 'Passage 2',
    questionTypes: ['gap'],
    questionCount: 1,
    status: 'ready',
    sentences: [],
    provenance: PROVENANCE,
  },
  {
    id: 'audit-reading-3',
    paperId: EXAM_PAPER.id,
    skill: 'reading',
    part: 3,
    title: 'Passage 3',
    questionTypes: ['gap'],
    questionCount: 1,
    status: 'ready',
    sentences: [],
    provenance: PROVENANCE,
  },
  {
    id: 'audit-listening-1',
    paperId: EXAM_PAPER.id,
    skill: 'listening',
    part: 1,
    title: 'Part 1',
    assetId: 'audit-audio-1',
    questionTypes: ['gap'],
    questionCount: 1,
    status: 'ready',
    sentences: [
      { id: 's1', text: 'The museum opens at nine.', start: 0, end: 1.5, alignment: 'source' },
      { id: 's2', text: 'Tickets are free for students.', start: 0.2, end: 0.6, alignment: 'source' },
    ],
    provenance: PROVENANCE,
  },
];

const EXAM_PASSAGES = [
  {
    id: 'audit-wetlands-1',
    sectionId: 'audit-reading-1',
    title: 'Restoring city wetlands',
    provenance: PROVENANCE,
    paragraphs: [
      { id: 'A', text: 'Restored wetlands can store floodwater in the hours after a storm and protect nearby houses.' },
    ],
  },
  {
    id: 'audit-wetlands-2',
    sectionId: 'audit-reading-2',
    title: 'Urban cooling corridors',
    provenance: PROVENANCE,
    paragraphs: [
      { id: 'A', text: 'Shaded green corridors lower summer street temperatures across dense neighbourhoods.' },
    ],
  },
  {
    id: 'audit-wetlands-3',
    sectionId: 'audit-reading-3',
    title: 'Coastal marsh recovery',
    provenance: PROVENANCE,
    paragraphs: [
      { id: 'A', text: 'Salt marshes absorb wave energy and reduce erosion along low-lying coastlines.' },
    ],
  },
];

const EXAM_QUESTIONS = [
  {
    id: 'audit-reading-q1',
    sectionId: 'audit-reading-1',
    paperId: EXAM_PAPER.id,
    number: 1,
    skill: 'reading',
    type: 'gap',
    prompt: 'Wetlands protect nearby _____.',
    answer: 'houses',
    maxWords: 1,
    provenance: PROVENANCE,
  },
  {
    id: 'audit-reading-q2',
    sectionId: 'audit-reading-2',
    paperId: EXAM_PAPER.id,
    number: 2,
    skill: 'reading',
    type: 'gap',
    prompt: 'Green corridors lower summer _____.',
    answer: 'temperatures',
    maxWords: 1,
    provenance: PROVENANCE,
  },
  {
    id: 'audit-reading-q3',
    sectionId: 'audit-reading-3',
    paperId: EXAM_PAPER.id,
    number: 3,
    skill: 'reading',
    type: 'gap',
    prompt: 'Salt marshes reduce coastal _____.',
    answer: 'erosion',
    maxWords: 1,
    provenance: PROVENANCE,
  },
  {
    id: 'audit-listening-q1',
    sectionId: 'audit-listening-1',
    paperId: EXAM_PAPER.id,
    number: 1,
    skill: 'listening',
    type: 'gap',
    prompt: 'The museum opens at _____.',
    answer: 'nine',
    maxWords: 1,
    provenance: PROVENANCE,
  },
];

const EXAM_ASSETS = [
  {
    id: 'audit-audio-1',
    paperId: EXAM_PAPER.id,
    sectionId: 'audit-listening-1',
    kind: 'audio',
    storagePath: 'audit/silent.wav',
    duration: 3,
    provenance: PROVENANCE,
  },
];

function createManyExamAttempts() {
  return Array.from({ length: 24 }, (_, idx) => {
    const n = idx + 1;
    const day = String(Math.max(1, 24 - idx)).padStart(2, '0');
    return {
      id: `audit-reading-attempt-${n}`,
      skill: 'reading',
      sourceId: 'audit-reading-1',
      sectionIds: ['audit-reading-1'],
      mode: 'practice',
      status: 'completed',
      score: idx % 2 === 0 ? 0 : 1,
      total: 1,
      responses: { 'audit-reading-q1': idx % 2 === 0 ? 'roads' : 'houses' },
      results: { 'audit-reading-q1': idx % 2 !== 0 },
      evidence: {},
      keywords: {},
      errorReasons: idx % 2 === 0 ? { 'audit-reading-q1': 'Missed detail' } : {},
      startedAt: `2026-10-${day}T10:00:00Z`,
      updatedAt: `2026-10-${day}T10:20:00Z`,
      completedAt: `2026-10-${day}T10:20:00Z`,
    };
  });
}

function createManyWritingSessions() {
  return Array.from({ length: 24 }, (_, idx) => {
    const n = idx + 1;
    const day = String(Math.max(1, 24 - idx)).padStart(2, '0');
    return {
      id: `sess-w-${n}`,
      skill: 'writing',
      type: '1',
      questionId: 'sample-t1-line-commute',
      name: n === 1 ? 'Average one-way commute time' : `Urban mobility study ${n}`,
      date: `2026-10-${day}T12:00:00Z`,
      essay: 'The line graph illustrates commute times across four cities.',
      words: 165,
      practiceMode: 'timed',
      assessmentId: `assess-w-${n}`,
    };
  });
}

function createManyWritingAssessments() {
  return Array.from({ length: 24 }, (_, idx) => {
    const n = idx + 1;
    const day = String(Math.max(1, 24 - idx)).padStart(2, '0');
    return {
      id: `assess-w-${n}`,
      sessionId: `sess-w-${n}`,
      skill: 'writing',
      task: 'Task 1',
      date: `2026-10-${day}T14:00:00Z`,
      overall: '6.5',
      scores: { TA: 6.5, CC: 6.5, LR: 6.5, GRA: 6.5 },
    };
  });
}

function createManyErrors() {
  return Array.from({ length: 24 }, (_, idx) => {
    const n = idx + 1;
    const day = String(Math.max(1, 24 - idx)).padStart(2, '0');
    return {
      id: `err-w-${n}`,
      code: 'LR-COLLOC',
      text: `makes traffic slow ${n} → slows down commuter traffic ${n}: natural collocation`,
      next: `slows down commuter traffic ${n}`,
      sourceSessionId: 'sess-w-1',
      date: `2026-10-${day}T14:00:00Z`,
      reviewCount: 0,
      resolved: false,
    };
  });
}

function createManyVocabSessions() {
  return Array.from({ length: 24 }, (_, idx) => {
    const n = idx + 1;
    const day = String(Math.max(1, 24 - idx)).padStart(2, '0');
    return {
      id: `vocab-sess-${n}`,
      mode: 'definition',
      submittedAt: `2026-10-${day}T15:00:00Z`,
      planId: n % 3 === 0 ? `plan-vocab-${n}` : null,
      sourceSnapshot: n % 3 === 0 ? { origin: 'manual' } : undefined,
      selection: { kind: 'review' },
      summary: { total: 4, correct: 3, incorrect: 1, pending: 0 },
      results: [],
    };
  });
}

const STORIES = [
  {
    id: 'story-library',
    title: 'Late evening library deadline',
    people: 'Classmate',
    place: 'Central university library',
    time: 'Last autumn',
    event: 'Helped me locate primary census tables before closing time.',
    feeling: 'Relieved',
    tags: ['study', 'help'],
    topicIds: ['sample-sp2-helpful-stranger'],
    createdAt: '2026-11-01T10:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
  },
  {
    id: 'story-museum',
    title: 'Weekend science exhibition',
    people: 'Younger cousin',
    place: 'City museum',
    time: 'Last summer',
    event: 'Explored interactive weather models and coastal exhibits together.',
    feeling: 'Curious',
    tags: ['museum', 'science'],
    topicIds: [],
    createdAt: '2026-11-02T10:00:00Z',
    updatedAt: '2026-11-08T10:00:00Z',
  },
];

const VOCABULARY_ENTRIES = [
  {
    id: 'vocab-mitigate',
    term: 'mitigate',
    category: 'word',
    meaning: 'make less severe, harmful, or painful',
    example: 'Restored wetlands help mitigate urban flood risk.',
    tags: ['environment'],
    senses: [
      {
        id: 'sense-mitigate-1',
        pos: 'verb',
        definition: 'make less severe, harmful, or painful',
        example: 'Restored wetlands help mitigate urban flood risk.',
        source: 'Personal note',
      },
    ],
    sources: [{ type: 'personal', id: 'manual', skill: 'writing' }],
    createdAt: '2026-11-10T10:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
  },
  {
    id: 'vocab-resilient',
    term: 'resilient',
    category: 'word',
    meaning: 'able to recover quickly from difficult conditions',
    example: 'Coastal communities became more resilient after restoring marshes.',
    tags: ['climate'],
    senses: [
      {
        id: 'sense-resilient-1',
        pos: 'adjective',
        definition: 'able to recover quickly from difficult conditions',
        example: 'Coastal communities became more resilient after restoring marshes.',
        source: 'Personal note',
      },
    ],
    sources: [{ type: 'personal', id: 'manual', skill: 'reading' }],
    createdAt: '2026-11-09T10:00:00Z',
    updatedAt: '2026-11-09T10:00:00Z',
  },
  {
    id: 'vocab-erosion',
    term: 'erosion',
    category: 'word',
    meaning: 'gradual wearing away of rock or soil by water or wind',
    example: 'Mangroves slow coastal erosion during storms.',
    tags: ['geography'],
    senses: [
      {
        id: 'sense-erosion-1',
        pos: 'noun',
        definition: 'gradual wearing away of rock or soil by water or wind',
        example: 'Mangroves slow coastal erosion during storms.',
        source: 'Personal note',
      },
    ],
    sources: [{ type: 'personal', id: 'manual', skill: 'listening' }],
    createdAt: '2026-11-08T10:00:00Z',
    updatedAt: '2026-11-08T10:00:00Z',
  },
  {
    id: 'vocab-obsolete',
    term: 'obsolete',
    category: 'word',
    meaning: 'no longer produced or used; out of date',
    example: 'Paper timetables became obsolete once live route apps launched.',
    tags: ['archived', 'technology'],
    senses: [
      {
        id: 'sense-obsolete-1',
        pos: 'adjective',
        definition: 'no longer produced or used; out of date',
        example: 'Paper timetables became obsolete once live route apps launched.',
        source: 'Personal note',
      },
    ],
    sources: [{ type: 'personal', id: 'manual', skill: 'writing' }],
    createdAt: '2026-11-07T10:00:00Z',
    updatedAt: '2026-11-07T10:00:00Z',
  },
];

const VOCABULARY_STATES = [
  {
    entryId: 'vocab-mitigate',
    senseId: 'sense-mitigate-1',
    cards: {
      definition: {
        due: '2026-11-16T10:00:00Z',
        stability: 2,
        difficulty: 5,
        elapsed_days: 1,
        scheduled_days: 1,
        reps: 2,
        lapses: 0,
        state: 2,
      },
    },
    wrong: { active: false, modes: {} },
    updatedAt: '2026-11-15T10:00:00Z',
  },
  {
    entryId: 'vocab-resilient',
    senseId: 'sense-resilient-1',
    cards: {
      definition: {
        due: '2026-11-25T10:00:00Z',
        stability: 12,
        difficulty: 4,
        elapsed_days: 5,
        scheduled_days: 10,
        reps: 4,
        lapses: 0,
        state: 2,
      },
    },
    wrong: {
      active: true,
      modes: { definition: { count: 1, lastMissedAt: '2026-11-15T10:00:00Z' } },
    },
    updatedAt: '2026-11-15T10:00:00Z',
  },
  {
    entryId: 'vocab-erosion',
    senseId: 'sense-erosion-1',
    cards: {
      dictation: {
        due: '2026-11-26T10:00:00Z',
        stability: 1,
        difficulty: 7,
        elapsed_days: 1,
        scheduled_days: 1,
        reps: 5,
        lapses: 5,
        state: 2,
      },
    },
    wrong: {
      active: true,
      modes: { dictation: { count: 5, lastMissedAt: '2026-11-16T10:00:00Z' } },
    },
    leech: {
      active: true,
      lapses: 5,
      updatedAt: '2026-11-16T10:00:00Z',
    },
    dimensions: {
      dictation: { successes: 0, failures: 5 },
    },
    updatedAt: '2026-11-16T10:00:00Z',
  },
];

const PLANS = [
  {
    id: 'plan-writing-progress',
    title: 'Writing Task 1 · Average one-way commute time',
    skill: 'writing',
    kind: '1',
    dateKey: TODAY_KEY,
    status: 'in_progress',
    origin: 'auto',
    estimatedMinutes: 20,
    startedAt: '2026-11-17T08:00:00Z',
    deskMode: 'timed',
    description: 'Write a concise overview of the main commute trends.',
    target: {
      type: 'question',
      skill: 'writing',
      questionId: 'sample-t1-line-commute',
      mode: 'timed',
    },
  },
  {
    id: 'plan-speaking-progress',
    title: 'Speaking Part 2 · A time a stranger helped you',
    skill: 'speaking',
    kind: '2',
    dateKey: TODAY_KEY,
    status: 'in_progress',
    origin: 'auto',
    estimatedMinutes: 15,
    startedAt: '2026-11-17T08:30:00Z',
    description: 'Record a full two-minute response.',
  },
  {
    id: 'plan-vocab-due',
    title: 'Vocabulary due review',
    skill: 'vocabulary',
    kind: 'vocabulary',
    dateKey: TODAY_KEY,
    status: 'pending',
    origin: 'manual',
    estimatedMinutes: 10,
    quantity: 5,
    target: {
      type: 'vocabulary',
      mode: 'due-review',
      assessmentMode: 'definition',
      reviewType: 'due',
      binding: 'dynamic',
      reviewFilter: {},
    },
  },
  {
    id: 'plan-waiting-1',
    title: 'Overdue reading passage',
    skill: 'reading',
    kind: 'reading',
    dateKey: '2026-11-14',
    status: 'pending',
    origin: 'manual',
    estimatedMinutes: 20,
  },
];

type Phase3RouteOptions = {
  pastExamDate?: boolean;
  seedLocalDraft?: boolean;
};

function projectRow(row: Record<string, unknown>, selectParam: string): Record<string, unknown> {
  const projected: Record<string, unknown> = { id: row.id };
  for (const part of selectParam.split(',')) {
    const trimmed = part.trim();
    const jsonbMatch = /^([a-zA-Z0-9_]+):payload->(>?[a-zA-Z0-9_]+(?:->?[a-zA-Z0-9_]+)*)$/.exec(trimmed);
    if (jsonbMatch) {
      const [, alias, pathSpec] = jsonbMatch;
      const segments = pathSpec.replace(/^>/, '').split(/->|>/);
      let current: unknown = row;
      for (const seg of segments) {
        if (current && typeof current === 'object') {
          current = (current as Record<string, unknown>)[seg];
        } else {
          current = null;
          break;
        }
      }
      projected[alias] = current ?? null;
    }
  }
  return projected;
}

async function installPhase3Routes(page: Page, options: Phase3RouteOptions = {}): Promise<{ waitForSettled: () => Promise<void> }> {
  let inFlight = 0;
  const profile: Record<string, unknown> = {
    id: USER_ID,
    settings: {
      activeSkill: 'writing',
      skillMix: 'mixed',
      dailyMinutes: 60,
      days: [1, 2, 3, 4, 5],
      skills: ['listening', 'reading', 'writing', 'speaking'],
      examDate: options.pastExamDate ? '2026-11-10' : '2026-12-20',
      targetBand: '7.5',
      studySetupCompletedAt: '2026-11-01T10:00:00Z',
    },
    active_plan_id: 'plan-writing-progress',
    reviewed_at: '2026-11-16T14:00:00Z',
  };

  const tables: Record<string, Record<string, unknown>[]> = {
    profiles: [profile],
    plans: structuredClone(PLANS),
    sessions: createManyWritingSessions(),
    assessments: createManyWritingAssessments(),
    errors: createManyErrors(),
    stories: structuredClone(STORIES),
    vocabulary: structuredClone(VOCABULARY_ENTRIES),
    vocabulary_states: structuredClone(VOCABULARY_STATES),
    vocabulary_evidence: [],
    vocabulary_reviews: [],
    vocabulary_activities: [],
    vocabulary_sessions: createManyVocabSessions(),
    vocabulary_import_batches: [],
    wordbook_progress: [],
    wordbook_enrollments: [{ id: 'ielts-vocabulary', bookId: 'ielts-vocabulary', enrolledAt: '2026-11-01T10:00:00Z' }],
    exam_papers: [EXAM_PAPER],
    exam_sections: EXAM_SECTIONS,
    exam_passages: EXAM_PASSAGES,
    exam_questions: EXAM_QUESTIONS,
    exam_attempts: createManyExamAttempts(),
    intensive_sessions: [
      {
        id: 'audit-intensive-1',
        sectionId: 'audit-listening-1',
        sentenceId: 's1',
        completedAt: '2026-11-15T10:00:00Z',
        nextReviewAt: '2026-11-16T10:00:00Z',
        dictationResult: 'wrong',
        errorReasons: ['Weak forms'],
      },
      {
        id: 'intensive:audit-listening-1:s2',
        sectionId: 'audit-listening-1',
        sentenceId: 's2',
        stage: 1,
        gist: '',
        transcriptInput: '',
        replayCount: 1,
        listened: true,
        revealed: false,
        dictationResult: 'pending',
        errorReasons: [],
        updatedAt: '2026-11-16T10:00:00Z',
        speed: 1,
        loop: false,
      },
    ],
    exam_assets: EXAM_ASSETS,
    exam_annotations: [],
    lexicon: [],
    drafts: [],
  };

  if (options.seedLocalDraft) {
    await page.addInitScript((uid) => {
      localStorage.setItem(
        `fieldbook-drafts-v1:${uid}`,
        JSON.stringify({
          savedAt: '2026-11-17T09:30:00Z',
          revision: 'rev-phase3-1',
          drafts: {
            'sample-t1-line-commute': {
              text: 'Synthetic local unsaved draft comparing city commute times.',
              sections: {},
            },
          },
        }),
      );
    }, USER_ID);
  }

  const corsHeaders = (reqHeaders: Record<string, string>) => ({
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': reqHeaders['access-control-request-headers'] || 'apikey, authorization, content-type, x-client-info, accept-profile, content-profile, prefer, range, x-supabase-api-version',
    'access-control-expose-headers': 'Content-Range',
  });

  await page.route('**/exam-assets/**', async (route) => {
    const req = route.request();
    const rangeHeader = req.headers().range;
    const total = SILENT_WAV.byteLength;
    if (rangeHeader) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
      const start = match ? Number(match[1]) : 0;
      const end = match && match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      const slice = SILENT_WAV.subarray(start, end + 1);
      await route.fulfill({
        status: 206,
        contentType: 'audio/wav',
        headers: {
          'access-control-allow-origin': '*',
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${total}`,
          'content-length': String(slice.byteLength),
        },
        body: slice,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'audio/wav',
      headers: {
        'access-control-allow-origin': '*',
        'accept-ranges': 'bytes',
        'content-length': String(total),
      },
      body: SILENT_WAV,
    });
  });

  await page.route('**/rest/v1/**', async (route) => {
    inFlight += 1;
    try {
      const req = route.request();
      const headers = corsHeaders(req.headers());
      if (req.method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers });
        return;
      }
      const url = new URL(req.url());
      const name = url.pathname.replace('/rest/v1/', '');

      if (name === 'rpc/account_deletion_status') return route.fallback();
      if (name === 'rpc/load_planning_workspace') {
        const planRows = (tables.plans || []).map((payload) => ({ id: String(payload.id), payload }));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers,
          body: JSON.stringify({
            profile,
            plans: planRows,
            planStamp: '0'.repeat(32),
            evidence: {},
            studyActivityDates: ['2026-11-15', '2026-11-16', TODAY_KEY],
          }),
        });
        return;
      }

      if (name === 'rpc/load_planning_history') {
        const planRows = (tables.plans || []).map((payload) => ({ id: String(payload.id), payload }));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers,
          body: JSON.stringify({
            plans: planRows,
            total: planRows.length,
            offset: 0,
            planStamp: '0'.repeat(32),
          }),
        });
        return;
      }

      if (name === 'rpc/commit_workspace_changes') {
        const body = (req.postDataJSON() || {}) as {
          batch?: {
            id?: string;
            lists?: Record<string, { upserts?: { id: string; payload: Record<string, unknown> }[]; deletes?: string[] }>;
            profile?: { settings?: Record<string, unknown>; activePlanId?: string | null; reviewedAt?: string | null };
          };
        };
        const batch = body.batch || {};
        if (batch.lists) {
          for (const [tableKey, diff] of Object.entries(batch.lists)) {
            const tableName = tableKey.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
            if (!(tableName in tables)) continue;
            const deleteIds = new Set(diff.deletes || []);
            let rows = tables[tableName].filter((row) => !deleteIds.has(String(row.id ?? `${row.entryId}-${row.senseId}`)));
            for (const upsert of diff.upserts || []) {
              const payload = { ...upsert.payload, id: upsert.id };
              const idx = rows.findIndex((row) => String(row.id ?? `${row.entryId}-${row.senseId}`) === upsert.id);
              if (idx >= 0) rows[idx] = payload;
              else rows = [...rows, payload];
            }
            tables[tableName] = rows;
          }
        }
        if (batch.profile) {
          profile.settings = batch.profile.settings ?? profile.settings;
          profile.active_plan_id = batch.profile.activePlanId ?? null;
          profile.reviewed_at = batch.profile.reviewedAt ?? null;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers,
          body: JSON.stringify({
            id: batch.id || 'batch-1',
            alreadyCommitted: false,
            planStamp: '0'.repeat(32),
          }),
        });
        return;
      }

      if (name.startsWith('rpc/')) {
        const body = (req.postDataJSON() || {}) as { batch?: { id?: string } };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers,
          body: JSON.stringify({
            id: body.batch?.id || 'batch-1',
            alreadyCommitted: false,
            planStamp: '0'.repeat(32),
          }),
        });
        return;
      }

      if (!(name in tables)) {
        await route.fallback();
        return;
      }

      let filtered = [...tables[name]];
      const idParam = url.searchParams.get('id');
      if (idParam) {
        if (idParam.startsWith('in.(')) {
          const ids = idParam.slice(4, -1).split(',');
          filtered = filtered.filter((row) => ids.includes(String(row.id)));
        } else if (idParam.startsWith('eq.')) {
          const targetId = idParam.slice(3);
          filtered = filtered.filter((row) => String(row.id) === targetId);
        }
      }

      const planIdParam = url.searchParams.get('payload->>planId');
      if (planIdParam === 'is.null') {
        filtered = filtered.filter((row) => !row.planId);
      } else if (planIdParam === 'not.is.null') {
        filtered = filtered.filter((row) => Boolean(row.planId));
      }
      const originParam = url.searchParams.get('payload->sourceSnapshot->>origin');
      if (originParam?.startsWith('eq.')) {
        const origin = originParam.slice(3);
        filtered = filtered.filter((row) => (row.sourceSnapshot as { origin?: string } | undefined)?.origin === origin);
      }

      if (name === 'profiles') {
        const single = req.headers().accept?.includes('application/vnd.pgrst.object+json');
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            ...headers,
            'content-range': filtered.length ? `0-${filtered.length - 1}/${filtered.length}` : '*/0',
          },
          body: JSON.stringify(single ? filtered[0] ?? null : filtered),
        });
        return;
      }

      const total = filtered.length;
      const rangeHeader = req.headers().range || '';
      const offsetParam = url.searchParams.get('offset');
      const limitParam = url.searchParams.get('limit');
      let start = 0;
      let end = Math.max(0, total - 1);
      const rangeMatch = /^(\d+)-(\d+)$/.exec(rangeHeader);
      if (rangeMatch) {
        start = Number(rangeMatch[1]);
        end = Math.min(total - 1, Number(rangeMatch[2]));
      } else if (offsetParam !== null || limitParam !== null) {
        start = Number(offsetParam || 0);
        const limit = Number(limitParam || total);
        end = Math.min(total - 1, start + limit - 1);
      }
      const paged = total > 0 && start <= end ? filtered.slice(start, end + 1) : [];

      const selectParam = url.searchParams.get('select') || '';
      const wantsPayload = !selectParam || selectParam.split(',').some((part) => part.trim() === 'payload');
      const formatted = wantsPayload
        ? paged.map((payload) => ({
            id: String(payload.id ?? `${payload.entryId}-${payload.senseId}`),
            payload,
            updated_at: FIXED_NOW,
          }))
        : paged.map((row) => projectRow(row, selectParam));

      const single = req.headers().accept?.includes('application/vnd.pgrst.object+json');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          ...headers,
          'content-range': paged.length ? `${start}-${start + paged.length - 1}/${total}` : `*/${total}`,
        },
        body: JSON.stringify(single ? formatted[0] ?? null : formatted),
      });
    } finally {
      inFlight = Math.max(0, inFlight - 1);
    }
  });

  return {
    waitForSettled: async () => {
      await page.waitForTimeout(150);
      await expect.poll(() => inFlight, { timeout: 10_000 }).toBe(0);
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
    },
  };
}

function attachErrorGuards(page: Page): () => void {
  const consoleErrors: string[] = [];
  const nativeDialogs: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (/\[vite\] failed to connect to websocket|WebSocket connection to 'ws:\/\/127\.0\.0\.1:5191\//.test(text)) return;
    const argDetails = msg.args().map((arg) => arg.toString()).join(' | ');
    consoleErrors.push(`${text}${argDetails ? ` [args: ${argDetails}]` : ''} [url: ${page.url()}]`);
  });
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'beforeunload') {
      void dialog.accept();
      return;
    }
    nativeDialogs.push(`${dialog.type()}: ${dialog.message()}`);
    void dialog.dismiss();
  });
  return () => {
    expect(nativeDialogs, 'Zero native browser alert/confirm/prompt dialogs allowed').toEqual([]);
    expect(consoleErrors, 'Unexpected browser console.error messages').toEqual([]);
  };
}

async function waitForPageReady(page: Page, routeLabel: string) {
  await expect(page.locator('.view.active, .intensive-workbench').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await expect
    .poll(() => page.evaluate(() => document.fonts.status), { timeout: 10_000, message: `${routeLabel} fonts` })
    .toBe('loaded');
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
}

async function assertZeroHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel} horizontal overflow: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

async function assertNoSeriousAxeViolations(page: Page, contextLabel: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const severe = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    severe,
    `${contextLabel}: ${JSON.stringify(severe.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target) })))}`,
  ).toEqual([]);
}

test('R3 Search & Archive: CommandSearch tokenized/chapter/story navigation, My words filters, clickable stats, Leech tooltip & Restore', async ({ page }) => {
  test.setTimeout(180_000);
  const assertClean = attachErrorGuards(page);
  await installPhase3Routes(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto('/stories');
  await waitForPageReady(page, '/stories');
  await page.getByLabel('Search stories').fill('museum');
  await expect(page.locator('#story-story-library')).toHaveCount(0);

  // 1. CommandSearch tokenized multi-word search & Speaking Story navigation
  await page.keyboard.press('Control+k');
  const searchDialog = page.getByRole('dialog', { name: 'Search Fieldbook' });
  await expect(searchDialog).toBeVisible();
  const combobox = page.getByRole('combobox', { name: 'Search Fieldbook' });
  await combobox.fill('deadline library');
  const storyOption = searchDialog.getByRole('option', { name: /Late evening library deadline/i });
  await expect(storyOption).toBeVisible();
  await storyOption.click();

  await expect(page).toHaveURL(/\/stories\?story=story-library/);
  const highlightedCard = page.locator('#story-story-library');
  await expect(highlightedCard).toBeVisible();
  await expect(highlightedCard).toHaveClass(/is-highlighted/);
  await expect(highlightedCard).toBeFocused();

  // 2. CommandSearch chapter link routes to #chapter-...
  await page.keyboard.press('Control+k');
  await expect(searchDialog).toBeVisible();
  await combobox.fill('Natural geography');
  const chapterOption = searchDialog.getByRole('option', { name: /Natural geography.*Wordbook chapter/i });
  await expect(chapterOption).toBeVisible();
  await chapterOption.click();
  await expect(page).toHaveURL(/\/vocabulary\/wordbooks\/ielts-vocabulary#chapter-ielts-vocabulary-chapter-01/);
  await expect(page.locator('#chapter-ielts-vocabulary-chapter-01')).toBeVisible();

  // 3. VocabularyPages My words: clickable stats, Scope filters, Leech tooltip & Restore to My words
  await page.goto('/vocabulary/words');
  await waitForPageReady(page, '/vocabulary/words');

  const entriesStat = page.getByRole('button', { name: /^Entries:/ });
  const dueStat = page.getByRole('button', { name: /^Due cards:/ });
  const retryStat = page.getByRole('button', { name: /^Words to retry:/ });
  await expect(entriesStat).toHaveAttribute('aria-pressed', 'true');
  await dueStat.click();
  await expect(page).toHaveURL(/scope=due/);
  await expect(page.locator('.vocabulary-word-row')).toHaveCount(1);
  await expect(page.locator('.vocabulary-word-row')).toContainText('mitigate');

  await retryStat.click();
  await expect(page).toHaveURL(/scope=wrong/);
  await expect(page.locator('.vocabulary-word-row')).toHaveCount(2);
  await expect(page.locator('.vocabulary-word-list')).toContainText('resilient');
  await expect(page.locator('.vocabulary-word-list')).toContainText('erosion');

  // Scope: Leech + Leech tooltip
  await page.getByRole('combobox', { name: 'Scope' }).click();
  await page.getByRole('option', { name: 'Leech', exact: true }).click();
  await expect(page).toHaveURL(/scope=leech/);
  await expect(page.locator('.vocabulary-word-row')).toHaveCount(1);
  const leechBtn = page.getByRole('button', { name: /Leech: repeatedly missed word/i });
  await leechBtn.click();
  await expect(page.getByRole('tooltip')).toContainText('Repeatedly missed word — practise Distinction or Cloze to clear.');

  // Scope: Archived -> open entry -> Restore to My words
  await page.getByRole('combobox', { name: 'Scope' }).click();
  await page.getByRole('option', { name: 'Archived', exact: true }).click();
  await expect(page).toHaveURL(/scope=archived/);
  await expect(page.locator('.vocabulary-word-row')).toContainText('obsolete');
  await page.getByRole('link', { name: 'obsolete' }).click();
  await waitForPageReady(page, '/vocabulary/entry/vocab-obsolete');

  await expect(page.getByText('Archived · Excluded from practice')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Archive vocabulary' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Restore to My words' }).click();
  await expect(page.getByRole('button', { name: 'Restore to My words' })).toHaveCount(0);

  await page.goto('/vocabulary/words');
  await waitForPageReady(page, '/vocabulary/words after restore');
  await expect(page.locator('.vocabulary-word-list')).toContainText('obsolete');

  assertClean();
});

test('R3 Safety & Leave Guards: second-0 mock exam, Writing checklist/timer/leave, AccountMenu Sign out, Shell drafts, Planning skip+Undo, Settings dirty/error tabs & deferred theme', async ({ page }) => {
  test.setTimeout(180_000);
  const assertClean = attachErrorGuards(page);
  const { waitForSettled } = await installPhase3Routes(page, { seedLocalDraft: true });
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Second-0 mock exam styled leave confirmation (zero window.confirm)
  await page.goto('/reading/mock/audit-paper');
  await waitForPageReady(page, '/reading/mock/audit-paper');
  await page.getByRole('button', { name: 'Start mock' }).click();
  await expect(page.locator('.exam-practice-toolbar')).toBeVisible();
  await page.getByRole('link', { name: 'Today' }).click();
  const mockLeaveDialog = page.getByRole('dialog', { name: 'Leave this mock exam?' });
  await expect(mockLeaveDialog).toBeVisible();
  await mockLeaveDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/reading\/mock\/audit-paper/);

  await page.getByRole('link', { name: 'Today' }).click();
  await expect(mockLeaveDialog).toBeVisible();
  await mockLeaveDialog.getByRole('button', { name: 'Leave practice' }).click();
  await expect(page).toHaveURL(/\/(?:today)?$/);
  await waitForPageReady(page, '/today after mock leave');
  await waitForSettled();

  // 2. WritingDeskPage + Shell Keep cloud drafts confirmation: Reset timer confirmation, checklist highlight/focus, AccountMenu Sign out guard
  await page.goto('/write');
  await waitForPageReady(page, '/write');
  await page.getByRole('button', { name: 'Keep cloud drafts' }).click();
  const keepCloudDialog = page.getByRole('dialog', { name: 'Keep cloud drafts?' });
  await expect(keepCloudDialog).toBeVisible();
  await keepCloudDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(keepCloudDialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Keep cloud drafts' })).toBeVisible();
  const essayInput = page.getByTestId('essay-input');
  await essayInput.fill('Commute times in four cities rose steadily between 2000 and 2020.');

  // Start timer and confirm reset
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.locator('.timer.is-live')).toBeVisible();
  await page.getByRole('button', { name: 'Reset timer' }).click();
  const resetTimerDialog = page.getByRole('dialog', { name: 'Reset writing timer?' });
  await expect(resetTimerDialog).toBeVisible();
  await resetTimerDialog.getByRole('button', { name: 'Reset timer' }).click();
  await expect(resetTimerDialog).toHaveCount(0);

  // Clicking Finish practice with unchecked required checklist highlights missing checks & focuses first unchecked
  await page.getByTestId('writing-finished').click();
  await expect(page.locator('.desk-check.has-missing')).toBeVisible();
  const firstChecklistCheckbox = page.locator('.desk-check input[type="checkbox"]').first();
  await expect(firstChecklistCheckbox).toBeFocused();

  // AccountMenu Sign out triggers styled departure guard when writing timer is running
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.locator('.timer.is-live')).toBeVisible();
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  const writingLeaveDialog = page.getByRole('dialog', { name: 'Leave writing practice?' });
  await expect(writingLeaveDialog).toBeVisible();
  await writingLeaveDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/write/);

  // 4. WritingDeskPage SPA leave guard -> confirm leave -> PlanningPage in_progress skip confirmation + Undo toast
  await page.getByRole('link', { name: 'Planning' }).click();
  await expect(writingLeaveDialog).toBeVisible();
  await writingLeaveDialog.getByRole('button', { name: 'Leave practice' }).click();
  await expect(page).toHaveURL(/\/planning/);
  await waitForPageReady(page, '/planning after leave');

  const taskActionsBtn = page.getByRole('button', { name: /Task actions: Speaking Part 2/i });
  await taskActionsBtn.click();
  await page.getByRole('menuitem', { name: 'Skip task' }).click();
  const skipDialog = page.getByRole('dialog', { name: 'Skip this in-progress task?' });
  await expect(skipDialog).toBeVisible();
  await skipDialog.getByRole('button', { name: 'Skip task' }).click();
  const undoBtn = page.locator('.toast').getByRole('button', { name: 'Undo' });
  await expect(undoBtn).toBeVisible();
  await undoBtn.click();
  await expect(page.locator('#task-plan-speaking-progress')).toContainText('In progress');
  await waitForSettled();

  // 5. SettingsPage dirty/error tab indicators & deferred theme reset
  await page.goto('/settings/workspace');
  await waitForPageReady(page, '/settings/workspace');
  await page.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.locator('.settings-categories a', { hasText: 'Learning goals' }).click();
  await page.getByRole('button', { name: 'Reset defaults' }).click();
  const resetSettingsDialog = page.getByRole('dialog', { name: 'Reset learning settings?' });
  await expect(resetSettingsDialog).toBeVisible();
  await resetSettingsDialog.getByRole('button', { name: 'Load defaults' }).click();
  // Theme reset is deferred until Save settings
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const workspaceTab = page.locator('.settings-categories a', { hasText: 'Appearance and account' });
  await expect(workspaceTab.locator('.settings-tab-dot.is-dirty')).toBeVisible();

  // Trigger a validation error on Target band to verify .is-error tab indicator
  await page.getByRole('spinbutton', { name: 'Target band' }).fill('12');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  const goalTab = page.locator('.settings-categories a', { hasText: 'Learning goals' });
  await expect(goalTab.locator('.settings-tab-dot.is-error')).toBeVisible();

  // Fix validation error and save -> deferred theme reset applies
  await page.getByRole('spinbutton', { name: 'Target band' }).fill('7.5');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await waitForSettled();

  assertClean();
});

test('R3 Continuity & URL Filters: Today links, Writing planned task completion banner, SpeakingBank->Topic, ExamReviewQueue, VocabularyHistory & ReviewPage persistence', async ({ page }) => {
  test.setTimeout(180_000);
  const assertClean = attachErrorGuards(page);
  const { waitForSettled } = await installPhase3Routes(page, { pastExamDate: true });
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. TodayPage: past exam date banner & due vocabulary pill
  await page.goto('/today');
  await waitForPageReady(page, '/today');
  const pastExamLink = page.getByRole('link', { name: /Exam date passed · Update in Settings/i });
  await expect(pastExamLink).toBeVisible();
  await expect(pastExamLink).toHaveAttribute('href', '/settings/target');

  const dueVocabLink = page.getByRole('link', { name: /\d+ due vocabulary/i });
  await expect(dueVocabLink).toBeVisible();
  await dueVocabLink.click();
  await expect(page).toHaveURL(/\/vocabulary\/review/);
  await expect(page.getByRole('heading', { name: 'Vocabulary review' })).toBeVisible({ timeout: 30_000 });
  await waitForPageReady(page, '/vocabulary/review');

  // 2. WritingDeskPage planned task save -> /review?skill=writing&completedPlan=... + Back to Today
  await page.goto('/today');
  await waitForPageReady(page, '/today before writing');
  await page.locator('#task-plan-writing-progress').getByRole('button', { name: /Continue|Start|Resume/i }).click();
  await waitForPageReady(page, '/write planned');

  await page.getByTestId('essay-input').fill(
    Array.from({ length: 160 }, (_, idx) => `word${idx}`).join(' '),
  );
  for (const checkbox of await page.locator('.desk-check input[type="checkbox"]').all()) {
    await checkbox.check();
  }
  await page.getByTestId('writing-finished').click();
  const saveModal = page.getByRole('dialog', { name: 'Save practice' });
  await expect(saveModal).toBeVisible();
  await saveModal.getByRole('button', { name: 'Save only' }).click();

  await expect(page).toHaveURL(/\/review\?skill=writing&completedPlan=plan-writing-progress/);
  const completionBanner = page.locator('.review-completion-banner');
  await expect(completionBanner).toBeVisible();
  await completionBanner.getByRole('link', { name: 'Back to Today' }).click();
  await expect(page).toHaveURL(/\/today/);
  await waitForPageReady(page, '/today after writing');
  await waitForSettled();

  // 3. SpeakingBankPage -> SpeakingTopicPage returnTo persistence
  await page.goto('/speak/questions');
  await waitForPageReady(page, '/speak/questions');
  await page.getByRole('combobox', { name: 'Part' }).click();
  await page.getByRole('option', { name: 'Part 2', exact: true }).click();
  await expect(page).toHaveURL(/part=2/);
  await page.locator('.q-card.speak').first().getByRole('button', { name: /Open/i }).click();
  await expect(page).toHaveURL(/\/speak\/topics\/.*\?returnTo=/);
  await page.getByRole('link', { name: 'Back to questions' }).first().click();
  await expect(page).toHaveURL(/\/speak\/questions\?part=2/);

  // 4. ExamReviewQueuePage URL filter & page=2 persistence
  await page.goto('/reading/review');
  await waitForPageReady(page, '/reading/review');
  await page.getByRole('button', { name: /All attempts/i }).click();
  await expect(page).toHaveURL(/filter=all/);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/filter=all.*page=2|page=2.*filter=all/);
  await page.reload();
  await waitForPageReady(page, '/reading/review reloaded');
  await expect(page).toHaveURL(/filter=all/);
  await expect(page).toHaveURL(/page=2/);

  // 5. VocabularyHistoryPage URL source & page persistence
  await page.goto('/vocabulary/history');
  await waitForPageReady(page, '/vocabulary/history');
  await expect(page.locator('.vocabulary-history-row').first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/page=1/);
  await expect(page.locator('.vocabulary-history-row').first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('combobox', { name: 'Session source' }).click();
  await page.getByRole('option', { name: 'Self-directed' }).click();
  await expect(page).toHaveURL(/source=self-directed/);
  await expect(page.locator('.vocabulary-history-row').first()).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  await page.reload();
  await waitForPageReady(page, '/vocabulary/history reloaded');
  await expect(page.locator('.vocabulary-history-row').first()).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/source=self-directed/);
  await waitForSettled();

  // 6. ReviewPage URL status, q, attemptsPage, errorsPage persistence
  await page.goto('/review?skill=writing&attemptsPage=2&errorsPage=2');
  await waitForPageReady(page, '/review page=2');
  await expect(page).toHaveURL(/attemptsPage=2/);
  await expect(page).toHaveURL(/errorsPage=2/);
  await page.getByLabel('Search attempts').fill('commute');
  await expect(page).toHaveURL(/q=commute/);
  await waitForSettled();

  assertClean();
});

test('R3 Ergonomics: Learn shortcuts, Listening speed & ±5s, Intensive reset timing & Re-compare, AssessmentImportModal, StoryModal, TaskCollection & VocabularyReviewPlanning', async ({ page }) => {
  test.setTimeout(180_000);
  const assertClean = attachErrorGuards(page);
  const { waitForSettled } = await installPhase3Routes(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Listening practice speed (0.75×–2×) & ±5s skip controls
  await page.goto('/listening/audit-listening-1');
  await waitForPageReady(page, '/listening/audit-listening-1');
  const skipBackBtn = page.getByRole('button', { name: 'Skip back 5 seconds' });
  const skipFwdBtn = page.getByRole('button', { name: 'Skip forward 5 seconds' });
  const speedSelect = page.getByRole('combobox', { name: 'Playback speed' });
  // Playwright's Windows WebKit build lacks audio media codecs (MEDIA_ERR_SRC_NOT_SUPPORTED).
  const audioSupported = test.info().project.name !== 'webkit';
  if (audioSupported) {
    await expect(skipBackBtn).toBeEnabled({ timeout: 20_000 });
    await expect(skipFwdBtn).toBeEnabled();
    await speedSelect.click();
    await page.getByRole('option', { name: '1.5×' }).click();
    await expect.poll(() => page.locator('audio').evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
    await skipFwdBtn.click();
    await skipBackBtn.click();
  }

  // 3. IntensiveWorkbenchPage: Reset timing & stale comparison Re-compare
  await page.goto('/listening/intensive/audit-listening-1');
  await waitForPageReady(page, '/listening/intensive/audit-listening-1');
  // Switch to sentence 2 (uncompleted, stage 1)
  await page.locator('.intensive-sentences button', { hasText: 'Sentence 2' }).click();
  await expect(page.getByRole('heading', { name: 'Sentence 2 / 2' })).toBeVisible();
  // A late media error inserts a retry panel above the timing disclosure.
  // Wait for either outcome before clicking so the summary cannot shift mid-click.
  await expect.poll(async () =>
    await page.getByRole('alert').filter({ hasText: 'Audio could not load' }).isVisible()
    || await page.getByRole('button', { name: 'Replay sentence' }).isEnabled(),
  ).toBe(true);
  await page.locator('.intensive-timing > summary').click();
  const resetTimingBtn = page.getByRole('button', { name: 'Reset timing' });
  await expect(resetTimingBtn).toBeDisabled();
  await page.getByLabel('Sentence start seconds').fill('1.2');
  await expect(resetTimingBtn).toBeEnabled();
  await resetTimingBtn.click();
  await expect(resetTimingBtn).toBeDisabled();

  // Sentence 2 is already in stage 1 (listened: true) so #sentence-dictation is unlocked and open
  const dictationInput = page.getByLabel('Sentence dictation');
  await expect(dictationInput).toBeVisible({ timeout: 15_000 });
  await dictationInput.fill('Tickets are free for');
  const compareBtn = page.getByRole('button', { name: 'Compare with transcript' });
  await expect(compareBtn).toBeEnabled();
  await compareBtn.click();
  await expect(page.locator('.dictation-comparison')).toBeVisible();
  await dictationInput.fill('Tickets are free for students');
  await expect(page.locator('.dictation-comparison.is-stale')).toBeVisible();
  await expect(page.locator('.dictation-stale-banner')).toContainText('Edited since last comparison');
  const recompareBtn = page.getByRole('button', { name: 'Re-compare with transcript' });
  await expect(recompareBtn).toBeVisible();
  await recompareBtn.click();
  await expect(page.locator('.dictation-comparison.is-stale')).toHaveCount(0);
  await waitForSettled();

  // 4. StoryModal: Part 2 search filter & dirty close guard
  await page.goto('/stories');
  await waitForPageReady(page, '/stories for StoryModal');
  await page.getByRole('button', { name: 'Write a story' }).click();
  const storyDialog = page.getByRole('dialog', { name: 'Write a story' });
  await expect(storyDialog).toBeVisible();
  await storyDialog.getByRole('searchbox', { name: 'Search Part 2 topics' }).fill('stranger');
  await expect(storyDialog.locator('.story-topics label')).toContainText(/stranger/i);
  await storyDialog.getByLabel('Title').fill('Unsaved draft story');
  await storyDialog.getByRole('button', { name: 'Cancel' }).click();
  const discardStoryDialog = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
  await expect(discardStoryDialog).toBeVisible();
  await discardStoryDialog.getByRole('button', { name: 'Discard changes' }).click();
  await expect(storyDialog).toHaveCount(0);

  // 5. AssessmentImportModal: file upload shows live preview without auto-submitting & ModalFrame footer
  await page.goto('/review?skill=writing');
  await waitForPageReady(page, '/review for AssessmentImportModal');
  await page.getByRole('button', { name: 'Import feedback' }).click();
  const importDialog = page.getByRole('dialog', { name: 'Import feedback' });
  await expect(importDialog).toBeVisible();
  await importDialog.locator('input[type="file"]').setInputFiles({
    name: 'marked-essay.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('skill: writing\noverall: 7.0\n## Summary\nClear overview and comparisons.\n', 'utf8'),
  });
  await expect(importDialog.getByRole('region', { name: 'Feedback preview' })).toContainText('Overall band: 7.0');
  await expect(importDialog.locator('.modal-workbench-footer').getByRole('button', { name: 'Choose file' })).toBeVisible();
  await expect(importDialog.locator('.modal-workbench-footer').getByRole('button', { name: 'Import feedback' })).toBeVisible();
  await page.keyboard.press('Escape');

  // 6. TaskCollection ModalFrame (waiting tasks) & VocabularyReviewPlanning ModalFrame
  await page.goto('/planning?view=waiting');
  await waitForPageReady(page, '/planning?view=waiting');
  await page.getByRole('checkbox', { name: 'Select Overdue reading passage' }).check();
  await page.getByRole('button', { name: 'Preview hold' }).click();
  const taskCollectionDialog = page.getByRole('dialog', { name: 'Review task changes' });
  await expect(taskCollectionDialog).toBeVisible();
  await taskCollectionDialog.getByRole('button', { name: 'Back to selection' }).click();

  await page.goto('/vocabulary/review?mode=definition');
  await waitForPageReady(page, '/vocabulary/review');
  const startSessionBtn = page.getByRole('button', { name: 'Start session' });
  await expect(startSessionBtn).toBeEnabled({ timeout: 20_000 });
  await startSessionBtn.click();
  const linkPlanDialog = page.getByRole('dialog', { name: 'Link to a planned review?' });
  await expect(linkPlanDialog).toBeVisible();
  await expect(linkPlanDialog).toContainText('10 min');
  await page.keyboard.press('Escape');
  await waitForSettled();

  // 7. VocabularyGroupLearnPage keyboard shortcuts (Space, Enter, ArrowRight, ArrowLeft, R)
  const learnVocabDone = page.waitForResponse(
    (res) => res.url().includes('/rest/v1/lexicon'),
    { timeout: 10_000 },
  ).catch(() => null);
  await page.goto('/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn');
  await waitForPageReady(page, 'learn page');
  await page.getByRole('button', { name: 'Recall first' }).click();
  await expect(page.locator('.vocabulary-learning-shortcuts')).toBeVisible();
  await expect(page.locator('#learning-meaning')).toHaveCount(0);
  await page.locator('#learning-word').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#learning-meaning')).toBeVisible();
  await page.keyboard.press('r');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.vocabulary-learning-card')).toContainText('Word 2 of');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.vocabulary-learning-card')).toContainText('Word 1 of');
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await expect(page.locator('.vocabulary-learning-card')).toContainText('Word 2 of');
  await expect(page.locator('.vocabulary-learning-save-status')).toHaveText('Progress saved', { timeout: 10_000 });
  await learnVocabDone;
  await waitForSettled();

  // 8. SpeakingDeskPage: Part 1 prompt status dot, no speaking-3 jargon, and Part 2 Use story notes append guard
  await page.goto('/speak');
  await waitForPageReady(page, '/speak');
  await page.getByRole('tab', { name: 'Part 1' }).click();
  await page.getByLabel('Speaking transcript').fill('My neighbourhood has tree-lined streets and small cafes.');
  await expect(page.locator('.speak-q.current .speak-q-dot.is-draft')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('speaking-3');

  await page.getByRole('tab', { name: 'Part 2' }).click();
  const prepNotes = page.getByLabel('Preparation notes');
  await prepNotes.fill('My initial outline');
  await page.getByRole('button', { name: 'Use story notes' }).click();
  const appendStoryDialog = page.getByRole('dialog', { name: 'Append story notes?' });
  await expect(appendStoryDialog).toBeVisible();
  await appendStoryDialog.getByRole('button', { name: 'Append story notes' }).click();
  await expect(prepNotes).toHaveValue(/My initial outline[\s\S]*Late evening library deadline/);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await waitForSettled();

  assertClean();
});

const PHASE3_A11Y_ROUTES = [
  '/stories?story=story-library',
  '/vocabulary/words?scope=leech',
  '/review?skill=writing',
  '/listening/audit-listening-1',
  '/listening/intensive/audit-listening-1',
  '/planning?view=waiting',
  '/settings/target',
] as const;

for (const theme of ['light', 'dark'] as const) {
  for (const width of [320, 375, 768, 1440] as const) {
    test(`R3 ${theme} ${width}px: Phase 3 routes pass Axe WCAG 2.1 AA, zero horizontal overflow, reduced motion & zero console errors`, async ({ page }) => {
      test.setTimeout(240_000);
      const assertClean = attachErrorGuards(page);
      await installPhase3Routes(page, { pastExamDate: true });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript((value) => localStorage.setItem('fieldbook-theme-v1', value), theme);
      await page.setViewportSize({ width, height: 900 });

      for (const route of PHASE3_A11Y_ROUTES) {
        await page.goto(route);
        await waitForPageReady(page, `${theme} ${width}px ${route}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await assertZeroHorizontalOverflow(page, `${theme} ${width}px ${route}`);
        await assertNoSeriousAxeViolations(page, `${theme} ${width}px ${route}`);
      }

      assertClean();
    });
  }
}
