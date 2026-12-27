import type { CardInput } from 'ts-fsrs';

export type ExamSkill = 'reading' | 'listening';
export type StudySkill = 'writing' | 'speaking' | ExamSkill;
export type QuestionType = 'gap' | 'single' | 'multiple' | 'true-false' | 'yes-no' | 'matching' | 'heading' | 'map' | 'flow' | 'summary';
export type Provenance = { sourceUrl: string; sourceVersion: string; fetchedAt: string; contentHash: string; authorization: string };
export type ExamPaper = { id: string; book: number; test: number; title: string; provenance: Provenance };
export type ExamSentence = { id: string; text: string; start?: number; end?: number; assetId?: string; alignment: 'source' | 'generated' | 'corrected' | 'unavailable'; questionIds?: string[] };
export type ExamSection = { id: string; paperId: string; skill: ExamSkill; part: number; title: string; questionTypes: QuestionType[]; questionCount: number; assetId?: string; sentences: ExamSentence[]; status: 'ready' | 'incomplete'; provenance: Provenance };
export type ExamPassage = { id: string; sectionId: string; title: string; paragraphs: { id: string; text: string }[]; provenance: Provenance };
export type ExamQuestion = {
  ruleRevision?: '2026-12-r1';
  answerFormat?: 'telephone' | 'postcode' | 'date' | 'range';
  id: string; paperId: string; sectionId: string; skill: ExamSkill; number: number; type: QuestionType; prompt: string; instructions?: string; stimulusHtml?: string; groupTitle?: string; options?: string[]; answer: string | string[]; alternatives?: string[]; maxWords?: number; points?: number; groupId?: string; assetId?: string; explanation?: string; sourceExplanation?: string; evidence?: { start?: number; end?: number; text?: string; paragraphId?: string; sentenceId?: string }; provenance: Provenance };
export type ExamAsset = { id: string; sectionId?: string; paperId: string; kind: 'audio' | 'image'; storagePath: string; sourceUrl: string; duration?: number; provenance: Provenance };
export type ExamCatalog = { schemaVersion: 1; papers: ExamPaper[]; sections: ExamSection[]; passages: ExamPassage[]; questions: ExamQuestion[]; assets: ExamAsset[] };
export type ExamAttempt = {
  /** Exact presentation order for plan recovery without loading question content. */
  questionIds?: string[];
  /** Completeness is independent of key verification or points earned. */
  unansweredQuestionIds?: string[];
  /** Included in total, omitted from results until the source has been verified. */
  pendingQuestionIds?: string[];
  /** Later diagnoses never replace the plan that supplied the original paper. */
  reviewBindings?: { planId: string; reviewedAt: string; questionIds: string[] }[];
  /** A recovered clock anchor does not establish first exposure. */
  startedAtEstimated?: true;
  examTrack?: 'academic' | 'general-training';
  planId?: string; questionSnapshot?: ExamQuestion[]; retryOfAttemptId?: string; id: string; skill: ExamSkill; sourceId: string; sectionIds: string[]; mode: 'practice' | 'mock'; status: 'active' | 'paused' | 'completed' | 'discarded'; discardedAt?: string; responses: Record<string, string | string[]>; evidence: Record<string, string>; keywords: Record<string, string>; errorReasons: Record<string, string>; results?: Record<string, boolean>; earnedPoints?: Record<string, number>; questionTypes?: Record<string, QuestionType>; score?: number; total?: number; startedAt: string; completedAt?: string; updatedAt: string; hintsEnabled?: boolean; elapsedSeconds: number; timeLimitSeconds?: number; answerRevealed?: boolean; checkedQuestionIds?: string[]; contentVersion?: string; audioPosition?: number };
export type IntensiveSession = { planId?: string; id: string; sectionId: string; sentenceId: string; stage: number; gist: string; transcriptInput: string; replayCount: number; listened: boolean; revealed: boolean; dictationResult: 'correct' | 'partial' | 'wrong' | 'pending'; errorReasons: string[]; errorNote?: string; shadowingAudioId?: string; silentShadowing?: boolean; selfRating?: 1 | 2 | 3 | 4 | 5; reviewEnabled?: boolean; nextReviewAt?: string; completedAt?: string; updatedAt: string; speed: number; loop: boolean; correctedStart?: number; correctedEnd?: number; blindReplayDone?: boolean; fsrsCard?: CardInput; graduated?: boolean; graduatedAt?: string; reviewHistory?: IntensiveReviewCycle[]; listeningReviews?: IntensiveListeningReview[] };
export type ExamStore = { examAttempts: ExamAttempt[]; intensiveSessions: IntensiveSession[]; examAnnotations: import('./annotations').ExamAnnotation[] };
export type IntensiveReviewCycle = Pick<IntensiveSession, 'gist' | 'transcriptInput' | 'dictationResult' | 'errorReasons' | 'errorNote' | 'shadowingAudioId' | 'selfRating' | 'completedAt' | 'nextReviewAt'>;

export type IntensiveListeningReview = { reviewedAt: string; selfRating: 1 | 2 | 3 | 4 | 5; nextReviewAt?: string; reviewEnabled?: boolean; planId?: string; graduated?: boolean };
