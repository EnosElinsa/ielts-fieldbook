import { Link, useLocation } from 'react-router-dom';
import { accountId } from '../../../storage/accountIdentity';
import { useExposure } from '../../practiceExposure';
import { lessonLabel } from '../lessonMatch';
import { editionSkill, readJournal } from './journal';
import { skills } from './materials';
import { recommend } from './recommend';
import { shortPath } from './links';

export default function PracticeProgress({ task }: { task: string }) {
  const owner = accountId();
  const exposure = useExposure(owner);
  const { search } = useLocation();
  const rows = Object.entries(skills).flatMap(([id, skill]) => {
    const number = lessonLabel('1', id) ? '1' : '2';
    if (task !== 'all' && task !== number) return [];
    const journal = readJournal(owner, id);
    if (!journal.entries.length && !journal.damaged) return [];
    const plan = recommend(editionSkill(id, journal), journal, Date.now(), exposure.get('writing:skills:v1:' + id));
    return [{ id, number, plan, skill, priority: plan.action === 'resume' ? 0 : plan.action === 'due' ? 1 : 2 }];
  }).sort((a, b) => a.priority - b.priority);
  return <section className="progress-score-section local-writing" aria-label="Short writing practice">
    <h2>Short writing practice</h2>
    <p>All dates in this browser until sign-out. Choices only. Writing still needs review. Separate from bands and plan totals.</p>
    {!rows.length && <Link to={shortPath('progress', task === '2' ? '2' : '1', search)}>Start with one skill</Link>}
    {rows.map(({ id, number, skill, plan }) => <div key={id}>
      <Link to={shortPath('progress', number, search, undefined, id)}>Task {number} · {skill.title}</Link>
      <p>{number === '1' ? '5' : '10'} min · {plan.reason}</p>
      <small>{plan.independent ? plan.accurate + ' of ' + plan.independent + ' independent checks correct on first try · ' +
        plan.delayed + ' correct after a day on another topic' : 'No independent decision recorded yet.'}
        {' · '}{plan.assisted} completed with help · {plan.retried} retried · {plan.unanswered} opened without a response · {plan.interrupted} submissions interrupted</small>
    </div>)}
  </section>;
}
