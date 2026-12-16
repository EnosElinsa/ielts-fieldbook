// @ts-nocheck
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { speakingCoverage } from '../../domain';
import { speakingPrompts } from '../../domain/speaking';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useDraftStatus } from '../../context/DraftStatusContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import '../../styles/desk.css';
import '../../styles/speaking.css';
import '../../styles/stories.css';

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}
import { useSpeakingSample, SpeakingSampleStatus } from './useSpeakingSample';
import { coverageClass, coverageLabel } from '../../lib/format';
import { Empty, FilterMenu } from '../../components/ui';
import { accountId } from '../../storage/remote';

function SampleBlock({ topic, part }) {
  const wanted = String(part || topic.part);
  const hint = (
    <p className="file-hint">Use this example to plan your own answer. In Part 2, speak for 1–2 minutes.</p>
  );
  if (wanted === '1') {
    const items = (topic.questions || [])
      .map((question, index) => {
        const answer = (topic.samples || [])[index];
        return answer ? (
          <div className="sample-qa" key={index}>
            <strong>
              {index + 1}. {question}
            </strong>
            <p>{answer}</p>
          </div>
        ) : null;
      })
      .filter(Boolean);
    if (!items.length) return null;
    return (
      <details className="sample-answers">
        <summary>Show a sample answer</summary>
        {hint}
        {items}
      </details>
    );
  }
  if (wanted === '3') {
    const items = (topic.part3 || [])
      .map((question, index) => {
        const answer = (topic.part3Samples || [])[index];
        return answer ? (
          <div className="sample-qa" key={index}>
            <strong>
              {index + 1}. {question}
            </strong>
            <p>{answer}</p>
          </div>
        ) : null;
      })
      .filter(Boolean);
    if (!items.length) return null;
    return (
      <details className="sample-answers">
        <summary>Show Part 3 samples</summary>
        {hint}
        {items}
      </details>
    );
  }
  if (!topic.sampleAnswer && !(topic.sampleNotes && topic.sampleNotes.length)) return null;
  return (
    <details className="sample-answers">
      <summary>Show a sample answer</summary>
      {hint}
      {topic.sampleNotes && topic.sampleNotes.length ? (
        <div className="sample-qa">
          <strong>Sample one-minute notes</strong>
          <ul>
            {topic.sampleNotes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {topic.sampleAnswer ? (
        <div className="sample-qa">
          <strong>Sample one-to-two-minute answer</strong>
          <p>{topic.sampleAnswer}</p>
        </div>
      ) : null}
    </details>
  );
}

function safeSpeakingReturnTo(raw: string | null): string {
  if (!raw || /[\r\n]/.test(raw) || raw.includes('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    return '/speak/questions';
  }
  return raw === '/speak/questions' || raw.startsWith('/speak/questions?') || raw.startsWith('/speak/questions#')
    ? raw
    : '/speak/questions';
}

export function SpeakingTopicPage() {
  const { id } = useParams();
  const fb = useCoreFieldbook();
  const { draftSaveStatus } = useDraftStatus();
  const { toast } = useToast();
  const { openModal, setEditingStoryId, setStoryPresetTopicIds } = useModal();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const backTo = safeSpeakingReturnTo(params.get('returnTo'));
  const [attachStoryId, setAttachStoryId] = useState('');
  const [attaching, setAttaching] = useState(false);
  const attachLock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const topic =
    fb.state.speakingTopics.find((t) => String(t.id) === String(id)) ||
    null;
  const sampleStatus = useSpeakingSample(topic?.id);

  if (!topic) {
    return (
      <section className="view active">
        <Empty message={fb.state.speakingTopics.length ? 'Speaking question not found.' : 'The speaking bank did not load.'} />
        <Link className="btn line" to={backTo}>
          <ArrowLeft size={16} aria-hidden="true" />Back to questions
        </Link>
      </section>
    );
  }

  const statusValue = speakingCoverage(fb.state, topic.id);
  const isPart2 = Number(topic.part) === 2;
  const topicPrompt = speakingPrompts(topic, String(topic.part))[0] || null;
  const notePromptKey = topicPrompt?.promptKey;
  const draft = fb.speakingDraft(topic.id, notePromptKey);
  const saveStatus = draftSaveStatus?.(topic.id, notePromptKey) || 'saved';
  const notesStatusLabel = saveStatus === 'failed' || saveStatus === 'error' ? 'Notes could not be saved.' : saveStatus === 'unsaved' ? 'Notes have unsaved changes.' : saveStatus === 'pending' ? 'Waiting to save notes...' : saveStatus === 'saving' ? 'Saving notes...' : saveStatus === 'saved' ? 'Notes saved.' : 'Autosave enabled.';
  const stories = isPart2 ? (fb.state.stories || []).filter((story) => (story.topicIds || []).includes(topic.id)) : [];

  return (
    <section className="view active">
      <div className="page-tools topic-page-head">
        <div className="page-title-row">
          <h2>{topic.title}</h2>
          <span className={`pill ${Number(topic.part) === 1 ? 'blue' : 'red'}`}>Part {topic.part}</span>
          <span className={`pill ${coverageClass(statusValue)}`}>{coverageLabel(statusValue)}</span>
          {topic.incomplete ? <span className="pill">Incomplete</span> : null}
        </div>
        <Link className="btn line" to={backTo}>
          <ArrowLeft size={16} aria-hidden="true" />Back to questions
        </Link>
      </div>
      <div className="split">
        <div className="panel">
          {Number(topic.part) === 1 ? (
            <ol className="prompt-body">
              {(topic.questions || []).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
          ) : (
            <>
              <div className="cue-card">
                <strong>{topic.cueCard || topic.title}</strong>
                {topic.bullets && topic.bullets.length ? (
                  <ul>
                    {topic.bullets.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
              {topic.part3 && topic.part3.length ? (
                <>
                  <h3 className="mt-16">Part 3</h3>
                  <ol className="prompt-body">
                    {topic.part3.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ol>
                </>
              ) : null}
            </>
          )}
          <SampleBlock topic={topic} />
          <SpeakingSampleStatus {...sampleStatus} />
          {Number(topic.part) === 2 ? <SampleBlock topic={topic} part="3" /> : null}
          <p className="file-hint">Candidates reported this topic. It is not an official paper. No recording.</p>
        </div>
        <div className="panel">
          {isPart2 ? (
            <>
              <h3>Stories</h3>
              {stories.length ? (
                stories.map((story) => (
                  <div className="linked-story" key={story.id}>
                    <h4>{story.title || 'Untitled story'}</h4>
                    <p>{[story.people, story.place, story.time].filter(Boolean).join(' · ') || 'No notes yet'}</p>
                    <div className="topic-actions">
                      <button
                        className="btn line"
                        type="button"
                        onClick={() => {
                          setEditingStoryId(story.id);
                          setStoryPresetTopicIds([]);
                          openModal('story');
                        }}
                      >
                        Edit
                      </button>
                      <button
                        className="btn primary"
                        type="button"
                        onClick={() => fb.startSpeakingPractice(topic.id, '2', story.id)}
                      >
                        Practise with this
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="empty">No story for this topic yet.</div>
              )}
              <div className="story-attach">
                <span className="story-attach-label" aria-hidden="true">Linked story</span>
                <div className="topic-actions">
                  <FilterMenu
                    label="Linked story"
                    value={attachStoryId}
                    onChange={setAttachStoryId}
                    options={[
                      { value: '', label: (fb.state.stories || []).length ? 'No story linked' : 'No stories yet' },
                      ...(fb.state.stories || []).map((story) => ({
                        value: story.id,
                        label: story.title || 'Untitled story',
                      })),
                    ]}
                  />
                  <button
                    className="btn line"
                    type="button"
                    disabled={!fb.state.stories.length || attaching}
                    onClick={async () => {
                      if (!isPart2 || attachLock.current) return;
                      if (!attachStoryId) {
                        toast('Choose a story first.');
                        return;
                      }
                      const attachOwner = accountId();
                      attachLock.current = true;
                      setAttaching(true);
                      try {
                        const draftState = structuredClone(fb.stateRef.current);
                        const story = (draftState.stories || []).find((item) => item.id === attachStoryId);
                        if (!story) return;
                        fb.updateStory(draftState, story.id, {
                          topicIds: Array.from(new Set((story.topicIds || []).concat([topic.id]))),
                        });
                        const saved = await fb.persistNow(draftState, { collections: ['stories'] });
                        if (!mounted.current || accountId() !== attachOwner) return;
                        if (saved) toast('Added to this topic.');
                      } finally {
                        attachLock.current = false;
                        if (mounted.current) setAttaching(false);
                      }
                    }}
                  >
                    Add to this topic
                  </button>
                  <button
                    className="btn line"
                    type="button"
                    onClick={() => {
                      setEditingStoryId(null);
                      setStoryPresetTopicIds([topic.id]);
                      openModal('story');
                    }}
                  >
                    Write one for this topic
                  </button>
                </div>
              </div>
            </>
          ) : null}
          <h3 className="topic-notes-title">Notes</h3>
          <textarea
            className="notes-area"
            aria-label="Topic notes"
            placeholder="Notes for this question"
            value={draft.notes}
            onChange={(e) => {
              fb.setSpeakingDraft(topic.id, { ...(topicPrompt || {}), notes: e.target.value });
              fb.scheduleDraftPersist();
            }}
          />
          <p className="file-hint" role="status">
            {notesStatusLabel}{' '}
            {(saveStatus === 'failed' || saveStatus === 'error') ? (
              <button
                className="btn text"
                type="button"
                onClick={() => void (fb.flushDraftPersist?.() ?? fb.persistNow(undefined, { collections: ['drafts'] }))}
              >
                Retry save
              </button>
            ) : null}
          </p>
          <div className="topic-actions">
            {Number(topic.part) === 1 ? (
              <button className="btn primary" type="button" onClick={() => fb.startSpeakingPractice(topic.id, '1')}>
                Practise Part 1
              </button>
            ) : (
              <>
                <button className="btn primary" type="button" onClick={() => fb.startSpeakingPractice(topic.id, '2')}>
                  Practise Part 2
                </button>
                <button className="btn line" type="button" onClick={() => fb.startSpeakingPractice(topic.id, '3')}>
                  Practise Part 3
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
