// @ts-nocheck
import { useEffect, useRef, useState } from 'react';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { ModalFrame } from '../../components/ModalFrame';
import { SaveFailure } from '../../components/SaveFailure';
import * as remoteModule from '../../storage/remote';
import { accountId } from '../../storage/remote';

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

function cloneStoriesScope<T extends Record<string, any>>(state: T): T {
  let remoteClone: typeof remoteModule.cloneCollections | undefined;
  try {
    remoteClone = 'cloneCollections' in remoteModule ? remoteModule.cloneCollections : undefined;
  } catch {
    remoteClone = undefined;
  }
  if (remoteClone) return remoteClone(state, ['stories', 'plans', 'settings']);
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
  for (const key of ['stories', 'plans', 'settings']) {
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      Object.defineProperty(next, key, {
        value: structuredClone(state[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return next;
}

export function StoryModal() {
  const fb = useCoreFieldbook();
  const { modal, editingStoryId, storyPresetTopicIds, setEditingStoryId, closeModal } = useModal();
  const { toast } = useToast();
  const open = modal === 'story';
  const editing = editingStoryId
    ? (fb.state.stories || []).find((item) => item.id === editingStoryId)
    : null;
  const topicsLoaded = (fb.state.speakingTopics || []).length > 0;
  const part2 = (fb.state.speakingTopics || []).filter((topic) => Number(topic.part) === 2);
  const part2IdSet = new Set(part2.map((topic) => String(topic.id)));
  const filterPart2TopicIds = (ids) => {
    const list = Array.isArray(ids) ? ids : [];
    return topicsLoaded ? list.filter((id) => part2IdSet.has(String(id))) : list;
  };
  const [title, setTitle] = useState('');
  const [people, setPeople] = useState('');
  const [place, setPlace] = useState('');
  const [time, setTime] = useState('');
  const [event, setEvent] = useState('');
  const [feeling, setFeeling] = useState('');
  const [tags, setTags] = useState('');
  const [topicIds, setTopicIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false); const mounted = useRef(true);
  const pendingId = useRef<string | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (!open) return;
    lock.current = false;
    setSaving(false);
    setError('');
    pendingId.current = null;
    if (editing) {
      setTitle(editing.title || '');
      setPeople(editing.people || '');
      setPlace(editing.place || '');
      setTime(editing.time || '');
      setEvent(editing.event || '');
      setFeeling(editing.feeling || '');
      setTags((editing.tags || []).join('; '));
      setTopicIds(filterPart2TopicIds(editing.topicIds));
    } else {
      setTitle('');
      setPeople('');
      setPlace('');
      setTime('');
      setEvent('');
      setFeeling('');
      setTags('');
      setTopicIds(filterPart2TopicIds(storyPresetTopicIds));
    }
  }, [open, editing?.id, storyPresetTopicIds]);

  const save = async () => {
    if (lock.current) return;
    if (!title.trim()) { setError('Give the story a title first.'); return; }
    const owner = accountId(); const editingId = editingStoryId;
    lock.current = true; setSaving(true); setError('');
    let feedback = '';
    try {
      const draft = cloneStoriesScope(fb.stateRef.current);
      const input = { title, people, place, time, event, feeling, tags, topicIds: filterPart2TopicIds(topicIds) };
      const storyId = editingId || pendingId.current;
      if (storyId && draft.stories.some(row => row.id === storyId)) fb.updateStory(draft, storyId, input);
      else {
        pendingId.current ||= crypto.randomUUID();
        fb.addStory(draft, input, { id: () => pendingId.current });
      }
      if (!editingId) fb.completeStoriesPlan(draft);
      const saved = await fb.persistNow(draft, { collections: ['stories', 'plans', 'profile'], onError: message => { feedback = message; } });
      if (!mounted.current || accountId() !== owner) return;
      if (!saved) { setError(feedback || 'Story could not be saved. Your changes are still here. Retry saving.'); return; }
      setEditingStoryId(null); closeModal(); toast(editingId ? 'Story updated.' : 'Story saved.');
    } catch {
      if (mounted.current && accountId() === owner) setError('Story could not be saved. Your changes are still here. Retry saving.');
    } finally {
      lock.current = false; if (mounted.current) setSaving(false);
    }
  };

  return (
    <ModalFrame
      open={open}
      title={editing ? 'Edit this story' : 'Write a story'}
      description="Who, where, when, and what happened."
      busy={saving}
      onClose={() => closeModal()}
      footer={<>
        <button className="btn line" type="button" disabled={saving} onClick={() => closeModal()}>
          Cancel
        </button>
        <button
          className="btn primary"
          type="button"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </>}
    >
      <div className="story-modal-body">
        <fieldset className="form" disabled={saving}>
          <div className="field full">
            <label htmlFor="storyTitle">Title</label>
            <input
              id="storyTitle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="For example: finishing an essay in the library"
            />
          </div>
          <div className="field">
            <label htmlFor="storyPeople">People</label>
            <input id="storyPeople" value={people} onChange={(e) => setPeople(e.target.value)} placeholder="A classmate, family, yourself" />
          </div>
          <div className="field">
            <label htmlFor="storyPlace">Place</label>
            <input id="storyPlace" value={place} onChange={(e) => setPlace(e.target.value)} placeholder="School, a street, home" />
          </div>
          <div className="field full">
            <label htmlFor="storyTime">When</label>
            <input id="storyTime" value={time} onChange={(e) => setTime(e.target.value)} placeholder="Last summer, last week" />
          </div>
          <div className="field full">
            <label htmlFor="storyEvent">What happened</label>
            <textarea
              id="storyEvent"
              className="notes-area"
              value={event}
              onChange={(e) => setEvent(e.target.value)}
              placeholder="What happened, and what you did"
            />
          </div>
          <div className="field full">
            <label htmlFor="storyFeeling">How you felt</label>
            <input
              id="storyFeeling"
              value={feeling}
              onChange={(e) => setFeeling(e.target.value)}
              placeholder="Nervous, proud, surprised"
            />
          </div>
          <div className="field full">
            <label htmlFor="storyTags">Tags</label>
            <input id="storyTags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="school; travel; friends" />
          </div>
          <div className="field full">
            <span id="story-topics-label" className="field-label">Which Part 2 topics</span>
            <div className="story-topics" role="group" aria-labelledby="story-topics-label">
              {part2.length ? (
                part2.map((topic) => (
                  <label key={topic.id}>
                    <input
                      type="checkbox"
                      value={topic.id}
                      checked={topicIds.map(String).includes(String(topic.id))}
                      onChange={(e) => {
                        setTopicIds((prev) =>
                          e.target.checked
                            ? [...prev, topic.id]
                            : prev.filter((id) => String(id) !== String(topic.id)),
                        );
                      }}
                    />
                    <span>{topic.title}</span>
                  </label>
                ))
              ) : (
                <div className="empty">The speaking bank did not load.</div>
              )}
            </div>
          </div>
        </fieldset>
        <SaveFailure failed={Boolean(error)} role="alert" message={error} />
      </div>
    </ModalFrame>
  );
}
