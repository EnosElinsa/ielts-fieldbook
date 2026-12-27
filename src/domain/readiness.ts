import { hasAudioPronunciationScore, isBandScore } from './assessment';
import { hasDisputedQuestions, rawScoreToBand, roundOverallBand, weightedWritingBand } from './exam/scoring';
import type { ExamAttempt, ExamSkill } from './exam/types';
import type { AssessmentRecord, Attempt, ExamTrack, StudyState } from './state';
import { daysUntilExam } from './utils';
import { linkedFeedback, normalizedScript } from './writingFeedback';

export type Evidence = {
  id: string;
  date: string;
  track: ExamTrack | 'unknown';
  label: string;
  link: string;
  reason: string;
  support?: 'checked' | 'unknown' | 'independent';
  retry?: boolean;
  band: number | null;
};
export type SkillReadiness = {
  band: number | null;
  estimated: boolean;
  sourceLabel: string;
  sources: Evidence[];
  practice: Evidence[];
  action: string;
  path: string;
};
export type IeltsReadiness = ReturnType<typeof computeIeltsReadiness>;

const time = (value?: string) => Date.parse(value || '') || 0;
const latest = (a: Evidence, b: Evidence) => time(b.date) - time(a.date) || a.id.localeCompare(b.id);
const trackOf = (track?: string) => track === 'academic' || track === 'general-training' ? track : 'unknown';

function structureError(row: ExamAttempt) {
  const parts = row.skill === 'reading' ? 3 : 4;
  const questions = row.questionSnapshot;
  if (row.total !== 40 || !Array.isArray(row.sectionIds) || row.sectionIds.length !== parts ||
    new Set(row.sectionIds).size !== parts || !row.sourceId || !Array.isArray(questions) || !questions.length)
    return 'A full paper with 40 verified marks is needed.';
  const counts = Array<number>(parts).fill(0);
  const ids = new Set<string>();
  let earned = 0;
  const slots = new Map<number, number>();
  for (const q of questions) {
    const part = row.sectionIds.indexOf(q?.sectionId);
    if (!q?.id || ids.has(q.id) || part < 0 || q.paperId !== row.sourceId || q.skill !== row.skill ||
      !q.provenance?.contentHash || !row.contentVersion || q.provenance.sourceVersion !== row.contentVersion)
      return 'Question identity or version is incomplete.';
    ids.add(q.id);
    const points = q.points ?? 1;
    const marks = row.earnedPoints?.[q.id];
    if (!Number.isInteger(points) || points < 1 || points > 40 || (points > 1 && q.type !== 'multiple') ||
      typeof marks !== 'number' || !Number.isInteger(marks) || marks < 0 || marks > points ||
      row.results?.[q.id] !== (marks === points) || !Number.isInteger(q.number))
      return 'The mark record is incomplete.';
    earned += marks;
    counts[part] += points;
    for (let i = 0; i < points; i++) slots.set(q.number + i, part);
  }
  if (earned !== row.score || slots.size !== 40 || counts.some(n => !n || (parts === 4 && n !== 10)) ||
    counts.reduce((a,b) => a+b) !== 40) return 'Check the recorded marks and section totals.';
  for (let n = 1; n <= 40; n++) {
    if (!slots.has(n) || (n > 1 && slots.get(n)! < slots.get(n - 1)!)) return 'The question sequence is incomplete.';
  }
  return '';
}

// Assess the saved ledger. Never rescore a response or take a track from current settings.
export function examEvidence(rows: ExamAttempt[], skill: ExamSkill, track: ExamTrack): Evidence[] {
  const seen = new Map<string, { start: number; id: string | null }>();
  const attempts = new Map<string, ExamAttempt>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    if (!row?.id || row.skill !== skill) continue;
    const previous = attempts.get(row.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(row)) conflicts.add(row.id);
    attempts.set(row.id, row);
    if (row.retryOfAttemptId) continue;
    for (const section of Array.isArray(row.sectionIds) ? row.sectionIds : []) {
      const first = seen.get(section);
      const start = time(row.startedAt);
      if (!first || first.start > start) seen.set(section, { start, id: row.id });
      else if (first.start === start && first.id !== row.id) first.id = null;
    }
  }
  return [...attempts.values()].filter(row => row.status === 'completed').map((row): Evidence => {
    const repeated = !!row.retryOfAttemptId || !Array.isArray(row.sectionIds) || row.sectionIds.some(id => seen.get(id)?.id !== row.id);
    const support = row.answerRevealed || row.hintsEnabled || row.checkedQuestionIds?.length ? 'checked'
      : row.answerRevealed === false && row.hintsEnabled === false && Array.isArray(row.checkedQuestionIds) ? 'independent' : 'unknown';
    const category = trackOf(row.examTrack);
    const reason = conflicts.has(row.id) ? 'Conflicting copies of this result.'
      : row.pendingQuestionIds?.length ? 'An answer key needs review. Confirmed marks only.'
      : repeated ? 'Retry or previously opened section.'
      : support === 'checked' ? 'Answers or hints were available.'
      : row.mode !== 'mock' ? 'Practice only. Take a full mock.'
      : support === 'unknown' ? 'Help history is unknown.'
      : category === 'unknown' ? 'Test category is unknown.'
      : category !== track ? 'Different test category.'
      : row.startedAtEstimated || !time(row.startedAt) || time(row.completedAt) < time(row.startedAt) ? 'Attempt dates are incomplete.'
      : structureError(row) || (hasDisputedQuestions(row) ? 'An answer key needs review.' : '');
    return { id: row.id, date: row.completedAt || row.updatedAt || '', track: category,
      label: (row.score ?? '—') + '/' + (row.total ?? '—'), reason, support, retry: repeated,
      link: '/' + skill + '/review/' + encodeURIComponent(row.id),
      band: reason ? null : rawScoreToBand(row.score!, skill, track).band };
  }).sort(latest);
}

function summary(rows: Evidence[], sources: Evidence[], band: number | null, label: string, action: string, path: string): SkillReadiness {
  return { band, estimated: band !== null, sources, action, path,
    sourceLabel: band !== null ? label : rows[0]?.reason || 'No comparable mock yet.',
    practice: rows.filter(item => !sources.includes(item)).slice(0, 5) };
}

function receptive(rows: ExamAttempt[], skill: ExamSkill, track: ExamTrack) {
  const evidence = examEvidence(rows, skill, track);
  const first = evidence.find(entry => entry.band !== null);
  return summary(evidence, first ? [first] : [], first?.band ?? null, 'Independent mock', 'Choose a new mock', '/' + skill);
}

function reportError(s: Attempt, a: AssessmentRecord | undefined, conflict: boolean, track: ExamTrack) {
  if (conflict || (a && s.assessmentId && a.id !== s.assessmentId)) return 'Conflicting feedback. Review the original.';
  if (s.parentSessionId || s.attemptKind !== 'original') return 'Rewrite or retake.';
  if (!a || !isBandScore(a.overall)) return 'External feedback is missing.';
  if (!time(s.date) || time(a.date) < time(s.date) || !a.id || !s.questionId || a.skill !== s.skill ||
    a.questionId !== s.questionId || !normalizedScript(s.essay) || normalizedScript(a.candidateResponse) !== normalizedScript(s.essay) ||
    !linkedFeedback(a, s)) return 'Feedback could not be verified against the original.';
  if (!s.planId || !s.mockEvidence || s.practiceMode !== 'timed' || a.practiceMode !== s.practiceMode) return 'A single exercise cannot establish a complete mock.';
  if (s.mockEvidence.track !== track) return 'Different or unknown test category.';
  if (s.skill === 'writing') return s.mockEvidence.stage !== s.type || String(a.task).replace(/^Task /, '') !== s.type
    ? 'The writing task does not match.' : '';
  if (!s.audioId || !hasAudioPronunciationScore(a)) return 'Pronunciation needs audio-based feedback.';
  return s.mockEvidence.stage !== s.part || String(a.part) !== s.part || !s.promptKey ||
    !Array.isArray(s.mockEvidence.promptKeys) || !s.mockEvidence.promptKeys.includes(s.promptKey) ? 'Speaking prompt coverage is unknown.' : '';
}

function productive(state: Partial<StudyState>, skill: 'writing' | 'speaking', track: ExamTrack) {
  const bindings = new Map<string, string>();
  const reports = new Map<string, AssessmentRecord>();
  const conflicts = new Set<string>();
  for (const a of state.assessments || []) {
    if (!a?.sessionId) continue;
    const previous = bindings.get(a.id);
    if (previous && previous !== a.sessionId) {
      conflicts.add(previous);
      conflicts.add(a.sessionId);
    }
    bindings.set(a.id, a.sessionId);
    const old = reports.get(a.sessionId);
    if (old && (old.id !== a.id || JSON.stringify(old) !== JSON.stringify(a))) conflicts.add(a.sessionId);
    reports.set(a.sessionId, a);
  }
  const groups = new Map<string, { session: Attempt; row: Evidence }[]>();
  const entries: Evidence[] = [];
  const writing = skill === 'writing';
  const sessions = new Map<string, Attempt>();
  for (const s of state.sessions || []) {
    if (!s?.id || s.skill !== skill) continue;
    if (sessions.has(s.id) && JSON.stringify(sessions.get(s.id)) !== JSON.stringify(s)) conflicts.add(s.id);
    sessions.set(s.id, s);
  }
  for (const s of sessions.values()) {
    const a = reports.get(s.id);
    const reason = reportError(s, a, conflicts.has(s.id), track);
    const row: Evidence = { id: s.id, date: s.date, track: trackOf(s.mockEvidence?.track), reason,
      label: (writing ? 'Task ' + s.type : 'Part ' + s.part), band: reason ? null : Number(a!.overall),
      link: a ? '/review/' + encodeURIComponent(a.id) : '/review?skill=' + skill };
    entries.push(row);
    if (!s.planId || !s.mockEvidence) continue;
    const group = groups.get(s.planId) ?? [];
    group.push({ session: s, row });
    groups.set(s.planId, group);
  }
  let sources: Evidence[] = [];
  let band: number | null = null;
  for (const group of groups.values()) {
    const stages = writing ? ['1','2'] : ['1','2','3'];
    const parts = stages.map(stage => group.filter(g => g.session.mockEvidence?.stage === stage));
    // A single plan can be resumed over several days. Only group a bounded sitting.
    const dates = group.map(g => time(g.session.date));
    if (Math.max(...dates) - Math.min(...dates) > 4 * 3600_000) {
      for (const {row} of group) row.reason ||= 'Stages more than four hours apart are separate practice.';
      continue;
    }
    if (parts.slice(1).some((part,i) => part.some(next => parts[i].some(previous => time(next.row.date) < time(previous.row.date))))) {
      for (const {row} of group) row.reason ||= 'The stage dates are out of order.';
      continue;
    }
    const complete = (!writing || new Set(group.map(g => g.session.questionId)).size === 2) && group.every(g => g.row.band !== null) && parts.every(part => {
      if (writing) return part.length === 1;
      const keys = part[0]?.session.mockEvidence?.promptKeys;
      return keys?.length && keys.length === part.length && new Set(keys).size === keys.length &&
        keys.every(k => part.some(g => g.session.promptKey === k && g.session.questionId === part[0].session.questionId &&
          JSON.stringify(g.session.mockEvidence?.promptKeys) === JSON.stringify(keys)));
    });
    if (!complete) {
      for (const { row } of group) row.reason ||= writing ? 'Both assessed tasks are needed.' : 'All three assessed parts are needed.';
      continue;
    }
    const rows = group.map(g => g.row).sort(latest);
    if (sources.length && latest(rows[0], sources[0]) >= 0) continue;
    sources = rows;
    const means = parts.map(part => part.reduce((sum, g) => sum + g.row.band!, 0) / part.length);
    band = writing ? weightedWritingBand(means[0], means[1]).band : roundOverallBand(means);
  }
  return summary(entries.sort(latest), sources, band, writing ? 'Two tasks · 1:2 weighting' : 'Three parts · audio assessed',
    writing ? 'Review both tasks' : 'Review the three parts', '/review?skill=' + skill);
}

export function computeIeltsReadiness(rawState: Record<string, unknown>, now?: Date | string | number) {
  const state = rawState as Partial<StudyState>;
  const settings = state.settings;
  const track: ExamTrack = settings?.examTrack === 'general-training' ? 'general-training' : 'academic';
  const listening = receptive(state.examAttempts || [], 'listening', track);
  const reading = receptive(state.examAttempts || [], 'reading', track);
  const writing = productive(state, 'writing', track);
  const speaking = productive(state, 'speaking', track);
  const skills = { listening, reading, writing, speaking };
  const bands = Object.values(skills).map(s => s.band).filter((n): n is number => n !== null);
  const overallBand = bands.length === 4 ? roundOverallBand(bands) : null;
  const targetBand = isBandScore(settings?.targetBand) && Number(settings?.targetBand) >= 1 ? Number(settings?.targetBand) : null;
  const taskBand = (n: number) => writing.sources.find(s => s.label === 'Task ' + n)?.band ?? null;
  return { track, skills, overallBand, overallEstimated: overallBand !== null, targetBand,
    writingBreakdown: { task1Band: taskBand(1), task2Band: taskBand(2), estimated: writing.estimated },
    gap: overallBand !== null && targetBand !== null ? overallBand - targetBand : null,
    daysUntilExam: daysUntilExam(settings?.examDate, now) };
}
