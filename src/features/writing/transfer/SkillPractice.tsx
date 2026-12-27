import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Download, RotateCcw } from 'lucide-react';
import { changedSpan } from '../../../components/changedSpan';
import { useConfirmationDialog } from '../../../components/useConfirmationDialog';
import { usePracticeNavigationGuard, navigateWithPracticeGuard } from '../../../lib/practiceNavigation';
import { accountSignal } from '../../../storage/accountIdentity';
import { accountId } from '../../../storage/remote';
import { downloadFile } from '../../../storage/downloadFile';
import type { WritingCourse } from '../lessons/course';
import { useExposure } from '../../practiceExposure';
import { editionSkill } from './journal';
import { recommend } from './recommend';
import { returnPath } from './links';
import { begin, decisions, journalText, persistJournal, readJournal, recordChoice, result, submit, unused,
  type Entry, type Journal } from './journal';
import type { Material } from './types';
import '../../../styles/writing-practice.css';

export function SkillPractice({ course, owner, source, onOpen, onClose }: {
  course: WritingCourse;
  owner: string | null;
  source: URLSearchParams;
  onOpen: () => void;
  onClose: () => void;
}) {
  const id = course.id;
  const seen = useExposure(owner).get('writing:skills:v1:' + id);
  const [scope] = useState(accountSignal);
  const [journal, setJournal] = useState(() => readJournal(owner, id));
  const skill = editionSkill(id, journal);
  const stamp = useRef(journal.stamp);
  const [status, setStatus] = useState<'failed' | 'saved' | 'conflict'>('saved');
  const [opening, setOpening] = useState<Material>();
  const pending = useRef<Journal | undefined>(undefined);
  const { confirm, dialog } = useConfirmationDialog(owner + ':' + id);
  const unsaved = status !== 'saved' && !opening;
  usePracticeNavigationGuard({
    active: unsaved,
    onConfirmLeave: proceed => {
      void confirm({ title: 'Leave unsaved work?', description: 'Download a copy or retry saving before you leave to keep your changes.',
        confirmLabel: 'Leave anyway', destructive: true }).then(ok => { if (ok && !scope.aborted && accountId() === owner) {
          const saved = readJournal(owner, id);
          pending.current = undefined;
          stamp.current = saved.stamp;
          setJournal(saved);
          setStatus('saved');
          proceed();
        } });
    },
  });
  const next = skill && unused(skill, journal, seen);
  const active = source.get('skill') === '1';
  const current = journal.entries.find(e => e.id === journal.current);
  const item = skill && [skill.practice, ...skill.checks].find(m => m.id === current?.id);
  const heading = useRef<HTMLHeadingElement>(null);
  const exercise = useRef<HTMLDivElement>(null);
  const priorItem = useRef<string | undefined>(undefined);
  const previous = useRef(active);
  useLayoutEffect(() => {
    if (active && previous.current && priorItem.current && priorItem.current === current?.id) exercise.current?.focus();
    else if (active || previous.current) heading.current?.focus();
    previous.current = active;
    priorItem.current = current?.id;
  }, [active, current?.phase, current?.id]);

  if (!skill) return null;
  const save = (value: Journal, start?: Material) => {
    if (scope.aborted || accountId() !== owner || !owner) return;
    const updated = { ...value, stamp: crypto.randomUUID() };
    const state = persistJournal(owner, id, stamp.current, updated);
    if (state === 'saved') stamp.current = updated.stamp;
    setStatus(state);
    if (start) setOpening(state === 'saved' ? undefined : start);
    // Failed transitions must not reveal a decision, its result or a model.
    // Keep the text editable. Each new edit supersedes any pending action.
    const entry = value.entries.find(e => e.id === current?.id);
    const editing = entry && entry.phase === current?.phase && entry.draft !== current.draft;
    if (!start && state !== 'saved' && current && entry?.first && !current.first) {
      const interruptedAt = current.interruptedAt ?? Math.max(Date.now(),current.opened);
      const mark = (e:Entry) => e.id === current.id ? {...e,interruptedAt} : e;
      updated.entries = updated.entries.map(mark);
      setJournal({...journal,entries:journal.entries.map(mark)});
    }
    pending.current = !start && !editing && state === 'failed' ? updated : undefined;
    if (state === 'saved' || (!start && editing)) setJournal(updated);
    return state === 'saved';
  };
  const select = (material: Material) => {
    if (scope.aborted || accountId() !== owner || unsaved) return;
    const existing = journal.entries.some(entry => entry.id === material.id);
    const opened = save({ ...journal, current: material.id, entries: existing ? journal.entries :
      [...journal.entries, begin(material, material === skill.practice, Date.now())] }, material);
    if (opened && !active) onOpen();
  };
  const report = source.get('report');
  const back = returnPath(source);
  const advice = recommend(skill, journal, Date.now(),seen);
  const resumeItem = advice.action === 'resume'
    ? [skill.practice, ...skill.checks].find(m => m.id === advice.item) : undefined;
  const bank = '/write/questions?task=' + course.task + '&lesson=' + id;
  const exportWork = () => {
    if (!scope.aborted && accountId() === owner) downloadFile(id + '-practice.json', journalText(id, journal), 'application/json');
  };
  const resume = () => {
    if (resumeItem && resumeItem.id !== item?.id) select(resumeItem);
    else if (!active) onOpen();
  };
  const feedbackLink = back && <Link className="wl-link" to={back}>{report ? 'Back to feedback' : 'Return to ' + source.get('from')}</Link>;
  const warning = status !== 'saved' && <div className="ws-warning" role="alert">
      {status === 'failed' ? <>Could not save on this device. Keep this tab open. <button type="button" className="wl-link" onClick={() => opening ? select(opening) : save(pending.current ?? journal)}>Retry save</button></>
        : <>This exercise changed in another tab. Download your copy before opening the saved version.
          <button type="button" className="wl-link" onClick={() => {
            const disk = readJournal(owner, id);
            pending.current = undefined;
            stamp.current = disk.stamp;
            setOpening(undefined);
            setJournal(disk);
            setStatus('saved');
          }}>Discard my copy and open saved version</button></>}
    </div>;
  const controls = <>
    {item && !active ? <button type="button" className={advice.action === 'due' ? 'wl-link' : 'btn primary'} onClick={resume}>Resume skill practice</button>
      : <button type="button" className="btn primary" onClick={() => select(skill.practice)}>Practise one skill</button>}
    {next && <button type="button" className={advice.action === 'due' ? 'btn primary' : 'wl-link'} disabled={unsaved} onClick={() => select(next)}>Try a new prompt</button>}
  </>;
  if (opening || !active || !item || !current || journal.damaged) return (
    <section className="ws-invite" aria-label="Short writing practice">
      <div><h2 ref={heading} tabIndex={-1}>{skill.title}</h2>
        <p>{course.task === '1' ? '5' : '10'} min · {advice.reason}</p>
        {source.has('plan') && <p>Optional practice. Return to your plan for the assigned question.</p>}
        {report && <p>From your feedback. Try the same skill on a different topic, or choose another lesson.</p>}
      </div>
      <div className="ws-buttons">
        {!!seen?.size && <p>Prompts in separate copies count as familiar. Review them in Settings.</p>}
        {warning}{dialog}
        {!opening && (journal.damaged || (current && !item) ? <p role="alert">This practice record is from another version or could not be read. Your lesson is still available.</p> : controls)}
        {active && <button type="button" className="wl-link" onClick={onClose}>Full lesson</button>}
        {feedbackLink}
      </div>
    </section>
  );

  const change = (entry: Entry) => {
    const supportAt = { ...entry.supportAt };
    for (const kind of ['hint', 'model', 'familiar'] as const)
      if (entry[kind] && !current[kind]) supportAt[kind] = Math.max(entry.opened, Date.now());
    return save({ ...journal, entries: journal.entries.map(e => e.id === entry.id ? { ...entry, supportAt } : e) });
  };
  const guided = item === skill.practice;
  const outcome = result(seen?.has(current.id) ? {...current,imported:true} : current, skill);
  const reviewing = ['review', 'done', 'revise'].includes(current.phase);
  const canEdit = status !== 'conflict';
  return <section className="ws-session" aria-label="Short writing practice">
    <div className="wl-tools">
      <button type="button" className="wl-link" onClick={() => navigateWithPracticeGuard('/write/learn', onClose)}><BookOpen aria-hidden="true" size={16}/> Full lesson</button>
      {feedbackLink}
      <Link className="wl-link" to={bank}>Find similar questions <ArrowRight size={15} aria-hidden="true" /></Link>
    </div>
    {report && <p className="ws-small">From feedback · This separate exercise keeps any work already on this topic.</p>}
    {source.has('plan') && <p className="ws-small">Your assigned task is unchanged. Return to it when you are ready.</p>}
    {warning}{dialog}
    <div className="wl-book">
      <div className="wl-spread">
        <div className="wl-source">
          <p className="ws-label">Original practice · {journal.edition === 2 ? 'Edition 2' : 'Original edition'} · {current.imported || seen?.has(item.id) ? 'Restored work · prior exposure unknown' : guided ? 'With guidance' : current.familiar ? 'Familiar prompt' : 'First visit recorded in this browser'}</p>
          <h2 tabIndex={-1} ref={heading}>{skill.title}</h2>
          {guided && <div className="ws-demo"><strong>Worked example</strong><p>{skill.demonstration}</p></div>}
          <button type="button" className="wl-link wl-jump" onClick={() => exercise.current?.focus()}>Go to exercise</button>
          <MaterialSource key={item.id} item={item} />
          {!guided && !reviewing && !current.familiar && <button type="button" className="wl-link" onClick={() => change({ ...current, familiar: true })}>I have seen this prompt before</button>}
        </div>
        <div key={item.id} className="wl-exercise" tabIndex={-1} ref={exercise} role="region" aria-label="Your exercise">
          <button type="button" className="wl-link wl-jump" onClick={() => heading.current?.focus()}>Review the source</button>
          {!reviewing ? <>
            {current.phase === 'decision' ? <Choose entry={current} change={change} item={item} guided={guided} />
              : <Write key={item.id} entry={current} item={item} change={change} demo={guided ? undefined : skill.demonstration} />}
          </> : <>
            <p className="ws-label">{status !== 'saved' ? 'Unsaved practice' : outcome === 'accurate' ? 'Independent decision · correct on the first try'
              : outcome === 'missed' ? 'Independent attempt · decision corrected on retry' : 'Practice with support or familiar material'}</p>
            <h3>Check one thing</h3>
            <p className="wl-guide">{item.check}</p>
            <Versions entry={current} />
            <details className="ws-answers"><summary>Review my decisions</summary>
              {decisions(item).map((step, i) => <div key={i}><strong>{step.question}</strong>
                <ol>{step.options.map((text, index) => <li key={text}>{text}
                  {index === current.choices[i][0] && ' · First choice'}{index === step.correct && ' · Correct'}</li>)}</ol>
                <p>{step.why}</p></div>)}
              {current.imported && <p>Restored work. Previous exposure is unknown.</p>}
            </details>
            <details className="ws-answers">
              <summary>Compare two possible answers</summary>
              <p>{item.example}</p><p>{item.alternative}</p>
            </details>
            <p className="ws-small">Only the selection was checked. Your writing needs your judgement or a reader’s feedback.</p>
            {current.phase === 'revise' ? <Write entry={current} item={item} change={change} /> :
              <div className="ws-buttons">
                <button type="button" className="btn line" disabled={!canEdit} onClick={() => change({ ...current, phase: 'revise' })}>Revise a copy</button>
                <button type="button" className="wl-link" aria-pressed={current.reflection === 'checked'} onClick={() => change({ ...current, phase: 'done', reflection: 'checked' })}>I checked this</button>
                <button type="button" className="wl-link" aria-pressed={current.reflection === 'unsure'} onClick={() => change({ ...current, phase: 'done', reflection: 'unsure' })}>Still unsure</button>
              </div>}
            {current.phase !== 'revise' && <div className="ws-next">
              <p>{advice.reason}</p>
              {!next && <p>Both original checks have been opened. Previous exposure to bank questions may be unknown.</p>}
              <div className="ws-buttons">
                {resumeItem && <button type="button" className="btn primary" disabled={unsaved} onClick={resume}>Resume unfinished work</button>}
                {advice.action === 'lesson' && <button type="button" className="btn primary" disabled={unsaved} onClick={onClose}>Review full lesson</button>}
                {next && <button type="button" className={['try', 'due'].includes(advice.action) ? 'btn primary' : 'wl-link'} disabled={unsaved} onClick={() => select(next)}>Try a new prompt</button>}
                {!guided && resumeItem !== skill.practice && <button type="button" className={advice.action === 'guide' ? 'btn primary' : 'wl-link'} disabled={unsaved} onClick={() => select(skill.practice)}><RotateCcw size={14} aria-hidden="true" /> Guided practice</button>}
                {!next && <Link to={bank} className={advice.action === 'extend' ? 'btn primary' : 'wl-link'}>Open question bank</Link>}
              </div>
            </div>}
          </>}
        </div>
      </div>
    </div>
    <div className="wl-foot">
      <span>Separate from plans and scores. {status === 'saved' ? 'Saved in this browser until sign-out.' : 'Changes are unsaved.'}</span>
      <button type="button" className="wl-link" onClick={exportWork}><Download size={14} aria-hidden="true"/> Download practice</button>
    </div>
    {journal.entries.length > 1 && <details className="ws-log"><summary>Earlier work on this skill</summary>
      {journal.entries.map(entry => {
        const material = [skill.practice, ...skill.checks].find(m => m.id === entry.id);
        return material && entry !== current && <button type="button" key={entry.id} className="wl-link" disabled={unsaved} onClick={() => select(material)}>
          {material.source} · {entry.first ? 'Review' : 'Resume'}</button>;
      })}
    </details>}
  </section>;
}

type ExerciseProps = { item: Material; entry: Entry; change: (entry: Entry) => boolean | undefined };

function Choose({ entry, item, change, guided }: ExerciseProps & { guided: boolean }) {
  const steps = decisions(item);
  const done = (i: number) => entry.choices[i].at(-1) === steps[i].correct;
  const [advanced, setAdvanced] = useState(!!entry.choices[1].length);
  const title = useRef<HTMLHeadingElement>(null);
  const hasNext = !!entry.first && steps.length === 2;
  const index = hasNext && done(0) && (guided || advanced) ? 1 : 0;
  useLayoutEffect(() => { if (advanced) title.current?.focus(); }, [advanced]);
  const step = steps[index];
  const picked = entry.choices[index].at(-1);
  return <>
    {entry.first && <p className="wl-prompt">{entry.first}</p>}
    {index > 0 && <p className="ws-small">{steps[0].why}</p>}
    <div className="wl-choices" role="group" aria-labelledby="ws-question">
      <h3 id="ws-question" tabIndex={-1} ref={title}>{step.question}</h3>
      {step.options.map((option, i) => <button type="button" key={option} aria-pressed={picked === i}
        className={picked === i ? done(index) ? 'right' : 'retry' : ''}
        onClick={() => { if (!done(index) && i !== picked) change(recordChoice(entry, index, i)); }}>
        <span aria-hidden="true">{String.fromCharCode(65 + i)}</span>{option}</button>)}
    </div>
    <div className="wl-feedback" role="status">{picked !== undefined && <p><strong>{done(index) ? 'Correct. ' : 'Try again. '}</strong><span>{done(index) ? step.why : step.retry}</span></p>}</div>
    {done(index) && hasNext && !index && <button type="button" className="btn primary" onClick={() => setAdvanced(true)}>Next decision</button>}
    {done(index) && (!hasNext || index === 1) && <div className="wl-actions"><button type="button" className="btn primary" onClick={() => change(entry.first
      ? { ...entry, completed: Math.max(Date.now(), entry.submitted!), phase: 'review' } : { ...entry, phase: 'write' })}>
      {entry.first ? 'Review my writing' : 'Write my answer'}</button></div>}
  </>;
}

function Write({ entry, item, change, demo }: ExerciseProps & { demo?: string }) {
  const [hint, setHint] = useState(false);
  const [model, setModel] = useState(false);
  const revising = entry.phase === 'revise';
  return <div className="wl-write">
    <label htmlFor="ws-text">{revising ? 'Your revision' : item.goal}</label>
    {!revising && <div>
      <button type="button" className="wl-link" onClick={() => { if (hint || change({ ...entry, hint: true })) setHint(!hint); }}>{hint ? 'Hide hint' : 'Show a hint'}</button>
      {hint && <p>{item.hint}</p>}
      {demo && (entry.hint || hint) && <div>
        <button type="button" className="wl-link" onClick={() => { if (model || change({ ...entry, model: true })) setModel(!model); }}>{model ? 'Hide example' : 'Show a worked example'}</button>
        {model && <p>{demo}</p>}
        <p className="ws-small">Help recorded. Keep writing with support.</p>
      </div>}
    </div>}
    <textarea id="ws-text" rows={6} value={entry.draft} onChange={e => change({ ...entry, draft: e.target.value })} />
    <button type="button" className="btn primary" disabled={!entry.draft.trim() || (revising && entry.draft === (entry.revisions.at(-1) ?? entry.first))}
      onClick={() => change(revising ? { ...entry, phase: 'review', reflection: undefined, revisions: [...entry.revisions, entry.draft] }
        : submit(entry, item, Date.now()))}>{revising ? 'Compare versions' : 'Check my work'}</button>
    {revising && <button type="button" className="wl-link" onClick={() => change({ ...entry, phase: 'review', draft: entry.revisions.at(-1) ?? entry.first ?? '' })}>Cancel revision</button>}
  </div>;
}

function Versions({ entry }: { entry: Entry }) {
  const first = entry.first ?? '';
  const revision = entry.revisions.at(-1);

  return <div className="ws-versions">
    <strong>First version</strong><p>{revision ? changedSpan(first, revision) : first}</p>
    {entry.revisions.length > 1 && <details><summary>Previous revisions</summary>{entry.revisions.slice(0, -1).map((v, i) => <p key={i}>{v}</p>)}</details>}
    {revision && <><strong>Latest revision · changed passages highlighted</strong>
      <p>{changedSpan(revision, first)}</p></>}
  </div>;
}

function MaterialSource({ item }: { item: Material }) {
  const [large, setLarge] = useState(false);
  const table = item.table;
  return <>
    <p className="wl-prompt">{item.source}</p>
    {table && <figure className="wl-graph">
      <button type="button" className="wl-link" aria-pressed={large} onClick={() => setLarge(!large)}>{large ? 'Fit data' : 'Enlarge data'}</button>
      {large && <p className="ws-small">Scroll sideways if the data extends beyond the screen.</p>}
      <div className={'ws-data' + (large ? ' large' : '')} role="region" aria-label="Source data" tabIndex={0}>
        {(item.id === 'orchard-sales' || item.id === 'reservoir-supply') && <TrendGraph table={table} />}
        <table aria-label={item.source}>
          <thead><tr>{table.headings.map((h, i) => <th scope="col" key={i}>{h}</th>)}</tr></thead>
          <tbody>{table.rows.map(([name, ...values], i) => <tr key={i}><th scope="row">{name}</th>
            {values.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </figure>}
  </>;
}

function TrendGraph({ table }: { table: NonNullable<Material['table']> }) {
  const colours = ['var(--blue-ink)', 'var(--teal)', 'var(--red)'];
  const x = (i: number) => 42 + i * 108;
  const y = (n: number) => 180 - 2 * n;
  return <svg role="img" viewBox="0 0 352 210" aria-label="Shares over time. Exact values in the following table.">
    {[0, 20, 40, 60, 80].map(n => <g key={n}>
      <text x="35" textAnchor="end" y={y(n) + 4} fill="var(--muted)">{n}%</text>
      <line x1="42" x2="258" y1={y(n)} y2={y(n)} stroke="var(--rule)" />
    </g>)}
    {table.rows.map(([year], i) => <text key={year} x={x(i)} textAnchor="middle" y={202} fill="var(--ink)">{year}</text>)}
    {table.headings.slice(1).map((name, i) => {
      const values = table.rows.map(row => y(parseFloat(row[i + 1])));
      return <g key={name} fill={colours[i]}>
        <polyline stroke={colours[i]} strokeWidth="2.5" strokeDasharray={['none', '7 3', '2 3'][i]} fill="none"
          points={values.map((v, j) => x(j) + ',' + v).join(' ')} />
        {values.map((v, j) => <circle key={j} cx={x(j)} cy={v} r="4" />)}
        <text x="269" y={values[2] + 4}>{name}</text>
      </g>;
    })}
  </svg>;
}
