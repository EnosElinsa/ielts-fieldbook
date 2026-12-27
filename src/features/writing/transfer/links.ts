import type { StudyPlan } from '../../../domain/plans';

type Origin = 'planning' | 'today' | 'progress';

export function shortPath(origin: Origin, task: string, search: string, plan?: StudyPlan, lesson?: string) {
  const params = new URLSearchParams({ from: origin, task, skill: '1' });
  if (lesson) params.set('lesson', lesson);
  if (plan) params.set('plan', plan.id);
  const original = new URLSearchParams(search);
  for (const key of ['view', 'date', 'range', 'task']) {
    if (original.has(key)) params.set('back-' + key, original.get(key)!);
  }
  return '/write/learn?' + params;
}

export function returnPath(source: URLSearchParams) {
  const report = source.get('report');
  const edit = source.get('edit') || '';
  if (report && report !== '.' && report !== '..') {
    return '/review/' + encodeURIComponent(report) + (/^\d+$/.test(edit) ? '#edit-' + edit : '');
  }
  const from = source.get('from');
  if (from !== 'planning' && from !== 'today' && from !== 'progress') return null;
  const params = new URLSearchParams();
  if (from === 'progress') params.set('category', 'writing');
  const filters = from === 'planning' ? ['view', 'date'] : from === 'progress' ? ['range', 'task'] : [];
  for (const key of filters) {
    const value = source.get('back-' + key);
    if (value) params.set(key, value);
  }
  const plan = source.get('plan');
  return '/' + from + (params.size ? '?' + params : '') +
    (plan && from !== 'progress' ? '#task-' + encodeURIComponent(plan) : '');
}
