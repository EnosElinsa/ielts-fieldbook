import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Story } from '../../domain/stories';
import { StoriesPage } from './StoriesPage';
const identity = vi.hoisted(() => ({
  owner: 'one',
  openModal: vi.fn(),
  setEditingStoryId: vi.fn(),
  setStoryPresetTopicIds: vi.fn(),
  stories: [{ id: 'one', title: 'Mountain trip', event: 'A quiet hike', tags: ['Travel'], topicIds: [], createdAt: '2026-10-10' }] as Array<Partial<Story>>,
}));
vi.mock('../../storage/remote', () => ({accountId: () => identity.owner}));
vi.mock('../../context/FieldbookContext', () => ({useFieldbook: () => ({
  state:{speakingTopics:[],stories: identity.stories},
  openModal: identity.openModal,
  setEditingStoryId: identity.setEditingStoryId,
  setStoryPresetTopicIds: identity.setStoryPresetTopicIds,
})}));
beforeEach(() => {
  sessionStorage.clear();
  identity.owner = 'one';
  identity.stories = [{ id: 'one', title: 'Mountain trip', event: 'A quiet hike', tags: ['Travel'], topicIds: [], createdAt: '2026-10-10' }];
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
test('empty stories offers one new story action and filtered stories retain recovery', async () => {
  const user = userEvent.setup();
  const saved = identity.stories;
  identity.stories = [];
  const view = render(<StoriesPage />);
  expect(screen.getByText('No stories yet.')).toBeInTheDocument();
  const create = screen.getByRole('button', { name: 'Write a story' });
  expect(create).toHaveClass('primary');
  await user.click(create);
  expect(identity.setEditingStoryId).toHaveBeenCalledWith(null);
  expect(identity.setStoryPresetTopicIds).toHaveBeenCalledWith([]);
  expect(identity.openModal).toHaveBeenCalledWith('story');
  identity.stories = saved;
  view.rerender(<StoriesPage />);
  await user.type(screen.getByRole('textbox', { name: 'Search stories' }), 'absent');
  expect(screen.getByText('No stories match your filters.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Write a story' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByText('Mountain trip')).toBeVisible();
});
test('story filters return after remount and remain isolated between accounts', async () => {
  const user = userEvent.setup(); const first=render(<StoriesPage />);
  await user.type(screen.getByRole('textbox', {name:'Search stories'}), 'Mountain');
  await user.click(screen.getByRole('combobox', {name:'Story theme'}));
  await user.click(screen.getByRole('option', {name:'Travel'}));
  first.unmount(); const restored=render(<StoriesPage />);
  expect(screen.getByRole('textbox', {name:'Search stories'})).toHaveValue('Mountain');
  expect(screen.getByRole('combobox', {name:'Story theme'})).toHaveTextContent('Travel');
  identity.owner='two'; restored.rerender(<StoriesPage />);
  expect(screen.getByRole('textbox', {name:'Search stories'})).toHaveValue('');
  expect(screen.getByRole('combobox', {name:'Story theme'})).toHaveTextContent('All themes');
});

test('story cards keep one primary Practise action and name their icon actions', () => {
  const view = render(<StoriesPage />);
  const card = view.container.querySelector('.story-card') as HTMLElement;
  expect(card.querySelectorAll('.btn.primary')).toHaveLength(1);
  expect(within(card).getByRole('button', { name: 'Practise' })).toHaveClass('primary');
  expect(within(card).getByRole('button', { name: 'Edit Mountain trip' })).toBeInTheDocument();
  expect(within(card).getByRole('button', { name: 'Delete Mountain trip' })).toBeInTheDocument();
  expect(within(card).getByText('Fits 0 topics')).toBeInTheDocument();
});

test('?story= waits for cold-start stories, clears conflicting filters, and highlights/scrolls/focuses the card', async () => {
  identity.stories = [
    { id: 'one', title: 'Mountain trip', event: 'A quiet hike', tags: ['Travel'], topicIds: [], createdAt: '2026-10-10' },
    { id: 'two', title: 'Library study', event: 'Late evening reading', tags: ['Study'], topicIds: [], createdAt: '2026-10-11' },
  ];

  // Seed persisted conflicting search & theme filters first
  const seed = render(<StoriesPage />);
  await userEvent.type(screen.getByRole('textbox', { name: 'Search stories' }), 'Mountain');
  await userEvent.click(screen.getByRole('combobox', { name: 'Story theme' }));
  await userEvent.click(screen.getByRole('option', { name: 'Travel' }));
  seed.unmount();

  const scrollIntoViewMock = vi.fn();
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;
  try {
    // Cold start: stories initially empty while ?story=two is requested
    identity.stories = [];
    const view = render(
      <MemoryRouter initialEntries={['/stories?story=two']}>
        <StoriesPage />
      </MemoryRouter>,
    );
    // Conflicting filters stay untouched until stories arrive and match
    expect(screen.getByRole('textbox', { name: 'Search stories' })).toHaveValue('Mountain');
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    // Stories arrive
    identity.stories = [
      { id: 'one', title: 'Mountain trip', event: 'A quiet hike', tags: ['Travel'], topicIds: [], createdAt: '2026-10-10' },
      { id: 'two', title: 'Library study', event: 'Late evening reading', tags: ['Study'], topicIds: [], createdAt: '2026-10-11' },
    ];
    view.rerender(
      <MemoryRouter initialEntries={['/stories?story=two']}>
        <StoriesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Search stories' })).toHaveValue('');
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'center' });
    });
    expect(screen.getByRole('combobox', { name: 'Story theme' })).toHaveTextContent('All themes');

    const card = document.getElementById('story-two') as HTMLElement;
    expect(card).not.toBeNull();
    expect(card).toHaveClass('story-card', 'is-highlighted');
    expect(card).toHaveAttribute('tabindex', '-1');
    expect(card).toHaveFocus();
  } finally {
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  }
});
