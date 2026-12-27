import type { ExamSkill } from '../../src/domain/exam/types';

export function fullMock(skill: ExamSkill, id: string, score = 30, day = 1) {
  const sectionIds = Array.from({length: skill === 'reading' ? 3 : 4}, (_, i) => id + '-section-' + i);
  const questionSnapshot = Array.from({length: 40}, (_, i) => ({
    id: id + '-' + i, skill, sectionId: sectionIds[Math.floor(i * sectionIds.length / 40)], number: i + 1,
    paperId: id, type: 'single', answer: 'A', provenance: { sourceVersion: 'fixture', contentHash: 'synthetic' },
  }));
  return { id, skill, mode: 'mock', status: 'completed', sourceId: id, sectionIds, questionSnapshot,
    startedAt: new Date(Date.UTC(2026, 8, day, 9)).toISOString(), completedAt: new Date(Date.UTC(2026, 8, day, 10)).toISOString(),
    hintsEnabled: false, checkedQuestionIds: [], answerRevealed: false, examTrack: 'academic', contentVersion: 'fixture',
    total: 40, score, results: Object.fromEntries(questionSnapshot.map((q,i) => [q.id, i < score])),
    earnedPoints: Object.fromEntries(questionSnapshot.map((q,i) => [q.id, Number(i < score)])) };
}

export function measurement() {
  const sessions = ['w1','w2','s1','s2','s3'].map(id => {
    const speaking = id[0] === 's';
    return { id, questionId: 'question-' + id, skill: speaking ? 'speaking' : 'writing', date: '2026-09-01T13:00:00Z',
      practiceMode: 'timed', attemptKind: 'original', planId: id[0], type: id[1], part: speaking ? id[1] : '',
      essay: 'Original ' + id, assessmentId: 'feedback-' + id, mockEvidence: { stage: id[1], track: 'academic',
        promptKeys: speaking ? [id] : undefined }, promptKey: speaking ? id : undefined, audioId: speaking ? 'audio-' + id : undefined };
  });
  return { settings: { examTrack: 'academic', targetBand: '7.5' }, sessions,
    assessments: sessions.map(s => ({ id: s.assessmentId, contentHash: s.assessmentId, sessionId: s.id, questionId: s.questionId, skill: s.skill, task: 'Task ' + s.type,
      part: s.part, candidateResponse: s.essay, practiceMode: s.practiceMode, overall: '7', date: '2026-09-02T10:00:00Z',
      audioAssessed: !!s.audioId, criteria: [{ name: 'Pronunciation', score: '7' }] })),
    examAttempts: [fullMock('reading','reading-1'), fullMock('listening','listening-1')] };
}
