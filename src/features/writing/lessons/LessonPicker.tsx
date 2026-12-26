import { useRef, useState } from 'react';
import { ChevronDown, Check, Timer } from 'lucide-react';
import { availableStep, reviewProgress, type WritingCourse } from './course';
import { suggestedSupport, tracks, type Support } from './catalog';
import type { LessonProgress } from './progress';

export function LessonPicker({ course, progress, choose, changeSupport }: {
  course: WritingCourse;
  progress: Record<string, LessonProgress>;
  choose: (course: WritingCourse) => void;
  changeSupport: (support: Support) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { support } = progress[course.id];
  const track = tracks[course.task];
  const completed = track.filter(item => reviewProgress(item, progress[item.id].book).complete);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div className="wl-picker" onKeyDown={e => { if (open && e.key === 'Escape') close(); }}>
      <div className="wl-tools">
        <button className="wl-current" type="button" ref={trigger} aria-expanded={open} aria-controls="wl-syllabus"
          onClick={() => setOpen(!open)}>
          <span>Lesson {track.indexOf(course) + 1} of {track.length}</span>
          <strong>{course.name}</strong>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
        <div className="wl-support" role="group" aria-label="Writing support">
          {(['guided', 'hints', 'timed'] as const).map(mode => (
            <button type="button" key={mode} aria-pressed={support === mode} onClick={() => changeSupport(mode)}>
              {mode === 'guided' ? 'Guided' : mode === 'hints' ? 'Fewer hints'
                : <><Timer size={15} aria-hidden="true" /> Timed rewrite</>}
            </button>
          ))}
        </div>
      </div>
      <div hidden={!open} id="wl-syllabus">
        <p>{completed.length} of {track.length} lessons complete. Start with the guided lessons, then try the later ones with fewer hints. You can change the support at any time.</p>
        <ol aria-label="All lessons">
          {track.map((item, index) => {
            const { book, rewrite } = progress[item.id];
            const done = completed.includes(item);
            const next = availableStep(item, book.answers);
            const started = next > 0 || book.answers[0].choice !== undefined;
            return (
              <li key={item.id}>
                <button type="button" aria-current={course === item ? 'true' : undefined} onClick={() => { close(); choose(item); }}>
                  <span>{done ? <Check aria-hidden="true" size={16} /> : index + 1}</span>
                  <span><strong>{item.name}</strong>{item.skill}</span>
                  <small>{done ? 'Complete' : started ? 'Step ' + (next + 1) : suggestedSupport(item) === 'guided' ? 'Guided' : 'Fewer hints'}
                    {rewrite.phase !== 'ready' && <span>{rewrite.phase === 'review' ? 'Timed draft' : 'Rewrite started'}</span>}
                  </small>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
