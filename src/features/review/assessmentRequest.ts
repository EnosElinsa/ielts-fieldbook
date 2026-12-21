import type { Attempt, SpeakingTopic, StudyState, WritingQuestion } from '../../domain/state';
import { accountId } from '../../storage/remote';

type AssessmentRequestContext = {
  ensureQuestionBank?: (skill: 'speaking' | 'writing') => Promise<unknown>;
  stateRef?: { current: Pick<StudyState, 'speakingTopics' | 'questions'> };
  state: Pick<StudyState, 'speakingTopics' | 'questions'>;
  toast?: (message: string) => void;
  buildSpeakingAssessmentRequest: (
    session: Attempt,
    question: Partial<SpeakingTopic>,
    options?: { audioAssessed?: boolean },
  ) => string;
  buildAssessmentRequest: (session: Attempt, question: Partial<WritingQuestion>) => string;
  downloadFile: (filename: string, content: string, mimeType: string) => void;
};

export async function exportAttemptRequest(fb: AssessmentRequestContext, session: Attempt, copy = false) {
  const owner = accountId();
  const speaking = session.skill === 'speaking';
  try {
    await fb.ensureQuestionBank?.(speaking ? 'speaking' : 'writing');
    if (owner !== accountId()) return;
    const state = fb.stateRef?.current || fb.state;
    const question = speaking
      ? state.speakingTopics.find((item) => String(item.id) === String(session.questionId))
      : state.questions.find((item) => String(item.id) === String(session.questionId));
    if (!question) { fb.toast?.('The source question is unavailable.'); return; }
    const request = speaking
      ? (session.audioAssessed
          ? fb.buildSpeakingAssessmentRequest(session, question as Partial<SpeakingTopic>, { audioAssessed: true })
          : fb.buildSpeakingAssessmentRequest(session, question as Partial<SpeakingTopic>))
      : fb.buildAssessmentRequest(session, question as Partial<WritingQuestion>);
    if (!copy) { fb.downloadFile(`ielts-assessment-request-${session.id}.md`, request, 'text/markdown'); return; }
    try { await navigator.clipboard.writeText(request); fb.toast?.('Assessment request copied.'); }
    catch { fb.toast?.('Clipboard unavailable. Download the request instead.'); }
  } catch { fb.toast?.('Could not load the source question. Try again.'); }
}
