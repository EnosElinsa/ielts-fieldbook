import { describe, expect, test } from 'vitest';
import * as vocabulary from '../../src/domain/vocabulary';
import { getVocabularyNextPractice, getVocabularyNextPracticeFromCards } from '../../src/domain/vocabulary/nextPractice';
import { recommendedTargetRetention } from '../../src/domain/vocabulary/preferences';
import { deriveAutomaticStatusFromState } from '../../src/domain/vocabulary/mastery';
import type { VocabularyEntry, VocabularyEvidence, VocabularyMode, VocabularyResult, VocabularyState, VocabularyStore } from '../../src/domain/vocabulary/types';

function fresh(): VocabularyStore {
  return { vocabulary: [], vocabularyStates: [], vocabularyEvidence: [], vocabularyReviews: [], vocabularyActivities: [], wordbookProgress: [], wordbookEnrollments: [], vocabularyImportBatches: [] };
}
function add(state: VocabularyStore, definition = 'Large enough to matter.') {
  return vocabulary.addVocabularyItem(state, { term: 'significant', meaning: definition, example: 'There was a significant increase.', skill: 'writing', source: 'essay-1' }).item!;
}

describe('unified vocabulary', () => {
  test('merges a term across skills while retaining independent senses and sources', () => {
    const state = fresh();
    const item = add(state);
    const second = vocabulary.addVocabularyItem(state, { term: ' Significant ', meaning: item.meaning, skill: 'speaking', source: 'speech-1' });
    expect(second.item!.id).toBe(item.id);
    expect(state.vocabulary).toHaveLength(1);
    expect(item.sources.map((s) => s.skill)).toEqual(['writing', 'speaking']);
    add(state, 'Unlikely to be due to chance in a statistical test.');
    expect(item.senses).toHaveLength(2);
    expect(state.vocabularyStates).toHaveLength(2);
  });

  test('dictation updates listening and spelling without changing meaning or manual status', () => {
    const state = fresh(); const item = add(state);
    vocabulary.setVocabularyManualStatus(state, item.id, 'familiar');
    vocabulary.recordVocabularyReview(state, { entryId: item.id, mode: 'dictation', result: 'success', occurredAt: '2026-10-10T00:00:00Z' });
    const learning = state.vocabularyStates[0];
    expect(learning.manualStatus).toBe('familiar');
    expect(learning.dimensions.spelling.successes).toBe(1);
    expect(learning.dimensions.listening.successes).toBe(1);
    expect(learning.dimensions.meaning.successes).toBe(0);
    expect(learning.cards.dictation!.reps).toBe(1);
    expect(state.vocabularyReviews).toHaveLength(1);
  });

  test('wrong words recover only after three spaced successes >= 24h apart in the failed mode', () => {
    const state = fresh(); const item = add(state);
    const review = (result: VocabularyResult, date: string, mode: VocabularyMode = 'dictation') => vocabulary.recordVocabularyReview(state, { entryId: item.id, mode, result, occurredAt: date });
    review('failure', '2026-10-10T00:00:00Z');
    review('success', '2026-10-10T00:10:00Z'); // recovery day 1
    review('success', '2026-10-10T00:20:00Z'); // same day (< 24h) - must NOT count
    review('success', '2026-10-10T00:30:00Z', 'definition'); // wrong mode - must NOT count
    expect(vocabulary.getActiveWrongWords(state)).toHaveLength(1);
    expect(state.vocabularyStates[0].wrong.modes.dictation!.successesSinceFailure).toBe(1);

    review('success', '2026-10-11T01:00:00Z'); // recovery day 2 (>= 24h)
    expect(vocabulary.getActiveWrongWords(state)).toHaveLength(1);
    expect(state.vocabularyStates[0].wrong.modes.dictation!.successesSinceFailure).toBe(2);

    review('success', '2026-10-11T12:00:00Z'); // < 24h from day 2 - must NOT resolve
    expect(vocabulary.getActiveWrongWords(state)).toHaveLength(1);
    expect(state.vocabularyStates[0].wrong.modes.dictation!.successesSinceFailure).toBe(2);

    review('success', '2026-10-12T02:00:00Z'); // recovery day 3 (>= 24h) -> resolves
    expect(vocabulary.getActiveWrongWords(state)).toHaveLength(0);
    expect(state.vocabularyStates[0].wrong.modes.dictation!.resolvedAt).toBe('2026-10-12T02:00:00.000Z');

    review('failure', '2026-10-13T00:00:00Z');
    expect(vocabulary.getActiveWrongWords(state)).toHaveLength(1);
    expect(state.vocabularyEvidence.filter((e) => e.result === 'failure')).toHaveLength(4);
  });

  test('audio activity and pending production do not claim mastery or schedule a review', () => {
    const state = fresh(); const item = add(state);
    vocabulary.recordAudioActivity(state, item.id, '2026-10-10T00:00:00Z');
    vocabulary.recordVocabularyReview(state, { entryId: item.id, mode: 'production', result: 'pending', response: 'A significant effect.', occurredAt: '2026-10-10T00:01:00Z' });
    expect(state.vocabularyActivities).toHaveLength(1);
    expect(state.vocabularyStates[0].dimensions.usage.successes).toBe(0);
    expect(state.vocabularyStates[0].cards.production).toBeUndefined();
    expect(deriveAutomaticStatusFromState(state.vocabularyStates[0])).toBe('new');
  });

  test('cross-source queue deduplicates cards and respects source filters', () => {
    const state = fresh(); const item = add(state);
    vocabulary.addVocabularyItem(state, { term: item.term, meaning: item.meaning, sources: [{ type: 'wordbook', id: 'b1:u1', bookId: 'b1', unitId: 'u1' }] });
    const queue = vocabulary.getVocabularyReviewQueue(state, { mode: 'definition', dueOnly: false });
    expect(queue).toHaveLength(1);
    expect(vocabulary.getVocabularyReviewQueue(state, { mode: 'definition', bookId: 'b1', dueOnly: false })).toHaveLength(1);
    expect(vocabulary.getVocabularyReviewQueue(state, { mode: 'definition', bookId: 'b2', dueOnly: false })).toHaveLength(0);
  });

  test('migrates legacy Chinese explanations out of runtime without losing term or old progress', () => {
    const raw = { lexicon: [{ id: 'old', term: 'account for', meaning: '\u5360\u636e', example: 'Sales account for half of revenue.', skill: 'writing', reviewCount: 7, status: 'mastered', nextReviewAt: '2026-10-20T00:00:00Z' }] };
    const data = vocabulary.migrateLegacyVocabulary(raw);
    expect(data.vocabulary[0].term).toBe('account for');
    expect(/[\u3400-\u9fff]/u.test(JSON.stringify(data))).toBe(false);
    expect(data.vocabularyStates[0].reviewCount).toBe(7);
    expect(data.vocabularyStates[0].legacyProgress!.reviewCount).toBe(7);
  });

  test('accepts future reading evidence and is idempotent by event id', () => {
    const state = fresh(); const item = add(state);
    const input: VocabularyEvidence = { id: 'read-1', entryId: item.id, skill: 'reading', sourceType: 'reading', sourceId: 'passage-1', mode: 'definition', dimension: 'meaning', result: 'success', occurredAt: '2026-10-10T00:00:00Z' };
    vocabulary.recordVocabularyEvidence(state, input);
    vocabulary.recordVocabularyEvidence(state, input);
    expect(state.vocabularyEvidence).toHaveLength(1);
    expect(state.vocabularyStates[0].dimensions.meaning.successes).toBe(1);
  });

  test('a pending definition excludes every practice mode until it is completed', () => {
    const state = fresh(); const entry = vocabulary.addVocabularyItem(state, { term: 'unspecified' }).item!;
    expect(vocabulary.getVocabularyReviewQueue(state, { dueOnly: false })).toHaveLength(0);
    vocabulary.updateVocabularyItem(state, entry.id, { meaning: 'Not stated or identified.' });
    expect(vocabulary.getVocabularyReviewQueue(state, { mode: 'definition', dueOnly: false })).toHaveLength(1);
    expect(vocabulary.getVocabularyReviewQueue(state, { mode: 'dictation', dueOnly: false })).toHaveLength(1);
  });

  test('renaming an entry retains its persistent identity and review history', () => {
    const state = fresh(); const entry = vocabulary.addVocabularyItem(state, { term: 'temporaryterm' }).item!;
    vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'dictation', result: 'success' });
    vocabulary.updateVocabularyItem(state, entry.id, { term: 'significant' });
    const normalized = vocabulary.normalizeVocabularyCollections(state);
    expect(normalized.vocabulary[0].id).toBe(entry.id);
    expect(normalized.vocabularyReviews[0].entryId).toBe(normalized.vocabulary[0].id);
  });

  test('duplicate incoming sense ids never share distinct meaning progress', () => {
    const state = fresh();
    const entry = vocabulary.addVocabularyItem(state, { term: 'bank', senses: [{id:'noun:0',definition:'An institution that manages money.',example:'The bank lends money.',pos:'noun'},{id:'noun:0',definition:'The land beside a river.',example:'The bank was covered with grass.',pos:'noun'}] }).item!;
    expect(new Set(entry.senses.map((s) => s.id)).size).toBe(2);
    expect(state.vocabularyStates).toHaveLength(2);
  });

  test('skill sources reference their own sense instead of all meanings', () => {
    const state = fresh();
    vocabulary.addVocabularyItem(state, { term: 'bank', meaning: 'Land beside a river.', skill: 'reading' });
    vocabulary.addVocabularyItem(state, { term: 'bank', meaning: 'An institution that manages money.', skill: 'writing' });
    const queue = vocabulary.getVocabularyReviewQueue(state, { skill: 'reading', mode: 'definition', dueOnly: false });
    expect(queue).toHaveLength(1);
    expect(queue[0].entry.senses.find((sense) => sense.id === queue[0].senseId)!.definition).toBe('Land beside a river.');
  });

  test('enrichment replaces the empty sense while retaining its book links and prior study', () => {
    const state = fresh();
    const entry = vocabulary.addVocabularyItem(state, { term: 'unlistedterm', sources: [{type:'wordbook',id:'source',bookId:'b1',unitId:'u1'}] }).item!;
    const oldSense = entry.senses[0].id;
    vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'dictation', result:'success' });
    vocabulary.addVocabularyItem(state, { term: 'unlistedterm', senses: [{id:'open:noun:0',definition:'A supplied definition.',example:'An unlistedterm appeared.',pos:'noun',source:'English Wiktionary',license:'CC-BY-SA-4.0',synonyms:['expression']}] });
    expect(entry.senses).toHaveLength(1);
    expect(entry.senses[0].id).toBe(oldSense);
    expect(state.vocabularyStates[0].reviewCount).toBe(1);
    expect(entry.senses[0].source).toBe('English Wiktionary');
    expect(entry.senses[0].license).toBe('CC-BY-SA-4.0');
    expect(vocabulary.getVocabularyReviewQueue(state,{bookId:'b1',mode:'definition',dueOnly:false})).toHaveLength(1);
  });

  test('re-adding a renamed term allocates an unused identity', () => {
    const state = fresh(); const original = add(state);
    vocabulary.updateVocabularyItem(state, original.id, {term:'renamedterm'});
    const next = add(state);
    expect(next.id).not.toBe(original.id);
    expect(new Set(state.vocabulary.map((entry)=>entry.id)).size).toBe(2);
  });

  test('rapid correct drills cannot establish stable mastery', () => {
    const state = fresh(); const entry = add(state);
    for (let n=0;n<5;n++) {
      vocabulary.recordVocabularyReview(state,{entryId:entry.id,mode:'dictation',result:'success',occurredAt:`2026-10-10T00:00:0${n}Z`});
      vocabulary.recordVocabularyReview(state,{entryId:entry.id,mode:'cloze',result:'success',occurredAt:`2026-10-10T00:01:0${n}Z`});
    }
    expect(deriveAutomaticStatusFromState(state.vocabularyStates[0])).not.toBe('mastered');
  });

  test('updateVocabularyItem persists source skill and explicit sources without breaking existing callers', () => {
    const state = fresh();
    const wordbookEntry = vocabulary.addVocabularyItem(state, {
      term: 'resilient',
      meaning: 'Able to recover quickly.',
      sources: [{ type: 'wordbook', id: 'b1:u1', bookId: 'b1', unitId: 'u1', skill: 'reading' }],
    }).item!;
    vocabulary.updateVocabularyItem(state, wordbookEntry.id, { meaning: 'Quick to recover.' });
    expect(wordbookEntry.sources[0]).toMatchObject({ type: 'wordbook', id: 'b1:u1', bookId: 'b1', unitId: 'u1', skill: 'reading' });

    vocabulary.updateVocabularyItem(state, wordbookEntry.id, { skill: 'speaking' });
    expect(wordbookEntry.sources[0]).toMatchObject({ type: 'wordbook', id: 'b1:u1', bookId: 'b1', unitId: 'u1', skill: 'speaking' });

    vocabulary.updateVocabularyItem(state, wordbookEntry.id, { skill: '' });
    expect(wordbookEntry.sources[0].skill).toBeUndefined();

    const manualEntry = vocabulary.addVocabularyItem(state, { term: 'pragmatic', meaning: 'Practical and realistic.' }).item!;
    manualEntry.sources = [];
    vocabulary.updateVocabularyItem(state, manualEntry.id, { skill: 'writing' });
    expect(manualEntry.sources).toEqual([{ type: 'personal', id: 'manual', skill: 'writing' }]);
  });

  test('recordVocabularyReview keeps each dimension nextReviewAt at the earliest due card across its modes', () => {
    const state = fresh();
    const entry = add(state);
    // Both definition and cloze map to the 'meaning' dimension.
    vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-10T00:00:00Z' });
    vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-15T00:00:00Z' });
    const laterDue = String(state.vocabularyStates[0].cards.definition!.due);

    // Now fail cloze on the same dimension so cloze has a much earlier due date.
    vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'cloze', result: 'failure', occurredAt: '2026-10-15T00:05:00Z' });
    const earlierDue = String(state.vocabularyStates[0].cards.cloze!.due);
    expect(Date.parse(earlierDue)).toBeLessThan(Date.parse(laterDue));
    expect(state.vocabularyStates[0].dimensions.meaning.nextReviewAt).toBe(earlierDue);

    // Reviewing definition again with a later due date must NOT overwrite meaning.nextReviewAt with laterDue.
    vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-16T00:00:00Z' });
    expect(Date.parse(String(state.vocabularyStates[0].cards.definition!.due))).toBeGreaterThan(Date.parse(earlierDue));
    expect(state.vocabularyStates[0].dimensions.meaning.nextReviewAt).toBe(earlierDue);
  });

  test('seeded FSRS fuzz is deterministic across runs and leaves short intervals unfuzzed', () => {
    const runSequence = (term: string) => {
      const state = fresh();
      const entry = vocabulary.addVocabularyItem(state, { term, meaning: 'Consistent test meaning.', example: `Example with ${term}.` }).item!;
      const dates = ['2026-10-01T10:00:00Z', '2026-10-01T10:15:00Z', '2026-10-03T10:00:00Z', '2026-10-10T10:00:00Z', '2026-10-25T10:00:00Z'];
      const dues: string[] = [];
      for (const occurredAt of dates) {
        vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt, durationMs: 6000 });
        dues.push(new Date(state.vocabularyStates[0].cards.definition!.due).toISOString());
      }
      return { dues, card: state.vocabularyStates[0].cards.definition! };
    };

    const runA = runSequence('resilient');
    const runB = runSequence('resilient');
    expect(runA.dues).toEqual(runB.dues);
    expect(runA.card.scheduled_days).toBeGreaterThanOrEqual(3);

    // Different entries with identical timestamps still obey bounded interval spread (never wild)
    const other = runSequence('pragmatic');
    expect(other.card.scheduled_days).toBeGreaterThanOrEqual(3);
    expect(Math.abs(other.card.scheduled_days - runA.card.scheduled_days)).toBeLessThanOrEqual(
      Math.max(2, Math.round(Math.max(other.card.scheduled_days, runA.card.scheduled_days) * 0.12)),
    );

    // Sub-3-day / Learning steps stay exact without fuzz
    const shortA = fresh();
    const entryA = vocabulary.addVocabularyItem(shortA, { term: 'ephemeral', meaning: 'Short-lived.' }).item!;
    vocabulary.recordVocabularyReview(shortA, { entryId: entryA.id, mode: 'definition', result: 'failure', occurredAt: '2026-10-01T10:00:00Z' });
    const shortB = fresh();
    const entryB = vocabulary.addVocabularyItem(shortB, { term: 'transient', meaning: 'Short-lived.' }).item!;
    vocabulary.recordVocabularyReview(shortB, { entryId: entryB.id, mode: 'definition', result: 'failure', occurredAt: '2026-10-01T10:00:00Z' });
    expect(new Date(shortA.vocabularyStates[0].cards.definition!.due).toISOString())
      .toBe(new Date(shortB.vocabularyStates[0].cards.definition!.due).toISOString());
  });

  test('fluent fast unassisted answers earn Rating.Easy and configurable target retention scales intervals', () => {
    const buildMature = (durationMs: number, options: { usedHint?: boolean; requestRetention?: number; rating?: 'easy' | 'good' } = {}) => {
      const state = fresh();
      const entry = vocabulary.addVocabularyItem(state, { term: 'coherent', meaning: 'Logical and consistent.', example: 'A coherent argument.' }).item!;
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-01T10:00:00Z', durationMs: 6000 });
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-01T10:20:00Z', durationMs: 6000 });
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-05T10:00:00Z', durationMs, ...options });
      return state.vocabularyStates[0].cards.definition!;
    };

    const fluentFast = buildMature(2500);
    const slowGood = buildMature(9000);
    const hintedFast = buildMature(2500, { usedHint: true });
    expect(Date.parse(String(fluentFast.due))).toBeGreaterThan(Date.parse(String(slowGood.due)));
    expect(Date.parse(String(fluentFast.due))).toBeGreaterThan(Date.parse(String(hintedFast.due)));

    const highRetention = buildMature(6000, { requestRetention: 0.96 });
    const lowRetention = buildMature(6000, { requestRetention: 0.78 });
    expect(Date.parse(String(highRetention.due))).toBeLessThan(Date.parse(String(lowRetention.due)));

    // recommendedTargetRetention tiers
    expect(recommendedTargetRetention(null).retention).toBe(0.9);
    expect(recommendedTargetRetention(60).retention).toBe(0.9);
    expect(recommendedTargetRetention(30).retention).toBe(0.92);
    expect(recommendedTargetRetention(14).retention).toBe(0.94);
    expect(recommendedTargetRetention(7).retention).toBe(0.94);
  });

  test('leech detection triggers at 5 lapses, prioritizes distinction/cloze, and clears on remediation', () => {
    const state = fresh();
    const entry = vocabulary.addVocabularyItem(state, {
      term: 'affect',
      senses: [{
        id: 's1',
        definition: 'To influence or change something.',
        example: 'Noise can affect sleep.',
        pos: 'verb',
        distinctions: ['Affect is usually a verb; effect is usually a noun.'],
        distinctionTask: { prompt: 'Noise can ___ sleep.', answer: 'affect', options: ['affect', 'effect'], explanation: 'Verb needed after can.' },
      }],
    }).item!;

    for (let i = 0; i < 5; i++) {
      const day = String(10 + i).padStart(2, '0');
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, senseId: 's1', mode: 'dictation', result: 'success', occurredAt: `2026-10-${day}T09:00:00Z` });
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, senseId: 's1', mode: 'dictation', result: 'failure', occurredAt: `2026-10-${day}T10:00:00Z` });
    }

    const learning = state.vocabularyStates[0];
    expect(vocabulary.isVocabularyLeech(learning)).toBe(true);
    expect(learning.leech?.active).toBe(true);

    const next = getVocabularyNextPractice(state, entry, { senseId: 's1', now: '2026-10-15T12:00:00Z' });
    expect(next).toMatchObject({ status: 'ready', reason: 'leech', mode: 'distinction' });

    // Completing distinction remediation clears active leech status
    vocabulary.recordVocabularyReview(state, { entryId: entry.id, senseId: 's1', mode: 'distinction', result: 'success', occurredAt: '2026-10-15T13:00:00Z' });
    expect(learning.leech?.active).toBe(false);
    expect(learning.leech?.remediatedAt).toBe('2026-10-15T13:00:00.000Z');
    expect(vocabulary.isVocabularyLeech(learning)).toBe(false);
  });

  test('deriveAutomaticStatusFromState classifies new, unstable, and familiar states and matches vocabulary re-export', () => {
    const state = fresh();
    const entry = add(state);
    const learning = state.vocabularyStates[0];
    expect(vocabulary.deriveAutomaticStatusFromState(learning)).toBe(deriveAutomaticStatusFromState(learning));
    expect(deriveAutomaticStatusFromState(learning)).toBe('new');

    vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'dictation', result: 'failure', occurredAt: '2026-10-01T10:00:00Z' });
    expect(vocabulary.deriveAutomaticStatusFromState(learning)).toBe(deriveAutomaticStatusFromState(learning));
    expect(deriveAutomaticStatusFromState(learning)).toBe('unstable');

    learning.wrong = { active: false, successesSinceFailure: 0, modes: {} };
    learning.dimensions = {
      meaning: { successes: 3, failures: 0, partials: 0, firstSuccessAt: '2026-10-01T00:00:00Z', lastSuccessAt: '2026-10-03T00:00:00Z' },
      listening: { successes: 3, failures: 0, partials: 0, firstSuccessAt: '2026-10-01T00:00:00Z', lastSuccessAt: '2026-10-03T00:00:00Z' },
      spelling: { successes: 3, failures: 0, partials: 0, firstSuccessAt: '2026-10-01T00:00:00Z', lastSuccessAt: '2026-10-03T00:00:00Z' },
      usage: { successes: 0, failures: 0, partials: 0 },
    };
    expect(vocabulary.deriveAutomaticStatusFromState(learning)).toBe(deriveAutomaticStatusFromState(learning));
    expect(deriveAutomaticStatusFromState(learning)).toBe('familiar');
  });

  test('boundary: seeded FSRS fuzz never invokes Math.random and remains deterministic across 200 permutations', () => {
    const origRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random must not be called during FSRS scheduling');
    };
    try {
      const dues = new Set<string>();
      for (let i = 0; i < 200; i += 1) {
        const s1 = fresh();
        const e1 = vocabulary.addVocabularyItem(s1, { term: `fuzzword${i}`, meaning: `Meaning ${i}.`, example: `Example ${i}.` }).item!;
        const dates = ['2026-10-01T10:00:00Z', '2026-10-01T10:15:00Z', '2026-10-03T10:00:00Z', '2026-10-10T10:00:00Z'];
        for (const occurredAt of dates) {
          vocabulary.recordVocabularyReview(s1, { entryId: e1.id, mode: 'definition', result: 'success', occurredAt, durationMs: 6000 });
        }
        const card = s1.vocabularyStates[0].cards.definition!;
        expect(card.scheduled_days).toBeGreaterThanOrEqual(3);
        expect(card.scheduled_days).toBeLessThanOrEqual(365);
        dues.add(String(card.due));

        if (i < 20) {
          const s2 = fresh();
          const e2 = vocabulary.addVocabularyItem(s2, { term: `fuzzword${i}`, meaning: `Meaning ${i}.`, example: `Example ${i}.` }).item!;
          for (const occurredAt of dates) {
            vocabulary.recordVocabularyReview(s2, { entryId: e2.id, mode: 'definition', result: 'success', occurredAt, durationMs: 6000 });
          }
          expect(s2.vocabularyStates[0].cards.definition!.due).toBe(card.due);
        }
      }
      expect(dues.size).toBeGreaterThan(1);
    } finally {
      Math.random = origRandom;
    }
  });

  test('boundary: wrongRecovery enforces exact 86_399_999ms vs 86_400_000ms spacing and backfills legacy firstRecoveryAt', () => {
    const state = fresh();
    const item = add(state);
    const t0 = Date.parse('2026-10-10T00:00:00.000Z');
    const iso = (ms: number) => new Date(ms).toISOString();

    vocabulary.recordVocabularyReview(state, { entryId: item.id, mode: 'dictation', result: 'failure', occurredAt: iso(t0) });
    vocabulary.recordVocabularyReview(state, { entryId: item.id, mode: 'dictation', result: 'success', occurredAt: iso(t0 + 1000) });
    vocabulary.recordVocabularyReview(state, { entryId: item.id, mode: 'dictation', result: 'success', occurredAt: iso(t0 + 1000 + 86_399_999) });
    expect(state.vocabularyStates[0].wrong.modes.dictation!.successesSinceFailure).toBe(1);

    vocabulary.recordVocabularyReview(state, { entryId: item.id, mode: 'dictation', result: 'success', occurredAt: iso(t0 + 1000 + 86_400_000) });
    expect(state.vocabularyStates[0].wrong.modes.dictation!.successesSinceFailure).toBe(2);

    // Mid-recovery failure resets streak and anchors
    vocabulary.recordVocabularyReview(state, { entryId: item.id, mode: 'dictation', result: 'failure', occurredAt: iso(t0 + 1000 + 86_400_000 + 500) });
    expect(state.vocabularyStates[0].wrong.modes.dictation!.successesSinceFailure).toBe(0);
    expect(state.vocabularyStates[0].wrong.modes.dictation!.firstRecoveryAt).toBeUndefined();
    expect(state.vocabularyStates[0].wrong.modes.dictation!.lastCountedRecoveryAt).toBeUndefined();

    // Legacy row without lastCountedRecoveryAt backfills from firstRecoveryAt
    const legacy = state.vocabularyStates[0];
    legacy.wrong = {
      active: true,
      successesSinceFailure: 2,
      modes: { dictation: { active: true, successesSinceFailure: 2, firstRecoveryAt: '2026-10-20T00:00:00.000Z' } },
    };
    vocabulary.applyWrongEvidence(legacy, 'dictation', 'success', '2026-10-20T23:59:59.999Z');
    expect(legacy.wrong.modes.dictation!.successesSinceFailure).toBe(2);
    expect(legacy.wrong.active).toBe(true);
    vocabulary.applyWrongEvidence(legacy, 'dictation', 'success', '2026-10-21T00:00:00.000Z');
    expect(legacy.wrong.modes.dictation!.successesSinceFailure).toBe(3);
    expect(legacy.wrong.modes.dictation!.lastCountedRecoveryAt).toBe('2026-10-21T00:00:00.000Z');
    expect(legacy.wrong.active).toBe(false);
  });

  test('boundary: Rating.Easy fluency guards (0, -5, NaN, 4000 vs 4001, usedHint, active wrong) and targetRetention clamping', () => {
    const scheduleAt = (durationMs: number, opts: { usedHint?: boolean; requestRetention?: number; activeWrong?: boolean } = {}) => {
      const state = fresh();
      const entry = vocabulary.addVocabularyItem(state, { term: 'cohere', meaning: 'Stick together.', example: 'Ideas cohere.' }).item!;
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-01T10:00:00Z', durationMs: 8000 });
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'success', occurredAt: '2026-10-01T10:15:00Z', durationMs: 8000 });
      if (opts.activeWrong) {
        state.vocabularyStates[0].wrong = { active: true, successesSinceFailure: 0, modes: { definition: { active: true, successesSinceFailure: 0 } } };
      }
      vocabulary.recordVocabularyReview(state, {
        entryId: entry.id,
        mode: 'definition',
        result: 'success',
        occurredAt: '2026-10-05T10:00:00Z',
        durationMs,
        usedHint: opts.usedHint,
        requestRetention: opts.requestRetention,
      });
      return state.vocabularyStates[0].cards.definition!;
    };

    const goodBaseline = scheduleAt(4001);
    expect(Date.parse(String(scheduleAt(4000).due))).toBeGreaterThan(Date.parse(String(goodBaseline.due)));
    expect(String(scheduleAt(0).due)).toBe(String(goodBaseline.due));
    expect(String(scheduleAt(-5).due)).toBe(String(goodBaseline.due));
    expect(String(scheduleAt(NaN).due)).toBe(String(goodBaseline.due));
    expect(String(scheduleAt(1500, { usedHint: true }).due)).toBe(String(goodBaseline.due));
    expect(String(scheduleAt(1500, { activeWrong: true }).due)).toBe(String(goodBaseline.due));

    expect(String(scheduleAt(6000, { requestRetention: 0.1 }).due)).toBe(String(scheduleAt(6000, { requestRetention: 0.75 }).due));
    expect(String(scheduleAt(6000, { requestRetention: 1.2 }).due)).toBe(String(scheduleAt(6000, { requestRetention: 0.97 }).due));
    expect(String(scheduleAt(6000, { requestRetention: NaN }).due)).toBe(String(scheduleAt(6000, { requestRetention: 0.9 }).due));
  });

  test('boundary: leech stays inactive at 4 failures, activates at 5, clears via cloze, and reactivates on new failure', () => {
    const state = fresh();
    const entry = vocabulary.addVocabularyItem(state, {
      term: 'mitigate',
      senses: [{ id: 's1', definition: 'Make less severe.', example: 'Mitigate the risk.', pos: 'verb' }],
    }).item!;

    for (let i = 0; i < 4; i += 1) {
      vocabulary.recordVocabularyReview(state, { entryId: entry.id, senseId: 's1', mode: 'definition', result: 'failure', occurredAt: `2026-10-0${i + 1}T10:00:00Z` });
    }
    const learning = state.vocabularyStates[0];
    expect(vocabulary.isVocabularyLeech(learning, state)).toBe(false);

    vocabulary.recordVocabularyReview(state, { entryId: entry.id, senseId: 's1', mode: 'definition', result: 'failure', occurredAt: '2026-10-05T10:00:00Z' });
    expect(vocabulary.isVocabularyLeech(learning, state)).toBe(true);
    expect(learning.leech?.active).toBe(true);

    vocabulary.recordVocabularyReview(state, { entryId: entry.id, senseId: 's1', mode: 'cloze', result: 'success', occurredAt: '2026-10-06T10:00:00Z' });
    expect(learning.leech?.active).toBe(false);
    expect(vocabulary.isVocabularyLeech(learning, state)).toBe(false);

    vocabulary.recordVocabularyReview(state, { entryId: entry.id, senseId: 's1', mode: 'definition', result: 'failure', occurredAt: '2026-10-07T10:00:00Z' });
    expect(learning.leech?.active).toBe(true);
    expect(vocabulary.isVocabularyLeech(learning, state)).toBe(true);
  });

  test.each(['dictation', 'cloze', 'distinction'] as const)(
    '2-dimension mode %s does not activate leech status at 3 or 4 failures and activates at 5',
    mode => {
      const state = fresh();
      const entry = vocabulary.addVocabularyItem(state, {
        term: 'affect',
        senses: [{
          id: 's1',
          definition: 'To influence or change something.',
          example: 'Noise can affect sleep.',
          pos: 'verb',
          synonyms: ['influence'],
          distinctions: ['Affect is usually a verb; effect is usually a noun.'],
          distinctionTask: { prompt: 'Noise can ___ sleep.', answer: 'affect', options: ['affect', 'effect'], explanation: 'Verb needed after can.' },
        }],
      }).item!;

      for (let i = 0; i < 4; i += 1) {
        vocabulary.recordVocabularyReview(state, {
          entryId: entry.id,
          senseId: 's1',
          mode,
          result: 'failure',
          occurredAt: `2026-10-0${i + 1}T10:00:00Z`,
        });
        const learning = state.vocabularyStates[0];
        if (i >= 2) {
          expect(vocabulary.isVocabularyLeech(learning, state)).toBe(false);
          expect(learning.leech?.active).not.toBe(true);
        }
      }

      vocabulary.recordVocabularyReview(state, {
        entryId: entry.id,
        senseId: 's1',
        mode,
        result: 'failure',
        occurredAt: '2026-10-05T10:00:00Z',
      });
      const learning = state.vocabularyStates[0];
      expect(vocabulary.isVocabularyLeech(learning, state)).toBe(true);
      expect(learning.leech?.active).toBe(true);
    },
  );

  test('isVocabularyLeech deduplicates multi-dimension evidence rows sharing a review identity', () => {
    const state = fresh();
    const entry = vocabulary.addVocabularyItem(state, {
      term: 'coherent',
      senses: [{ id: 's1', definition: 'Logical and consistent.', example: 'A coherent plan.', pos: 'adjective' }],
    }).item!;
    const learning = state.vocabularyStates[0];
    learning.wrong = {
      active: true,
      successesSinceFailure: 0,
      modes: { dictation: { active: true, successesSinceFailure: 0 } },
    };
    learning.dimensions.listening.failures = 3;
    learning.dimensions.spelling.failures = 3;
    state.vocabularyEvidence = [1, 2, 3].flatMap(n => ([
      {
        id: `rev-${n}:listening`,
        entryId: entry.id,
        senseId: 's1',
        sourceType: 'personal',
        sourceId: 'personal',
        mode: 'dictation',
        dimension: 'listening',
        result: 'failure',
        occurredAt: `2026-10-0${n}T10:00:00Z`,
      },
      {
        id: `rev-${n}:spelling`,
        entryId: entry.id,
        senseId: 's1',
        sourceType: 'personal',
        sourceId: 'personal',
        mode: 'dictation',
        dimension: 'spelling',
        result: 'failure',
        occurredAt: `2026-10-0${n}T10:00:00Z`,
      },
    ]));
    // Also include undated/id-less duplicate evidence sharing session/mode/occurredAt
    state.vocabularyEvidence.push(
      {
        sessionId: 'sess-4',
        entryId: entry.id,
        senseId: 's1',
        sourceType: 'personal',
        sourceId: 'personal',
        mode: 'dictation',
        dimension: 'listening',
        result: 'failure',
        occurredAt: '2026-10-04T10:00:00Z',
      },
      {
        sessionId: 'sess-4',
        entryId: entry.id,
        senseId: 's1',
        sourceType: 'personal',
        sourceId: 'personal',
        mode: 'dictation',
        dimension: 'spelling',
        result: 'failure',
        occurredAt: '2026-10-04T10:00:00Z',
      },
    );
    expect(vocabulary.isVocabularyLeech(learning, state)).toBe(false);

    state.vocabularyEvidence.push({
      id: 'rev-5:listening',
      entryId: entry.id,
      senseId: 's1',
      sourceType: 'personal',
      sourceId: 'personal',
      mode: 'dictation',
      dimension: 'listening',
      result: 'failure',
      occurredAt: '2026-10-05T10:00:00Z',
    });
    expect(vocabulary.isVocabularyLeech(learning, state)).toBe(true);
  });

  test('getVocabularyNextPracticeFromCards reads distinctionTask/distinctions from resolved card senses', () => {
    const state = fresh();
    const bareEntry = vocabulary.addVocabularyItem(state, {
      term: 'complement',
      senses: [{ id: 's1', definition: 'Add to something to improve it.', example: 'Her skills complement mine.', pos: 'verb' }],
    }).item!;
    state.vocabularyStates[0].leech = { active: true, lapses: 5, detectedAt: '2026-10-10T00:00:00Z' };

    const resolvedEntry = {
      ...bareEntry,
      senses: [{
        ...bareEntry.senses[0],
        distinctions: ['Complement adds completeness; compliment praises.'],
        distinctionTask: {
          prompt: 'Select the verb meaning to complete well.',
          options: ['complement', 'compliment'],
          answer: 'complement',
          explanation: 'Complement means complete or enhance.',
        },
      }],
    };
    const prepared = vocabulary.getVocabularyReviewQueue({ ...state, vocabulary: [resolvedEntry] }, {
      entryId: bareEntry.id,
      senseId: 's1',
      dueOnly: false,
    });

    const next = getVocabularyNextPracticeFromCards(state, bareEntry, { senseId: 's1', now: '2026-10-15T12:00:00Z' }, prepared);
    expect(next).toMatchObject({ status: 'ready', reason: 'leech', mode: 'distinction' });
  });

  test('isVocabularyLeech indexes evidence and reviews in O(V + E + R) instead of rescanning per entry', () => {
    const state = fresh();
    const states: { item: VocabularyEntry; learning: VocabularyState }[] = [];
    for (let i = 0; i < 60; i += 1) {
      const item = vocabulary.addVocabularyItem(state, {
        term: `term${i}`,
        meaning: `Meaning ${i}`,
        example: `Example ${i}.`,
      }).item!;
      const learning = state.vocabularyStates[i];
      learning.wrong = { active: true, successesSinceFailure: 0, modes: {} };
      states.push({ item, learning });
    }

    // Target entry 0 gets 5 distinct failed reviews (some multi-dimension evidence events + untagged senseId)
    for (let k = 0; k < 5; k += 1) {
      state.vocabularyEvidence.push({
        id: `ev-${k}:meaning`,
        entryId: states[0].item.id,
        senseId: states[0].learning.senseId,
        sourceType: 'personal',
        sourceId: 'personal',
        mode: 'cloze',
        dimension: 'meaning',
        result: 'failure',
        occurredAt: `2026-10-0${k + 1}T10:00:00Z`,
      });
      state.vocabularyEvidence.push({
        id: `ev-${k}:usage`,
        entryId: states[0].item.id,
        senseId: states[0].learning.senseId,
        sourceType: 'personal',
        sourceId: 'personal',
        mode: 'cloze',
        dimension: 'usage',
        result: 'failure',
        occurredAt: `2026-10-0${k + 1}T10:00:00Z`,
      });
    }

    // Target entry 1 gets 5 failed review rows (reviews only)
    for (let k = 0; k < 5; k += 1) {
      state.vocabularyReviews.push({
        id: `rev-${k}`,
        entryId: states[1].item.id,
        senseId: states[1].learning.senseId,
        mode: 'definition',
        result: 'failure',
        occurredAt: `2026-10-0${k + 1}T11:00:00Z`,
        updatedAt: `2026-10-0${k + 1}T11:00:00Z`,
      });
    }

    // Probe row on entry 2 to assert snapshot is indexed once, not scanned 60 times
    let probeReads = 0;
    const probeEvent: Record<string, unknown> = {
      id: 'probe:meaning',
      senseId: states[2].learning.senseId,
      sourceType: 'personal',
      sourceId: 'personal',
      mode: 'definition',
      dimension: 'meaning',
      result: 'failure',
      occurredAt: '2026-10-01T12:00:00Z',
    };
    Object.defineProperty(probeEvent, 'entryId', {
      enumerable: true,
      get() {
        probeReads += 1;
        return states[2].item.id;
      },
    });
    state.vocabularyEvidence.push(probeEvent as unknown as VocabularyEvidence);

    const results = states.map(({ learning }) => vocabulary.isVocabularyLeech(learning, state));
    expect(results[0]).toBe(true);
    expect(results[1]).toBe(true);
    expect(results.slice(2).every(Boolean)).toBe(false);
    expect(probeReads).toBeLessThanOrEqual(2);

    // Mutating evidence in-place and touching slice refreshes the index accurately
    for (let k = 0; k < 5; k += 1) {
      state.vocabularyEvidence.push({
        id: `ev-late-${k}:meaning`,
        entryId: states[3].item.id,
        senseId: states[3].learning.senseId,
        sourceType: 'personal',
        sourceId: 'personal',
        mode: 'definition',
        dimension: 'meaning',
        result: 'failure',
        occurredAt: `2026-10-1${k}T10:00:00Z`,
      });
    }
    expect(vocabulary.isVocabularyLeech(states[3].learning, state)).toBe(true);
  });

  test('getVocabularyPronunciation indexes bindings by entryId instead of scanning registry.bindings on every call', async () => {
    const { vi } = await import('vitest');
    vi.resetModules();
    let otherEntryIdReads = 0;
    const otherBinding: Record<string, unknown> = {
      id: 'bind-other',
      term: 'other',
      senseId: 's-other',
      definition: 'Other def',
      pos: 'noun',
      groupId: 'grp-other',
    };
    Object.defineProperty(otherBinding, 'entryId', {
      enumerable: true,
      get() {
        otherEntryIdReads += 1;
        return 've-other';
      },
    });
    vi.doMock('../../src/domain/vocabulary/sensePronunciations.json', () => ({
      default: {
        protectedTerms: ['record'],
        groups: [{ id: 'grp-target', term: 'record', scope: 'sense', sourceUrl: 'https://example.com', ipa: { us: '/r/' }, audioMarkup: [], recordings: { us: 'rec-1' } }],
        recordings: [{ id: 'rec-1', accent: 'us', url: 'https://example.com/1.mp3', title: '1.mp3', author: 'A', license: 'CC0', sourceUrl: 'https://example.com?oldid=1', fileSha1: '0'.repeat(40), fileRevision: 1 }],
        bindings: [
          otherBinding,
          { id: 'bind-target', entryId: 've-target', term: 'record', senseId: 's-target', definition: 'Target def', pos: 'noun', groupId: 'grp-target' },
        ],
      },
    }));
    const { getVocabularyPronunciation } = await import('../../src/domain/vocabulary/sensePronunciation');
    const readsAtInit = otherEntryIdReads;
    const result = getVocabularyPronunciation(
      { id: 've-target', term: 'record', category: 'word', meaning: 'Target def', example: '', tags: [], sources: [], senses: [{ id: 's-target', definition: 'Target def', example: '', pos: 'noun' }], createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' },
      { id: 's-target', definition: 'Target def', example: '', pos: 'noun' },
    );
    expect(result.binding?.id).toBe('bind-target');
    expect(otherEntryIdReads).toBe(readsAtInit);
    vi.doUnmock('../../src/domain/vocabulary/sensePronunciations.json');
    vi.resetModules();
  });
});
