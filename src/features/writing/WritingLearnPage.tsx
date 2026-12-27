import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowRight, Check, CircleCheck, Lightbulb, ListChecks, PencilLine, RotateCcw } from 'lucide-react';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { navigateWithPracticeGuard, usePracticeNavigationGuard } from '../../lib/practiceNavigation';
import { accountSignal } from '../../storage/accountIdentity';
import { wordCount } from '../../domain/utils';
import { accountId } from '../../storage/remote';
import { readExamRecovery, writeExamRecovery } from '../../storage/examRecovery';
import { LessonPicker } from './lessons/LessonPicker';
import { SkillPractice } from './transfer/SkillPractice';
import { TimedRewrite } from './lessons/TimedRewrite';
import { SentencePractice } from './lessons/SentencePractice';
import { DownloadWork, FullExample, PracticeLinks, ResponseChecks } from './lessons/ResponseReview';
import { stepLabels, tracks } from './lessons/catalog';
import { lastCourseKey, lastTaskKey, createProgressStore, resolveCourse, type LessonProgress, type SaveFailure } from './lessons/progress';
import {
  availableStep, readWorkbook, reviewProgress, revisionPrompt, stepDone, updateAnswer,
  type Answer, type ChoiceLesson, type ParagraphLesson, type Workbook, type WritingCourse, type WritingTask,
} from './lessons/course';
import '../../styles/writing-lessons.css';

export default function WritingLearnPage() {
  const owner = accountId();
  return <WritingLessons key={owner} owner={owner} />;
}

function WritingLessons({ owner }: { owner: string | null }) {
  const [params, setParams] = useSearchParams();
  const [initialTask] = useState<WritingTask>(() => readExamRecovery(owner, lastTaskKey) === '2' ? '2' : '1');
  const requested = params.get('task');
  const task = requested === '1' || requested === '2' ? requested : initialTask;
  const [store] = useState(() => createProgressStore(owner));
  const [progress, setProgress] = useState(store.initial);
  const [failed, setFailed] = useState<Record<string, SaveFailure | undefined>>({});
  const [last, setLast] = useState(() => ({
    '1': resolveCourse('1', readExamRecovery(owner, lastCourseKey('1'))),
    '2': resolveCourse('2', readExamRecovery(owner, lastCourseKey('2'))),
  }));
  const course = params.has('lesson') ? resolveCourse(task, params.get('lesson')) : last[task];
  const { book, support, rewrite } = progress[course.id];
  const timed = support === 'timed';
  const inPractice = params.get('skill') === '1';
  const showPractice = (open: boolean) => {
    const next = new URLSearchParams(params);
    next.set('task', task);
    next.set('lesson', course.id);
    if (open) next.set('skill', '1');
    else next.delete('skill');
    navigateWithPracticeGuard('/write/learn?' + next, () => setParams(next, { replace: true }));
  };
  const guided = support === 'guided';
  const nextCourse = tracks[task][tracks[task].indexOf(course) + 1];
  const choose = (item: WritingCourse) => {
    const next = new URLSearchParams(params);
    next.set('task', item.task);
    next.set('lesson', item.id);
    next.delete('skill');
    navigateWithPracticeGuard('/write/learn?' + next, () => setParams(next, { replace: true }));
  };
  const { step, answers } = book;
  const lesson = course.lessons[step];
  const answer = answers[step];
  const limit = availableStep(course, answers);
  const { complete, words, minimum } = reviewProgress(course, book);
  const { confirm, dialog } = useConfirmationDialog(JSON.stringify([owner, course.id, support]));
  const scope = accountSignal();
  usePracticeNavigationGuard({
    active: Boolean(failed[course.id]),
    onConfirmLeave: proceed => {
      void confirm({
        title: 'Leave this unsaved lesson?',
        description: 'Your latest changes are only in this tab. Cancel to retry or download your work. Leaving may lose these edits.',
        confirmLabel: 'Leave without saving',
        destructive: true,
      }).then(ok => { if (ok && !scope.aborted && accountId() === owner) proceed(); });
    },
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef({ course, step });
  const page = useRef<HTMLElement>(null);
  const jumpToExercise = () => {
    const target = page.current?.querySelector<HTMLElement>('.wl-exercise h2');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'start' });
  };

  useLayoutEffect(() => {
    if (accountId() !== owner) return;
    writeExamRecovery(owner, lastTaskKey, task);
    writeExamRecovery(owner, lastCourseKey(task), course.id);
    setLast(current => current[task] === course ? current : { ...current, [task]: course });
  }, [owner, task, course]);

  useLayoutEffect(() => {
    if (previous.current.course !== course) {
      if ((page.current?.getBoundingClientRect().top ?? 0) < 0) page.current?.scrollIntoView?.({ block: 'start' });
    } else if (previous.current.step !== step) {
      heading.current?.focus({ preventScroll: true });
      const top = heading.current?.getBoundingClientRect().top ?? 0;
      if (top < 0 || top > window.innerHeight * 0.65) {
        heading.current?.scrollIntoView?.({ block: 'start' });
      }
    }
    previous.current = { course, step };
  }, [course, step]);

  const update = (patch: Partial<LessonProgress>) => {
    if (scope.aborted || accountId() !== owner) return;
    setProgress(current => ({ ...current, [course.id]: { ...current[course.id], ...patch } }));
    const pending = store.save(course, patch);
    if (pending || failed[course.id]) setFailed(current => ({ ...current, [course.id]: pending }));
  };
  const save = (next: Workbook) => update({ book: next });
  const go = (index: number) => save({ ...book, step: index });
  const respond = (next: Answer) => save(updateAnswer(book, next));
  const restart = async () => {
    const reset = await confirm({
      title: `Restart ${course.name}?`,
      description: 'This will clear your answers and checks for this lesson on this device. Your timed response, other lessons and practice drafts will stay saved.',
      confirmLabel: 'Restart lesson',
      destructive: true,
    });
    if (reset) save(readWorkbook(course, null));
  };

  return (
    <section ref={page} className="view active writing-lessons">
      <div className="wl-tools">
        <div role="group" aria-label="Writing task" className="wl-tasks">
          {Object.values(last).map(item => (
            <button key={item.task} type="button" aria-pressed={task === item.task}
              onClick={() => choose(item)}>
              Task {item.task}<span>{item.task === '1' ? 'Academic reports' : 'Essays'}</span>
              {tracks[item.task].every(c => reviewProgress(c, progress[c.id].book).complete) && <CircleCheck size={16} aria-label="Complete" />}
            </button>
          ))}
        </div>
        <Link className="wl-link" to={`/write/questions?task=${task}`}>Question bank <ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
      {(!timed || inPractice) && <SkillPractice key={course.id} course={course} owner={owner} source={params}
        onOpen={() => showPractice(true)} onClose={() => showPractice(false)} />}
      {!inPractice && <>
      <LessonPicker key={`picker-${course.id}`} course={course} progress={progress} choose={choose}
        changeSupport={mode => { if (mode !== support) update({ support: mode }); }} />
      <div className="wl-book" key={'book-' + course.id}>
        {!timed && <ol className="wl-steps" aria-label="Lesson steps">
          {stepLabels(course).map((label, i) => {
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
        </ol>}
        <div className="wl-spread">
          <SourcePage key={support} course={course} book={timed ? undefined : book} guided={guided} jump={jumpToExercise} />
          {timed ? <TimedRewrite course={course} book={book} rewrite={rewrite} save={value => update({ rewrite: value })} />
            : <div className="wl-exercise">
            <h2 ref={heading} tabIndex={-1}>{lesson?.title ?? 'Review your response'}</h2>
            {lesson ? (
              <>
                {guided ? <p className="wl-guide">{lesson.guide}</p>
                  : <details className="wl-guide" key={`guide-${step}`}><summary>Show guidance</summary><p>{lesson.guide}</p></details>}
                {step === (task === '1' ? 4 : 3) && <SentencePractice course={course} value={book.sentence ?? ''}
                  change={sentence => save({ ...book, sentence })} />}
                {lesson.kind === 'choice'
                  ? <ChoiceExercise lesson={lesson} answer={answer} respond={respond} />
                  : <WritingExercise guided={guided} key={step} lesson={lesson} answer={answer} respond={respond}
                      revision={answer.compared ? revisionPrompt(course, step, answer.text ?? '') : undefined}
                      total={words} minimum={minimum} />}
                {step === 1 && stepDone(lesson, answer) && (
                  <fieldset className="wl-plan">
                    <legend>Sketch your two paragraphs (optional)</legend>
                    <p>Jot down a few words. You can refer to them as you write.</p>
                    {course.notes.map(({ label, cue }, i) => (
                      <label key={label}>{label}
                        <input value={book.notes[i]} placeholder={guided ? cue : undefined} onChange={event => {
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
            ) : <Review course={course} book={book} save={save} go={go}
                tryTimed={() => {
                  update({ support: 'timed' });
                  page.current?.scrollIntoView?.({ block: 'start' });
                }} nextCourse={nextCourse} choose={choose} />}
          </div>}
        </div>
      </div>
      <div className="wl-foot">
        {failed[course.id] === 'conflict' ? <span role="alert">This lesson changed elsewhere. Copy or download your work before reloading.</span>
          : failed[course.id] ? <span role="alert">Could not save on this device. Keep this page open. <button type="button" className="wl-link" onClick={() => update({})}>Retry save</button></span>
          : <span>Lesson progress stays in this browser until you sign out.</span>}
        {(!timed || rewrite.phase === 'review' || failed[course.id]) && <DownloadWork course={course} book={book} rewrite={rewrite} />}
        {!timed && <button type="button" className="wl-link" onClick={restart}><RotateCcw size={14} aria-hidden="true" /> Restart lesson</button>}
      </div>
      </>}
      {dialog}
    </section>
  );
}

function SourcePage({ course, book, guided, jump }: { course: WritingCourse; book?: Workbook; guided: boolean; jump: () => void }) {
  const earlier = book?.answers.slice(0, book.step).filter(answer => answer.text?.trim()) ?? [];
  const Visual = course.Visual;
  return (
    <section className="wl-source" aria-label="Practice material">
      <h2>{book ? course.title : `Task ${course.task} · ${course.name}`}</h2>
      <button type="button" className="wl-link wl-jump" onClick={jump}>
        {book ? `Go to step ${book.step + 1}` : 'Go to timed response'}
        <ArrowDown size={14} aria-hidden="true" />
      </button>
      <p className="wl-prompt">{course.prompt}</p>
      {Visual && <Visual />}
      {book && guided && course.task === '2' && (
        <div className="wl-notes">
          <h3><ListChecks size={18} aria-hidden="true" />{book.step < 2 ? 'Before you write' : 'Build each paragraph'}</h3>
          {book.step < 2 ? (
            <p>{course.skill} Which words in the question tell you what to do?</p>
          ) : (
            <ol>
              <li><strong>Point</strong> What is your answer to this part of the question?</li>
              <li><strong>Reason</strong> Why would this happen?</li>
              <li><strong>Example</strong> Show how it would affect a particular person or place.</li>
            </ol>
          )}
        </div>
      )}
      {book && book.step > 1 && book.notes.some(note => note.trim()) && (
        <div className="wl-notes">
          <h3>Your plan</h3>
          {course.notes.map(({ label }, i) => book.notes[i].trim() &&
            <p key={label}><strong>{label}</strong> · {book.notes[i]}</p>)}
        </div>
      )}
      {book && earlier.length > 0 && book.step < course.lessons.length && (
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

function WritingExercise({ lesson, answer, respond, revision, total, minimum, guided }: ExerciseProps<ParagraphLesson> & {
  revision?: string; total: number; minimum: number; guided: boolean;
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
        <span>{words} {words === 1 ? 'word' : 'words'} {guided && `· Aim for about ${lesson.suggestedWords}`}</span>
        <span>Full response · {total} / {minimum} words</span>
      </div>
      {!answer.compared && <button type="button" className="btn primary" disabled={!words} onClick={() => respond({ ...answer, compared: true })}>{guided ? 'Compare with example' : 'Check my paragraph'}</button>}
      {answer.compared && (
        <div className="wl-example">
          {revision && <div className="wl-revise"><strong>Optional check</strong><p>{revision}</p></div>}
          <p>Review the meaning yourself. These prompts can miss errors or flag a valid choice.</p>
          {guided ? <><h3>One possible answer</h3><p>{lesson.model}</p><h3>Why it works</h3><p>{lesson.why}</p></>
            : <details><summary>Show example and explanation</summary><p>{lesson.model}</p><strong>Why it works</strong><p>{lesson.why}</p></details>}
          <label className="wl-check">
            <input type="checkbox" checked={Boolean(answer.checked)} onChange={event => respond({ ...answer, checked: event.target.checked })} />
            {lesson.check}
          </label>
        </div>
      )}
    </div>
  );
}

function Review({ course, book, save, go, nextCourse, choose, tryTimed }: {
  nextCourse?: WritingCourse; choose: (item: WritingCourse) => void; tryTimed: () => void;
  course: WritingCourse; book: Workbook; save: (next: Workbook) => void; go: (step: number) => void;
}) {
  const { words, minimum, complete } = reviewProgress(course, book);
  return (
    <div className="wl-review">
      <p className="wl-guide">{words} words · {minimum} minimum. {words < minimum ? `Add at least ${minimum - words} more. Use Edit to expand a paragraph.` : 'Read the four paragraphs together.'}</p>
      {course.lessons.map((lesson, i) => lesson.kind === 'write' && (
        <div className="wl-passage" key={i}>
          <button type="button" className="wl-link" aria-label={`Edit ${stepLabels(course)[i]}`} onClick={() => go(i)}>
            <PencilLine size={14} aria-hidden="true" /> Edit
          </button>
          <p>{book.answers[i].text}</p>
        </div>
      ))}
      <FullExample course={course} />
      <ResponseChecks course={course} checks={book.checks} save={checks => save({ ...book, checks })} />
      <div role="status">
        {complete && <>
          <h3><CircleCheck size={18} aria-hidden="true" /> Lesson complete</h3>
          <p>This records your practice and self-checks. Try the same skill on another topic to see what you can do without help.</p>
          <p>{course.timing}</p>
          <button type="button" className="btn primary" onClick={tryTimed}>Try a timed rewrite <ArrowRight size={16} aria-hidden="true" /></button>
          <PracticeLinks course={course} />
          {nextCourse && <button type="button" className="wl-link" onClick={() => choose(nextCourse)}>Next lesson · {nextCourse.name} <ArrowRight size={15} aria-hidden="true" /></button>}
        </>}
      </div>
    </div>
  );
}
