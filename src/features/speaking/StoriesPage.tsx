// @ts-nocheck
import { useEffect, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { useWorkspacePageState } from '../../lib/workspacePageState';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import '../../styles/stories.css';
import '../../styles/speaking.css';

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}
import { formatDate, plural } from '../../lib/format';
import { Empty } from '../../components/ui';
import { FilterMenu } from '../../components/ui';
import { ArrowRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { IconButton } from '../../components/IconButton';
import { SaveFailure } from '../../components/SaveFailure';
import { accountId } from '../../storage/remote';
import * as RemoteModule from '../../storage/remote';

function cloneStateCollections(state, collections) {
  try {
    if (typeof RemoteModule.cloneCollections === 'function') {
      return RemoteModule.cloneCollections(state, collections);
    }
  } catch {
    // Fallback for unit tests that partially mock storage/remote with only accountId.
  }
  if (!state || typeof state !== 'object') return state;
  const copy = Object.create(
    Object.getPrototypeOf(state),
    Object.getOwnPropertyDescriptors(state),
  );
  for (const key of collections || []) {
    if (key in state && state[key] !== undefined) {
      copy[key] = structuredClone(state[key]);
    }
  }
  return copy;
}

function storySummary(story) {
  return [
    story.people && `People: ${story.people}`,
    story.place && `Place: ${story.place}`,
    story.time && `When: ${story.time}`,
    story.feeling && `Felt: ${story.feeling}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function StoriesPage() {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const { openModal, setEditingStoryId, setStoryPresetTopicIds } = useModal();
  const owner = accountId();
  const inRouter = useInRouterContext();
  const routerLocation = inRouter ? useLocation() : null;
  const locationSearch = routerLocation
    ? routerLocation.search
    : typeof window !== 'undefined'
      ? window.location.search
      : '';
  const targetStoryId = useMemo(
    () => new URLSearchParams(locationSearch).get('story') || '',
    [locationSearch],
  );
  const targetStoryKey = targetStoryId
    ? `${owner || ''}:${routerLocation?.key || ''}:${targetStoryId}`
    : '';
  const { confirm, dialog } = useConfirmationDialog(owner || 'anonymous');
  const [search, setSearch] = useWorkspacePageState('stories:search', '');
  const [tag, setTag] = useWorkspacePageState('stories:tag', 'all');
  const [topic, setTopic] = useWorkspacePageState('stories:topic', 'all');
  const [deletingId, setDeletingId] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const deleteLock = useRef(false);
  const handledStoryKeyRef = useRef('');
  const scrollIdRef = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const { tags, linkedStoryTopicIds } = useMemo(() => {
    const tagSet = new Set();
    const linked = new Set();
    for (const story of fb.state.stories || []) {
      for (const value of story.tags || []) tagSet.add(value);
      for (const id of story.topicIds || []) linked.add(String(id));
    }
    return { tags: [...tagSet].sort(), linkedStoryTopicIds: linked };
  }, [fb.state.stories]);
  const topicById = useMemo(() => {
    const map = new Map();
    for (const entry of fb.state.speakingTopics || []) {
      map.set(String(entry.id), entry);
    }
    return map;
  }, [fb.state.speakingTopics]);
  const isPart2TopicId = (topicId) => {
    const match = topicById.get(String(topicId));
    return !match || Number(match.part) === 2;
  };
  const linkedTopics = useMemo(
    () => (fb.state.speakingTopics || []).filter((entry) => Number(entry.part) === 2 && linkedStoryTopicIds.has(String(entry.id))),
    [fb.state.speakingTopics, linkedStoryTopicIds],
  );
  const items = useMemo(() => {
    const q = search.toLowerCase();
    return (fb.state.stories || []).filter((story) => {
      const haystack =
        `${story.title} ${story.people} ${story.place} ${story.time} ${story.event} ${story.feeling} ${(story.tags || []).join(' ')}`.toLowerCase();
      return (!q || haystack.includes(q)) && (tag === 'all' || (story.tags || []).includes(tag)) && (topic === 'all' || (story.topicIds || []).map(String).includes(topic));
    });
  }, [fb.state.stories, search, tag, topic]);

  const matchedStory = useMemo(
    () => (targetStoryId ? (fb.state.stories || []).find((story) => String(story.id) === targetStoryId) || null : null),
    [fb.state.stories, targetStoryId],
  );

  useEffect(() => {
    if (!targetStoryKey) {
      handledStoryKeyRef.current = '';
      return;
    }
    if (!matchedStory) return;
    if (handledStoryKeyRef.current === targetStoryKey) return;
    const isVisible = items.some((story) => String(story.id) === String(matchedStory.id));
    if (!isVisible) {
      if (search) setSearch('');
      if (tag !== 'all') setTag('all');
      if (topic !== 'all') setTopic('all');
      return;
    }
    const element = document.getElementById(`story-${matchedStory.id}`);
    if (!element) return;
    handledStoryKeyRef.current = targetStoryKey;
    const scrollId = ++scrollIdRef.current;
    const scrollResult = element.scrollIntoView?.({ block: 'center' }) as unknown;
    if (scrollResult && typeof (scrollResult as Promise<void>).then === 'function') {
      void (scrollResult as Promise<void>).then(() => {
        if (!mounted.current || scrollId !== scrollIdRef.current) return;
        element.focus?.({ preventScroll: true });
      });
    } else {
      element.focus?.({ preventScroll: true });
    }
  }, [targetStoryKey, matchedStory, items, search, tag, topic, setSearch, setTag, setTopic]);

  return (
    <section className="view active">
      <div className="page-tools">
        <p>Personal experiences for your Part 2 answers.</p>
        <button
          className="btn primary"
          type="button"
          onClick={() => {
            setEditingStoryId(null);
            setStoryPresetTopicIds([]);
            openModal('story');
          }}
        >
          <Plus size={16} aria-hidden="true" /> Write a story
        </button>
      </div>
      <div className="toolbar">
        <input
          className="search"
          aria-label="Search stories"
          placeholder="Search people, places, or tags…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <FilterMenu label="Story theme" value={tag} onChange={setTag} options={[{ value: 'all', label: 'All themes' }, ...tags.map((value) => ({ value, label: value }))]} />
        <FilterMenu label="Linked topic" value={topic} onChange={setTopic} options={[{ value: 'all', label: 'All topics' }, ...linkedTopics.map((entry) => ({ value: String(entry.id), label: entry.title }))]} />
      </div>
      <SaveFailure failed={Boolean(deleteError)} role="alert" message={deleteError} />
      <div className="story-list">
        {items.length ? (
          items.map((story) => {
            const part2TopicIds = (story.topicIds || []).filter(isPart2TopicId);
            const names = part2TopicIds.map((id) => {
              const topicRow = topicById.get(String(id));
              return topicRow ? topicRow.title : id;
            });
            const isHighlighted = Boolean(matchedStory && String(story.id) === String(matchedStory.id));
            return (
              <article
                className={`story-card${isHighlighted ? ' is-highlighted' : ''}`}
                id={`story-${story.id}`}
                tabIndex={isHighlighted ? -1 : undefined}
                key={story.id}
              >
                <div className="story-card-head">
                  <div>
                    <span className="pill blue">Fits {plural(part2TopicIds.length, 'topic')}</span>
                    <h2 className="story-term">{story.title || 'Untitled story'}</h2>
                    <p className="story-meaning">{storySummary(story) || 'No notes yet'}</p>
                  </div>
                </div>
                {story.event ? <p className="story-example">{story.event}</p> : null}
                <div className="story-tags">
                  {names.map((name, index) => (
                    <button type="button" className="story-topic-link" key={`${name}-${index}`} onClick={() => fb.startSpeakingPractice(part2TopicIds[index], '2', story.id)}>{name}<ArrowRight size={13} aria-hidden="true" /></button>
                  ))}
                </div>
                <div className="story-card-foot">
                  <span className="story-meta">{formatDate(story.updatedAt || story.createdAt)}</span>
                  <div className="story-actions">
                    <button
                      className="btn primary"
                      type="button"
                      onClick={() => {
                        const topicId = part2TopicIds[0];
                        if (!topicId) {
                          setEditingStoryId(story.id);
                          openModal('story');
                          toast('Choose a Part 2 topic first.');
                          return;
                        }
                        fb.startSpeakingPractice(topicId, '2', story.id);
                      }}
                    >
                      Practise <ArrowRight size={15} aria-hidden="true" />
                    </button>
                    <IconButton
                      label={`Edit ${story.title || 'Untitled story'}`}
                      className="story-icon-action"
                      onClick={() => {
                        setEditingStoryId(story.id);
                        setStoryPresetTopicIds([]);
                        openModal('story');
                      }}
                    >
                      <Pencil size={16} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={`Delete ${story.title || 'Untitled story'}`}
                      className="story-icon-action story-delete"
                      disabled={Boolean(deletingId)}
                      onClick={async () => {
                        if (deleteLock.current) return;
                        const deleteOwner = accountId();
                        if (!await confirm({ title: 'Delete this story?', description: story.title, confirmLabel: 'Delete story', destructive: true })) return;
                        if (!mounted.current || accountId() !== deleteOwner) return;
                        deleteLock.current = true;
                        setDeletingId(story.id);
                        setDeleteError('');
                        const priorStory = structuredClone(story);
                        let feedback = '';
                        try {
                          const draft = cloneStateCollections(fb.stateRef.current, ['stories']);
                          fb.removeStory(draft, story.id);
                          const saved = await fb.persistNow(draft, {
                            collections: ['stories'],
                            onError: (message) => { feedback = message; },
                          });
                          if (!mounted.current || accountId() !== deleteOwner) return;
                          if (saved) {
                            toast('Story deleted.');
                          } else {
                            const live = fb.stateRef.current;
                            if (!(live.stories || []).some((item) => item.id === priorStory.id)) {
                              const restored = { ...live, stories: [...(live.stories || []), priorStory] };
                              fb.stateRef.current = restored;
                              fb.setState(restored);
                            }
                            setDeleteError(feedback || 'Could not delete this story. Try again.');
                          }
                        } catch {
                          if (mounted.current && accountId() === deleteOwner) {
                            const live = fb.stateRef.current;
                            if (!(live.stories || []).some((item) => item.id === priorStory.id)) {
                              const restored = { ...live, stories: [...(live.stories || []), priorStory] };
                              fb.stateRef.current = restored;
                              fb.setState(restored);
                            }
                            setDeleteError('Could not delete this story. Try again.');
                          }
                        } finally {
                          deleteLock.current = false;
                          if (mounted.current) setDeletingId(null);
                        }
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>
              </article>
            );
          })
        ) : (
          <Empty
            message={fb.state.stories.length ? 'No stories match your filters.' : 'No stories yet.'}
            label={fb.state.stories.length ? 'Clear filters' : 'Write a story'}
            onAction={() => {
              if (fb.state.stories.length) { setSearch(''); setTag('all'); setTopic('all'); return; }
              setEditingStoryId(null);
              setStoryPresetTopicIds([]);
              openModal('story');
            }}
          />
        )}
      </div>
      {dialog}
    </section>
  );
}
