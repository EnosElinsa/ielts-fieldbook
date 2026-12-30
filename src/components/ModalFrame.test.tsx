import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { ModalFrame } from './ModalFrame';

afterEach(cleanup);

function NestedModals() {
  const [parent, setParent] = useState(false);
  const [child, setChild] = useState(false);
  return <>
    <button onClick={() => setParent(true)}>Open practice</button>
    <input aria-label="Next answer" />
    <ModalFrame open={parent} onClose={() => setParent(false)} title="Practice">
      <button onClick={() => setChild(true)}>Open help</button>
      <ModalFrame open={child} onClose={() => setChild(false)} title="Help">
        <input aria-label="Find help" />
      </ModalFrame>
    </ModalFrame>
  </>;
}

test('Escape restores focus to the opener of each controlled dialog in turn', async () => {
  const user = userEvent.setup();
  render(<NestedModals />);
  const practice = screen.getByRole('button', { name: 'Open practice' });
  practice.focus();
  await user.keyboard('{Enter}');
  const help = screen.getByRole('button', { name: 'Open help' });
  expect(help).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByLabelText('Find help')).toHaveFocus();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(help).toHaveFocus());
  await user.keyboard('{Escape}');
  await waitFor(() => expect(practice).toHaveFocus());
});

test('deferred focus restoration respects the next answer selected during dismissal', async () => {
  render(<NestedModals />);
  const practice = screen.getByRole('button', { name: 'Open practice' });
  const next = screen.getByLabelText('Next answer');
  practice.focus();
  fireEvent.click(practice);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  next.focus();
  await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
  expect(next).toHaveFocus();
});

test('a lazy dialog replacing its loading frame returns to the original opener', async () => {
  const page = (stage: 'closed' | 'loading' | 'ready') => <>
    <button>Write a story</button>
    {stage === 'loading' && <ModalFrame open onClose={() => {}} title="Opening dialog">Loading…</ModalFrame>}
    {stage === 'ready' && <ModalFrame open onClose={() => {}} title="Story"><input aria-label="Title" /></ModalFrame>}
  </>;
  const view = render(page('closed'));
  const opener = screen.getByRole('button', { name: 'Write a story' });
  opener.focus();
  view.rerender(page('loading'));
  expect(screen.getByRole('button', { name: 'Close dialog' })).toHaveFocus();
  view.rerender(page('ready'));
  await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
  expect(screen.getByLabelText('Title')).toHaveFocus();
  view.rerender(page('closed'));
  await waitFor(() => expect(opener).toHaveFocus());
});

test('structured modal exposes a visible title, description and footer', () => {
  render(<ModalFrame open onClose={() => {}} title="Practice settings" header="Vocabulary" description="Choose how to practise." footer={<button>Save</button>}><label>Mode<input /></label></ModalFrame>);
  expect(screen.getByRole('dialog', { name: 'Practice settings' })).toHaveAccessibleDescription('Choose how to practise.');
  expect(screen.getByRole('heading', { name: 'Practice settings' })).not.toHaveClass('sr-only');
  expect(screen.getByRole('button', { name: 'Save' })).toBeVisible();
});
test('busy modal prevents Escape and close button dismissal', async () => {
  const close = vi.fn();
  render(<ModalFrame open busy onClose={close} title="Saving" header="Settings"><p>Wait</p></ModalFrame>);
  const user = userEvent.setup();
  expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
  await user.keyboard('{Escape}');
  expect(close).not.toHaveBeenCalled();
});
test('legacy children and accessible title remain supported', () => {
  render(<ModalFrame open onClose={() => {}} title="Legacy"><div className="modal"><h3>Existing heading</h3><button>Existing save</button></div></ModalFrame>);
  expect(screen.getByRole('dialog', { name: 'Legacy' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Existing save' })).toBeVisible();
});
test.each([{ isComposing: true }, { keyCode: 229 }])('does not dismiss on Escape during IME composition (%j)', (composition) => {
  const close = vi.fn();
  render(<ModalFrame open onClose={close} title="Compose"><input aria-label="Note" /></ModalFrame>);
  const input = screen.getByLabelText('Note');
  fireEvent.keyDown(input, { key: 'Escape', ...composition });
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
});
