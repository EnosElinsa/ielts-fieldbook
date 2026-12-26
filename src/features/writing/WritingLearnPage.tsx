import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, CircleCheck, Lightbulb, ListChecks, PencilLine, RotateCcw } from 'lucide-react';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { wordCount } from '../../domain/utils';
import { accountId } from '../../storage/remote';
import { readExamRecovery, writeExamRecovery } from '../../storage/examRecovery';
import { CommuteGraph } from './lessons/CommuteGraph';
import { report } from './lessons/report';
import { essay } from './lessons/essay';
import {
  availableStep, readWorkbook, reviewProgress, revisionPrompt, stepDone, updateAnswer,
  type Answer, type ChoiceLesson, type ParagraphLesson, type Workbook, type WritingCourse, type WritingTask,
} from './lessons/course';
import '../../styles/writing-lessons.css';

const courses = { '1': report, '2': essay };
const labels = {
  '1': ['Read', 'Features', 'Introduction', 'Overview', 'Details 1', 'Details 2', 'Review'],
  '2': ['Question', 'Idea', 'Introduction', 'E-books', 'Longer hours', 'Conclusion', 'Review'],
};
const progressKey = (task: WritingTask) => `writing:lessons:v1:${task}`;
const lastTaskKey = 'writing:lessons:last';

function loadBook(owner: string | null, course: WritingCourse) {
  return readWorkbook(course, readExamRecovery(owner, progressKey(course.task)));
}

export default function WritingLearnPage() {
  const owner = accountId();
  return <WritingLessons key={owner} owner={owner} />;
}

function WritingLessons({ owner }: { owner: string | null }) {
  const [params, setParams] = useSearchParams();
  const [initialTask] = useState<WritingTask>(() => readExamRecovery(owner, lastTaskKey) === '2' ? '2' : '1');
  const requested = params.get('task');
  const task = requested === '1' || requested === '2' ? requested : initialTask;
  const [books, setBooks] = useState(() => ({ '1': loadBook(owner, report), '2': loadBook(owner, essay) }));
  const [failed, setFailed] = useState({ '1': false, '2': false });
  const course = courses[task];
  const book = books[task];
  const { step, answers } = book;
  const lesson = course.lessons[step];
  const answer = answers[step];
  const limit = availableStep(course, answers);
  const { complete, words, minimum } = reviewProgress(course, book);
  const { confirm, dialog } = useConfirmationDialog(JSON.stringify([owner, task]));
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef({ task, step });

  useLayoutEffect(() => {
    if (accountId() === owner) writeExamRecovery(owner, lastTaskKey, task);
  }, [owner, task]);

  useLayoutEffect(() => {
    if (previous.current.task === task && previous.current.step !== step) {
      heading.current?.focus({ preventScroll: true });
      const top = heading.current?.getBoundingClientRect().top ?? 0;
      if (top < 0 || top > window.innerHeight * 0.65) {
        heading.current?.scrollIntoView?.({ block: 'start' });
      }
    }
    previous.current = { task, step };
  }, [task, step]);

  const save = (next: Workbook) => {
    if (accountId() !== owner) return;
    setBooks(current => ({ ...current, [task]: next }));
    const couldNotSave = !writeExamRecovery(owner, progressKey(task), next);
    if (failed[task] !== couldNotSave) setFailed(current => ({ ...current, [task]: couldNotSave }));
  };
  const go = (index: number) => save({ ...book, step: index });
  const respond = (next: Answer) => save(updateAnswer(book, next));
  const restart = async () => {
    const reset = await confirm({
      title: `Restart Task ${task}?`,
      description: 'This will clear your answers and checks for this lesson on this device. Your other lesson and practice drafts will stay as they are.',
      confirmLabel: 'Restart lesson',
      destructive: true,
    });
    if (reset) save(readWorkbook(course, null));
  };

  return (
    <section className="view active writing-lessons">
      <div className="wl-tools">
        <div role="group" aria-label="Writing task" className="wl-tasks">
          {([report, essay]).map(item => (
            <button key={item.task} type="button" aria-pressed={task === item.task}
              onClick={() => setParams({ task: item.task }, { replace: true })}>
              Task {item.task}<span>{item.task === '1' ? 'Academic report' : 'Discussion essay'}</span>
              {reviewProgress(item, books[item.task]).complete && <CircleCheck size={16} aria-label="Complete" />}
            </button>
          ))}
        </div>
        <Link className="wl-link" to={`/write/questions?task=${task}`}>Question bank <ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
      <div className="wl-book">
        <ol className="wl-steps" aria-label="Lesson steps">
          {labels[task].map((label, i) => {
            const done = i === course.lessons.length ? complete : stepDone(course.lessons[i], answers[i]);
            return (
              <li key={i}>
                <button type="button" onClick={() => go(i)} disabled={i > limit}
                  aria-current={step === i ? 'step' : undefined} className={done ? 'done' : ''}>
                  <span aria-hidden="true">{done ? <Check size={15} /> : i + 1}</span>
                  <b><small className="sr-only">Step {i + 1} </small>{label}{done && <small className="sr-only"> complete</small>}</b>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="wl-spread">
          <SourcePage course={course} book={book} />
          <div className="wl-exercise" key={task}>
            <div className="wl-kicker">Step {step + 1} of {course.lessons.length + 1} · {lesson ? (lesson.kind === 'choice' ? 'Quick check' : 'Your turn') : 'Self-check'}</div>
            <h2 ref={heading} tabIndex={-1}>{lesson?.title ?? 'Review your response'}</h2>
            {lesson ? (
              <>
                <p className="wl-guide">{lesson.guide}</p>
                {lesson.kind === 'choice'
                  ? <ChoiceExercise lesson={lesson} answer={answer} respond={respond} />
                  : <WritingExercise key={step} lesson={lesson} answer={answer} respond={respond}
                      revision={answer.compared ? revisionPrompt(course, step, answer.text ?? '') : undefined}
                      total={words} minimum={minimum} />}
                {step === 1 && stepDone(lesson, answer) && (
                  <fieldset className="wl-plan">
                    <legend>Sketch your two paragraphs (optional)</legend>
                    <p>Jot down a few words. You can refer to them as you write.</p>
                    {course.notes.map(({ label, cue }, i) => (
                      <label key={label}>{label}
                        <input value={book.notes[i]} placeholder={cue} onChange={event => {
                          const notes = book.notes.slice();
                          notes[i] = event.target.value;
                          save({ ...book, notes });
                        }} />
                      </label>
                    ))}
                  </fieldset>
                )}
                <div className="wl-actions">
                  {step > 0 && <button type="button" className="btn text" onClick={() => go(step - 1)}><ArrowLeft size={15} aria-hidden="true" /> Back</button>}
                  {(lesson.kind === 'choice' || answer.compared) && <button type="button" className="btn primary" disabled={!stepDone(lesson, answer)}
                    onClick={() => go(limit === course.lessons.length ? limit : step + 1)}>
                    {step === course.lessons.length - 1 || limit === course.lessons.length ? 'Review response' : 'Next step'} <ArrowRight size={16} aria-hidden="true" />
                  </button>}
                </div>
              </>
            ) : <Review course={course} book={book} save={save} go={go} />}
          </div>
        </div>
      </div>
      <div className="wl-foot">
        {failed[task] ? <span role="alert">Could not save on this device. Keep this page open. <button type="button" className="wl-link" onClick={() => save(book)}>Retry save</button></span>
          : <span>Lesson progress stays in this browser until you sign out.</span>}
        <button type="button" className="wl-link" onClick={restart}><RotateCcw size={14} aria-hidden="true" /> Restart lesson</button>
      </div>
      {dialog}
    </section>
  );
}

function SourcePage({ course, book }: { course: WritingCourse; book: Workbook }) {
  const first = course.task === '1';
  const earlier = book.answers.slice(0, book.step).filter(answer => answer.text?.trim());
  return (
    <section className="wl-source" key={course.task} aria-label="Practice material">
      <div className="wl-kicker">Guided example · Task {course.task}</div>
      <h2>{course.title}</h2>
      <p className="wl-prompt">{course.prompt}</p>
      {first ? <CommuteGraph /> : (
        <div className="wl-notes">
          <h3><ListChecks size={18} aria-hidden="true" />{book.step < 2 ? 'Before you write' : 'Build each paragraph'}</h3>
          {book.step < 2 ? (
            <p>Find the decision in the question. Who is choosing, what can they change, and whose opinion does the question ask for?</p>
          ) : (
            <ol>
              <li><strong>Point</strong> What would change for a reader?</li>
              <li><strong>Reason</strong> How would the change help?</li>
              <li><strong>Example</strong> Picture one person using the service.</li>
            </ol>
          )}
        </div>
      )}
      {book.step > 1 && book.notes.some(note => note.trim()) && (
        <div className="wl-notes">
          <h3>Your plan</h3>
          {course.notes.map(({ label }, i) => book.notes[i].trim() &&
            <p key={label}><strong>{label}</strong> · {book.notes[i]}</p>)}
        </div>
      )}
      {earlier.length > 0 && book.step < course.lessons.length && (
        <details className="wl-earlier">
          <summary>Read what you’ve written</summary>
          {earlier.map((answer, i) => <p key={i}>{answer.text}</p>)}
        </details>
      )}
    </section>
  );
}

type ExerciseProps<T> = { lesson: T; answer: Answer; respond: (next: Answer) => void };

function ChoiceExercise({ lesson, answer, respond }: ExerciseProps<ChoiceLesson>) {
  const choice = answer.choice;
  const correct = choice === lesson.correct;
  return (
    <>
      <div role="group" aria-labelledby="wl-question" className="wl-choices">
        <h3 id="wl-question">{lesson.question}</h3>
        {lesson.choices.map((option, i) => (
          <button key={i} type="button" aria-pressed={choice === i} className={choice === i ? (correct ? 'right' : 'retry') : ''}
            onClick={() => { if (choice !== i) respond({ choice: i }); }}>
            <span>{String.fromCharCode(65 + i)}</span>{option.text}
          </button>
        ))}
      </div>
      <div role="status" className="wl-feedback">
        {choice !== undefined && <p><strong>{correct ? 'Correct. ' : 'Try again. '}</strong>{lesson.choices[choice].feedback}</p>}
      </div>
    </>
  );
}

function WritingExercise({ lesson, answer, respond, revision, total, minimum }: ExerciseProps<ParagraphLesson> & {
  revision?: string; total: number; minimum: number;
}) {
  const value = answer.text ?? '';
  const words = wordCount(value);
  return (
    <div className="wl-write">
      <label htmlFor="wl-answer">{lesson.question}</label>
      <details><summary><Lightbulb size={15} aria-hidden="true" /> Need a hint?</summary><p>{lesson.hint}</p></details>
      <textarea id="wl-answer" aria-describedby="wl-length" rows={lesson.suggestedWords > 60 ? 8 : 4} value={value} placeholder="Write in your own words…"
        onChange={event => respond({ text: event.target.value, compared: answer.compared && Boolean(event.target.value.trim()) })} />
      <div className="wl-compare" id="wl-length">
        <span>{words} {words === 1 ? 'word' : 'words'} · Aim for about {lesson.suggestedWords}</span>
        <span>Full response · {total} / {minimum} words</span>
      </div>
      {!answer.compared && <button type="button" className="btn primary" disabled={!words} onClick={() => respond({ ...answer, compared: true })}>Compare with example</button>}
      {answer.compared && (
        <div className="wl-example">
          {revision && <div className="wl-revise"><strong>Try a revision</strong><p>{revision}</p></div>}
          <h3>One possible answer</h3>
          <p>{lesson.model}</p>
          <h3>Why it works</h3>
          <p>{lesson.why}</p>
          <label className="wl-check">
            <input type="checkbox" checked={Boolean(answer.checked)} onChange={event => respond({ ...answer, checked: event.target.checked })} />
            {lesson.check}
          </label>
        </div>
      )}
    </div>
  );
}

function Review({ course, book, save, go }: {
  course: WritingCourse; book: Workbook; save: (next: Workbook) => void; go: (step: number) => void;
}) {
  const { words, minimum, complete } = reviewProgress(course, book);
  return (
    <div className="wl-review">
      <p className="wl-guide">{words} words · {minimum} minimum. {words < minimum ? `Add at least ${minimum - words} more. Use Edit to expand a paragraph.` : 'Read the four paragraphs together.'}</p>
      {course.lessons.map((lesson, i) => lesson.kind === 'write' && (
        <div className="wl-passage" key={i}>
          <button type="button" className="wl-link" aria-label={`Edit ${labels[course.task][i]}`} onClick={() => go(i)}>
            <PencilLine size={14} aria-hidden="true" /> Edit
          </button>
          <p>{book.answers[i].text}</p>
        </div>
      ))}
      <details>
        <summary>Compare with the full example</summary>
        {course.lessons.map((lesson, i) => lesson.kind === 'write' && <p key={i}>{lesson.model}</p>)}
      </details>
      <fieldset>
        <legend>Before you finish</legend>
        {course.checks.map((check, i) => (
          <label key={i} className="wl-check">
            <input type="checkbox" checked={book.checks[i]} onChange={event => {
              const checks = book.checks.slice();
              checks[i] = event.target.checked;
              save({ ...book, checks });
            }} />
            {check}
          </label>
        ))}
      </fieldset>
      <div role="status">
        {complete && <>
          <h3><CircleCheck size={18} aria-hidden="true" /> Lesson complete</h3>
          <p>{course.timing} Try a new question on your own. Open “Plan this response” if you need a reminder.</p>
          <Link className="btn primary" to={`/write/questions?task=${course.task}`}>Practise Task {course.task} <ArrowRight size={16} aria-hidden="true" /></Link>
        </>}
      </div>
    </div>
  );
}
