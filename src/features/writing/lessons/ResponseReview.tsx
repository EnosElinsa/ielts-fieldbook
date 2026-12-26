import { Link } from 'react-router-dom';
import { ArrowRight, Download } from 'lucide-react';
import { downloadFile } from '../../../storage/downloadFile';
import type { Workbook, WritingCourse } from './course';
import type { Rewrite } from './progress';

export function FullExample({ course }: { course: WritingCourse }) {
  return (
    <details>
      <summary>Compare with the full example</summary>
      {course.lessons.map((lesson, i) => lesson.kind === 'write' && <p key={i}>{lesson.model}</p>)}
    </details>
  );
}

export function ResponseChecks({ course, checks, save }: {
  course: WritingCourse; checks: boolean[]; save: (values: boolean[]) => void;
}) {
  return (
    <fieldset>
      <legend>Before you finish</legend>
      {course.checks.map((check, i) => (
        <label key={i} className="wl-check">
          <input type="checkbox" checked={checks[i]} onChange={event => {
            const next = checks.slice();
            next[i] = event.target.checked;
            save(next);
          }} />
          {check}
        </label>
      ))}
    </fieldset>
  );
}

export function PracticeLinks({ course }: { course: WritingCourse }) {
  const bank = `/write/questions?task=${course.task}`;
  return (
    <div className="wl-practice">
      <Link className="wl-link" to={bank + '&lesson=' + course.id}>Find similar questions <ArrowRight size={15} aria-hidden="true" /></Link>
      <Link className="wl-link" to={bank}>Practise Task {course.task}</Link>
    </div>
  );
}

export function DownloadWork({ course, book, rewrite }: { course: WritingCourse; book: Workbook; rewrite: Rewrite }) {
  const guided = book.answers.map(answer => answer.text?.trim()).filter(Boolean).join('\n\n');
  const notes = book.notes.map((note, i) => note.trim() && course.notes[i].label + ' — ' + note).filter(Boolean);
  if (!guided && !notes.length && !rewrite.text && !rewrite.revision && !book.sentence) return null;
  const download = () => {
    const parts = [
      `Task ${course.task} · ${course.name}`, course.prompt,
      notes.length && 'My plan\n' + notes.join('\n'),
      book.sentence && 'Sentence practice\n' + book.sentence,
      guided && 'Lesson response\n' + guided,
      rewrite.text && 'Timed response\n' + rewrite.text,
      rewrite.revision && 'Untimed revision\n' + rewrite.revision,
    ];
    downloadFile(`task-${course.task}-${course.id}.txt`, parts.filter(Boolean).join('\n\n'), 'text/plain;charset=utf-8');
  };
  return <button type="button" className="wl-link" onClick={download}><Download size={14} aria-hidden="true" /> Download my work</button>;
}
