import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from './App';
import { hydrateState } from './storage';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const downloads: { name: string; text: string }[] = [];

function RouteLocation() {const location=useLocation();return <output aria-label="Current route">{location.pathname+location.search+location.hash}</output>;}
it('normalizes old vocabulary URLs while preserving batch filters and anchors',async()=>{
  render(<MemoryRouter initialEntries={['/vocabulary/wordbooks/guixue%3A10174/groups/21795/learn?batch=5&batchSize=10#word']}><AppRoutes/><RouteLocation/></MemoryRouter>);
  await waitFor(()=>expect(screen.getByLabelText('Current route').textContent).toBe('/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn?batch=5&batchSize=10#word'));
});

it('redirects /vocabulary/wrong to wrong-word review while preserving source filters and dropping unitId', async () => {
  render(
    <MemoryRouter initialEntries={['/vocabulary/wrong?bookId=ielts-vocabulary&unitId=old-unit']}>
      <AppRoutes />
      <RouteLocation />
    </MemoryRouter>,
  );
  await waitFor(() => {
    const route = screen.getByLabelText('Current route').textContent || '';
    const target = new URL(route, 'https://fieldbook.invalid');
    expect(target.pathname).toBe('/vocabulary/review');
    expect(target.searchParams.get('wrongOnly')).toBe('true');
    expect(target.searchParams.get('dueOnly')).toBe('false');
    expect(target.searchParams.get('bookId')).toBe('ielts-vocabulary');
    expect(target.searchParams.has('unitId')).toBe(false);
  });
});

vi.mock('./storage', async () => {
  const actual = await vi.importActual<typeof import('./storage')>('./storage');
  const loadState = () => ({
      schemaVersion: 8,
      questions: [
        {
          id: '1',
          type: '1',
          name: 'Sample Task 1',
          format: 'Line graph',
          prompt: 'Describe the chart.',
          image: '',
          source: '',
        },
      ],
      sessions: [],
      drafts: {},
      errors: [],
      assessments: [],
      lexicon: [],
      vocabulary: [],
      vocabularyStates: [],
      vocabularySessions: [],
      plans: [
        {
          id: 'plan-timed',
          dateKey: '2026-09-25',
          kind: '1',
          title: 'Timed writing',
          description: 'Write to the clock.',
          deskMode: 'timed',
          status: 'in_progress',
          linkedSessionId: null,
          questionId: '1',
          startedAt: '2026-09-25T00:00:00.000Z',
          completedAt: null,
          driver: null,
        },
      ],
      stories: [],
      speakingTopics: [
        {
          id: 's1',
          part: 2,
          title: 'A memorable trip',
          cueCard: 'Describe a trip',
          bullets: [],
          questions: [],
          part3: [],
        },
        {
          id: 's2',
          part: 2,
          title: 'Feeling bored',
          cueCard: 'Describe a time you felt bored',
          bullets: [],
          questions: [],
          part3: [],
        },
      ],
      settings: {
        examDate: '',
        dailyMinutes: 30,
        days: [1, 2, 3, 4, 5],
        focus: 'balanced',
        targetBand: '',
        activeSkill: 'writing',
        skillMix: 'mixed',
        speakingFocus: 'balanced',
      },
      activePlanId: 'plan-timed',
      reviewedAt: null,
    });
  return {
    ...actual,
    loadState,
    hydrateState: vi.fn(async () => loadState()),
    getCollectionStatuses: () => null,
    ensureAccountModule: async () => ({ data: {}, statuses: {} }),
    ensureCompleteAccount: async () => loadState(),
    ensureQuestionBank: async (skill: string) => skill === 'writing' ? loadState().questions : loadState().speakingTopics,
    ensureSpeakingSample: async () => null,
    saveState: () => true,
    writeBankCache: () => undefined,
    readBankCache: () => null,
    downloadFile: (name: string, text: string) => {
      downloads.push({ name, text });
    },
  };
});

beforeEach(() => {
  downloads.length = 0;
  vi.stubGlobal('scrollTo', vi.fn());
  localStorage.removeItem('ielts-fieldbook-rail');
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (String(url).includes('questions.json')) {
        return {
          ok: true,
          json: async () => [
            {
              id: '1',
              type: '1',
              name: 'Sample Task 1',
              format: 'Line graph',
              prompt: 'Describe the chart.',
              image: '',
              source: '',
            },
          ],
        } as Response;
      }
      if (String(url).includes('speaking-questions.json')) {
        return {
          ok: true,
          json: async () => ({
            topics: [
              {
                id: 's1',
                part: 2,
                title: 'A memorable trip',
                cueCard: 'Describe a trip',
                bullets: [],
                questions: [],
                part3: [],
              },
            ],
          }),
        } as Response;
      }
      if (String(url).includes('speaking-samples.json')) {
        return { ok: true, json: async () => ({ byId: {} }) } as Response;
      }
      return { ok: false, json: async () => ({}) } as Response;
    }),
  );
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

const longEssay = Array.from({ length: 160 }, (_, i) => `word${i}`).join(' ');

it('offers a keyboard shortcut past navigation without changing the task return address', async () => {
  render(<MemoryRouter initialEntries={['/write?questionId=1#answer']}><AppRoutes /><RouteLocation /></MemoryRouter>);
  const skip = await screen.findByRole('link', { name: 'Skip to main content' });
  const main = screen.getByRole('main');
  await userEvent.click(skip);
  expect(document.activeElement).toBe(main);
  expect(main.getAttribute('tabindex')).toBe('-1');
  expect(screen.getByLabelText('Current route').textContent).toBe('/write?questionId=1#answer');
});

describe('Fieldbook UI', () => {
  it('shows only one route-shaped loader while cached questions await account hydration', () => {
    vi.mocked(hydrateState).mockImplementationOnce(() => new Promise(() => {}));
    const { container } = renderAt('/planning');
    expect(within(container.querySelector('main')!).getAllByRole('status')).toHaveLength(1);
    expect(container.querySelectorAll('.async-loading-page')).toHaveLength(1);
    expect(container.querySelector('.async-skeleton-planning')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Planning', level: 2 })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy();
  });

  it('shows global modules and route-specific study links', async () => {
    const user = userEvent.setup();
    renderAt('/write');
    const rail = document.querySelector('.rail') as HTMLElement;
    for (const label of ['Today', 'Planning', 'Writing', 'Speaking', 'Vocabulary', 'Progress', 'Settings']) {
      expect(within(rail).getByRole('link', { name: label })).toBeTruthy();
    }
    expect(within(rail).getByRole('group', { name: 'Writing study' })).toBeTruthy();
    expect(within(rail).getByRole('navigation', { name: 'Main navigation' }).querySelector('nav')).toBeNull();
    const modules = rail.querySelectorAll('.nav-group');
    expect(Array.from(modules).map(group => group.querySelector('a')?.getAttribute('aria-label'))).toEqual(['Today', 'Planning', 'Listening', 'Reading', 'Writing', 'Speaking', 'Vocabulary', 'Progress', 'Settings']);
    expect(within(rail).getByRole('group', { name: 'Writing study' }).parentElement?.querySelector('a')?.getAttribute('aria-label')).toBe('Writing');
    await screen.findByRole('textbox', { name: 'Writing answer' });
    await user.click(within(rail).getByRole('link', { name: 'Speaking' }));
    const speakingStudy = await within(rail).findByRole('group', { name: 'Speaking study' });
    expect(within(rail).getByRole('navigation', { name: 'Main navigation' }).querySelector('nav')).toBeNull();
    expect(within(speakingStudy).getByRole('link', { name: 'Stories' })).toBeTruthy();
    expect(within(speakingStudy).getByRole('link', { name: 'Practice' })).toBeTruthy();
    expect(within(rail).queryByRole('group', { name: 'Writing study' })).toBeNull();
  });

  it('More keeps current study actions without repeating mobile module entries', async () => {
    renderAt('/write');
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    const dialog = screen.getByRole('dialog', { name: 'More' });
    const writing = within(dialog).getByRole('group', { name: 'Writing' });
    const workspace = within(dialog).getByRole('group', { name: 'Workspace' });
    for (const name of ['Questions', 'Practice', 'Review']) expect(within(writing).getByRole('button', { name })).toBeTruthy();
    for (const name of ['Progress', 'Settings', 'Account']) expect(within(workspace).getByRole('button', { name })).toBeTruthy();
    for (const name of ['Today', 'Planning', 'Listening', 'Reading', 'Writing', 'Speaking', 'Vocabulary']) expect(within(dialog).queryByRole('button', { name })).toBeNull();
  });

  it('keeps Speaking review selected after a direct Speaking question visit', async () => {
    const user = userEvent.setup();
    renderAt('/speak/questions');
    const rail = document.querySelector('.rail') as HTMLElement;
    const review = within(rail).getByRole('link', { name: 'Review' });
    expect(review.getAttribute('href')).toBe('/review?skill=speaking');
    await user.click(review);
    expect(screen.getByRole('heading', { level: 1, name: 'Attempts and scores' })).toBeTruthy();
    expect(within(rail).getByRole('group', { name: 'Speaking study' })).toBeTruthy();
    expect(within(rail).getByRole('navigation', { name: 'Main navigation' }).querySelector('nav')).toBeNull();
  });

  it('keeps the sidebar open until the user collapses it', async () => {
    const user = userEvent.setup();
    renderAt('/write');
    const rail = document.querySelector('.rail') as HTMLElement;
    expect(document.querySelector('.shell')?.className).not.toContain('is-collapsed');
    expect(within(rail).getByText('Writing')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(document.querySelector('.shell')?.className).toContain('is-collapsed');
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(document.querySelector('.shell')?.className).not.toContain('is-collapsed');
    expect(within(rail).getByText('Writing')).toBeTruthy();
  });

  it('renders Today', async () => {
    // The fixture's task belongs to this study day, independent of the run date.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T12:00:00'));
    try {
      renderAt('/');
      await screen.findAllByRole('heading', { level: 2, name: 'Today' });
      expect(screen.getAllByRole('heading', { level: 2, name: 'Today' })[0]).toBeTruthy();
      const skip = screen.getByRole('link', { name: 'Skip to main content' });
      expect(document.querySelector('a')).toBe(skip);
      await userEvent.click(skip);
      expect(screen.getByRole('main')).toBe(document.activeElement);
      expect(await screen.findByRole('button', { name: 'Resume' })).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it('hides Import score when zero productive attempts await feedback, and shows it on Today (hidden on Reading) when unassessed attempts exist', async () => {
    const user = userEvent.setup();
    // 1. With sessions: [] (no unassessed productive attempts), Import score stays hidden even on Today.
    renderAt('/today');
    await screen.findAllByRole('heading', { level: 2, name: 'Today' });
    expect(screen.queryByRole('button', { name: 'Import score' })).toBeNull();
    cleanup();

    // 2. With an unassessed writing/speaking session, Import score is hidden on Reading and visible on Today.
    const storageMod = await import('./storage');
    vi.mocked(hydrateState).mockResolvedValueOnce({
      ...storageMod.loadState(),
      sessions: [
        {
          id: 'unassessed-w1',
          skill: 'writing',
          type: '1',
          questionId: '1',
          name: 'Sample Task 1',
          date: '2026-09-25T10:00:00.000Z',
          essay: 'The line graph shows trends.',
          words: 155,
        },
      ],
    } as unknown as Awaited<ReturnType<typeof hydrateState>>);
    renderAt('/reading');
    const rail = document.querySelector('.rail') as HTMLElement;
    expect(within(rail).getByRole('link', { name: 'Reading' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('button', { name: 'Import score' })).toBeNull();
    await user.click(within(rail).getByRole('link', { name: 'Today' }));
    await screen.findAllByRole('heading', { level: 2, name: 'Today' });
    expect(screen.getByRole('button', { name: 'Import score' })).toBeTruthy();
  });

  it('titles a speaking topic page by the topic in its URL while another topic is selected', async () => {
    renderAt('/speak/topics/s2');
    await waitFor(() => expect(document.title.startsWith('Feeling bored · ')).toBe(true));
    expect(screen.getByRole('heading', { level: 1, name: 'Feeling bored' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: 'A memorable trip' })).toBeNull();
  });

  it('exam sub-pages use a compact header with a specific page title', async () => {
    renderAt('/listening/intensive/part1');
    await waitFor(() => expect(document.title).toBe('Intensive listening · IELTS Fieldbook'));
    const header = document.querySelector('header.top') as HTMLElement;
    expect(header.classList.contains('top-compact')).toBe(true);
    expect(within(header).getByRole('heading', { level: 1, name: 'Intensive listening' }).className).toBe('sr-only');
  });

  it('listening navigation adds Learn while keeping intensive practice under Questions', async () => {
    renderAt('/listening/intensive/part1');
    const rail = document.querySelector('.rail') as HTMLElement;
    const study = within(rail).getByRole('group', { name: 'Listening study' });
    expect(within(rail).getByRole('navigation', { name: 'Main navigation' }).querySelector('nav')).toBeNull();
    expect(within(study).getAllByRole('link').map(link => link.textContent)).toEqual(['Learn', 'Questions', 'Review']);
    const learn = within(study).getByRole('link', { name: 'Learn' });
    expect(learn.getAttribute('href')).toBe('/listening/learn');
    expect(learn.hasAttribute('aria-current')).toBe(false);
    expect(within(study).getByRole('link', { name: 'Questions' }).getAttribute('aria-current')).toBe('page');
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    const more = screen.getByRole('dialog', { name: 'More' });
    expect(within(more).getByRole('button', { name: 'Learn' })).toBeTruthy();
    expect(within(more).getByRole('button', { name: 'Questions' })).toBeTruthy();
    expect(within(more).getByRole('button', { name: 'Review' })).toBeTruthy();
    expect(within(more).queryByRole('button', { name: 'Intensive listening' })).toBeNull();
  });

  it('Shell preserves the settings draft across category routes and guards global departures', async () => {
    renderAt('/settings/schedule'); const user = userEvent.setup();
    const minutes = await screen.findByRole('spinbutton', { name: 'Minutes a day' });
    fireEvent.change(minutes, { target: { value: '45' } });
    const categories = screen.getByRole('navigation', { name: 'Settings categories' });
    await user.click(within(categories).getByRole('link', { name: 'Vocabulary sources and balance' }));
    expect(await screen.findByRole('spinbutton', { name: 'Learning batch size' })).toBeTruthy();
    await user.click(within(categories).getByRole('link', { name: 'Time and modules' }));
    expect((screen.getByRole('spinbutton', { name: 'Minutes a day' }) as HTMLInputElement).value).toBe('45');
    const rail = document.querySelector('.rail') as HTMLElement;
    await user.click(within(rail).getByRole('link', { name: 'Today' }));
    expect(screen.getByRole('dialog', { name: 'Discard unsaved settings?' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((screen.getByRole('spinbutton', { name: 'Minutes a day' }) as HTMLInputElement).value).toBe('45');
  });

  it('Settings backup export uses the existing complete-account download flow', async () => {
    renderAt('/settings/backup');
    await screen.findByRole('heading', { level: 2, name: 'Appearance and account' });
    const content = document.querySelector('.settings-content') as HTMLElement;
    await userEvent.setup().click(await within(content).findByRole('button', { name: 'Export backup' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].name).toMatch(/^ielts-fieldbook-backup-.*\.json$/);
    expect(JSON.parse(downloads[0].text).settings.dailyMinutes).toBe(30);
  });

  it('updates writing desk word count when the draft changes', async () => {
    const user = userEvent.setup();
    renderAt('/write');
    const input = await screen.findAllByTestId('essay-input');
    await user.clear(input[0]);
    await user.type(input[0], 'one two three');
    expect(screen.getAllByTestId('word-count')[0].textContent).toContain('3 words');
  });

  it('blocks timed save until the checklist is complete, then export and import link by session_id', async () => {
    const user = userEvent.setup();
    renderAt('/write');
    const input = await screen.findByTestId('essay-input');
    await user.clear(input);
    await user.click(input);
    await user.paste(longEssay);

    await user.click(screen.getByTestId('writing-finished'));
    expect(screen.queryByRole('heading', { name: 'Save practice' })).toBeNull();
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Tick series|overview before saving/i);
    });

    for (const label of ['Series', 'Units', 'Time', 'Overview']) {
      await user.click(screen.getByLabelText(label));
    }
    await user.click(screen.getByTestId('writing-finished'));
    expect(await screen.findByRole('heading', { name: 'Save practice' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save and export' }));
    expect(
      await screen.findByText(
        'Writing practice saved. Feedback request exported. Import the marked file when it is ready.',
      ),
    ).toBeTruthy();

    await waitFor(() => expect(downloads.length).toBe(1));
    expect(downloads[0].text).toMatch(/session_id:\s+\S+/);
    const sessionId = downloads[0].text.match(/session_id:\s+(\S+)/)?.[1];
    expect(sessionId).toBeTruthy();

    const scoreMarkdown = `session_id: ${sessionId}
question_id: 1
task: Task 1
review_contract_version: 2
overall: 5.5

## Candidate response

${longEssay}

## ????

| ?? | ?? | ?? |
|---|---:|---|
| Task Achievement | 5 | Some figures are vague. |
| Coherence and Cohesion | 6 | Paragraphs follow a clear order. |
| Lexical Resource | 6 | Vocabulary covers the chart topic. |
| Grammatical Range and Accuracy | 5 | Sentence errors appear. |

## ????

The overview is present, but comparisons need work.

## ???????

Name each series clearly.

## ?????????

| ???? | ??? | ?? | ???? |
|---|---|---|---|
| vague | clearer | clearer comparison | TA-DATA |

## ?????

A rewritten answer for the chart.

## ??????

| ?? | ?? | ??/?? | ?? | ?? |
|---|---|---|---|---|
| ?? | remained high | stayed high | Bus use remained high. | Task 1 |

## ??? 30 ????

Write only the overview next time.
`;

    const file = new File([scoreMarkdown], 'score.md', { type: 'text/markdown' });
    await user.click(screen.getByRole('button', { name: 'Import score' }));
    await screen.findByRole('dialog', { name: 'Import feedback' });
    const fileInput = document.querySelector(
      'input[accept=".md,.txt,text/markdown,text/plain"]',
    ) as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    await user.upload(fileInput, file);
    await screen.findByRole('region', { name: 'Feedback preview' });
    await user.click(screen.getByRole('button', { name: 'Import feedback' }));

    await screen.findByRole('link', { name: 'Back to review' });
    expect(document.querySelector('.feedback-band strong')?.textContent).toBe('5.5');
    await user.click(screen.getByRole('link', { name: 'Back to review' }));
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /^Band 5\.5/ })).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open feedback' })).toBeTruthy();
    });
  }, 30000);

  it('marks only Account as the current page when visiting /settings/account', async () => {
    renderAt('/settings/account');
    await screen.findByRole('heading', { level: 2, name: 'Appearance and account' });
    const rail = document.querySelector('.rail') as HTMLElement;
    const settingsLink = within(rail).getByRole('link', { name: 'Settings' });
    const accountLink = within(rail).getByRole('link', { name: 'Account' });
    expect(accountLink.getAttribute('aria-current')).toBe('page');
    expect(settingsLink.getAttribute('aria-current')).toBeNull();
  });
});
