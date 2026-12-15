import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { SpeakingBankPage } from './SpeakingBankPage';

vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => ({
  state: { settings: {}, sessions: [], assessments: [], stories: [], speakingTopics: Array.from({ length: 25 }, (_, index) => ({ id: `topic-${index}`, title: `Topic ${index + 1}`, part: index < 15 ? '1' : '2', questions: ['A question?'] })) },
  setSelectedTopicId: vi.fn(),
  setDeskPart: vi.fn(),
  toggleFavorite: vi.fn(),
}) }));
function Location() { const loc = useLocation(); return <output aria-label="Current URL">{loc.search}</output>; }
function LocationPath() { const loc = useLocation(); return <output aria-label="Current route">{`${loc.pathname}${loc.search}`}</output>; }
afterEach(() => { cleanup(); vi.restoreAllMocks(); sessionStorage.clear(); });

test('topic pagination spans Parts without losing matches and resets on filtering', () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<MemoryRouter><SpeakingBankPage /><Location /></MemoryRouter>);
  expect(screen.getAllByRole('article')).toHaveLength(12);
  fireEvent.click(screen.getAllByRole('button', { name: 'Next page' })[0]);
  expect(screen.getAllByRole('article')).toHaveLength(12);
  expect(screen.getByRole('heading', { name: 'Topic 13' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Topic 24' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('combobox', { name: 'Part' }));
  fireEvent.click(screen.getByRole('option', { name: 'Part 2' }));
  expect(screen.getByLabelText('Current URL')).toHaveTextContent('?part=2');
  expect(screen.getAllByRole('article')).toHaveLength(10);
  expect(screen.queryByText('No topics match.')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search speaking topics' }), { target: { value: 'Unmatched' } });
  expect(screen.getAllByText('No topics match.')).toHaveLength(1);
});

test('the bank summary is a row of count chips and the range uses an en dash', () => {
  render(<MemoryRouter><SpeakingBankPage /></MemoryRouter>);
  const chips = within(screen.getByRole('list', { name: 'Topic progress' })).getAllByRole('listitem').map(item => item.textContent);
  expect(chips).toEqual(['25 topics', '25 not seen', '0 with a story', '0 practised', '0 marked']);
  expect(screen.getAllByRole('status')[0]).toHaveTextContent('1–12 of 25');
});

test('search accepts a pasted topic with surrounding whitespace', () => {
  render(<MemoryRouter initialEntries={['/speak/questions?q=%20Topic%2025%20']}><SpeakingBankPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Topic 25' })).toBeInTheDocument();
});

test('opening a topic preserves active bank filters and page via returnTo', () => {
  render(
    <MemoryRouter initialEntries={['/speak/questions?part=2&q=Topic']}>
      <SpeakingBankPage />
      <LocationPath />
    </MemoryRouter>,
  );
  const openButtons = screen.getAllByRole('button', { name: 'Open' });
  fireEvent.click(openButtons[0]);
  expect(screen.getByLabelText('Current route')).toHaveTextContent(
    '/speak/topics/topic-15?returnTo=%2Fspeak%2Fquestions%3Fpart%3D2%26q%3DTopic',
  );
});
