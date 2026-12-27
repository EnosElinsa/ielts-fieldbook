import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { clearAccountExamRecovery, readExamRecovery } from '../../../storage/examRecovery';
import WritingLearnPage from '../WritingLearnPage';
import { skills } from './materials';
import { readJournal } from './journal';

const account = vi.hoisted(() => ({ id: 'alice' }));
vi.mock('../../../storage/remote', () => ({ accountId: () => account.id }));
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); account.id = 'alice'; });
const open = (path = '') => render(<MemoryRouter initialEntries={['/write/learn' + path]}><WritingLearnPage /></MemoryRouter>);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });

test.each(['line', 'discussion'])('supports %s then tests the first decision without giving away the answer', id => {
  const path = '?task=' + (id === 'line' ? 1 : 2) + '&lesson=' + id;
  const skill = skills[id];
  open(path);
  click('Practise one skill');
  const { decision } = skill.practice;
  click(decision.options[1 - decision.correct]);
  expect(screen.getByText(decision.retry)).toBeVisible();
  click(decision.options[decision.correct]);
  click('Write my answer');
  type('My first draft.');
  click('Check my work');
  const second = skill.practice.followUp;
  if (second) { click(second.options[second.correct]); click('Review my writing'); }
  expect(screen.getByText(skill.practice.check)).toBeVisible();
  click('Revise a copy');
  type('My second draft.');
  click('Compare versions');
  expect(document.querySelector('.ws-versions p')).toHaveTextContent('My first draft.');
  click('Try a new prompt');
  const material = skill.checks[0];
  expect(screen.queryByText(material.decision.question)).toBeNull();
  expect(screen.queryByText(skill.demonstration)).toBeNull();
  type('A different approach.');
  cleanup();
  open(path);
  click('Resume skill practice');
  expect(screen.getByRole('textbox')).toHaveValue('A different approach.');
  click('Check my work');
  click(material.decision.options[material.decision.correct]);
  if (material.followUp) {
    click(material.decision.options[material.decision.correct]);
    expect(readJournal('alice', id).entries[1].choices[1]).toHaveLength(0);
    click('Next decision');
    click(material.followUp.options[material.followUp.correct]);
  }
  click('Review my writing');
  expect(screen.getByText(/Independent decision/)).toBeVisible();
  expect(readJournal('alice', id).entries).toHaveLength(2);
  expect(readExamRecovery('alice', 'writing:lessons:v1:1')).toBeNull();
  expect(readExamRecovery('alice', 'writing:lessons:v1:2')).toBeNull();
});
test('help stays recorded after closing and cannot turn into independent evidence across accounts', () => {
  open();
  click('Try a new prompt');
  click('Show a hint');
  click('Hide hint');
  click('Show a worked example');
  type('My own answer.');
  expect(readJournal('alice', 'line').entries[0]).toMatchObject({ hint: true, model: true });
  account.id = 'bob';
  type('Stale edit');
  expect(readJournal('bob', 'line').entries).toEqual([]);
  expect(readJournal('alice', 'line').entries[0].draft).toBe('My own answer.');
  clearAccountExamRecovery('alice');
  expect(readJournal('alice', 'line').entries).toEqual([]);
});

test('cannot expose a check on a failed write, keeps a later draft when retrying', () => {
  open();
  const set = vi.spyOn(Storage.prototype, 'setItem');
  set.mockImplementationOnce(() => { throw Error('quota'); });
  click('Try a new prompt');
  expect(screen.queryByText(skills.line.checks[0].source)).toBeNull();
  click('Retry save');
  expect(screen.getByRole('textbox')).toHaveValue('');
  set.mockImplementationOnce(() => { throw Error('quota'); });
  type('Do not lose this');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
  click('Retry save');
  expect(readJournal('alice','line').entries[0].draft).toBe('Do not lose this');
});

test('a missing payload cannot erase old material or break the workbook', () => {
  const key = 'fieldbook-exam-recovery-v1:alice:writing:skills:v1:line';
  localStorage.setItem(key, JSON.stringify({ version: 1, owner: 'alice' }));
  open();
  expect(screen.getByText('Read the graph')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('could not be read');
  expect(screen.queryByText('Try a new prompt')).toBeNull();
});

test('opening a second item never carries an expanded model to earlier work', () => {
  open();
  click('Try a new prompt');
  type('First topic.');
  click('Full lesson');
  click('Try a new prompt');
  click('Show a hint');
  click('Show a worked example');
  fireEvent.click(screen.getByText('Earlier work on this skill'));
  click(/Share of orchard sales/);
  expect(screen.queryByText(skills.line.demonstration)).toBeNull();
  expect(screen.getByRole('textbox')).toHaveValue('First topic.');
  expect(readJournal('alice','line').entries[0].model).toBe(false);
});

test('a stale tab keeps the new disk version and offers a local copy', () => {
  open();
  click('Try a new prompt');
  const key = 'fieldbook-exam-recovery-v1:alice:writing:skills:v1:line';
  const later = JSON.parse(localStorage.getItem(key)!);
  later.data.stamp = 'later';
  later.data.entries[0].draft = 'Other tab';
  localStorage.setItem(key, JSON.stringify(later));
  type('Here');
  expect(screen.getByRole('alert')).toHaveTextContent('another tab');
  expect(screen.getByRole('textbox')).toHaveValue('Here');
  expect(readJournal('alice','line').entries[0].draft).toBe('Other tab');
});

test('cancel keeps the unsaved answer and a confirmed discard restores saved work', async () => {
  open();
  click('Try a new prompt');
  type('Saved copy');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw Error('quota'); });
  type('Pending changes');
  click('Full lesson');
  click('Cancel');
  expect(screen.getByRole('textbox')).toHaveValue('Pending changes');
  click('Full lesson');
  click('Leave anyway');
  await waitFor(() => expect(screen.getByText('Read the graph')).toBeVisible());
  click('Resume skill practice');
  expect(screen.getByRole('textbox')).toHaveValue('Saved copy');
});

test('a failed help write cannot reveal hints and then pass as an unaided check', () => {
  open();
  click('Try a new prompt');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw Error('quota'); });
  click('Show a hint');
  expect(screen.queryByText(skills.line.checks[0].hint)).toBeNull();
  expect(readJournal('alice', 'line').entries[0].hint).toBe(false);
  click('Retry save');
  click('Show a hint');
  expect(screen.getByText(skills.line.checks[0].hint)).toBeVisible();
  expect(readJournal('alice', 'line').entries[0].hint).toBe(true);
});

test('feedback waits for a successful decision write and retry records the choice only once', () => {
  open();
  click('Try a new prompt');
  type('A new graph.');
  click('Check my work');
  const decision = skills.line.checks[0].decision;
  const set = vi.spyOn(Storage.prototype, 'setItem');
  set.mockImplementationOnce(() => { throw Error('quota'); });
  click(decision.options[decision.correct]);
  expect(screen.queryByText(decision.why)).toBeNull();
  expect(readJournal('alice', 'line').entries[0].choices[0]).toEqual([]);
  click('Retry save');
  expect(screen.getByText(decision.why)).toBeVisible();
  expect(readJournal('alice', 'line').entries[0].choices[0]).toEqual([decision.correct]);
});

test('editing after a blocked submission replaces the pending action with the latest text', () => {
  open();
  click('Try a new prompt');
  type('First draft');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw Error('quota'); });
  click('Check my work');
  expect(screen.queryByText(skills.line.checks[0].decision.question)).toBeNull();
  type('Edited before checking');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(readJournal('alice', 'line').entries[0]).toMatchObject({ phase: 'write', draft: 'Edited before checking' });
});
