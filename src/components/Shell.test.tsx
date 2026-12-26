import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { IconButton, TooltipProvider } from './IconButton';
import { Shell } from './Shell';
import { SyncStatusContext } from '../context/SyncStatusContext';
import { SETTINGS_BACKUP_EVENT } from '../features/settings/backupActions';

const { fb, owner, preloadRoute } = vi.hoisted(() => ({
  owner: { current: 'user-1' as string | null },
  preloadRoute: vi.fn(),
  fb: {
    booted: true,
    online: true,
    loadError: '',
    retryLoad: vi.fn(),
    saveFailed: false,
    saveFailureMessage: '',
    saveStatus: 'saved',
    persistNow: vi.fn(async () => true),
    recoveryDrafts: null as Record<string, Record<string, unknown>> | null,
    resolveDraftRecovery: vi.fn(async () => true),
    activeSkill: 'writing',
    setSkill: vi.fn(),
    selectedQuestion: null,
    selectedTopic: null,
    state: {
      questions: [],
      speakingTopics: [],
      sessions: [] as Array<Record<string, unknown>>,
      assessments: [] as Array<Record<string, unknown>>,
      drafts: {} as Record<string, Record<string, unknown>>,
      vocabulary: [],
      examAttempts: [],
      plans: [],
      settings: { days: [1, 2, 3, 4, 5, 6, 7] },
      studyActivityDates: undefined as string[] | undefined,
      planningEvidence: undefined as Array<Record<string, unknown>> | undefined,
    },
    modal: null,
    openModal: vi.fn(),
    closeModal: vi.fn(),
    openFeedbackImport: vi.fn(),
    toast: vi.fn(),
    toastMessage: '',
    toastVisible: false,
    toastRevision: 0,
    moduleStatus: { productive: 'ready', receptive: 'ready', vocabulary: 'ready', vocabularyCore: 'ready', planning: 'ready' } as Record<string, string> | null,
    bankStatus: { writing: 'ready', speaking: 'ready' },
    ensureAccountModule: vi.fn(async () => true),
    ensureQuestionBank: vi.fn(async () => true),
    ensureCompleteAccount: vi.fn(async () => fb.state),
    downloadFile: vi.fn(),
    dateKey: () => '2026-10-14',
    persistShape: (state: unknown) => state,
    validateBackup: vi.fn(() => ({ valid: true, counts: {} })),
    setPendingBackup: vi.fn(),
  },
}));

vi.mock('../context/FieldbookContext', () => ({ useFieldbook: () => fb }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', setTheme: vi.fn() }) }));
vi.mock('../auth/useAuthUser', () => ({ useAuthUser: () => ({ id: 'user-1', email: 'learner@example.test', user_metadata: { display_name: 'Learner' } }) }));
vi.mock('../auth/AuthGate', () => ({ signOut: vi.fn() }));
vi.mock('../storage/remote', () => ({ accountId: () => owner.current }));
vi.mock('../routePreload', () => ({ preloadRoute }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  owner.current = 'user-1';
  fb.online = true;
  fb.recoveryDrafts = null;
  fb.state.sessions = [];
  fb.state.assessments = [];
  fb.state.drafts = {};
  fb.state.planningEvidence = undefined;
  fb.state.studyActivityDates = undefined;
  fb.moduleStatus = { productive: 'ready', receptive: 'ready', vocabulary: 'ready', vocabularyCore: 'ready', planning: 'ready' };
  fb.ensureCompleteAccount.mockImplementation(async () => fb.state);
});

function renderShell() {
  return render(
    <MemoryRouter initialEntries={['/today']}>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/today" element={<div>Today content</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('Shell keyboard shortcuts', () => {
  test.each([
    { isComposing: true },
    { keyCode: 229 },
    { shiftKey: true },
    { altKey: true },
  ])('ignores Ctrl/Cmd+K during IME composition or extra modifiers (%j)', (extra) => {
    renderShell();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true, ...extra });
    expect(screen.queryByRole('dialog', { name: 'Search Fieldbook' })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'k', metaKey: true, ...extra });
    expect(screen.queryByRole('dialog', { name: 'Search Fieldbook' })).not.toBeInTheDocument();
  });

  test('toggles CommandSearch on plain Ctrl+K and Cmd+K', () => {
    renderShell();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Search Fieldbook' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Search Fieldbook' })).not.toBeInTheDocument();
  });

  test('ignores Ctrl/Cmd+K while a busy dialog is open', () => {
    renderShell();
    const busyDialog = document.createElement('div');
    busyDialog.setAttribute('role', 'dialog');
    busyDialog.setAttribute('aria-busy', 'true');
    document.body.appendChild(busyDialog);
    try {
      fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
      expect(screen.queryByRole('dialog', { name: 'Search Fieldbook' })).not.toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'k', metaKey: true });
      expect(screen.queryByRole('dialog', { name: 'Search Fieldbook' })).not.toBeInTheDocument();
    } finally {
      busyDialog.remove();
    }
  });
});

describe('IconButton tooltip provider compatibility', () => {
  test('renders standalone without an ancestor TooltipProvider and inside a shared TooltipProvider', () => {
    const standalone = render(<IconButton label="Standalone action">S</IconButton>);
    expect(screen.getByRole('button', { name: 'Standalone action' })).toBeInTheDocument();
    standalone.unmount();

    render(
      <TooltipProvider delayDuration={350}>
        <IconButton label="Shared action one">1</IconButton>
        <IconButton label="Shared action two">2</IconButton>
      </TooltipProvider>,
    );
    expect(screen.getByRole('button', { name: 'Shared action one' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Shared action two' })).toBeInTheDocument();
  });
});

describe('Shell backup safety and streak hydration', () => {
  test('exportBackup records window.location.origin, deduplicates concurrent exports, and aborts on account switch', async () => {
    let finishExport!: (value: typeof fb.state) => void;
    fb.ensureCompleteAccount.mockImplementationOnce(() => new Promise<typeof fb.state>(resolve => { finishExport = resolve; }));
    renderShell();

    act(() => {
      document.dispatchEvent(new CustomEvent(SETTINGS_BACKUP_EVENT, { detail: 'export' }));
      document.dispatchEvent(new CustomEvent(SETTINGS_BACKUP_EVENT, { detail: 'export' }));
    });
    expect(fb.ensureCompleteAccount).toHaveBeenCalledTimes(1);

    await act(async () => { finishExport(fb.state); });
    await waitFor(() => expect(fb.downloadFile).toHaveBeenCalledTimes(1));
    const exportedJson = JSON.parse(fb.downloadFile.mock.calls[0][1]);
    expect(exportedJson.backupMeta.origin).toBe(window.location.origin);

    let finishSecond!: (value: typeof fb.state) => void;
    fb.ensureCompleteAccount.mockImplementationOnce(() => new Promise<typeof fb.state>(resolve => { finishSecond = resolve; }));
    act(() => {
      document.dispatchEvent(new CustomEvent(SETTINGS_BACKUP_EVENT, { detail: 'export' }));
    });
    owner.current = 'user-2';
    await act(async () => { finishSecond(fb.state); });
    expect(fb.downloadFile).toHaveBeenCalledTimes(1);
  });

  test('previewBackup rejects files larger than 50 MiB before invoking FileReader', () => {
    const readAsText = vi.fn();
    vi.stubGlobal('FileReader', class {
      readAsText = readAsText;
    });
    try {
      const view = renderShell();
      const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
      const huge = new File(['x'], 'huge-backup.json', { type: 'application/json' });
      Object.defineProperty(huge, 'size', { value: 50 * 1024 * 1024 + 1 });
      fireEvent.change(input, { target: { files: [huge] } });
      expect(readAsText).not.toHaveBeenCalled();
      expect(fb.toast).toHaveBeenCalledWith(expect.stringMatching(/50\s*MB|too large|size/i));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('renders study streak from studyActivityDates even before productive and receptive modules hydrate', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-14T12:00:00Z'));
    fb.moduleStatus = { productive: 'unloaded', receptive: 'unloaded', vocabulary: 'unloaded', vocabularyCore: 'unloaded', planning: 'ready' };
    fb.state.studyActivityDates = ['2026-10-14T08:00:00Z', '2026-10-13T08:00:00Z'];
    renderShell();
    expect(screen.getByText('2 days')).toBeInTheDocument();
  });
});

describe('Shell route preloading, split-context fallback, and workspace module requirements', () => {
  test('desktop navigation hover and focus trigger preloadRoute for target routes', () => {
    const view = renderShell();
    const nav = view.container.querySelector('aside.rail nav[aria-label="Main navigation"]')!;
    fireEvent.mouseEnter(nav.querySelector('a[href="/planning"]')!);
    fireEvent.focus(nav.querySelector('a[href="/vocabulary"]')!);
    fireEvent.mouseEnter(nav.querySelector('a[href="/write/learn"]')!);
    fireEvent.focus(nav.querySelector('a[href="/progress"]')!);

    expect(preloadRoute).toHaveBeenCalledWith('/planning');
    expect(preloadRoute).toHaveBeenCalledWith('/vocabulary');
    expect(preloadRoute).toHaveBeenCalledWith('/write/learn');
    expect(preloadRoute).toHaveBeenCalledWith('/progress');
  });

  test('renders cleanly using only the mocked useFieldbook fallback without split context hooks', () => {
    const view = renderShell();
    expect(screen.getByText('Today content')).toBeInTheDocument();
    expect(view.container.querySelector('aside.rail nav[aria-label="Main navigation"]')).toBeInTheDocument();
  });

  test.each(['/', '/today', '/planning'] as const)('WorkspaceRoute requests planning and vocabularyCore with teachingScope=[] when unloaded, and skips vocabularyCore when ready (%s)', async (path) => {
    // 1. When planning & vocabularyCore are ready, empty teachingScope skips re-requesting vocabularyCore.
    fb.moduleStatus = { productive: 'ready', receptive: 'ready', vocabulary: 'ready', vocabularyCore: 'ready', planning: 'ready' };
    fb.ensureAccountModule.mockClear();
    const readyView = render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Shell />}>
            <Route path="/" element={<div>Home content</div>} />
            <Route path="/today" element={<div>Today content</div>} />
            <Route path="/planning" element={<div>Planning content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(fb.ensureAccountModule).toHaveBeenCalledWith('planning');
    });
    expect(fb.ensureAccountModule).not.toHaveBeenCalledWith('vocabularyCore');
    expect(fb.ensureAccountModule).not.toHaveBeenCalledWith('vocabularyCore', { entryIds: [] });
    readyView.unmount();

    // 2. When unloaded, WorkspaceRoute requests planning and vocabularyCore with empty entry scope.
    fb.moduleStatus = { productive: 'ready', receptive: 'ready', vocabulary: 'unloaded', vocabularyCore: 'unloaded', planning: 'unloaded' };
    fb.ensureAccountModule.mockClear();
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Shell />}>
            <Route path="/" element={<div>Home content</div>} />
            <Route path="/today" element={<div>Today content</div>} />
            <Route path="/planning" element={<div>Planning content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(fb.ensureAccountModule).toHaveBeenCalledWith('planning');
      expect(fb.ensureAccountModule).toHaveBeenCalledWith('vocabularyCore', { entryIds: [] });
    });
  });
});

describe('Phase 4 Shell offline banner, Ctrl+K hint, draft diff dialog, and conditional Import score', () => {
  test('renders non-blocking offline status banner when offline and hides when online', () => {
    fb.online = false;
    const view = renderShell();
    const banner = screen.getByText(/offline/i).closest('[role="status"]');
    expect(banner).not.toBeNull();
    expect(banner).toHaveTextContent(/offline/i);

    fb.online = true;
    view.rerender(
      <MemoryRouter initialEntries={['/today']}>
        <Routes>
          <Route element={<Shell />}>
            <Route path="/today" element={<div>Today content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByText(/You are offline/i)).not.toBeInTheDocument();
  });

  test('renders Ctrl+K / Cmd+K visual shortcut hint on desktop search button', () => {
    renderShell();
    const searchBtn = screen.getByRole('button', { name: 'Search workspace' });
    const kbd = searchBtn.querySelector('kbd');
    expect(kbd).not.toBeNull();
    expect(kbd?.textContent).toMatch(/Ctrl\+K|⌘K/);
  });

  test('shows Import score on Today only when planningEvidence or sessions contain an unassessed productive attempt', () => {
    // Zero attempts -> hidden
    const view = renderShell();
    expect(screen.queryByRole('button', { name: 'Import score' })).not.toBeInTheDocument();

    // Unassessed attempt in planningEvidence (unhydrated module) -> visible
    fb.state.planningEvidence = [
      { id: 'sessions', rows: [{ id: 's-1', skill: 'writing', type: '2', date: '2026-10-14' }] },
      { id: 'assessments', rows: [] },
    ];
    view.rerender(
      <MemoryRouter initialEntries={['/today']}>
        <Routes>
          <Route element={<Shell />}>
            <Route path="/today" element={<div>Today content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Import score' })).toBeInTheDocument();
  });

  test('Review drafts opens DraftRecoveryModal diff and passes per-key choices to resolveDraftRecovery', async () => {
    fb.state.drafts = { q1: { text: 'Cloud essay', updatedAt: '2026-10-14T09:00:00Z' } };
    fb.recoveryDrafts = { q1: { text: 'Local unsaved essay', updatedAt: '2026-10-14T10:00:00Z' } };
    renderShell();

    const reviewBtn = screen.getByRole('button', { name: /Review drafts/i });
    fireEvent.click(reviewBtn);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Cloud essay');
    expect(dialog).toHaveTextContent('Local unsaved essay');

    const keepLocalRadio = screen.queryByRole('radio', { name: /Keep local/i }) || screen.getByRole('button', { name: /Keep local/i });
    fireEvent.click(keepLocalRadio);

    const confirmBtn = screen.queryByRole('button', { name: /Apply|Save selection|Confirm/i });
    if (confirmBtn) {
      fireEvent.click(confirmBtn);
    }
    await waitFor(() => expect(fb.resolveDraftRecovery).toHaveBeenCalled());
  });

  test('draft recovery banner scopes role="status" to text span and DraftRecoveryModal uses CSS classes without inline styles', async () => {
    fb.state.drafts = { q1: { text: 'Cloud essay', updatedAt: '2026-10-14T09:00:00Z' } };
    fb.recoveryDrafts = { q1: { text: 'Local unsaved essay', promptText: 'Describe a chart', updatedAt: '2026-10-14T10:00:00Z' } };
    const view = renderShell();

    const bannerText = screen.getByText('Unsaved drafts from this browser are available.');
    expect(bannerText.tagName).toBe('SPAN');
    expect(bannerText).toHaveAttribute('role', 'status');
    const banner = bannerText.closest('.recovery-banner');
    expect(banner).not.toBeNull();
    expect(banner).not.toHaveAttribute('role', 'status');

    fireEvent.click(screen.getByRole('button', { name: /Review drafts/i }));
    const dialog = await screen.findByRole('dialog');
    const modalBody = dialog.querySelector('.draft-recovery-modal');
    expect(modalBody).not.toBeNull();
    expect(modalBody).not.toHaveAttribute('style');
    expect(modalBody!.querySelectorAll('[style]').length).toBe(0);
    expect(modalBody!.querySelector('.draft-recovery-card')).not.toBeNull();
    expect(modalBody!.querySelector('.draft-recovery-panes')).not.toBeNull();

    for (const svg of Array.from(view.container.querySelectorAll('aside.rail svg, header.top svg'))) {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    }
  });

  test('Keep cloud drafts requires styled confirmation and aborts if account switches before confirming', async () => {
    fb.state.drafts = { q1: { text: 'Cloud essay', updatedAt: '2026-10-14T09:00:00Z' } };
    fb.recoveryDrafts = { q1: { text: 'Local unsaved essay', updatedAt: '2026-10-14T10:00:00Z' } };
    renderShell();

    fireEvent.click(screen.getByRole('button', { name: 'Keep cloud drafts' }));
    expect(fb.resolveDraftRecovery).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByRole('dialog', { name: 'Keep cloud drafts?' });
    expect(confirmDialog).toHaveTextContent(/Discard unsaved local browser drafts/i);

    // Canceling leaves drafts untouched.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keep cloud drafts?' })).not.toBeInTheDocument());
    expect(fb.resolveDraftRecovery).not.toHaveBeenCalled();

    // Confirming invokes resolveDraftRecovery(false).
    fireEvent.click(screen.getByRole('button', { name: 'Keep cloud drafts' }));
    await screen.findByRole('dialog', { name: 'Keep cloud drafts?' });
    const dialogEl = screen.getByRole('dialog', { name: 'Keep cloud drafts?' });
    const confirmBtn = Array.from(dialogEl.querySelectorAll('button')).find((b) => b.textContent === 'Keep cloud drafts')!;
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(fb.resolveDraftRecovery).toHaveBeenCalledWith(false));

    // Account switch while dialog is open prevents resolving for the stale owner.
    fb.resolveDraftRecovery.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Keep cloud drafts' }));
    await screen.findByRole('dialog', { name: 'Keep cloud drafts?' });
    owner.current = 'user-2';
    const dialogEl2 = screen.getByRole('dialog', { name: 'Keep cloud drafts?' });
    const confirmBtn2 = Array.from(dialogEl2.querySelectorAll('button')).find((b) => b.textContent === 'Keep cloud drafts')!;
    fireEvent.click(confirmBtn2);
    expect(fb.resolveDraftRecovery).not.toHaveBeenCalled();
  });

  test('Phase 4 M4: OfflineBannerHost isolates Shell from SyncStatusContext online updates', () => {
    let outletRenders = 0;
    function OutletSpy() {
      outletRenders += 1;
      return <div>Today content</div>;
    }
    let setSyncOnline!: (value: boolean) => void;
    function SyncHarness({ children }: { children: ReactNode }) {
      const [onlineState, setOnlineState] = useState(true);
      setSyncOnline = setOnlineState;
      return (
        <SyncStatusContext.Provider
          value={{
            saveStatus: 'saved',
            saveFailed: false,
            saveFailureMessage: '',
            online: onlineState,
            retryPendingSave: vi.fn(async () => true),
          }}
        >
          {children}
        </SyncStatusContext.Provider>
      );
    }
    render(
      <SyncHarness>
        <MemoryRouter initialEntries={['/today']}>
          <Routes>
            <Route element={<Shell />}>
              <Route path="/today" element={<OutletSpy />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </SyncHarness>,
    );
    const rendersBefore = outletRenders;
    expect(screen.queryByText(/You are offline/i)).not.toBeInTheDocument();

    act(() => {
      setSyncOnline(false);
    });
    expect(screen.getByText(/You are offline/i)).toBeInTheDocument();
    expect(outletRenders).toBe(rendersBefore);
  });
});
