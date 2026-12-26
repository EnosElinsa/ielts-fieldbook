import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { readExamRecovery, writeExamRecovery, clearAccountExamRecovery } from '../../storage/examRecovery';
import WritingLearnPage from './WritingLearnPage';
import { WritingPracticeGuide } from './WritingPracticeGuide';
import { essay } from './lessons/essay';
import { report } from './lessons/report';
import { tracks, stepLabels } from './lessons/catalog';
import { readWorkbook, reviewProgress, revisionPrompt, type WritingCourse } from './lessons/course';
import { readRewrite } from './lessons/progress';
import { lessonLabel, matchesLesson } from './lessonMatch';

const owner = vi.hoisted(() => ({ current: 'learner-a' }));
vi.mock('../../storage/remote', () => ({ accountId: () => owner.current }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  vi.restoreAllMocks();
  owner.current = 'learner-a';
});

const page = (search = '') => <MemoryRouter initialEntries={['/write/learn' + search]}><WritingLearnPage /></MemoryRouter>;
const button = (name: string | RegExp) => screen.getByRole('button', { name });

function startWriting(course: WritingCourse) {
  for (const lesson of course.lessons) {
    if (lesson.kind !== 'choice') return;
    const group = within(screen.getByRole('group', { name: lesson.question }));
    const options = group.getAllByRole('button');
    fireEvent.click(options[(lesson.correct + 1) % options.length]);
    expect(screen.getByRole('status')).toHaveTextContent('Try again');
    expect(button('Next step')).toBeDisabled();
    fireEvent.click(options[lesson.correct]);
    expect(screen.getByRole('status')).toHaveTextContent(lesson.choices[lesson.correct].feedback);
    if (lesson === course.lessons[1]) {
      fireEvent.change(screen.getByRole('textbox', { name: course.notes[0].label }), { target: { value: 'My first point' } });
    }
    fireEvent.click(button('Next step'));
  }
}

test.each([report, essay])('Task $task requires a first attempt, assembles only learner text and reopens checks after revisions', course => {
  render(page('?task=' + course.task));
  expect(button(/Step 7/)).toBeDisabled();
  startWriting(course);
  expect(screen.getByText(/My first point/)).toBeVisible();
  const paragraphs = course.lessons.filter(item => item.kind === 'write');
  expect(paragraphs).toHaveLength(4);
  paragraphs.forEach((lesson, i) => {
    const input = screen.getByRole('textbox', { name: lesson.question });
    expect(screen.queryByText(lesson.model)).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: '  ' } });
    expect(button('Compare with example')).toBeDisabled();
    fireEvent.change(input, { target: { value: 'My version. ' + lesson.model } });
    fireEvent.click(button('Compare with example'));
    expect(screen.getByText(lesson.model)).toBeVisible();
    const next = button(i === 3 ? 'Review response' : 'Next step');
    expect(next).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: lesson.check }));
    fireEvent.click(next);
  });
  expect(screen.getAllByText(/^My version/)).toHaveLength(4);
  expect(screen.queryByText('Lesson complete')).not.toBeInTheDocument();
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  expect(screen.getByText('Lesson complete')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Find similar questions' })).toHaveAttribute('href', '/write/questions?task=' + course.task + '&lesson=' + course.id);
  expect(button(/Next lesson/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Practise Task ' + course.task })).toHaveAttribute('href', '/write/questions?task=' + course.task);
  fireEvent.click(button('Edit Introduction'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Revised.' } });
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(button(/Step 7/)).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Review response'));
  expect(screen.getByText('Revised.')).toBeInTheDocument();
  expect(screen.getByText(/Add at least/)).toBeInTheDocument();
  screen.getAllByRole('checkbox').forEach(box => {
    expect(box).not.toBeChecked();
    fireEvent.click(box);
  });
  expect(screen.queryByText('Lesson complete')).not.toBeInTheDocument();
});

test('the two courses resume separately and account changes never surface another learner’s work', () => {
  const view = render(page());
  startWriting(report);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft A' } });
  fireEvent.click(button(/^Task 2/));
  startWriting(essay);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft B' } });
  view.unmount();
  const second = render(page());
  expect(screen.getByRole('textbox')).toHaveValue('Draft B');
  fireEvent.click(button(/^Task 1/));
  expect(screen.getByRole('textbox')).toHaveValue('Draft A');
  owner.current = 'learner-b';
  second.rerender(page());
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.queryByText('Draft A')).not.toBeInTheDocument();
  clearAccountExamRecovery('learner-a');
  owner.current = 'learner-a';
  second.rerender(page());
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

test('a stale or corrupted lesson cannot unlock review or write into another account', () => {
  writeExamRecovery(owner.current, 'writing:lessons:v1:1', { step: 99, answers: [{ choice: 9 }], checks: [true] });
  render(page());
  expect(screen.getByText('Read the graph')).toBeVisible();
  owner.current = 'learner-b';
  fireEvent.click(button(/Share of commuters by travel method, past/));
  expect(button('Next step')).toBeDisabled();
  expect(readExamRecovery('learner-b', 'writing:lessons:v1:1')).toBeNull();
});

test('storage failure keeps the current response editable and retry saves it', () => {
  render(page());
  startWriting(report);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota exceeded'); });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'On this device' } });
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
  fireEvent.click(button('Retry save'));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  cleanup();
  render(page());
  expect(screen.getByRole('textbox')).toHaveValue('On this device');
});

test('revision prompts respond to the actual text and disappear when the learner edits it', () => {
  render(page());
  startWriting(report);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'This graph compares travel patterns.' } });
  fireEvent.click(button('Compare with example'));
  expect(screen.getByText(/Check the time span/)).toBeVisible();
  fireEvent.change(input, { target: { value: 'The graph compares the percentages of people in Brookfield who used four different methods of commuting between 2010 and 2022.' } });
  expect(screen.queryByText(/Check the time span/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Next step'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Overall, car use dropped to 25%.' } });
  fireEvent.click(button('Compare with example'));
  expect(screen.getByText(/moving the percentages/)).toBeVisible();
  expect(screen.getByText(/Full response · 26 \/ 150 words/)).toBeVisible();
});

test('a restart needs confirmation and clears only the chosen task', async () => {
  render(page());
  startWriting(report);
  fireEvent.click(button(/^Task 2/));
  startWriting(essay);
  fireEvent.click(button('Restart lesson'));
  fireEvent.click(button('Cancel'));
  expect(screen.getByRole('textbox')).toBeInTheDocument();
  fireEvent.click(button('Restart lesson'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restart lesson' }));
  expect(await screen.findByText('Unpack the question')).toBeVisible();
  fireEvent.click(button(/^Task 1/));
  expect(screen.getByRole('textbox')).toBeInTheDocument();
});

test('all 13 lessons have coherent steps, adequate models and a bank mapping', () => {
  const courses = Object.values(tracks).flat();
  expect(new Set(courses.map(c => c.id)).size).toBe(13);
  expect(tracks['1']).toHaveLength(8);
  expect(tracks['2']).toHaveLength(5);
  for (const course of courses) {
    expect(lessonLabel(course.task, course.id)).toBeTruthy();
    expect(matchesLesson({ id: 'sample', type: course.task, prompt: course.prompt, format: course.name }, course.id), course.id).toBe(true);
    expect(Boolean(course.Visual)).toBe(course.task === '1');
    expect(stepLabels(course)).toHaveLength(7);
    expect(course.lessons.map(l => l.kind)).toEqual(['choice', 'choice', 'write', 'write', 'write', 'write']);
    const book = readWorkbook(course, null);
    book.answers = course.lessons.map((lesson, step) => {
      if (lesson.kind === 'choice') {
        expect(lesson.choices[lesson.correct]).toBeDefined();
        expect(lesson.choices).toHaveLength(3);
        expect(lesson.choices.every(c => c.text && c.feedback)).toBe(true);
        return { choice: lesson.correct };
      }
      expect(revisionPrompt(course, step, lesson.model), course.id + ' ' + step).toBeUndefined();
      return { text: lesson.model, checked: true, compared: true };
    });
    book.checks.fill(true);
    expect(reviewProgress(course, book).complete, course.id).toBe(true);
  }
});

test('the lesson menu resumes each workbook and offers lighter guidance without forcing an example', () => {
  render(page('?task=1&lesson=opinion'));
  expect(screen.getByText('Read the graph')).toBeVisible();
  fireEvent.click(button(/Lesson 1 of 8/));
  fireEvent.click(button(/Maps/));
  const maps = tracks['1'][7];
  expect(button('Fewer hints')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText(maps.lessons[0].guide)).not.toBeVisible();
  fireEvent.click(screen.getByText('Show guidance'));
  expect(screen.getByText(maps.lessons[0].guide)).toBeVisible();
  startWriting(maps);
  const intro = maps.lessons[2];
  if (intro.kind !== 'write') throw new Error('Missing introduction');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: intro.model } });
  fireEvent.click(button('Check my paragraph'));
  expect(screen.queryByText(/2010 to 2022/)).toBeNull();
  expect(screen.getByText('Show example and explanation').closest('details')).not.toHaveAttribute('open');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Next step'));
  fireEvent.click(button(/^Task 2/));
  fireEvent.click(button(/^Task 1/));
  expect(screen.getByRole('heading', { name: maps.lessons[3].title })).toBeVisible();
  fireEvent.click(button(/Lesson 8 of 8/));
  fireEvent.click(button(/Line graph/));
  expect(screen.getByText('Read the graph')).toBeVisible();
  expect(button('Guided')).toHaveAttribute('aria-pressed', 'true');
});

test.each([
  ['bar', 4, 'Enrolments increased steadily each year.', /two observations/],
  ['pie', 2, 'The two charts show the shares in 2020 and 2040.', /predictions/],
  ['table', 4, 'The museum recorded 800 visits.', /scale/],
  ['mixed', 4, 'Production rose to 100 bikes.', /thousand/],
  ['process', 5, 'The trays are dried at 110°C.', /dryer/],
  ['cycle', 5, 'Finally, the adult butterfly emerges.', /final arrow/],
  ['map', 4, 'The garden became a playground.', /footpath/],
  ['opinion', 3, 'Firstly, it saves money. Secondly, everyone enjoys it.', /separate claims/],
] as const)('revision cues are specific to %s', (id, step, draft, cue) => {
  const course = Object.values(tracks).flat().find(item => item.id === id)!;
  expect(revisionPrompt(course, step, draft)).toMatch(cue);
});

test('an optional sentence drill is saved separately and excluded from the word count', () => {
  const course = tracks['2'][1];
  const book = readWorkbook(course, null);
  book.step = 3;
  book.answers = course.lessons.map(l => l.kind === 'choice' ? { choice: l.correct } : {});
  book.answers[2] = { text: 'One opening sentence.', compared: true, checked: true };
  writeExamRecovery(owner.current, 'writing:lessons:v1:opinion', book);
  render(page('?task=2&lesson=opinion'));
  fireEvent.click(screen.getByText('Practise one sentence first'));
  expect(button('Compare sentences')).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Schools should teach cooking/), { target: { value: 'An unrelated trial sentence.' } });
  fireEvent.click(button('Compare sentences'));
  expect(screen.getByText(/a limited budget/)).toBeVisible();
  expect(screen.getByText(/Full response · 3 \/ 250/)).toBeInTheDocument();
  cleanup();
  render(page());
  expect(screen.getByLabelText(/Schools should teach cooking/)).toHaveValue('An unrelated trial sentence.');
});

test('a timed rewrite starts blank, survives reload paused and keeps the timed original during revision', () => {
  vi.useFakeTimers();
  render(page());
  startWriting(report);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Guided draft.' } });
  fireEvent.click(button('Timed rewrite'));
  expect(screen.getByRole('timer')).toHaveTextContent('20:00');
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(screen.queryByText('Your plan')).not.toBeInTheDocument();
  expect(screen.queryByText(/Compare with/)).not.toBeInTheDocument();
  fireEvent.click(button('Start timer'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Timed answer.' } });
  act(() => vi.advanceTimersByTime(3500));
  expect(screen.getByRole('timer')).toHaveTextContent('19:57');
  cleanup();
  render(page());
  expect(screen.getByRole('textbox')).toHaveValue('Timed answer.');
  expect(screen.getByRole('textbox')).toHaveAttribute('readonly');
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByRole('timer')).toHaveTextContent('19:57');
  fireEvent.click(button('Resume timer'));
  act(() => vi.advanceTimersByTime(1197000));
  expect(screen.getByRole('status')).toHaveTextContent('Time is up');
  fireEvent.click(button('Make an untimed revision'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Revised answer.' } });
  expect(screen.getByText('Timed answer.')).toBeVisible();
  fireEvent.click(button('Guided'));
  expect(screen.getByRole('textbox')).toHaveValue('Guided draft.');
  fireEvent.click(button('Timed rewrite'));
  expect(screen.getByRole('textbox')).toHaveValue('Revised answer.');
  fireEvent.click(button(/^Task 2/));
  fireEvent.click(button('Timed rewrite'));
  expect(screen.getByRole('timer')).toHaveTextContent('40:00');
  expect(screen.getByRole('textbox')).toHaveValue('');
});

test('timed work is scoped to its account and stale timer ticks cannot write to either owner', () => {
  vi.useFakeTimers();
  const view = render(page('?task=1&lesson=bar'));
  fireEvent.click(button('Timed rewrite'));
  fireEvent.click(button('Start timer'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Owner A only' } });
  owner.current = 'learner-b';
  act(() => vi.advanceTimersByTime(3000));
  expect(readExamRecovery('learner-b', 'writing:lessons:v1:bar:timed')).toBeNull();
  expect(readExamRecovery('learner-a', 'writing:lessons:v1:bar:timed')).toMatchObject({ seconds: 1200 });
  view.rerender(page());
  fireEvent.click(button('Timed rewrite'));
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(readRewrite(report, { phase: 'paused', seconds: -5, text: 'Safe text', checks: [true] })).toMatchObject({
    seconds: 1200, text: 'Safe text', checks: [false, false, false],
  });
});

test.each([
  ['地图', /compass/], ['Process', /arrows/], ['Line graph', /Trace each/], ['bar', /bar heights/],
  ['pie', /whole represents/], ['Table', /column headings/], ['Mixed charts', /units separately/],
] as const)('the desk guide adapts to %s', (format, tip) => {
  render(<WritingPracticeGuide question={{ id: '1', type: '1', format }} mode="overview" />);
  fireEvent.click(screen.getByText('Plan this response'));
  expect(screen.getByText(tip)).toBeVisible();
  fireEvent.click(button('Next tip'));
  expect(screen.getByText(/Introduce the visual/)).toBeVisible();
  fireEvent.click(button('Next tip'));
  expect(button('Next tip')).toBeDisabled();
});
