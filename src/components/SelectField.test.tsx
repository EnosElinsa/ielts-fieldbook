import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { SelectField } from './SelectField';
afterEach(cleanup);
const options=[{value:'one',label:'First'},{value:'two',label:'Second'}];

test.each(['button', 'combobox'] as const)('%s triggers expose only attributes supported by their role', triggerRole => {
  render(<SelectField aria-label="Practice" triggerRole={triggerRole} value="one" options={options} />);
  const trigger = screen.getByRole(triggerRole, { name: 'Practice' });
  if (triggerRole === 'button') {
    expect(trigger).not.toHaveAttribute('aria-autocomplete');
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
  } else expect(trigger).toHaveAttribute('aria-autocomplete', 'none');
});

test('keyboard selection and Escape return focus to the trigger',async()=>{
  const user=userEvent.setup();const change=vi.fn();
  render(<SelectField aria-label="Practice" defaultValue="one" options={options} onValueChange={change}/>);
  const trigger=screen.getByRole('combobox',{name:'Practice'});trigger.focus();
  await user.keyboard('{ArrowDown}');
  await waitFor(()=>expect(screen.getByRole('option',{name:'First'})).toHaveFocus());
  await user.keyboard('{ArrowDown}{Enter}');
  expect(change).toHaveBeenCalledWith('two');
  await waitFor(()=>expect(trigger).toHaveFocus());
  await user.keyboard('{Enter}');expect(screen.getByRole('listbox')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test('pointer outside closes the popup without changing the selection',async()=>{
  const change=vi.fn();
  render(<><div data-testid="outside">Outside</div><SelectField aria-label="Practice" value="one" options={options} onValueChange={change}/></>);
  fireEvent.click(screen.getByRole('combobox',{name:'Practice'}));
  expect(screen.getByRole('listbox')).toBeInTheDocument();
  // DismissableLayer starts listening after the opening pointer event.
  await new Promise(resolve=>setTimeout(resolve,0));
  fireEvent.pointerDown(screen.getByTestId('outside'),{pointerType:'mouse'});
  await waitFor(()=>expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
  expect(change).not.toHaveBeenCalled();
});

test('closing a choice leaves focus on the next answer when the learner has moved on', async () => {
  render(<><SelectField aria-label="Practice" defaultValue="one" options={options} /><input aria-label="Next answer" /></>);
  const next = screen.getByRole('textbox', { name: 'Next answer' });
  fireEvent.click(screen.getByRole('combobox', { name: 'Practice' }));
  const option = screen.getByRole('option', { name: 'Second' });
  fireEvent.keyDown(option, { key: 'Enter' });
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  next.focus();
  // The select's focus restoration runs in the next task after closing.
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(next).toHaveFocus();
});
