import { useEffect } from 'react';
import { practiceOrigin } from '../guides/practiceOrigin';
import { Link, useLocation, useParams } from 'react-router-dom';
import { changedSpan } from '../../components/changedSpan';
import { hasAudioPronunciationScore } from '../../domain/assessment';
import { reconstructAssessmentMarkdown, isBandScore } from '../../domain';
import { focusedWriting, linkedFeedback, matchesWritingExcerpt, usableCorrection, writingErrorMatchesSource } from '../../domain/writingFeedback';
import type { Attempt } from '../../domain/state';
import { lessonLabel, questionLesson } from '../writing/lessonMatch';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useModal, type VocabularySeed } from '../../context/ModalContext';
import '../../styles/review.css';
import '../../styles/assessment.css';
import '../../styles/stories.css';
import { displayName, formatDate, vocabularyLabels, markdownLines, sessionSkill } from '../../lib/format';
import { StateMessage } from '../../components/AsyncState';
import { SessionAudioPlayer } from '../../components/SessionAudioPlayer';
import { ArrowRight, Download, ArrowLeft, RotateCcw } from 'lucide-react';
import { exportAttemptRequest } from './assessmentRequest';

function Lines({ text }: { text: string }) {
  const lines = markdownLines(text);
  return (
    <>
      {lines.map((line, index) => (
        <span key={index}>
          {line}
          {index < lines.length - 1 ? <br /> : null}
        </span>
      ))}
    </>
  );
}

function recheck(tag: string, task: string) {
  if (/^GRA/.test(tag)) return 'Read the whole sentence aloud. Check the verb, the subject and where each clause ends.';
  if (/^LR/.test(tag)) return 'Check the meaning and the words around the change. Can you express the same idea naturally another way?';
  if (/^CC/.test(tag)) return 'Read the sentences on either side. Is the connection clear even without a linking phrase?';
  return task === '1'
    ? 'Check the change against the visual. Does it preserve the key feature, comparison or sequence?'
    : 'Compare your sentence with the question. Does it explain how the evidence supports your point?';
}

export function AssessmentDetailPage() {
  const { id } = useParams();
  const fb = useCoreFieldbook();
  const { setEditingVocabularyId, setVocabularySeed, openModal } = useModal();
  const assessment = fb.state.assessments.find((item) => item.id === id);
  const location = useLocation();
  const { hash } = location;
  const reportId = assessment?.id;
  useEffect(() => {
    if (reportId && location.state?.practiceFocus === 'speaking') document.getElementById('speak-reason')?.focus();
    if (reportId && /^#edit-\d+$/.test(hash)) document.getElementById(hash.slice(1))?.focus();
  }, [hash, reportId, location.state]);
  if (!assessment) {
    return (
      <section className="view active">
        <StateMessage title="This score report isn't in your account" message="It may have been deleted or saved under another account.">
          <Link className="btn line" to="/review">
            <ArrowLeft size={16} aria-hidden="true" />Back to review
          </Link>
        </StateMessage>
      </section>
    );
  }
  const saved = assessment.sessionId ? fb.state.sessions.find((item) => item.id === assessment.sessionId) : null;
  const session = linkedFeedback(assessment, saved) ? saved : null;
  const criteria = Array.isArray(assessment.criteria) ? assessment.criteria.filter(Boolean) : [];
  const estimated =
    (assessment.skill === 'speaking' && !hasAudioPronunciationScore(assessment)) || assessment.inventedPronunciation ||
    criteria.some((item) => /pronunciation/i.test(item.name) && /unscored/i.test(item.score));
  const skillAttr =
    assessment.skill === 'speaking' || (session && session.skill === 'speaking') ? 'speaking' : 'writing';
  const sameQuestion = (item: Attempt) => session && sessionSkill(item) === skillAttr && item.questionId === session.questionId;
  const rewrites = session ? fb.state.sessions.filter(item => item.parentSessionId === session.id && sameQuestion(item)).sort((left, right) => String(left.date).localeCompare(String(right.date))) : [];
  const latestRewrite = rewrites.at(-1);
  const original = session?.parentSessionId ? fb.state.sessions.find(item => item.id === session.parentSessionId && sameQuestion(item)) : null;
  const feedbackFor = (attempt?: Attempt | null) => {
    const report = attempt?.assessmentId && fb.state.assessments.find(item => item.id === attempt.assessmentId);
    return report && linkedFeedback(report, attempt) ? report : null;
  };
  const previous = feedbackFor(original);
  const next = feedbackFor(latestRewrite);
  const writing = skillAttr === 'writing';
  const mode = session?.practiceMode || assessment.practiceMode;
  const focused = writing && focusedWriting(mode, assessment.reviewContractVersion);
  const hasOverall = !focused && isBandScore(assessment.overall);
  const edits = assessment.editRows || [];
  const matching = edits.map(row => !writing || matchesWritingExcerpt(assessment, session, row.original));
  const targets = edits.map((row, i) => writing && session && matching[i] && usableCorrection(row)
    ? fb.state.errors?.find(item => item.id === `${assessment.id}-error-${i}` && writingErrorMatchesSource(item, session, assessment))
    : undefined);
  const open = targets.findIndex(item => item && !item.resolved);
  const index = open >= 0 ? open : edits.findIndex((row, i) => writing && matching[i] && usableCorrection(row) && !targets[i]);
  const focus = edits[index];
  const mistake = targets[index];
  const rewrite = () => session && void fb.startTargetedPractice(session, mistake?.id ?? null);
  const question = session && writing ? fb.state.questions?.find(item => String(item.id) === session.questionId) : null;
  const task = String(session?.type || question?.type || String(assessment.task || '').replace('Task ', ''));
  const matchedLesson = question && task === String(question.type) && questionLesson(question);
  const development = task === '2' && /^TR-DEVELOP/i.test(focus?.tag || '');
  const scope = task === '2' && /^TR-SCOPE$/i.test(focus?.tag || '');
  const lesson = scope ? 'opinion' : development ? 'discussion' : matchedLesson || (task === '1' ? 'line' : 'discussion');
  const practice = new URLSearchParams({ task, lesson, skill: '1', report: assessment.id, edit: String(index) });

  const quickVocabulary = (seed: Omit<VocabularySeed, 'sourceId' | 'sourceType' | 'sessionId' | 'context'>) => {
    setEditingVocabularyId(null);
    setVocabularySeed({ ...seed, sourceId: assessment.id, sourceType: 'assessment', sessionId: session?.id, context: session?.essay });
    openModal('vocabulary');
  };

  return (
    <section className="view active">
      <div className="assessment-page">
        <div className="page-tools">
          <p>{formatDate(assessment.date, true)}</p>
          <Link className="btn line" to={`/review?skill=${skillAttr}`}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to review
          </Link>
        </div>
        <div className="feedback-overview">
          <div><span className="feedback-eyebrow">{skillAttr === 'speaking' ? 'Speaking feedback' : 'Writing feedback'}</span><h2>{session ? displayName(session.name) : assessment.task || 'Assessment'}</h2><p>{focused ? 'Focused exercise' : assessment.task || ''}{estimated ? ' · Pronunciation unscored' : ''}</p></div>
          <div className="feedback-band"><strong>{hasOverall ? assessment.overall : '—'}</strong><span>{hasOverall ? 'Overall band' : 'Exercise feedback'}</span></div>
          <div className="actions"><button type="button" className="btn line" onClick={() => fb.downloadFile(assessment.filename || `assessment-${assessment.id}.md`, assessment.rawText || reconstructAssessmentMarkdown(assessment), 'text/markdown')}><Download size={16} aria-hidden="true" /> Feedback</button>{session ? <button type="button" className="btn primary" onClick={rewrite}><RotateCcw size={16} aria-hidden="true" /> {skillAttr === 'speaking' ? 'Try again' : 'Rewrite'}</button> : null}</div>
        </div>
        {previous && <p><Link to={`/review/${previous.id}`}><ArrowLeft size={15} aria-hidden="true" /> Previous feedback</Link></p>}
        {session && !writing && assessment.skill === 'speaking' && session.questionId === assessment.questionId && <p className="file-hint">
          <Link id="speak-reason" to="/speak/learn?lesson=s-reason"
            state={practiceOrigin('speaking',location.pathname + location.search + hash)}>Practise giving a reason</Link>
          {' '}· Try a follow-up, then return to this response.
        </p>}
        {writing && !session && <p className="file-hint warn-note">This report has no matching saved script. You can still read the original file. Its scores are excluded from writing trends.</p>}
        <div className="assessment-page-layout">
          <article className="assessment-main">
            {session && focus && <section className="review-focus" aria-labelledby="review-focus-title">
              <h3 id="review-focus-title">Revise one passage</h3>
              <p><strong>Your words</strong> “{focus.original}”</p>
              <p><strong>Marker’s concern</strong> {focus.reason}</p>
              <p><strong>One option</strong> “{focus.revised}”</p>
              <p>Use Rewrite to edit a copy in your own words. {recheck(focus.tag, task)}</p>
              {latestRewrite && <a href="#revision-comparison">Compare your versions</a>}
              {['1', '2'].includes(task) && <>
                <p>Once you can explain the change, try another prompt. {development ? 'Develop one reason' : matchedLesson ? 'Suggested lesson' : 'Task example'} · {lessonLabel(task, lesson)}. You can choose a different lesson.</p>
                <Link className="btn line" to={`/write/learn?${practice}`}>Practise a related skill <ArrowRight size={16} aria-hidden="true" /></Link>
              </>}
            </section>}
            <div className="assessment-summary">
              {assessment.inventedPronunciation ? (
                <p className="file-hint warn-note">
                  The file gave a pronunciation score, but there is no audio, so that number was left out.
                </p>
              ) : null}
              {assessment.summary ? (
                <div className="assessment-section">
                  <p>
                    <Lines text={assessment.summary} />
                  </p>
                </div>
              ) : null}
            </div>
            <section className="assessment-section">
              <h3>Assessment criteria</h3>
              <div className="criteria-grid">
                {criteria.map((criterion, index) => {
                  const unscored =
                    /pronunciation/i.test(criterion.name) &&
                    (/unscored/i.test(criterion.score) || estimated);
                  return (
                    <div className="criteria-card" key={index}>
                      <strong>{criterion.name}</strong>
                      <span>{unscored ? 'Not scored (no audio)' : focused && isBandScore(criterion.score) ? 'Focused feedback' : isBandScore(criterion.score) ? `Band ${criterion.score}` : criterion.score}</span>
                      <p>{criterion.evidence}</p>
                    </div>
                  );
                })}
              </div>
            </section>
            <section className="assessment-section">
              <h3>Main problems</h3>
              <div>
                {assessment.priorities ? (
                  <p>
                    <Lines text={assessment.priorities} />
                  </p>
                ) : (
                  <p>Nothing recorded.</p>
                )}
              </div>
            </section>
            <section className="assessment-section">
              <h3>Edits</h3>
              <div>
                {assessment.editRows && assessment.editRows.length ? (
                  <div className="edit-table-wrap" tabIndex={0} role="region" aria-label="Line-by-line edits">
                    <table className="edit-table">
                      <caption className="sr-only">Line-by-line edits</caption>
                      <thead>
                        <tr>
                          <th scope="col">Original</th>
                          <th scope="col">Revision</th>
                          <th scope="col">Why</th>
                          <th scope="col">Tag</th>
                          <th scope="col">Save</th>
                        </tr>
                      </thead>
                      <tbody>
                        {assessment.editRows.map((row, index) => (
                          <tr key={index} id={`edit-${index}`} tabIndex={-1}>
                            <td>{row.original}</td>
                            <td id={`edit-revision-${index}`}>{row.revised}</td>
                            <td>{row.reason}</td>
                            <td>
                              <span className="pill red edit-tag">{row.tag}</span>
                            </td>
                            <td>
                              {matching[index] && (!writing || usableCorrection(row)) ? <button
                                className="btn line"
                                type="button"
                                aria-describedby={`edit-revision-${index}`}
                                onClick={() =>
                                  quickVocabulary({
                                    category: 'phrase',
                                    term: row.revised,
                                    meaning: row.reason,
                                    source: assessment.filename,
                                    skill: skillAttr,
                                  })
                                }
                              >
                                Add
                              </button> : <span>{matching[index] ? 'Incomplete suggestion' : 'Quote not found in the saved script'}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : assessment.editNotes ? (
                  <pre>{assessment.editNotes}</pre>
                ) : (
                  <p>This score file has no line-by-line edits.</p>
                )}
              </div>
            </section>
            <section className="assessment-section">
              <h3>Assessor's example</h3>
              <div>
                {assessment.rewrittenResponse ? (
                  <>
                    {assessment.rewriteTooShort && !focused ? (
                      <p className="file-hint warn-note">
                        The rewrite is only {assessment.rewriteWordCount} words, under the{' '}
                        {assessment.task === 'Task 2' ? 250 : 150}-word minimum, so it is not a full exam answer. Ask
                        for the score again.
                      </p>
                    ) : null}
                    <pre>{assessment.rewrittenResponse}</pre>
                  </>
                ) : assessment.rewriteExample ? (
                  <>
                    <p className="file-hint">
                      This is a short sample from an older score file, not a full rewrite. Request a new score.
                    </p>
                    <pre>{assessment.rewriteExample}</pre>
                  </>
                ) : (
                  <p>This score file has no full rewrite.</p>
                )}
              </div>
            </section>
            <section className="assessment-section">
              <h3>Vocabulary to keep</h3>
              <div>
                {assessment.vocabularySuggestionsList && assessment.vocabularySuggestionsList.length ? (
                  <div className="vocabulary-tags">
                    {assessment.vocabularySuggestionsList.map((item, index) => (
                      <div className="vocabulary-suggestion" key={index}>
                        <div>
                          <span className="pill blue">{vocabularyLabels[item.category] || 'Phrase'}</span>
                          <strong id={`vocab-suggestion-${index}`}>{item.term}</strong>
                          <p>{item.meaning}</p>
                          {item.example ? <small>{item.example}</small> : null}
                        </div>
                        <button
                          className="btn line"
                          type="button"
                          aria-describedby={`vocab-suggestion-${index}`}
                          onClick={() =>
                            quickVocabulary({
                              category: item.category === 'word' || item.category === 'sentence' ? item.category : 'phrase',
                              term: item.term,
                              meaning: item.meaning,
                              example: item.example,
                              tags: (item.tags || []).join('; '),
                              source: assessment.filename,
                              skill: skillAttr,
                            })
                          }
                        >
                          Save
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p>No vocabulary suggestions in this score.</p>
                )}
              </div>
            </section>
            <section className="assessment-section">
              <h3>Next practice</h3>
              <div>
                {assessment.nextExercise ? (
                  <p>
                    <Lines text={assessment.nextExercise} />
                  </p>
                ) : (
                  <p>Nothing recorded.</p>
                )}
              </div>
              {session ? <button type="button" className="btn primary" onClick={rewrite}>{writing && !mistake ? 'Rewrite a copy' : 'Start targeted practice'} <ArrowRight size={16} aria-hidden="true" /></button> : null}
            </section>
            {session && latestRewrite && (
              <section className="assessment-section" id="revision-comparison">
                <h3>Your progress on this task</h3>
                {writing && <>
                  {Date.parse(latestRewrite.date) < Date.parse(assessment.date) &&
                    <p className="file-hint warn-note">This rewrite was saved before this feedback arrived. The comments apply to the original.</p>}
                  <p>{latestRewrite.essay === session.essay
                    ? 'The wording is unchanged.'
                    : 'The highlighted passage spans the first to last change. Check the original concern again before deciding whether the revision works.'}</p>
                </>}
                <div className="rewrite-comparison">
                  <div>
                    <h4>Original attempt</h4><small>{formatDate(session.date, true)} · {session.words} words</small>
                    <pre>{writing ? changedSpan(session.essay, latestRewrite.essay) : session.essay}</pre>
                  </div>
                  <div>
                    <h4>Your latest {writing ? 'rewrite' : 'retake'}</h4><small>{formatDate(latestRewrite.date, true)} · {latestRewrite.words} words</small>
                    <pre>{writing ? changedSpan(latestRewrite.essay, session.essay) : latestRewrite.essay}</pre>
                    {next
                      ? <Link className="btn line" to={`/review/${next.id}`}>View new feedback <ArrowRight size={15} aria-hidden="true" /></Link>
                      : <div className="history-actions">
                        <button type="button" className="btn line" onClick={() => void exportAttemptRequest(fb, latestRewrite)}>
                          <Download size={16} aria-hidden="true" />Request feedback for {writing ? 'rewrite' : 'retake'}
                        </button>
                        <button type="button" className="btn line" onClick={() => fb.openFeedbackImport()}>Import feedback</button>
                      </div>}
                  </div>
                </div>
              </section>
            )}
          </article>
          <aside className="assessment-aside">
            <section>
              <h3>Your script</h3>
              {session && sessionSkill(session) === 'speaking' && session.audioId ? (
                <SessionAudioPlayer audioId={session.audioId} label="Playback" />
              ) : null}
              <pre className="history-copy">
                {session
                  ? session.essay
                  : assessment.skill === 'speaking' || (session && sessionSkill(session) === 'speaking')
                    ? 'This score has no transcript to show.'
                    : 'This score has no essay to show.'}
              </pre>
            </section>
            <details className="raw-details">
              <summary>Show the original score file</summary>
              <pre>{assessment.rawText || reconstructAssessmentMarkdown(assessment)}</pre>
            </details>
          </aside>
        </div>
      </div>
    </section>
  );
}
