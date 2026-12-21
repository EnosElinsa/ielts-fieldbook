import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BackupModal } from './BackupModal';

type MockBackupFieldbook = {
  modal: string;
  pendingBackup: { backupMeta: { origin: string; exportedAt: string } };
  state: { questions: Array<{ id: string }>; plans: unknown[]; sessions: unknown[] };
  stateRef: { current: { questions: Array<{ id: string }>; plans: unknown[]; sessions: unknown[] } };
  validateBackup: ReturnType<typeof vi.fn>;
  ensureCompleteAccount: ReturnType<typeof vi.fn>;
  downloadFile: ReturnType<typeof vi.fn>;
  dateKey: () => string;
  persistShape: (value: unknown) => unknown;
  mergeBackup: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  setSelectedQuestionId: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  closeModal: ReturnType<typeof vi.fn>;
  setPendingBackup: ReturnType<typeof vi.fn>;
};

const { fb, owner } = vi.hoisted(() => ({
  owner: { current: 'owner-1' as string | null },
  fb: {
    current: null as unknown as MockBackupFieldbook,
  },
}));

vi.mock('../../context/FieldbookContext', () => ({
  useFieldbook: () => fb.current,
}));
vi.mock('../../storage/remote', () => ({ accountId: () => owner.current }));

beforeEach(() => {
  owner.current = 'owner-1';
  const state = { questions: [{ id: 'stale-q' }], plans: [], sessions: [] };
  fb.current = {
    modal: 'backup',
    pendingBackup: { backupMeta: { origin: 'https://fieldbook.example', exportedAt: '2026-10-14T11:23:00.000Z' } },
    state,
    stateRef: { current: state },
    validateBackup: vi.fn(() => ({
      valid: true,
      counts: {
        sessions: 12,
        assessments: 3,
        examAttempts: 4,
        intensiveSessions: 6,
        vocabulary: 1240,
        vocabularySessions: 8,
        stories: 2,
        errors: 5,
        plans: 7,
        examAnnotations: 9,
      },
    })),
    ensureCompleteAccount: vi.fn(async () => {
      fb.current.stateRef.current = { ...fb.current.stateRef.current, questions: [{ id: 'hydrated-q' }] };
      return fb.current.stateRef.current;
    }),
    downloadFile: vi.fn(),
    dateKey: () => '2026-10-14',
    persistShape: (value: unknown) => value,
    mergeBackup: vi.fn((left: unknown) => left),
    persistNow: vi.fn(async () => true),
    setSelectedQuestionId: vi.fn(),
    toast: vi.fn(),
    closeModal: vi.fn(),
    setPendingBackup: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test('backup dialog describes a non-destructive import and previews all backup counts', () => {
  render(<BackupModal />);
  const dialog = screen.getByRole('dialog', { name: 'Import a backup' });
  expect(dialog).toHaveAccessibleDescription('Import study records into your account without deleting existing records.');
  expect(within(dialog).getByText('https://fieldbook.example')).toBeInTheDocument();
  const counts = dialog.querySelector('dl.backup-counts') as HTMLElement;
  expect(counts).toHaveAccessibleName('Records in this backup');
  expect(dialog.querySelector('.panel')).toBeNull();
  for (const [label, count] of [
    ['Attempts', '12'],
    ['Scores', '3'],
    ['Exam attempts', '4'],
    ['Intensive sessions', '6'],
    ['Vocabulary', '1,240'],
    ['Vocabulary sessions', '8'],
    ['Stories', '2'],
    ['Mistakes', '5'],
    ['Plans', '7'],
    ['Exam annotations', '9'],
  ]) {
    expect(within(counts).getByText(label).nextElementSibling).toHaveTextContent(count);
  }
  expect(within(dialog).getByRole('checkbox', { name: 'Also import study settings' })).not.toBeChecked();
});

test('cancelling or closing via Esc clears the pending backup and closes the dialog', async () => {
  render(<BackupModal />);
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(fb.current.setPendingBackup).toHaveBeenCalledWith(null);
  expect(fb.current.closeModal).toHaveBeenCalledOnce();

  fb.current.setPendingBackup.mockReset();
  fb.current.closeModal.mockReset();
  await userEvent.keyboard('{Escape}');
  expect(fb.current.setPendingBackup).toHaveBeenCalledWith(null);
  expect(fb.current.closeModal).toHaveBeenCalledOnce();
});

test('reads questions from stateRef after hydration and downloads rollback JSON at most once per pendingBackup', async () => {
  fb.current.persistNow.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<BackupModal />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Back up and import' }));

  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(fb.current.downloadFile).toHaveBeenCalledTimes(1);
  expect(fb.current.persistNow.mock.calls[0][0].questions).toEqual([{ id: 'hydrated-q' }]);

  await user.click(screen.getByRole('button', { name: 'Back up and import' }));
  await waitFor(() => expect(fb.current.closeModal).toHaveBeenCalledOnce());
  expect(fb.current.downloadFile).toHaveBeenCalledTimes(1);
});

test('aborts post-await backup import mutations when account switches mid-import', async () => {
  let finishHydrate!: (value: unknown) => void;
  fb.current.ensureCompleteAccount.mockImplementationOnce(() => new Promise(resolve => { finishHydrate = resolve; }));
  render(<BackupModal />);
  await userEvent.click(screen.getByRole('button', { name: 'Back up and import' }));
  owner.current = 'owner-2';
  await act(async () => { finishHydrate(fb.current.stateRef.current); });
  expect(fb.current.downloadFile).not.toHaveBeenCalled();
  expect(fb.current.persistNow).not.toHaveBeenCalled();
  expect(fb.current.closeModal).not.toHaveBeenCalled();
});
