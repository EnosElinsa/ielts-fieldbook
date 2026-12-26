import { useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { useConfirmationDialog } from '../../../components/useConfirmationDialog';
import { wordCount } from '../../../domain/utils';
import { formatClock } from '../../../lib/format';
import { useElapsedCountdown } from '../../../lib/useElapsedCountdown';
import { reviewProgress, type Workbook, type WritingCourse } from './course';
import { readRewrite, type Rewrite } from './progress';
import { FullExample, PracticeLinks, ResponseChecks } from './ResponseReview';

export function TimedRewrite({ course, book, rewrite, save }: {
  course: WritingCourse; book: Workbook; rewrite: Rewrite; save: (next: Rewrite) => void;
}) {
  // Only a mounted, active timer runs. Recovery and switches always reopen paused.
  const [running, setRunning] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const { confirm, dialog } = useConfirmationDialog(course.id);
  const { phase, seconds, text, revision, checks } = rewrite;
  const { minimum } = reviewProgress(course, book);
  const duration = course.task === '1' ? 20 : 40;
  const finish = (remaining: number) => {
    setRunning(false);
    save({ ...rewrite, phase: 'review', seconds: remaining });
  };
  useElapsedCountdown({
    seconds, running, scope: course.id,
    setSeconds: value => { if (value > 0) save({ ...rewrite, seconds: value }); },
    onComplete: () => finish(0),
    onBackground: () => setRunning(false),
  });
  const restart = async () => {
    setRunning(false);
    if (await confirm({
      title: 'Start a new timed response?',
      description: 'This clears the timed response and its revision for this lesson. Your step-by-step work will stay saved.',
      confirmLabel: 'Start over',
      destructive: true,
    })) save(readRewrite(course, null));
  };
  const start = () => {
    save({ ...rewrite, phase: 'paused' });
    setRunning(true);
    input.current?.focus();
  };
  const words = wordCount(revision ?? text);
  const review = phase === 'review';
  return (
    <div className="wl-exercise wl-timed">
      <h2 tabIndex={-1}>{review ? 'Review your timed response' : 'Write on your own'}</h2>
      {review ? (
        <div className="wl-review">
          <p role="status" className="wl-guide">
            {seconds === 0 ? 'Time is up.' : 'Finished early.'} {formatClock(duration * 60 - seconds)} used · {wordCount(text)} words
          </p>
          <div className="wl-passage"><p>{text || 'No text entered during the timed session.'}</p></div>
          {book.answers.some(a => a.text?.trim()) && (
            <details>
              <summary>Compare with your lesson draft</summary>
              {book.answers.map((answer, i) => answer.text && <p key={i}>{answer.text}</p>)}
            </details>
          )}
          <FullExample course={course} />
          {revision === undefined ? (
            <button type="button" className="wl-link" onClick={() => save({ ...rewrite, revision: text })}>Make an untimed revision</button>
          ) : (
            <div className="wl-write">
              <label htmlFor="wl-revision">Untimed revision</label>
              <textarea id="wl-revision" rows={8} value={revision} onChange={event => save({
                ...rewrite, revision: event.target.value, checks: checks.map(() => false),
              })} />
              <p>{words} words · Your original response stays above.</p>
            </div>
          )}
          <ResponseChecks course={course} checks={checks} save={values => save({ ...rewrite, checks: values })} />
          {words < minimum
            ? <p>Develop your answer by at least {minimum - words} more words in an untimed revision.</p>
            : checks.every(Boolean) && <h3>{revision === undefined ? 'Timed response reviewed' : 'Revision reviewed'}</h3>}
          <PracticeLinks course={course} />
        </div>
      ) : (
        <div className="wl-write">
          {phase === 'ready' && <p className="wl-guide">Try the same question in {duration} minutes without your notes or examples. Your lesson draft stays separate. Leaving the exercise pauses the timer.</p>}
          {phase === 'paused' && !running && <p role="status">Timer paused. Resume to keep writing.</p>}
          <div className="wl-clock">
            <strong role="timer" aria-label="Time remaining">{formatClock(seconds)}</strong>
            {running
              ? <button type="button" className="btn line" onClick={() => setRunning(false)}><Pause size={15} aria-hidden="true" /> Pause</button>
              : <button type="button" className="btn primary" onClick={start}><Play size={15} aria-hidden="true" /> {phase === 'ready' ? 'Start timer' : 'Resume timer'}</button>}
          </div>
          <label htmlFor="wl-timed-answer">Timed response</label>
          <textarea ref={input} id="wl-timed-answer" rows={12} value={text} readOnly={!running}
            placeholder={running ? 'Write your response…' : phase === 'ready' ? 'Start the timer to write.' : 'Timer paused. Resume to keep writing.'}
            onChange={event => { if (running) save({ ...rewrite, text: event.target.value }); }} />
          <div className="wl-compare">
            <span>{words} words · {minimum} minimum</span>
            <button type="button" className="btn line" disabled={!words} onClick={() => finish(seconds)}>Finish and review</button>
          </div>
        </div>
      )}
      {phase !== 'ready' && !running && <button type="button" className="wl-link wl-retry" onClick={restart}>
        <RotateCcw size={14} aria-hidden="true" /> Restart timer and clear response
      </button>}
      {dialog}
    </div>
  );
}
