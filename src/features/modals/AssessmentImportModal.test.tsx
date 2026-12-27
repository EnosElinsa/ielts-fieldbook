import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { AssessmentImportModal } from './AssessmentImportModal';

const mock = vi.hoisted(() => ({ owner: 'one', fb: { modal: 'assessment', importFeedback: vi.fn(), closeModal: vi.fn(), navigate: vi.fn(), toast: vi.fn() } }));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mock.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => mock.owner }));
beforeEach(() => { vi.clearAllMocks(); mock.owner = 'one'; });
afterEach(cleanup);

test('preview flags unverified quotations and separates exercise feedback from full bands', async () => {
  render(<AssessmentImportModal />);
  const text = 'skill: writing\npractice_mode: body\noverall: 6.5\n\n## Candidate response\nMy first idea.\n\n## Edits\n| Absent. | New. | Reason. | TR |';
  fireEvent.change(screen.getByRole('textbox', { name: 'Feedback text' }), { target: { value: text } });
  const preview = await screen.findByRole('region', { name: 'Feedback preview' });
  expect(preview).toHaveTextContent('Focused exercise · No band');
  expect(preview).toHaveTextContent('Only exact matches');
  expect(preview).not.toHaveTextContent('6.5');
  expect(mock.fb.importFeedback).not.toHaveBeenCalled();
});

test('failed file import shows live preview first, then retains content and original filename for retry', async () => {
  const user = userEvent.setup();
  mock.fb.importFeedback.mockResolvedValueOnce({ saved: false }).mockResolvedValueOnce({ saved: true, assessment: { id: 'score' } });
  render(<AssessmentImportModal />);
  expect(screen.queryByRole('heading', { name: 'Import feedback', level: 3 })).not.toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Import feedback' }).querySelector('.modal-workbench-footer')).toContainElement(
    screen.getByRole('button', { name: 'Import feedback' }),
  );
  await user.upload(document.querySelector('input[type=file]')!, new File(['skill: writing\noverall: 7.0\n## Summary\nFeedback text'], 'marked-essay.md', { type: 'text/markdown' }));
  expect(await screen.findByRole('region', { name: 'Feedback preview' })).toBeInTheDocument();
  expect(mock.fb.importFeedback).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Import feedback' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
  expect(screen.getByRole('textbox', { name: 'Feedback text' })).toHaveValue('skill: writing\noverall: 7.0\n## Summary\nFeedback text');
  expect(mock.fb.navigate).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Retry import' }));
  await waitFor(() => expect(mock.fb.navigate).toHaveBeenCalledWith('/review/score'));
  expect(mock.fb.importFeedback).toHaveBeenLastCalledWith('skill: writing\noverall: 7.0\n## Summary\nFeedback text', 'marked-essay.md');
});

test('pending import cannot be dismissed or submit twice and a changed account cannot navigate', async () => {
  let resolve!: (value: unknown) => void;
  mock.fb.importFeedback.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const user = userEvent.setup();
  render(<AssessmentImportModal />);
  await user.type(screen.getByRole('textbox', { name: 'Feedback text' }), 'Marked text');
  await user.click(screen.getByRole('button', { name: 'Import feedback' }));
  expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
  expect(screen.getByRole('textbox', { name: 'Feedback text' })).toBeDisabled();
  await user.keyboard('{Escape}');
  expect(mock.fb.closeModal).not.toHaveBeenCalled();
  mock.owner = 'two';
  resolve({ saved: true, assessment: { id: 'score' } });
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Feedback text' })).not.toBeDisabled());
  expect(mock.fb.navigate).not.toHaveBeenCalled();
});

test('shows live Markdown preview with extracted band, criteria, and Pronunciation warning', async () => {
  render(<AssessmentImportModal />);
  const sampleMd = `review_contract_version: speaking-2
skill: speaking
part: 2
session_id: sp-1
question_id: q-1
overall: 6.5

## Criteria
| Criterion | Score | Evidence |
|---|---:|---|
| Fluency and Coherence | 6.5 | Steady delivery. |
| Lexical Resource | 6.5 | Good collocations. |
| Grammatical Range and Accuracy | 6.0 | Minor slips. |
| Pronunciation | 7.0 | Invented without audio. |

## Summary
Good effort.`;

  fireEvent.change(screen.getByRole('textbox', { name: 'Feedback text' }), { target: { value: sampleMd } });
  const preview = await screen.findByRole('region', { name: 'Feedback preview' });
  expect(within(preview).getAllByText(/6\.5/).length).toBeGreaterThan(0);
  expect(within(preview).getByText(/Fluency and Coherence/i)).toBeInTheDocument();
  expect(within(preview).getByText(/Pronunciation/i)).toBeInTheDocument();
  expect(within(preview).getByText(/transcript only|unscored|audio/i)).toBeInTheDocument();
});

test('supports drag-and-drop Markdown file import with preview before submit and retains failed retry state', async () => {
  mock.fb.importFeedback.mockResolvedValueOnce({ saved: false }).mockResolvedValueOnce({ saved: true, assessment: { id: 'dnd-1' } });
  render(<AssessmentImportModal />);
  const dropzone = screen.getByRole('textbox', { name: 'Feedback text' }).closest('.modal') as HTMLElement;
  const file = new File(['skill: writing\noverall: 7.0\n## Summary\nSolid.'], 'dnd-essay.md', { type: 'text/markdown' });
  Object.defineProperty(file, 'text', { value: async () => 'skill: writing\noverall: 7.0\n## Summary\nSolid.' });

  fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });
  expect(await screen.findByRole('region', { name: 'Feedback preview' })).toBeInTheDocument();
  expect(mock.fb.importFeedback).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Import feedback' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
  await userEvent.setup().click(screen.getByRole('button', { name: 'Retry import' }));
  await waitFor(() => expect(mock.fb.navigate).toHaveBeenCalledWith('/review/dnd-1'));
});
