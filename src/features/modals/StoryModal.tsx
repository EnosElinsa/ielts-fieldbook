// @ts-nocheck
import { useEffect, useRef, useState } from 'react';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { ModalFrame } from '../../components/ModalFrame';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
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
  const [topicSearch, setTopicSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [initialSnapshot, setInitialSnapshot] = useState<{ key: string; json: string } | null>(null);
  const { confirm, dialog } = useConfirmationDialog(`${accountId() || 'anonymous'}:${editingStoryId || 'new'}:story`);
  const lock = useRef(false); const mounted = useRef(true);
  const pendingId = useRef<string | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (!open) return;
    lock.current = false;
    setSaving(false);
    setError('');
    setTopicSearch('');
    pendingId.current = null;
    if (editing) {
      const initTitle = editing.title || '';
      const initPeople = editing.people || '';
      const initPlace = editing.place || '';
      const initTime = editing.time || '';
      const initEvent = editing.event || '';
      const initFeeling = editing.feeling || '';
      const initTags = (editing.tags || []).join('; ');
      const initTopics = filterPart2TopicIds(editing.topicIds);
      setTitle(initTitle);
      setPeople(initPeople);
      setPlace(initPlace);
      setTime(initTime);
      setEvent(initEvent);
      setFeeling(initFeeling);
      setTags(initTags);
      setTopicIds(initTopics);
      setInitialSnapshot({
        key: `${editing.id}:${open}`,
        json: JSON.stringify({
          title: initTitle,
          people: initPeople,
          place: initPlace,
          time: initTime,
          event: initEvent,
          feeling: initFeeling,
          tags: initTags,
          topicIds: initTopics.map(String),
        }),
      });
    } else {
      const initTopics = filterPart2TopicIds(storyPresetTopicIds);
      setTitle('');
      setPeople('');
      setPlace('');
      setTime('');
      setEvent('');
      setFeeling('');
      setTags('');
      setTopicIds(initTopics);
      setInitialSnapshot({
        key: `:${open}`,
        json: JSON.stringify({
          title: '',
          people: '',
          place: '',
          time: '',
          event: '',
          feeling: '',
          tags: '',
          topicIds: initTopics.map(String),
        }),
      });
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

  const openKey = `${editing?.id || ''}:${open}`;
  const isDirty = Boolean(
    open
    && initialSnapshot?.key === openKey
    && JSON.stringify({
      title,
      people,
      place,
      time,
      event,
      feeling,
      tags,
      topicIds: topicIds.map(String),
    }) !== initialSnapshot.json,
  );
  const requestClose = async () => {
    if (saving || lock.current) return;
    if (isDirty) {
      const owner = accountId();
      const accepted = await confirm({
        title: 'Discard unsaved changes?',
        description: 'Your unsaved edits will be lost.',
        confirmLabel: 'Discard changes',
        destructive: true,
      });
      if (!accepted || !mounted.current || accountId() !== owner) return;
    }
    closeModal();
  };
  const normalizedTopicQuery = topicSearch.trim().toLowerCase();
  const visiblePart2 = normalizedTopicQuery
    ? part2.filter((topic) => String(topic.title || '').toLowerCase().includes(normalizedTopicQuery))
    : part2;

  return (
    <>
    <ModalFrame
      open={open}
      title={editing ? 'Edit this story' : 'Write a story'}
      description="Who, where, when, and what happened."
      busy={saving}
      onClose={() => void requestClose()}
      footer={<>
        <button className="btn line" type="button" disabled={saving} onClick={() => void requestClose()}>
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
            <input
              type="search"
              aria-label="Search Part 2 topics"
              placeholder="Search Part 2 topics…"
              value={topicSearch}
              onChange={(e) => setTopicSearch(e.target.value)}
            />
            <div className="story-topics" role="group" aria-labelledby="story-topics-label">
              {part2.length ? (
                visiblePart2.length ? (
                  visiblePart2.map((topic) => (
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
                  <div className="empty">No Part 2 topics match your search.</div>
                )
              ) : (
                <div className="empty">The speaking bank did not load.</div>
              )}
            </div>
          </div>
        </fieldset>
        <SaveFailure failed={Boolean(error)} role="alert" message={error} />
      </div>
    </ModalFrame>
    {dialog}
    </>
  );
}
