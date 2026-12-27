import type { ExamAttempt, ExamQuestion } from './types';
import { questionKeyAudit } from './answerRules.ts';

// Source hashes are section-level. Never use section number or a guessed answer
// alone. Only project newly loaded shared content, never a learner's snapshot.
const sourceEdits: Record<string, [string, ExamQuestion['answerFormat']]> = {
  'question:10011': ['d4e109daa487f296baeeb1f49c40556ff31888adb1c82a1ba350a3c9fb0c89b7', 'date'],
  'question:7292': ['77b090148ac44afd0b2d386bd548efdb1f273a88d7dc9884f1a27ffc92d07366', 'date'],
  'question:7328': ['141badc4efaa74f109dda0901b26fead0354472590d3838c7dfa84a143f7635e', 'date'],
  'question:8418': ['af6418cff89710c3d894a5346417ab80a4374fa92821e111fe4ac47d183d64e8', 'date'],
  'question:8501': ['aa645f95f465948f5f6ee2151abc71d9e8f65cad9a9577b754486c047cc3e789', 'range'],
  'question:8558': ['82838e5104e996bca6dd66e6d0c2d814122c6540b35bebe766030a07a3e130a5', 'telephone'],
  'question:10169': ['5ec70452a4652533cdf51146e7d5d8c423a80654377c713f7d14abe906fe17a4', 'postcode'],
  'question:9535': ['c459f390206159f1ebcd006ed842d3e32e96eda06ea1d92d99e308912eb003c6', 'postcode'],
};

export function reviewedQuestion(q: ExamQuestion): ExamQuestion {
  if (q.ruleRevision || q.provenance?.sourceVersion !== 'ieltscb-2026-10') return q;
  const hash = q.provenance.contentHash;
  const revision = { ruleRevision: '2026-12-r1' as const };
  const edit = Object.hasOwn(sourceEdits, q.id) ? sourceEdits[q.id] : undefined;
  if (edit && edit[0] === hash) return { ...q, ...revision, answerFormat: edit[1] };
  if (q.id === 'question:8922' && q.number === 71 && hash === '4e08336929d0bf8266984a2f379b465eb9d5d94a572603dc380b170e82a00965')
    return { ...q, ...revision, number: 17 };
  if (q.id === 'question:9769' && q.number === 24 && hash === '50bcceeb23af0c8917813cafe6ee3b3bfca59c87cabae082899fa6decae57903')
    return { ...q, ...revision, number: 23 };
  if (hash === '37a616e2a0424f9047754df59d0978481832041d2369452e9b23a0431be4ee41' && q.number >= 5 && q.number <= 10)
    return { ...q, ...revision, instructions: 'NO MORE THAN TWO WORDS', groupTitle: 'Questions 5–10', maxWords: 2 };
  if (hash === 'ad6aa9acb3b462290220c14755941ad09ed04f009f54a32ba23de6a77481167b' && q.number >= 6 && q.number <= 10)
    return { ...q, ...revision, instructions: 'ONE WORD AND/OR A NUMBER', groupTitle: 'Questions 6–10', maxWords: 1 };
  if (hash === '81793233568cf903b3fca5a5965b1901adb0d22ee5628e88d3478dae10482ab4' && q.number >= 1 && q.number <= 10)
    return { ...q, ...revision, instructions: 'ONE WORD ONLY', maxWords: 1 };
  return q;
}

type SavedQuestions = Pick<ExamAttempt, 'questionSnapshot' | 'pendingQuestionIds'>;

/** Check the recorded key and numbering, never regrade a saved response. */
export function disputedQuestionIds(attempt: SavedQuestions) {
  const pending = new Set<string>(Array.isArray(attempt.pendingQuestionIds) ? attempt.pendingQuestionIds : []);
  const occupied = new Map<string, string>();
  for (const question of attempt.questionSnapshot || []) {
    if (questionKeyAudit(question).pending || reviewedQuestion(question) !== question) pending.add(question.id);
    const count = question.type === 'multiple' ? (question.points ?? 1) : 1;
    if (!Number.isInteger(question.number) || question.number < 1 || !Number.isInteger(count) || count < 1 || question.number + count - 1 > 40) {
      pending.add(question.id);
      continue;
    }
    for (let n = question.number; n < question.number + count; n++) {
      const slot = question.sectionId + ':' + n;
      const previous = occupied.get(slot);
      if (previous) { pending.add(previous); pending.add(question.id); }
      occupied.set(slot, question.id);
    }
  }
  return [...pending];
}

export function hasDisputedQuestions(attempt: SavedQuestions) {
  return disputedQuestionIds(attempt).length > 0;
}

// Older projections omit both the original key and its review status.
// Keep them available in history, but wait for a snapshot before scheduling.
export function schedulableMistakes(attempt: Partial<ExamAttempt>) {
  if (!attempt.questionSnapshot?.length && !Array.isArray(attempt.pendingQuestionIds) &&
      !(attempt.questionIds?.length && Array.isArray(attempt.unansweredQuestionIds))) return [];
  return reviewableMistakes(attempt);
}

/** A saved mark may be visible while its key is no longer safe for diagnosis. */
export function reviewableMistakes(attempt: Partial<ExamAttempt>, disputed = disputedQuestionIds(attempt)) {
  return Object.entries(attempt.results || {})
    .filter(([id, correct]) => correct === false && !disputed.includes(id))
    .map(([id]) => id);
}
