import { Link, useLocation } from 'react-router-dom';
import type { StudyPlan } from '../../../domain/plans';
import { shortPath } from './links';

export function PracticeLink({ from, plan }: { from: 'planning' | 'today'; plan?: StudyPlan }) {
  const location = useLocation();
  if (plan && (plan.status !== 'pending' || plan.onHold || !['1', '2'].includes(plan.kind))) return null;
  const task = plan?.kind === '2' ? '2' : '1';
  return <p className="writing-warmup">
    <Link to={shortPath(from, task, location.search, plan)}>Try a {task === '1' ? '5' : '10'}-minute writing exercise</Link>
    <span>{plan ? 'Optional. Your assigned task stays open.' : 'Separate from your plan.'}</span>
  </p>;
}
