import { assessmentSkill, isBandScore, overallIsEstimated } from './assessment';
import { rawScoreToBand, roundOverallBand, weightedWritingBand } from './exam/scoring';
import type { ExamAttempt, ExamSkill } from './exam/types';
import { planningEvidenceView } from './planningEvidence';
import type { ExamTrack } from './state';
import { daysUntilExam } from './utils';

export type SkillReadiness = {
  band: number | null;
  estimated: boolean;
  sourceLabel: string;
};

export type IeltsReadiness = {
  track: ExamTrack;
  skills: {
    listening: SkillReadiness;
    reading: SkillReadiness;
    writing: SkillReadiness;
    speaking: SkillReadiness;
  };
  writingBreakdown: {
    task1Band: number | null;
    task2Band: number | null;
    estimated: boolean;
  };
  overallBand: number | null;
  overallEstimated: boolean;
  targetBand: number | null;
  gap: number | null;
  daysUntilExam: number | null;
};

type ReadinessSessionRow = {
  id: string;
  skill?: string;
  type?: string | number;
  part?: string | number;
  date?: string;
};

type ReadinessAssessmentRow = {
  id: string;
  sessionId?: string | null;
  skill?: string;
  task?: string | number;
  date?: string;
  overall?: string | number;
  criteria?: { name: string; score: string }[];
  inventedPronunciation?: boolean;
};

function compareIsoDesc(left?: string, right?: string): number {
  const rightMs = right ? Date.parse(right) : 0;
  const leftMs = left ? Date.parse(left) : 0;
  return (Number.isFinite(rightMs) ? rightMs : 0) - (Number.isFinite(leftMs) ? leftMs : 0);
}

function receptiveReadiness(
  attempts: ExamAttempt[],
  skill: ExamSkill,
  track: ExamTrack,
): SkillReadiness {
  const completed = attempts
    .filter(
      attempt =>
        attempt &&
        attempt.skill === skill &&
        attempt.status === 'completed' &&
        typeof attempt.score === 'number' &&
        typeof attempt.total === 'number' &&
        attempt.total > 0,
    )
    .slice()
    .sort((left, right) =>
      compareIsoDesc(
        left.completedAt || left.updatedAt || left.startedAt,
        right.completedAt || right.updatedAt || right.startedAt,
      ),
    );

  const unassisted = completed.find(attempt => !attempt.answerRevealed);
  if (unassisted) {
    const converted = rawScoreToBand(unassisted.score!, skill, track, unassisted.total!);
    return {
      band: converted.band,
      estimated: converted.estimated,
      sourceLabel: unassisted.mode === 'mock'
        ? (converted.estimated ? 'Latest unassisted mock (estimated)' : 'Latest unassisted mock')
        : (converted.estimated ? 'Latest unassisted practice (estimated)' : 'Latest unassisted practice'),
    };
  }

  const supported = completed[0];
  if (supported) {
    const converted = rawScoreToBand(supported.score!, skill, track, supported.total!);
    return {
      band: converted.band,
      estimated: true,
      sourceLabel: 'Answer-checked practice (estimated)',
    };
  }

  return {
    band: null,
    estimated: false,
    sourceLabel: 'No completed attempt yet',
  };
}

export function computeIeltsReadiness(
  rawState: Record<string, unknown>,
  now?: Date | string | number,
): IeltsReadiness {
  const state = planningEvidenceView(rawState || {});
  const settings = (state.settings && typeof state.settings === 'object' ? state.settings : {}) as {
    examTrack?: string;
    targetBand?: unknown;
    examDate?: string;
  };
  const track: ExamTrack = settings.examTrack === 'general-training' ? 'general-training' : 'academic';

  const attempts = (Array.isArray(state.examAttempts) ? state.examAttempts : []) as ExamAttempt[];
  const listening = receptiveReadiness(attempts, 'listening', track);
  const reading = receptiveReadiness(attempts, 'reading', track);

  const sessions = (Array.isArray(state.sessions) ? state.sessions : []) as ReadinessSessionRow[];
  const sessionsById = new Map<string, ReadinessSessionRow>(sessions.map(session => [session.id, session]));
  const assessments = (Array.isArray(state.assessments) ? state.assessments : []) as ReadinessAssessmentRow[];

  const writingAssessments = assessments
    .filter(item => item && assessmentSkill(state, item) === 'writing' && isBandScore(item.overall))
    .slice()
    .sort((left, right) => compareIsoDesc(left.date, right.date));

  let task1Band: number | null = null;
  let task2Band: number | null = null;
  for (const item of writingAssessments) {
    const linked = item.sessionId ? sessionsById.get(item.sessionId) : undefined;
    const taskRaw = String(linked?.type ?? item.task ?? '').replace(/^Task\s*/i, '').trim();
    if (taskRaw === '1' && task1Band === null) task1Band = Number(item.overall);
    if (taskRaw === '2' && task2Band === null) task2Band = Number(item.overall);
    if (task1Band !== null && task2Band !== null) break;
  }

  let writing: SkillReadiness;
  let writingEstimated = false;
  if (task1Band !== null || task2Band !== null) {
    const weighted = weightedWritingBand(task1Band, task2Band);
    writingEstimated = weighted.estimated;
    writing = {
      band: weighted.band,
      estimated: weighted.estimated,
      sourceLabel: task1Band !== null && task2Band !== null
        ? 'Task 1 (1/3) + Task 2 (2/3)'
        : task1Band !== null
          ? 'Task 1 only (estimated)'
          : 'Task 2 only (estimated)',
    };
  } else if (writingAssessments[0]) {
    writingEstimated = true;
    writing = {
      band: Number(writingAssessments[0].overall),
      estimated: true,
      sourceLabel: 'Latest writing feedback (estimated)',
    };
  } else {
    writing = {
      band: null,
      estimated: false,
      sourceLabel: 'No assessed writing yet',
    };
  }

  const speakingAssessments = assessments
    .filter(item => item && assessmentSkill(state, item) === 'speaking' && isBandScore(item.overall))
    .slice()
    .sort((left, right) => compareIsoDesc(left.date, right.date));

  const latestSpeaking = speakingAssessments[0];
  const speaking: SkillReadiness = latestSpeaking
    ? {
        band: Number(latestSpeaking.overall),
        estimated: overallIsEstimated(latestSpeaking),
        sourceLabel: overallIsEstimated(latestSpeaking)
          ? 'Latest speaking feedback (estimated)'
          : 'Latest speaking feedback',
      }
    : {
        band: null,
        estimated: false,
        sourceLabel: 'No assessed speaking yet',
      };

  const presentBands = [listening.band, reading.band, writing.band, speaking.band].filter(
    (band): band is number => band !== null && Number.isFinite(band),
  );
  const overallBand = roundOverallBand(presentBands);
  const overallEstimated = presentBands.length > 0 && (
    presentBands.length < 4 || listening.estimated || reading.estimated || writing.estimated || speaking.estimated
  );

  const rawTarget = settings.targetBand;
  const parsedTarget = rawTarget === '' || rawTarget === null || rawTarget === undefined ? NaN : Number(rawTarget);
  const targetBand = Number.isFinite(parsedTarget) && parsedTarget >= 1 && parsedTarget <= 9 ? parsedTarget : null;
  const gap = overallBand !== null && targetBand !== null
    ? Math.round((overallBand - targetBand) * 10) / 10
    : null;

  return {
    track,
    skills: { listening, reading, writing, speaking },
    writingBreakdown: { task1Band, task2Band, estimated: writingEstimated },
    overallBand,
    overallEstimated,
    targetBand,
    gap,
    daysUntilExam: daysUntilExam(settings.examDate, now),
  };
}
