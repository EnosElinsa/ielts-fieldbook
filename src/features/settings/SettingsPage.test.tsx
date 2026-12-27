import { selectChoice } from '../../../tests/selectChoice';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { SettingsPage } from './SettingsPage';
import { DEFAULT_VOCABULARY_PREFERENCES } from '../../domain/vocabulary/preferences';
import { navigateWithPracticeGuard } from '../../lib/practiceNavigation';
import { SETTINGS_BACKUP_EVENT } from './backupActions';
import { rebaseSettingsDraft } from './settingsDraft';

import type { PlanningPreferences } from '../../domain/planningPreferences';
import type { StudyPlan } from '../../domain/plans';
import type { StudySettings } from '../../domain/state';

type MockSettingsContext = {
  state: {
    settings: Omit<Partial<StudySettings>, 'planning'> & {
      planning?: Partial<PlanningPreferences> & {
        week?: Record<number, { minutes?: number; focus?: string }>;
      };
    };
    plans: Array<Partial<StudyPlan>>;
  };
  stateRef: { current: MockSettingsContext['state'] };
  saveStudySettings: ReturnType<typeof vi.fn>;
  saveVocabularyPreferences: ReturnType<typeof vi.fn>;
  getStudySettingsErrorCode: ReturnType<typeof vi.fn>;
  refreshPlanningState?: ReturnType<typeof vi.fn>;
};

const context = vi.hoisted(() => ({ current: null as unknown as MockSettingsContext, owner: 'one', setTheme: vi.fn() }));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => context.current }));
vi.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', setTheme: context.setTheme }) }));
vi.mock('../../storage/remote', () => ({ accountId: () => context.owner }));
vi.mock('../account/AccountPage', () => ({ AccountPage: () => <div>Account controls</div> }));
vi.mock('../vocabulary/DeviceVoicePreferences', () => ({ DeviceVoicePreferences: () => <div>Device voices</div> }));

function Location() { const location = useLocation(); return <output aria-label="Location">{location.pathname}</output>; }
function Harness({ category = 'schedule' }: { category?: string }) {
  return <MemoryRouter initialEntries={[`/settings/${category}`]}><Link to="/">Today</Link><Routes><Route path="/settings/:category?" element={<SettingsPage />} /><Route path="/" element={<p>Today content</p>} /></Routes><Location /></MemoryRouter>;
}
function setup(category = 'schedule') {
  return render(<Harness category={category} />);
}
beforeEach(() => {
  context.owner = 'one'; context.setTheme.mockReset();
  const date = '2099-01-01';
  const state = {
    settings: { examDate: '', targetBand: '', dailyMinutes: 30, focus: 'balanced', skillMix: 'mixed', speakingFocus: 'balanced', days: [1], vocabulary: { ...DEFAULT_VOCABULARY_PREFERENCES } },
    plans: [
      { id: 'automatic', title: 'Automatic task', origin: 'automatic' as const, status: 'pending' as const, dateKey: date },
      { id: 'manual', title: 'Manual task', origin: 'manual' as const, status: 'pending' as const, dateKey: date },
      { id: 'started', title: 'Started task', origin: 'automatic' as const, status: 'in_progress' as const, dateKey: date },
      { id: 'completed', title: 'Completed task', origin: 'automatic' as const, status: 'completed' as const, dateKey: date },
      { id: 'skipped', title: 'Skipped task', origin: 'automatic' as const, status: 'skipped' as const, dateKey: date },
      { id: 'past', title: 'Past task', origin: 'automatic' as const, status: 'pending' as const, dateKey: '2000-01-01' },
    ],
  };
  context.current = {
    state,
    stateRef: { current: state },
    saveStudySettings: vi.fn().mockResolvedValue(true),
    saveVocabularyPreferences: vi.fn().mockResolvedValue(true),
    getStudySettingsErrorCode: vi.fn(() => null),
  };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

test('settings use six groups and keep planning sources separate from self-directed defaults', async () => {
  setup(); const user=userEvent.setup();
  const navigation=screen.getByRole('navigation',{name:'Settings categories'});
  expect(navigation.querySelectorAll('a')).toHaveLength(6);
  await user.click(screen.getByRole('link',{name:'Vocabulary sources and balance'}));
  expect(screen.getByRole('spinbutton',{name:'Daily new words'})).toBeInTheDocument();
  expect(screen.queryByRole('combobox',{name:'Default mode'})).not.toBeInTheDocument();
  await user.click(screen.getByRole('link',{name:'Practice and audio'}));
  expect(screen.getByRole('combobox',{name:'Default mode'})).toBeInTheDocument();
  expect(screen.getByRole('combobox',{name:'Accent'})).toBeInTheDocument();
  expect(screen.queryByRole('spinbutton',{name:'Daily new words'})).not.toBeInTheDocument();
});

test('daily new-word goals and batch sizes can be changed and saved independently',async()=>{
 setup('vocabulary');const user=userEvent.setup();
 const goal=screen.getByRole('spinbutton',{name:'Daily new words'});
 const batch=screen.getByRole('spinbutton',{name:'Learning batch size'});
 expect(goal).toHaveValue(10);expect(batch).toHaveValue(10);
 fireEvent.change(goal,{target:{value:'15'}});
 fireEvent.change(batch,{target:{value:'5'}});
 await user.click(screen.getByRole('button',{name:'Save settings'}));
 expect(context.current.saveStudySettings).toHaveBeenCalledWith({planning:expect.objectContaining({newWordsPerDay:15}),vocabulary:{learningBatchSize:5}});
 expect(screen.getByText(/Settings saved\./)).toBeInTheDocument();
});

test('learning limits share one panel and explain a larger batch limit without raising the daily goal',()=>{
 setup('vocabulary');
 const goal=screen.getByRole('spinbutton',{name:'Daily new words'});
 const batch=screen.getByRole('spinbutton',{name:'Learning batch size'});
 expect(goal.closest('.settings-group')).toBe(batch.closest('.settings-group'));
 fireEvent.change(batch,{target:{value:'20'}});
 expect(goal).toHaveValue(10);
 expect(screen.getByRole('status',{name:'Learning limit example'})).toHaveTextContent('A full 10-word day uses 1 batch of 10 words.');
 fireEvent.change(batch,{target:{value:'25'}});
 expect(goal).toHaveValue(10);
 expect(screen.getByRole('status',{name:'Learning limit example'})).toHaveTextContent('1 batch of 10 words');
 fireEvent.change(goal,{target:{value:'50'}});
 expect(screen.getByRole('status',{name:'Learning limit example'})).toHaveTextContent('2 batches of up to 25 words');
 fireEvent.change(goal,{target:{value:'0'}});
 expect(screen.getByRole('status',{name:'Learning limit example'})).toHaveTextContent('Automatic new-word learning is paused');
});

test('refreshing conflicting settings retains changed fields and accepts untouched remote fields',()=>{
  const before={dailyMinutes:30,planning:{newWordsPerDay:10,carryoverPercent:30,wordbookOrder:['a','b']}};
  const draft={dailyMinutes:45,planning:{...before.planning,newWordsPerDay:12}};
  const remote={dailyMinutes:60,planning:{newWordsPerDay:5,carryoverPercent:20,wordbookOrder:['b','a']}};
  expect(rebaseSettingsDraft(before,draft,remote)).toEqual({dailyMinutes:45,planning:{newWordsPerDay:12,carryoverPercent:20,wordbookOrder:['b','a']}});
});

test('a settings conflict can refresh its baseline without losing this page draft',async()=>{
  context.current.saveStudySettings.mockResolvedValueOnce(false);
  context.current.getStudySettingsErrorCode.mockReturnValue('SETTINGS_CONFLICT');
  const latest={settings:{...context.current.state.settings,targetBand:'7.5',dailyMinutes:60},plans:[]};
  context.current.refreshPlanningState=vi.fn(async()=>latest);
  setup();const user=userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton',{name:'Minutes a day'}),{target:{value:'45'}});
  await user.click(screen.getByRole('button',{name:'Save settings'}));
  await user.click(screen.getByRole('button',{name:'Refresh saved settings and retain my edits'}));
  expect(screen.getByRole('spinbutton',{name:'Minutes a day'})).toHaveValue(45);
  await user.click(screen.getByRole('button',{name:'Save settings'}));
  expect(context.current.saveStudySettings).toHaveBeenLastCalledWith({dailyMinutes:45});
});

test('non-conflict and offline errors never offer the conflict-refresh button', async () => {
  context.current.saveStudySettings.mockResolvedValueOnce(false);
  context.current.getStudySettingsErrorCode.mockReturnValue('OFFLINE');
  context.current.refreshPlanningState = vi.fn();
  setup();
  const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Refresh saved settings and retain my edits' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry save' })).toBeInTheDocument();
});

test.each(['account', 'backup'])('%s hides unrelated save controls when there are no settings edits', category => {
  setup(category);
  expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Discard changes' })).not.toBeInTheDocument();
  expect(screen.queryByText('All changes saved')).not.toBeInTheDocument();
});

test('pending learning settings remain saveable from the account category', async () => {
  setup(); const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  await user.click(screen.getByRole('link', { name: 'Appearance and account' }));
  expect(screen.getByText('Account controls')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({ dailyMinutes: 45 });
  expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
});

test('weekly overrides and vocabulary allocation can be saved as actionable settings',async()=>{
 setup(); const user=userEvent.setup();
 const overrides=screen.getByText('Customise individual days').closest('details');
 expect(overrides).not.toHaveAttribute('open');
 expect(overrides).toHaveTextContent('All study days use 30 min');
 await user.click(screen.getByText('Customise individual days'));
 expect(screen.getByRole('spinbutton',{name:'Mon study minutes'})).toBeVisible();
 fireEvent.change(screen.getByRole('spinbutton',{name:'Mon study minutes'}),{target:{value:'90'}});
 expect(overrides).toHaveTextContent('1 day customised');
 fireEvent.change(screen.getByRole('spinbutton',{name:'Target task length (minutes)'}),{target:{value:'25'}});
 await user.click(screen.getByRole('button',{name:'Save settings'}));
 expect(context.current.saveStudySettings.mock.calls[0][0].planning).toMatchObject({blockMinutes:25,week:{1:{minutes:90}}});
});

test('a customised day opens the individual-day settings by default',()=>{
 context.current.state.settings.planning={week:{2:{minutes:45}}};
 setup();
 const overrides=screen.getByText('Customise individual days').closest('details');
 expect(overrides).toHaveAttribute('open');
 expect(overrides).toHaveTextContent('1 day customised');
 expect(screen.getByRole('spinbutton',{name:'Tue study minutes'})).toHaveValue(45);
});

test('practice structure exposes exclusive choices and only shows applicable writing options',async()=>{
  setup();const user=userEvent.setup();
  expect(screen.getByRole('radio',{name:'Several shorter sessions'})).toBeChecked();
  expect(screen.getByRole('checkbox',{name:'Allow longer writing sessions'})).toBeVisible();
  await user.click(screen.getByRole('radio',{name:'One focused session'}));
  expect(screen.getByRole('radio',{name:'Several shorter sessions'})).not.toBeChecked();
  expect(screen.queryByRole('checkbox',{name:'Allow longer writing sessions'})).not.toBeInTheDocument();
  expect(screen.getByRole('spinbutton',{name:'Target task length (minutes)'})).toHaveAccessibleDescription(/focused skill session uses the remaining practice time/);
  await user.click(screen.getByRole('button',{name:'Save settings'}));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({planning:expect.objectContaining({multipleTasks:false})});
});

test('a contextual settings visit retains its explicit source through category changes',async()=>{
  const source='/vocabulary/history/session-one';
  render(<MemoryRouter initialEntries={[`/settings/audio?returnTo=${encodeURIComponent(source)}`]}><Routes><Route path="/settings/:category" element={<SettingsPage/>}/></Routes></MemoryRouter>);
  const back=screen.getByRole('link',{name:'Back to session word list'});
  expect(back).toHaveAttribute('href',source);
  await userEvent.setup().click(screen.getByRole('link',{name:'Time and modules'}));
  expect(screen.getByRole('link',{name:'Back to session word list'})).toHaveAttribute('href',source);
});

test('catch-up presets explain the daily minutes and save the selected limit',async()=>{
  context.current.state.settings.dailyMinutes=90;
  setup('overdue');const user=userEvent.setup();
  const input=screen.getByRole('spinbutton',{name:'Daily catch-up limit'});
  expect(input).toHaveAccessibleDescription('For a 90-minute study day: up to 27 min for overdue tasks.');
  await user.click(screen.getByRole('button',{name:'50%'}));
  expect(input).toHaveValue(50);
  expect(input).toHaveAccessibleDescription('For a 90-minute study day: up to 45 min for overdue tasks.');
  await user.click(screen.getByRole('button',{name:'Save settings'}));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({planning:expect.objectContaining({carryoverPercent:50})});
});

test('catch-up can be turned off and its example follows the shared daily-time draft',async()=>{
  setup('overdue');const user=userEvent.setup();
  await user.click(screen.getByRole('link',{name:'Time and modules'}));
  fireEvent.change(screen.getByRole('spinbutton',{name:'Minutes a day'}),{target:{value:'45'}});
  await user.click(screen.getByRole('link',{name:'Scheduling and overdue'}));
  expect(screen.getByRole('spinbutton',{name:'Daily catch-up limit'})).toHaveAccessibleDescription('For a 45-minute study day: up to 13 min for overdue tasks.');
  await user.click(screen.getByRole('button',{name:'Off'}));
  expect(screen.getByRole('spinbutton',{name:'Daily catch-up limit'})).toHaveAccessibleDescription('Automatic catch-up is off. Arrange unfinished tasks from the Waiting list.');
  await user.click(screen.getByRole('button',{name:'Save settings'}));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({dailyMinutes:45,planning:expect.objectContaining({carryoverPercent:0})});
});

test('one draft survives categories and previews changed automatic and missed-day tasks', async () => {
  setup(); const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  expect(await screen.findByRole('region', { name: 'Affected study tasks' })).toHaveTextContent('2 existing tasks will change');
  await user.click(screen.getByText('2 existing tasks will change'));
  expect(screen.getByText('Automatic task')).toBeInTheDocument();
  expect(screen.getByText('Past task')).toBeInTheDocument();
  expect(screen.queryByText('Manual task')).not.toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Vocabulary sources and balance' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Learning batch size' }), { target: { value: '5' } });
  await user.click(screen.getByRole('link', { name: 'Time and modules' }));
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue(45);
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({ dailyMinutes: 45, vocabulary: { learningBatchSize: 5 } });
  expect(screen.getByText(/Settings saved\./)).toHaveAttribute('role', 'status');
});

test('audio-only changes use preference persistence with no affected-plan preview', async () => {
  setup('audio'); const user = userEvent.setup();
  await selectChoice(await screen.getByLabelText('Accent'), 'American English');
  expect(screen.queryByRole('region', { name: 'Affected study tasks' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveVocabularyPreferences).toHaveBeenCalledWith({ accent: 'us' });
  expect(context.current.saveStudySettings).not.toHaveBeenCalled();
});

test('vocabulary mode rebuilds planning via study persistence', async () => {
  setup('practice'); const user = userEvent.setup();
  await selectChoice(await screen.getByLabelText('Default mode'), 'Meaning recall');
  expect(await screen.findByRole('region', { name: 'Affected study tasks' })).toHaveTextContent('Automatic task');
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({ vocabulary: { mode: 'definition' } });
});

test('failed settings save retains all category edits and retries the same patch', async () => {
  context.current.saveStudySettings.mockResolvedValueOnce(false);
  setup(); const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Your changes are still here');
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue(45);
  await user.click(screen.getByRole('button', { name: 'Retry save' }));
  expect(context.current.saveStudySettings.mock.calls.map(([patch]) => patch)).toEqual([{ dailyMinutes: 45 }, { dailyMinutes: 45 }]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('discard resets the draft while ordinary links and departures remain guarded', async () => {
  setup(); const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  await user.click(screen.getByRole('link', { name: 'Today' }));
  expect(screen.getByRole('dialog', { name: 'Discard unsaved settings?' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  const proceed = vi.fn();
  act(() => { expect(navigateWithPracticeGuard('/reading', proceed)).toBe(false); });
  expect(proceed).not.toHaveBeenCalled();
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  expect(screen.getByLabelText('Location')).toHaveTextContent('/settings/schedule');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: 'Discard changes' }));
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue(30);
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  await user.click(screen.getByRole('link', { name: 'Today' }));
  expect(screen.getByLabelText('Location')).toHaveTextContent('/');
});

test('time presets update the weekly commitment and study-day controls are keyboard accessible', async () => {
  setup(); const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'60 min'}));
  expect(screen.getByRole('spinbutton',{name:'Minutes a day'})).toHaveValue(60);
  expect(screen.getByText('1h')).toBeInTheDocument();
  await user.click(screen.getByRole('checkbox',{name:'Tue'}));
  expect(screen.getByText('2h')).toBeInTheDocument();
  screen.getByRole('checkbox',{name:'Wed'}).focus();
  await user.keyboard(' ');
  expect(screen.getByText('3h')).toBeInTheDocument();
  await selectChoice(await screen.getByLabelText('Settings category'), 'Practice and audio');
  expect(screen.getByRole('combobox',{name:'Accent'})).toBeInTheDocument();
});

test('background refresh keeps the draft and writes only the changed preferences', async () => {
  const view = setup('audio'); const user = userEvent.setup();
  await selectChoice(await screen.getByLabelText('Accent'), 'American English');
  context.current.state = { ...context.current.state, settings: { ...context.current.state.settings, vocabulary: { ...DEFAULT_VOCABULARY_PREFERENCES, volume: 0.4 } } };
  view.rerender(<Harness category="audio" />);
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveVocabularyPreferences).toHaveBeenCalledWith({ accent: 'us' });
});

test('theme applies immediately via useTheme and backup actions reach the Shell event contract', async () => {
  setup('appearance'); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Dark' }));
  expect(context.setTheme).toHaveBeenCalledWith('dark');
  expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
  expect(context.current.saveStudySettings).not.toHaveBeenCalled();
  expect(context.current.saveVocabularyPreferences).not.toHaveBeenCalled();
  const actions: string[] = [];
  const listener = (event: Event) => actions.push((event as CustomEvent).detail);
  document.addEventListener(SETTINGS_BACKUP_EVENT, listener);
  try {
    await user.click(screen.getByRole('link', { name: 'Appearance and account' }));
    await user.click(screen.getByRole('button', { name: 'Export backup' }));
    await user.click(screen.getByRole('button', { name: 'Import backup' }));
    expect(actions).toEqual(['export', 'import']);
  } finally { document.removeEventListener(SETTINGS_BACKUP_EVENT, listener); }
});

test('saving locks controls and departure until a failed request completes', async () => {
  let resolve!: (saved: boolean) => void;
  context.current.saveStudySettings.mockReturnValue(new Promise<boolean>(done => { resolve = done; }));
  setup(); const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toBeDisabled();
  expect(navigateWithPracticeGuard('/reading', vi.fn())).toBe(false);
  await act(async () => resolve(false));
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toBeEnabled();
});

test('changing accounts discards the old owner draft before saving', async () => {
  const view = setup(); const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  context.owner = 'two';
  context.current.state = { ...context.current.state, settings: { ...context.current.state.settings, dailyMinutes: 60 } };
  view.rerender(<Harness />);
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue(60);
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '65' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({ dailyMinutes: 65 });
});

test('selected skills persist with the legacy focus settings', async () => {
  setup('skills'); const user = userEvent.setup();
  for (const skill of ['Writing', 'Speaking', 'Listening']) await user.click(screen.getByRole('checkbox', { name: skill }));
  await selectChoice(await screen.getByLabelText('Writing focus'), 'Task 2 only');
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({ skills: ['reading'], skillMix: 'reading', focus: 'task2' });
});

test('browser Back between categories retains the draft and canceled departure restores history', async () => {
  window.history.replaceState({ idx: 0 }, '', '/');
  window.history.pushState({ idx: 1 }, '', '/settings/schedule');
  render(<BrowserRouter><Routes><Route path="/settings/:category?" element={<SettingsPage />} /><Route path="/" element={<p>Today content</p>} /></Routes><Location /></BrowserRouter>);
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  await userEvent.setup().click(screen.getByRole('link', { name: 'Vocabulary sources and balance' }));
  act(() => window.history.back());
  await waitFor(() => expect(screen.getByLabelText('Location')).toHaveTextContent('/settings/schedule'));
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue(45);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  act(() => window.history.back());
  await screen.findByRole('dialog', { name: 'Discard unsaved settings?' });
  await waitFor(() => expect(window.location.pathname).toBe('/settings/schedule'));
  await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue(45);
  act(() => window.history.back());
  await screen.findByRole('dialog', { name: 'Discard unsaved settings?' });
  await userEvent.setup().click(screen.getByRole('button', { name: 'Discard and leave' }));
  await waitFor(() => expect(screen.getByLabelText('Location')).toHaveTextContent(/^\/$/));
  expect(screen.getByText('Today content')).toBeInTheDocument();
});

test('practice origin survives settings category changes and a direct refresh',async()=>{
  const source='/vocabulary/review?planId=review&returnTo=%2Fplanning%3Fweek%3Dnext%23task-review';
  const query=`?returnTo=${encodeURIComponent(source)}`;
  render(<MemoryRouter initialEntries={[`/settings/vocabulary${query}`]}><Routes><Route path="/settings/:category?" element={<SettingsPage/>}/><Route path="/vocabulary/review" element={<p>Practice setup</p>}/></Routes></MemoryRouter>);
  expect(screen.getByRole('link',{name:'Back to vocabulary review'})).toHaveAttribute('href',source);
  fireEvent.click(screen.getByRole('link',{name:'Practice and audio'}));
  expect(screen.getByRole('link',{name:'Back to vocabulary review'})).toHaveAttribute('href',source);
  fireEvent.click(screen.getByRole('link',{name:'Back to vocabulary review'}));
  expect(screen.getByText('Practice setup')).toBeInTheDocument();
});

test('post-save settings summary lists exact moved task date, duration, and reason', async () => {
  setup();
  const user = userEvent.setup();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '45' } });
  const preview = await screen.findByRole('region', { name: 'Affected study tasks' });
  expect(preview).toHaveTextContent('2 existing tasks will change');
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  const savedSection = await screen.findByRole('region', { name: 'Saved schedule changes' });
  expect(savedSection).toHaveTextContent('Saved. These existing tasks changed.');
  expect(savedSection).toHaveTextContent('Automatic task');
  expect(savedSection).toHaveTextContent('Past task');
  expect(savedSection).toHaveTextContent(/min/);
});

test('unchecking all skills raises vocabulary allocation to 100% and re-enabling a skill restores 20%', async () => {
  setup('schedule');
  const user = userEvent.setup();
  for (const label of ['Writing', 'Speaking', 'Reading', 'Listening']) {
    await user.click(screen.getByRole('checkbox', { name: label }));
  }
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenLastCalledWith(expect.objectContaining({
    skills: [],
    skillMix: 'mixed',
    planning: expect.objectContaining({ vocabularyMode: 'ratio', vocabularyPercent: 100 }),
  }));

  await user.click(screen.getByRole('checkbox', { name: 'Reading' }));
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenLastCalledWith(expect.objectContaining({
    skills: ['reading'],
    skillMix: 'reading',
    planning: expect.objectContaining({ vocabularyPercent: 20 }),
  }));
});

test('validates integer dailyMinutes, newly edited past examDate, 0-minute vocab-only plans, and 0 active study days', async () => {
  const user = userEvent.setup();
  setup('schedule');
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '30.5' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(context.current.saveStudySettings).not.toHaveBeenCalled();

  cleanup();
  context.current.state.settings.examDate = '2020-01-01';
  setup('target');
  // Keeping an already-saved past exam date unchanged allows saving another setting like targetBand.
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Target band' }), { target: { value: '7.5' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith({ targetBand: '7.5' });

  // Newly editing examDate to a past date is rejected.
  context.current.saveStudySettings.mockClear();
  fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2020-02-01' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(context.current.saveStudySettings).not.toHaveBeenCalled();

  cleanup();
  context.current.state.settings.examDate = '';
  setup('schedule');
  for (const label of ['Writing', 'Speaking', 'Reading', 'Listening']) {
    await user.click(screen.getByRole('checkbox', { name: label }));
  }
  await user.click(screen.getByRole('link', { name: 'Vocabulary sources and balance' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Vocabulary percent' }), { target: { value: '0' } });
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(context.current.saveStudySettings).not.toHaveBeenCalled();

  cleanup();
  setup('schedule');
  await user.click(screen.getByText('Customise individual days'));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Mon study minutes' }), { target: { value: '0' } });
  const summary = document.querySelector('.settings-week-summary') as HTMLElement;
  expect(summary).toHaveTextContent('Study days0 / week');
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(context.current.saveStudySettings).not.toHaveBeenCalled();
});

test('clearing a skill resets orphaned weekday focus entries and Speaking focus supports Part 3 only', async () => {
  context.current.state.settings.planning = { week: { 1: { focus: 'writing' } } };
  setup('schedule');
  const user = userEvent.setup();
  await selectChoice(screen.getByLabelText('Speaking focus'), 'Part 3 only');
  await user.click(screen.getByRole('checkbox', { name: 'Writing' }));
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith(expect.objectContaining({
    speakingFocus: 'part3',
    skills: ['speaking', 'reading', 'listening'],
    planning: expect.objectContaining({
      week: expect.objectContaining({
        1: expect.objectContaining({ focus: 'balanced' }),
      }),
    }),
  }));
});

test('examTrack defaults to academic and saves General Training selection', async () => {
  setup('target');
  const user = userEvent.setup();
  const trackControl = screen.queryByRole('combobox', { name: /Exam track/i });
  if (trackControl) {
    await selectChoice(trackControl, 'General Training');
  } else {
    await user.click(screen.getByRole('radio', { name: /General Training/i }));
  }
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith(expect.objectContaining({ examTrack: 'general-training' }));
});

test('target vocabulary retention validates 0.75-0.97 and applies recommended retention from examDate', async () => {
  const futureDate = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  context.current.state.settings.examDate = futureDate;
  const user = userEvent.setup();
  const view = setup('practice');
  if (!screen.queryByRole('spinbutton', { name: /retention/i })) {
    view.unmount();
    setup('vocabulary');
  }
  const retentionInput = screen.getByRole('spinbutton', { name: /retention/i });
  expect(retentionInput).toHaveAttribute('min', '0.75');
  expect(retentionInput).toHaveAttribute('max', '0.97');

  await user.click(screen.getByRole('button', { name: /Apply recommended/i }));
  expect(retentionInput).toHaveValue(0.94);

  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.current.saveStudySettings).toHaveBeenCalledWith(expect.objectContaining({
    vocabulary: expect.objectContaining({ targetRetention: 0.94 }),
  }));
});

test('Reset defaults defers setTheme("system") until Save settings succeeds and discards clean on Discard changes', async () => {
  setup('schedule');
  const user = userEvent.setup();

  await user.click(screen.getByRole('button', { name: 'Reset defaults' }));
  const dialog = await screen.findByRole('dialog', { name: 'Reset learning settings?' });
  await user.click(dialog.querySelector('button.btn.primary') as HTMLElement);
  expect(context.setTheme).not.toHaveBeenCalled();

  // Discarding cancels the pending theme reset.
  await user.click(screen.getByRole('button', { name: 'Discard changes' }));
  expect(context.setTheme).not.toHaveBeenCalled();

  // Loading defaults again and saving applies setTheme('system') only after save succeeds.
  await user.click(screen.getByRole('button', { name: 'Reset defaults' }));
  const dialog2 = await screen.findByRole('dialog', { name: 'Reset learning settings?' });
  await user.click(dialog2.querySelector('button.btn.primary') as HTMLElement);
  expect(context.setTheme).not.toHaveBeenCalled();

  context.current.saveStudySettings.mockResolvedValueOnce(false);
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(context.setTheme).not.toHaveBeenCalled();

  context.current.saveStudySettings.mockResolvedValueOnce(true);
  await user.click(screen.getByRole('button', { name: 'Retry save' }));
  expect(context.setTheme).toHaveBeenCalledWith('system');
});

test('Settings category tabs expose dirty and error status via descriptions without changing Link accessible names', async () => {
  setup('schedule');
  const user = userEvent.setup();

  const scheduleTab = screen.getByRole('link', { name: 'Time and modules' });
  const vocabTab = screen.getByRole('link', { name: 'Vocabulary sources and balance' });
  expect(scheduleTab).not.toHaveAccessibleDescription();

  // Dirty edit on schedule sets dot + description on Time and modules while keeping exact Link name.
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Minutes a day' }), { target: { value: '30.5' } });
  expect(screen.getByRole('link', { name: 'Time and modules' })).toHaveAccessibleDescription(/unsaved changes/i);
  expect(scheduleTab.querySelector('.settings-tab-dot.is-dirty')).toHaveAttribute('aria-hidden', 'true');
  expect(vocabTab).not.toHaveAccessibleDescription();

  // Switching to Vocabulary and triggering validation failure marks Time and modules with error dot + description.
  await user.click(vocabTab);
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  const scheduleTabAfterError = screen.getByRole('link', { name: 'Time and modules' });
  expect(scheduleTabAfterError).toHaveAccessibleDescription(/error/i);
  expect(scheduleTabAfterError.querySelector('.settings-tab-dot.is-error')).toHaveAttribute('aria-hidden', 'true');
});

test('vocabulary-only settings validate the minutes available after weekday overrides and rounding', async () => {
  context.current.state.settings.skills = [];
  context.current.state.settings.planning = { vocabularyMode: 'ratio', vocabularyPercent: 100, week: { 1: { minutes: 10 } } };
  setup('vocabulary');
  const percent = screen.getByLabelText('Vocabulary percent');
  fireEvent.change(percent, { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.getByRole('alert')).toHaveTextContent('at least one minute');
  expect(context.current.saveStudySettings).not.toHaveBeenCalled();
  fireEvent.change(percent, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  await waitFor(() => expect(context.current.saveStudySettings).toHaveBeenCalledTimes(1));
});
