import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { StoryModal } from './StoryModal';
import { addStory, updateStory } from '../../domain';

type MockStoryState = {
  stories: Array<{ id: string; title: string; tags?: string[]; topicIds?: string[]; [key: string]: unknown }>;
  speakingTopics: Array<{ id: string; part: number; title: string }>;
};

type MockStoryFieldbook = {
  modal: string;
  editingStoryId?: string;
  state: MockStoryState;
  stateRef: { current: MockStoryState };
  addStory: typeof addStory;
  updateStory: typeof updateStory;
  completeStoriesPlan: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  closeModal: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  setEditingStoryId: ReturnType<typeof vi.fn>;
  storyPresetTopicIds: string[];
};

const mock = vi.hoisted(() => ({ owner: 'one', fb: null as unknown as MockStoryFieldbook }));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mock.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => mock.owner }));
beforeEach(() => {
  mock.owner = 'one';
  const state = { stories: [], speakingTopics: [] };
  mock.fb = { modal: 'story', state, stateRef: { current: state }, addStory, updateStory, completeStoriesPlan: vi.fn(), persistNow: vi.fn(), closeModal: vi.fn(), toast: vi.fn(), setEditingStoryId: vi.fn(), storyPresetTopicIds: [] };
});
afterEach(cleanup);

test('failed story save keeps all input and retries without claiming success', async () => {
  mock.fb.persistNow.mockImplementationOnce(async (draft: MockStoryState) => { mock.fb.stateRef.current = draft; return false; }).mockImplementationOnce(async (draft: MockStoryState) => { mock.fb.stateRef.current = draft; return true; });
  const user = userEvent.setup(); render(<StoryModal />);
  await user.type(screen.getByLabelText('Title'), 'A library visit');
  await user.type(screen.getByLabelText('What happened'), 'We finished an essay.');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your changes are still here');
  expect(mock.fb.closeModal).not.toHaveBeenCalled();
  expect(mock.fb.toast).not.toHaveBeenCalled();
  expect(screen.getByLabelText('What happened')).toHaveValue('We finished an essay.');
  expect(mock.fb.persistNow.mock.calls[0][1].collections).toEqual(['stories', 'plans', 'profile']);
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mock.fb.closeModal).toHaveBeenCalledTimes(1));
  expect(mock.fb.toast).toHaveBeenCalledWith('Story saved.');
  expect(mock.fb.stateRef.current.stories).toHaveLength(1);
});

test('pending story save prevents dismissal and duplicate submission; a changed owner cannot close or toast', async () => {
  let finish!: (value: boolean) => void;
  mock.fb.persistNow.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const user = userEvent.setup(); render(<StoryModal />);
  await user.type(screen.getByLabelText('Title'), 'A library visit');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
  expect(screen.getByLabelText('Title')).toBeDisabled();
  await user.keyboard('{Escape}');
  expect(mock.fb.closeModal).not.toHaveBeenCalled();
  mock.owner = 'two';
  await act(async () => { finish(true); });
  expect(mock.fb.closeModal).not.toHaveBeenCalled();
  expect(mock.fb.toast).not.toHaveBeenCalled();
});

test('formats tags with ASCII semicolons and exposes accessible dialog structure', () => {
  mock.fb.editingStoryId = 's1';
  mock.fb.state = {
    stories: [{ id: 's1', title: 'Library', tags: ['a', 'b'], topicIds: [] }],
    speakingTopics: [{ id: 't1', part: 2, title: 'A place' }],
  };
  mock.fb.stateRef.current = mock.fb.state;
  render(<StoryModal />);
  expect(screen.getByRole('dialog')).toHaveAccessibleDescription('Who, where, when, and what happened.');
  expect(screen.getByLabelText('Tags')).toHaveValue('a; b');
  const group = screen.getByRole('group', { name: 'Which Part 2 topics' });
  expect(group).toContainElement(screen.getByRole('checkbox', { name: 'A place' }));
});

test('filters Part 2 topics while preserving checked selections and guards unsaved edits excluding topicSearch', async () => {
  mock.fb.state = {
    stories: [],
    speakingTopics: [
      { id: 't1', part: 2, title: 'A quiet library' },
      { id: 't2', part: 2, title: 'A memorable journey' },
    ],
  };
  mock.fb.stateRef.current = mock.fb.state;
  mock.fb.persistNow.mockImplementationOnce(async (draft: MockStoryState) => { mock.fb.stateRef.current = draft; return true; });

  const user = userEvent.setup();
  render(<StoryModal />);

  // Typing in topicSearch filters topics without making the modal dirty
  const topicSearch = screen.getByRole('searchbox', { name: 'Search Part 2 topics' });
  await user.type(topicSearch, 'library');
  expect(screen.getByRole('checkbox', { name: 'A quiet library' })).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: 'A memorable journey' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog', { name: 'Discard unsaved changes?' })).not.toBeInTheDocument();
  expect(mock.fb.closeModal).toHaveBeenCalledTimes(1);

  // Checked topicIds are preserved when filtered out, and editing fields triggers dirty confirmation
  mock.fb.closeModal.mockClear();
  await user.click(screen.getByRole('checkbox', { name: 'A quiet library' }));
  await user.clear(topicSearch);
  await user.type(topicSearch, 'journey');
  expect(screen.queryByRole('checkbox', { name: 'A quiet library' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByRole('dialog', { name: 'Discard unsaved changes?' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(mock.fb.closeModal).not.toHaveBeenCalled();

  await user.type(screen.getByLabelText('Title'), 'Library notes');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mock.fb.closeModal).toHaveBeenCalledTimes(1));
  expect(mock.fb.stateRef.current.stories[0].topicIds).toEqual(['t1']);
});
