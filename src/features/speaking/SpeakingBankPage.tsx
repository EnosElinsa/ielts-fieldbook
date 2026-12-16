// @ts-nocheck
import { useMemo, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Star, List, LayoutGrid, ArrowRight } from 'lucide-react';
import { normalizeDraft } from '../../domain';
import { draftIsPrepared } from '../../domain/speaking';
import { splitList } from '../../domain/utils';
import * as FieldbookModule from '../../context/FieldbookContext';
import '../../styles/bank.css';
import '../../styles/speaking.css';
import { coverageClass, coverageLabel, formatCount, plural } from '../../lib/format';
import { Empty, FilterMenu } from '../../components/ui';
import { BANK_PAGE_SIZE, BankPagination, bankPage } from '../../components/BankPagination';

function topicPreview(topic) {
  if (Number(topic.part) === 1) return (topic.questions || []).slice(0, 2).join(' / ') || topic.title;
  return topic.cueCard || (topic.questions || [])[0] || topic.title;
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

export function SpeakingBankPage() {
  const fb = useCoreFieldbook();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const results = useRef<HTMLElement>(null);
  const search = params.get('q') || '';
  const part = params.get('part') || 'all';
  const filter = params.get('progress') || 'all';
  const sort = params.get('sort') || 'catalog';
  const view = params.get('view') === 'list' ? 'list' : 'grid';
  const favorites = useMemo(
    () => new Set(fb.state.settings?.favoriteQuestions || []),
    [fb.state.settings?.favoriteQuestions],
  );
  const update = (key, value) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value && value !== 'all' && value !== 'catalog' && value !== 'grid') next.set(key, value);
    else next.delete(key);
    if (key !== 'view') next.delete('page');
    return next;
  }, { replace: true });
  const topics = fb.state.speakingTopics || [];

  const { coverageByTopic, counts } = useMemo(() => {
    const storyTopicIds = new Set();
    for (const story of fb.state.stories || []) {
      for (const id of splitList(story && story.topicIds)) {
        storyTopicIds.add(id);
      }
    }
    const sessionStatusByTopic = new Map();
    for (const session of fb.state.sessions || []) {
      if (!session || session.skill !== 'speaking') continue;
      const id = String(session.questionId);
      if (session.assessmentId) {
        sessionStatusByTopic.set(id, 'assessed');
      } else if (sessionStatusByTopic.get(id) !== 'assessed') {
        sessionStatusByTopic.set(id, 'practiced');
      }
    }
    const drafts = fb.state.drafts || {};
    const coverageMap = new Map();
    const summary = { unseen: 0, prepared: 0, practiced: 0, assessed: 0 };
    for (const topic of topics) {
      const id = String(topic.id ?? '');
      let statusValue = sessionStatusByTopic.get(id);
      if (!statusValue) {
        if (storyTopicIds.has(id) || draftIsPrepared(normalizeDraft(drafts[id]))) {
          statusValue = 'prepared';
        } else {
          statusValue = 'unseen';
        }
      }
      coverageMap.set(id, statusValue);
      summary[statusValue] += 1;
    }
    return { coverageByTopic: coverageMap, counts: summary };
  }, [topics, fb.state.stories, fb.state.sessions, fb.state.drafts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return topics.filter((topic) => {
      const haystack =
        `${topic.title} ${topic.cueCard || ''} ${(topic.questions || []).join(' ')} ${(topic.part3 || []).join(' ')}`.toLowerCase();
      const statusValue = coverageByTopic.get(String(topic.id ?? '')) || 'unseen';
      return (
        (part === 'all' || String(topic.part) === part) &&
        (filter === 'all' || statusValue === filter || (filter === 'favorites' && favorites.has(`speaking:${topic.id}`))) &&
        (!q || haystack.includes(q))
      );
    }).slice().sort((a, b) => sort === 'title' ? String(a.title).localeCompare(String(b.title)) : 0);
  }, [topics, search, part, filter, coverageByTopic, favorites, sort]);

  const ordered = [1, 2].flatMap(part => filtered.filter(topic => Number(topic.part) === part));
  const page = bankPage(params.get('page'), ordered.length);
  const visible = ordered.slice((page - 1) * BANK_PAGE_SIZE, page * BANK_PAGE_SIZE);
  const groups = [1, 2].map(part => ({ part, title: `Part ${part}`, items: visible.filter(topic => Number(topic.part) === part) })).filter(group => group.items.length);
  const changePage = value => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (value === 1) next.delete('page'); else next.set('page', String(value));
      return next;
    });
    results.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  };

  return (
    <section className="view active" ref={results}>
      <div className="page-tools">
        <ul className="bank-counts" aria-label="Topic progress">
          <li className="pill blue">{plural(topics.length, 'topic')}</li>
          <li className="pill">{formatCount(counts.unseen)} not seen</li>
          <li className="pill">{formatCount(counts.prepared)} with a story</li>
          <li className="pill">{formatCount(counts.practiced)} practised</li>
          <li className="pill">{formatCount(counts.assessed)} marked</li>
        </ul>
      </div>
      <div className="toolbar">
        <input
          className="search"
          aria-label="Search speaking topics"
          placeholder="Search a topic…"
          value={search}
          onChange={(e) => update('q', e.target.value)}
        />
        <FilterMenu
          label="Part"
          value={part}
          onChange={(value) => update('part', value)}
          options={[
            { value: 'all', label: 'All parts' },
            { value: '1', label: 'Part 1' },
            { value: '2', label: 'Part 2' },
          ]}
        />
        <FilterMenu
          label="Progress"
          value={filter}
          onChange={(value) => update('progress', value)}
          options={[
            { value: 'all', label: 'Any progress' },
            { value: 'unseen', label: 'Not seen' },
            { value: 'prepared', label: 'Has a story' },
            { value: 'practiced', label: 'Practised' },
            { value: 'assessed', label: 'Marked' },
            { value: 'favorites', label: 'Favourites' },
          ]}
        />
        <FilterMenu label="Sort topics" value={sort} onChange={(value) => update('sort', value)} options={[{ value: 'catalog', label: 'Catalog order' }, { value: 'title', label: 'Title A-Z' }]} />
        <div className="bank-view-toggle" role="group" aria-label="Topic layout">
          <button type="button" className="btn line icon-btn" aria-label="Grid view" title="Grid view" aria-pressed={view === 'grid'} onClick={() => update('view', 'grid')}><LayoutGrid size={16} aria-hidden="true" /></button>
          <button type="button" className="btn line icon-btn" aria-label="List view" title="List view" aria-pressed={view === 'list'} onClick={() => update('view', 'list')}><List size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <BankPagination total={ordered.length} page={page} onChange={changePage} label="Speaking topics, top pagination" />
      <div>
        {groups.length ? (
          groups.map((group) => (
            <div className="speak-board" key={group.part}>
              <h2>
                {group.title}
              </h2>
              <div className={`questions${view === 'list' ? ' questions-list' : ''}`}>
                {group.items.length ? (
                  group.items.map((topic) => {
                    const statusValue = coverageByTopic.get(String(topic.id ?? '')) || 'unseen';
                    return (
                      <article className="q-card speak" key={topic.id}>
                        <div className="q-top">
                          <span className={`pill ${Number(topic.part) === 1 ? 'blue' : 'red'}`}>
                            Part {topic.part}
                          </span>
                          <span className={`pill ${coverageClass(statusValue)}`}>{coverageLabel(statusValue)}</span>
                          <button type="button" className="btn text icon-btn" aria-label={`${favorites.has(`speaking:${topic.id}`) ? 'Remove' : 'Add'} favourite: ${topic.title}`} title="Favourite topic" aria-pressed={favorites.has(`speaking:${topic.id}`)} onClick={() => fb.toggleFavorite(topic.id, 'speaking')}><Star size={17} aria-hidden="true" fill={favorites.has(`speaking:${topic.id}`) ? 'currentColor' : 'none'} /></button>
                        </div>
                        <h3>{topic.title}</h3>
                        <p>{topicPreview(topic)}</p>
                        {topic.incomplete ? <p className="file-hint">Some questions for this topic are still missing.</p> : null}
                        <div className="q-bottom">
                          <button
                            className="btn primary"
                            type="button"
                            onClick={() => {
                              fb.setSelectedTopicId(String(topic.id));
                              fb.setDeskPart(String(topic.part || '2'));
                              const returnTo = `/speak/questions${location.search}`;
                              navigate(`/speak/topics/${topic.id}?returnTo=${encodeURIComponent(returnTo)}`);
                            }}
                          >
                            Open <ArrowRight size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </article>
                    );
                  })
                ) : (
                  <Empty
                    message="No topics match."
                    label="Clear filters"
                    onAction={() => {
                      setParams({});
                    }}
                  />
                )}
              </div>
            </div>
          ))
        ) : topics.length ? (
          <Empty message="No topics match." label="Clear filters" onAction={() => setParams({})} />
        ) : (
          <Empty message="Speaking questions are unavailable. Please try again later." />
        )}
      </div>
      {ordered.length > BANK_PAGE_SIZE ? <BankPagination total={ordered.length} page={page} onChange={changePage} label="Speaking topics, bottom pagination" /> : null}
    </section>
  );
}
