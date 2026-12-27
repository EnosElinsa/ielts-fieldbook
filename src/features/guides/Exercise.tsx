import { useLayoutEffect, useRef } from 'react';
import { CheckCircle2, Lightbulb } from 'lucide-react';
import { assist, delayed, finish, matches, openResponse, respond, type Book, type Work } from './journal';
import { Listen } from './Listen';
import { Rehearsal, type RecordingGuard } from './Rehearsal';
import type { Area, Item, Lesson } from './types';

export const itemName = (lesson: Lesson, item: Item) => ['Guided practice', 'Check 1', 'Check 2'][lesson.items.indexOf(item)];

function SourceTable({ rows }: { rows: string[][] }) {
  return <table><caption className="sr-only">Question reference</caption>
    <thead><tr>{rows[0].map((label, i) => <th key={i} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.slice(1).map((row, n) => <tr key={n}>{row.map((cell, i) =>
      <td key={i} className={cell.includes('___') ? 'sg-blank' : undefined}>{cell.split(/_{3,}/).map((s, j) =>
        <span key={j}>{j > 0 && <><span aria-hidden="true">____</span><span className="sr-only">blank</span></>}{s}</span>)}</td>)}</tr>)}</tbody>
  </table>;
}

function Feedback({ item, work, familiar, save }: { familiar?: boolean; item: Item; work: Work; save: (value: Work) => boolean }) {
  const open = openResponse(item);
  const done = work.phase === 'done';
  const original = work.answers[0];
  const result = matches(item, original.text);
  const corrected = work.answers.length > 1 && matches(item, work.answers[1].text);
  const heading = open ? 'Compare your response' : result ? 'Correct on the first try' :
    corrected ? 'Correct on the second try' : 'Check the evidence';
  const support = original.support;
  const revision = work.revisions.at(-1);
  const speaking = item.id.startsWith('s-');
  return <>
    <div className="sg-feedback">
      <h3>{heading}</h3>
      <small>{work.imported || familiar ? 'Restored work · prior exposure unknown' : support.length ? 'First try with support · ' + support.join(', ') : 'No help used here before the first try'}
        {open ? ' · Self-review only' : ''}</small>
      {work.answers.map((a, i) => <div key={i}><strong>{i ? 'Second try' : 'First response'}</strong><p>{a.text}</p></div>)}
      {work.followUp && <div><strong>{item.follow}</strong><p>{work.followUp}</p></div>}
      {item.example ? <div><strong>One possible response</strong><p>{item.example}</p></div> :
        <div><strong>Answer</strong><p>{item.options?.[item.correct!] ?? item.accepted?.join(' / ')}</p></div>}
      <p>{item.explain}</p>
      {open && <div><strong>Try this next</strong><p>{item.retry}</p></div>}
    </div>
    {work.revisions.map((text, i) => <div key={i}><strong>{open ? 'Revision' : 'Evidence note'} {i + 1}</strong><p>{text}</p></div>)}
    {done ? <div className="sg-row">
      <span role="status"><CheckCircle2 size={16} /> {work.reflection === 'checked' ? 'Self-check complete' : 'Marked for more practice'}</span>
      <button className="sg-link" onClick={() => save({ ...work, phase: 'review', draft: revision ?? '' })}>Revise a copy</button>
    </div> : <>
      <label>{item.check}
        <span className="sg-helper">{speaking ? 'Say it again. Type the part you changed and why.' :
          open ? 'Write a revised version or explain why your wording works.' : 'Give the clue or rule in your own words.'}</span>
        <textarea rows={3} value={work.draft} maxLength={4000} onChange={e => save({ ...work, draft: e.target.value })} />
      </label>
      {open && !work.draft && <button className="sg-link" onClick={() => save({ ...work, draft: original.text +
        (work.followUp ? '\n' + work.followUp : '') })}>Start from my response</button>}
      <div className="sg-row">
        <button className="btn primary" disabled={!work.draft.trim()} onClick={() => save(finish(work, 'checked', Date.now()))}>Finish self-check</button>
        <button className="btn line" disabled={!work.draft.trim()} onClick={() => save(finish(work, 'unsure', Date.now()))}>Still unsure</button>
      </div>
    </>}
  </>;
}

export function Exercise({ area, owner, lesson, item, book, work, familiar, save, stopRecording, setRecording }: RecordingGuard & {
  familiar?: boolean; area: Area; owner: string | null; lesson: Lesson; item: Item; book: Book; work: Work; save: (value: Work) => boolean;
}) {
  const target = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLDivElement>(null);
  const pending = work.phase === 'answer' || work.phase === 'follow';
  const follow = work.phase === 'follow';
  const retry = work.phase === 'answer' && work.answers.length > 0;
  const speaking = area === 'speaking';
  const listening = area === 'listening';
  const open = openResponse(item);
  const hasHint = work.support.includes('hint');
  const guided = work.support.includes('guided');
  const canSubmit = work.draft.trim() && (!listening || work.playedThrough || work.support.includes('transcript'));
  useLayoutEffect(() => {
    const node = pending && !retry && !follow ? target.current : focus.current;
    node?.focus({ preventScroll: true });
    node?.scrollIntoView?.({ block: 'start' });
  }, [pending, retry, follow, work.phase]);
  return <div className="sg-task" ref={target} tabIndex={-1}>
    <div className="sg-row sg-kicker">
      {itemName(lesson, item)}{!familiar && delayed(work, book) ? ' · After a day or more' : ''}
      {!guided && pending && work.support.length > 0 && <small>Help used · {work.support.join(', ')}</small>}
    </div>
    {guided && pending && <aside className="sg-note"><strong>Worked example</strong><p>{lesson.demo}</p></aside>}
    {item.source && !listening && <p className="sg-source">{item.source}</p>}
    {item.visual && <SourceTable rows={item.visual} />}
    <p className="sg-prompt">{item.prompt}</p>
    {listening && <Listen work={work} item={item} save={save} />}
    {speaking && <Rehearsal stopRecording={stopRecording} setRecording={setRecording} owner={owner} work={work} lesson={lesson} save={save} />}
    <div className="sg-task" ref={focus} tabIndex={-1}>
      {pending ? <>
        {retry && <div role="status" className="sg-note"><strong>Try again · {work.answers[0].text}</strong><p>{item.retry}</p></div>}
        {follow && <><p>Your first response · {work.answers[0].text}</p><h3>Follow-up</h3><p className="sg-prompt">{item.follow}</p></>}
        {item.options ? <fieldset><legend className="sr-only">Choose one answer</legend>
          {item.options.map(option => <label key={option} className="sg-option">
            <input type="radio" name={item.id} checked={work.draft === option} onChange={() => save({ ...work, draft: option })} />
            {option}
          </label>)}
        </fieldset> : <label>{speaking ? 'Speak aloud, then type what you said or the key phrases' : open ? 'Your response' : 'Your answer'}
          {open ? <textarea rows={4} value={work.draft} maxLength={2000} onChange={e => save({ ...work, draft: e.target.value })} /> :
            <input type="text" autoComplete="off" spellCheck={false} autoCorrect="off" maxLength={160}
              value={work.draft} onChange={e => save({ ...work, draft: e.target.value })} />}
        </label>}
        {hasHint && <aside className="sg-note"><strong>Hint</strong> {item.hint}</aside>}
        <div className="sg-row">
          <button className="btn primary" disabled={!canSubmit} onClick={() => save(respond(work, item, Date.now()))}>
            {item.follow && !follow ? 'Get follow-up' : open ? 'Compare response' : 'Check answer'}
          </button>
          {!hasHint && <button className="sg-link" onClick={() => save(assist(work, 'hint'))}><Lightbulb size={16} />Show hint</button>}
          {!guided && !work.answers.length && !work.support.includes('familiar') &&
            <button className="sg-link" onClick={() => save(assist(work, 'familiar'))}>I know this prompt</button>}
        </div>
      </> : <Feedback familiar={familiar} item={item} work={work} save={save} />}
    </div>
  </div>;
}
