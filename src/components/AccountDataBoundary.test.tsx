import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { AccountDataBoundary } from './AccountDataBoundary';
const m = vi.hoisted(() => ({status:'unloaded', booted:undefined as boolean | undefined,load:vi.fn(),bank:vi.fn(),bankStatus:{} as Record<string,string>,bankErrors:{} as Record<string,string>}));
vi.mock('../context/FieldbookContext',()=>({useFieldbook:()=>({booted:m.booted,moduleStatus:{productive:m.status,vocabulary:m.status,vocabularyCore:m.status,planning:m.status},bankStatus:m.bankStatus,bankErrors:m.bankErrors,ensureAccountModule:m.load,ensureQuestionBank:m.bank})}));
afterEach(()=>{cleanup();vi.resetAllMocks();m.status='unloaded';m.booted=undefined;m.bankStatus={};m.bankErrors={};});

test('cached ready modules cannot start preparation until account initialization establishes its epoch',async()=>{
  m.status='ready';m.booted=false;m.load.mockResolvedValue(undefined);
  const view=render(<AccountDataBoundary modules={['vocabulary']}><p>Prepared account</p></AccountDataBoundary>);
  expect(m.load).not.toHaveBeenCalled();
  expect(screen.queryByText('Prepared account')).toBeNull();
  m.booted=true;view.rerender(<AccountDataBoundary modules={['vocabulary']}><p>Prepared account</p></AccountDataBoundary>);
  await act(async()=>{await Promise.resolve();});
  expect(m.load).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Prepared account')).toBeTruthy();
});
test('a missing module blocks dependent content while navigation outside the boundary stays usable', async()=>{
  let finish:()=>void=()=>{};
  m.load.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
  const view=render(<><button>Account</button><AccountDataBoundary modules={['productive']}><p>Complete history</p></AccountDataBoundary></>);
  expect(screen.queryByText('Complete history')).toBeNull();
  expect(screen.getByRole('button',{name:'Account'})).toBeTruthy();
  expect(m.bank).not.toHaveBeenCalled();
  await act(async()=>{m.status='ready';finish();});
  view.rerender(<><button>Account</button><AccountDataBoundary modules={['productive']}><p>Complete history</p></AccountDataBoundary></>);
  expect(screen.getByText('Complete history')).toBeTruthy();
});

test('a ready vocabulary module still waits for the current word scope, and a different word cannot reuse its completion', async()=>{
  m.status='ready';
  const finishes: (()=>void)[]=[];
  m.load.mockImplementation(()=>new Promise<void>(resolve=>{finishes.push(resolve);}));
  const view=render(<AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-a']}><p>Prepared word</p></AccountDataBoundary>);
  expect(screen.queryByText('Prepared word')).toBeNull();
  expect(m.load).toHaveBeenCalledWith('vocabulary',{entryIds:['word-a']});
  await act(async()=>{finishes[0]();});
  expect(screen.getByText('Prepared word')).toBeTruthy();
  view.rerender(<AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-b']}><p>Prepared word</p></AccountDataBoundary>);
  expect(screen.queryByText('Prepared word')).toBeNull();
  expect(m.load).toHaveBeenLastCalledWith('vocabulary',{entryIds:['word-b']});
  await act(async()=>{finishes[1]();});
  expect(screen.getByText('Prepared word')).toBeTruthy();
});

test('leaving one prepared word for all words waits for complete teaching instead of trusting the module-ready flag',async()=>{
  m.status='ready';m.load.mockResolvedValueOnce(undefined);
  const view=render(<AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-a']}><p>Prepared words</p></AccountDataBoundary>);
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByText('Prepared words')).toBeTruthy();
  let finish=()=>{};
  m.load.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
  view.rerender(<AccountDataBoundary modules={['vocabulary']}><p>Prepared words</p></AccountDataBoundary>);
  expect(screen.queryByText('Prepared words')).toBeNull();
  expect(m.load).toHaveBeenLastCalledWith('vocabulary');
  await act(async()=>{finish();});
  expect(screen.getByText('Prepared words')).toBeTruthy();
});

test('late completion of a previous word cannot unlock the current word',async()=>{
  m.status='ready';const finishes: (()=>void)[]=[];
  m.load.mockImplementation(()=>new Promise<void>(resolve=>{finishes.push(resolve);}));
  const view=render(<AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-a']}><p>Current word</p></AccountDataBoundary>);
  view.rerender(<AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-b']}><p>Current word</p></AccountDataBoundary>);
  await act(async()=>{finishes[0]();});
  expect(screen.queryByText('Current word')).toBeNull();
  await act(async()=>{finishes[1]();});
  expect(screen.getByText('Current word')).toBeTruthy();
});

test('a generic load failure names the area without repeating the title, and retry requests the module again',async()=>{
  m.load.mockRejectedValueOnce(new Error('Could not load study data.')).mockImplementationOnce(()=>new Promise<void>(()=>{}));
  render(<AccountDataBoundary modules={['productive']} area="writing records"><p>Writing desk</p></AccountDataBoundary>);
  await act(async()=>{await Promise.resolve();});
  const alert=screen.getByRole('alert');
  expect(within(alert).getByRole('heading',{name:'Your writing records could not load'})).toBeTruthy();
  expect(alert.textContent).toContain('Check your connection, then retry. Work you already saved is safe.');
  expect(alert.textContent).not.toContain('Could not load study data.');
  expect(alert.querySelector('small')).toBeNull();
  await act(async()=>{screen.getByRole('button',{name:'Retry'}).click();});
  expect(m.load).toHaveBeenCalledTimes(2);
  expect(m.load).toHaveBeenLastCalledWith('productive');
  expect(screen.getByRole('status').textContent).toContain('Loading your writing records…');
});

test('a specific load failure keeps its detail under the generic guidance',async()=>{
  m.load.mockRejectedValueOnce(new Error('Speaking topics are unavailable.'));
  render(<AccountDataBoundary modules={['productive']} area="speaking records"><p>Speaking desk</p></AccountDataBoundary>);
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByRole('heading',{name:'Your speaking records could not load'})).toBeTruthy();
  expect(screen.getByRole('alert').querySelector('small')?.textContent).toBe('Speaking topics are unavailable.');
});

test('a failed word scope retries its own teaching and can render after success',async()=>{
  m.status='ready';m.load.mockRejectedValueOnce(new Error('Word teaching unavailable')).mockResolvedValueOnce(undefined);
  render(<AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-a']}><p>Current word</p></AccountDataBoundary>);
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByText('Word teaching unavailable')).toBeTruthy();
  await act(async()=>{screen.getByRole('button',{name:/retry/i}).click();});
  expect(screen.getByText('Current word')).toBeTruthy();
  expect(m.load).toHaveBeenCalledTimes(2);
  expect(m.load).toHaveBeenLastCalledWith('vocabulary',{entryIds:['word-a']});
});

test('ready planning and empty-scope vocabularyCore render synchronously on initial mount without a loading flash', () => {
  m.status = 'ready';
  m.booted = true;
  m.load.mockResolvedValue(undefined);
  render(
    <AccountDataBoundary modules={['planning', 'vocabularyCore']} vocabularyEntryIds={[]}>
      <p>Today workspace</p>
    </AccountDataBoundary>,
  );
  expect(screen.getByText('Today workspace')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

test('ready vocabularyCore with empty entry scope renders synchronously while word-a -> word-b -> undefined still gates', async () => {
  m.status = 'ready';
  m.booted = true;
  const finishes: (() => void)[] = [];
  m.load.mockImplementation(() => new Promise<void>(resolve => { finishes.push(resolve); }));
  const view = render(
    <AccountDataBoundary modules={['vocabularyCore']} vocabularyEntryIds={[]}>
      <p>Scoped content</p>
    </AccountDataBoundary>,
  );
  expect(screen.getByText('Scoped content')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();

  view.rerender(
    <AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-a']}>
      <p>Scoped content</p>
    </AccountDataBoundary>,
  );
  expect(screen.queryByText('Scoped content')).toBeNull();
  await act(async () => { finishes[0](); });
  expect(screen.getByText('Scoped content')).toBeTruthy();

  view.rerender(
    <AccountDataBoundary modules={['vocabulary']} vocabularyEntryIds={['word-b']}>
      <p>Scoped content</p>
    </AccountDataBoundary>,
  );
  expect(screen.queryByText('Scoped content')).toBeNull();
  await act(async () => { finishes[1](); });
  expect(screen.getByText('Scoped content')).toBeTruthy();

  view.rerender(
    <AccountDataBoundary modules={['vocabulary']}>
      <p>Scoped content</p>
    </AccountDataBoundary>,
  );
  expect(screen.queryByText('Scoped content')).toBeNull();
  await act(async () => { finishes[2](); });
  expect(screen.getByText('Scoped content')).toBeTruthy();
});

test('refresh error banner wraps inline StateMessage in a div instead of a paragraph', async () => {
  m.status = 'ready';
  m.booted = true;
  m.bankStatus = { writing: 'ready' };
  m.bankErrors = { writing: 'Refresh failed' };
  m.load.mockResolvedValue(undefined);
  m.bank.mockResolvedValue([]);
  const view = render(
    <AccountDataBoundary modules={['productive']} banks={['writing']} area="writing records">
      <p>Writing content</p>
    </AccountDataBoundary>,
  );
  await act(async () => { await Promise.resolve(); });
  const wrapper = view.container.querySelector('.async-refresh-error');
  expect(wrapper).not.toBeNull();
  expect(wrapper!.tagName).toBe('DIV');
});
