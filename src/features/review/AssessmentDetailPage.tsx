// @ts-nocheck
import { Link, useParams } from 'react-router-dom';
import { reconstructAssessmentMarkdown, isBandScore } from '../../domain';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useModal } from '../../context/ModalContext';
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

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

export function AssessmentDetailPage() {
  const { id } = useParams();
  const fb = useCoreFieldbook();
  const { setEditingVocabularyId, setVocabularySeed, openModal } = useModal();
  const assessment = fb.state.assessments.find((item) => item.id === id);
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
  const session = assessment.sessionId ? fb.state.sessions.find((item) => item.id === assessment.sessionId) : null;
  const estimated =
    assessment.inventedPronunciation ||
    (assessment.criteria || []).some((item) => /pronunciation/i.test(item.name) && /unscored/i.test(item.score));
  const skillAttr =
    assessment.skill === 'speaking' || (session && session.skill === 'speaking') ? 'speaking' : 'writing';
  const rewrites = session ? fb.state.sessions.filter((item) => item.parentSessionId === session.id).slice().sort((left, right) => String(left.date).localeCompare(String(right.date))) : [];
  const latestRewrite = rewrites.at(-1);
  const original = session?.parentSessionId ? fb.state.sessions.find(item => item.id === session.parentSessionId) : null;
  const hasOverall = isBandScore(assessment.overall);

  const quickVocabulary = (seed) => {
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
          <div><span className="feedback-eyebrow">{skillAttr === 'speaking' ? 'Speaking feedback' : 'Writing feedback'}</span><h2>{session ? displayName(session.name) : assessment.task || 'Assessment'}</h2><p>{['overview', 'outline', 'compare', 'body'].includes(assessment.practiceMode) ? 'Focused exercise' : assessment.task || ''}{estimated ? ' · Pronunciation unscored' : ''}</p></div>
          <div className="feedback-band"><strong>{hasOverall ? assessment.overall : '—'}</strong><span>{hasOverall ? 'Overall band' : 'Exercise feedback'}</span></div>
          <div className="actions"><button type="button" className="btn line" onClick={() => fb.downloadFile(assessment.filename || `assessment-${assessment.id}.md`, assessment.rawText || reconstructAssessmentMarkdown(assessment), 'text/markdown')}><Download size={16} aria-hidden="true" /> Feedback</button>{session ? <button type="button" className="btn primary" onClick={() => void fb.startTargetedPractice(session)}><RotateCcw size={16} aria-hidden="true" /> {skillAttr === 'speaking' ? 'Try again' : 'Rewrite'}</button> : null}</div>
        </div>
        {original?.assessmentId && <p><Link to={`/review/${original.assessmentId}`}><ArrowLeft size={15} aria-hidden="true" /> Previous feedback</Link></p>}
        <div className="assessment-page-layout">
          <article className="assessment-main">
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
                {(assessment.criteria || []).map((criterion, index) => {
                  const unscored =
                    /pronunciation/i.test(criterion.name) &&
                    (/unscored/i.test(criterion.score) || assessment.inventedPronunciation);
                  return (
                    <div className="criteria-card" key={index}>
                      <strong>{criterion.name}</strong>
                      <span>{unscored ? 'Not scored (no audio)' : `Band ${criterion.score}`}</span>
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
                          <tr key={index}>
                            <td>{row.original}</td>
                            <td id={`edit-revision-${index}`}>{row.revised}</td>
                            <td>{row.reason}</td>
                            <td>
                              <span className="pill red edit-tag">{row.tag}</span>
                            </td>
                            <td>
                              <button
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
                              </button>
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
                    {assessment.rewriteTooShort ? (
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
                              category: item.category,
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
              {session ? <button type="button" className="btn primary" onClick={() => void fb.startTargetedPractice(session)}>Start targeted practice <ArrowRight size={16} aria-hidden="true" /></button> : null}
            </section>
            {session && latestRewrite ? <section className="assessment-section"><h3>Your progress on this task</h3><div className="rewrite-comparison"><div><h4>Original attempt</h4><small>{formatDate(session.date, true)} · {session.words} words</small><pre>{session.essay}</pre></div><div><h4>Your latest {skillAttr === 'speaking' ? 'retake' : 'rewrite'}</h4><small>{formatDate(latestRewrite.date, true)} · {latestRewrite.words} words</small><pre>{latestRewrite.essay}</pre>{latestRewrite.assessmentId ? <Link className="btn line" to={`/review/${latestRewrite.assessmentId}`}>View new feedback <ArrowRight size={15} aria-hidden="true" /></Link> : <div className="history-actions"><button type="button" className="btn line" onClick={() => void exportAttemptRequest(fb, latestRewrite)}><Download size={16} aria-hidden="true" />Request feedback for {skillAttr === 'speaking' ? 'retake' : 'rewrite'}</button><button type="button" className="btn line" onClick={() => fb.openFeedbackImport()}>Import feedback</button></div>}</div></div></section> : null}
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
