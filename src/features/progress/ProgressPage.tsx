import { lazy, Suspense, useMemo, useState } from 'react';
import { accountId } from '../../storage/accountIdentity';
import { readExamRecoveries } from '../../storage/examRecovery';
import { shortPath } from '../writing/transfer/links';
import { NextPractice } from '../guides/NextPractice';
import { ProgressPlansPanel } from './ProgressPlansPanel';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCheck, FileCheck2, PenLine, Repeat2 } from 'lucide-react';
import { criterionBands, criterionLabel, criterionSeries, numericOveralls } from '../../domain';
import { linkedFeedback, normalizedScript } from '../../domain/writingFeedback';
import { computeIeltsReadiness } from '../../domain/readiness';
import type { StudySkill } from '../../domain/plans';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useSyncStatus } from '../../context/SyncStatusContext';
import { formatDate, plural, sessionSkill } from '../../lib/format';
import '../../styles/progress.css';

import { PanelLoadingState } from '../../components/AsyncState';
import { Empty, FilterMenu } from '../../components/ui';
import { ExamProgressPanel } from '../exam/ExamProgressPanel';
import { activityBuckets, activityInRange, progressRangeStart } from './practiceActivity';

const LocalPractice = lazy(() => import('../writing/transfer/PracticeProgress'));

const VocabularyProgressPage = lazy(() =>
  import('../vocabulary/VocabularyPages').then(module => ({ default: module.VocabularyProgressPage })),
);

const ProgressTrendChart = lazy(() =>
  import('./ProgressTrendChart').then(module => ({ default: module.ProgressTrendChart })),
);


type ProgressSession = {
  essay?: string;
  questionId?: string;
  id: string;
  date: string;
  skill?: string;
  type?: string | number;
  part?: string | number;
  parentSessionId?: string | null;
  assessmentId?: string | null;
};

type ProgressAssessment = {
  id: string;
  sessionId?: string | null;
  date: string;
  skill?: string;
  part?: string | number;
  task?: string | number;
};

type ProgressScore = {
  id: string;
  date: string;
  overall: number | string;
  estimated?: boolean;
};

type SeriesPoint = {
  id: string;
  scores?: Record<string, number>;
};

const VALID_CATEGORIES: readonly StudySkill[] = ['writing', 'speaking', 'reading', 'listening', 'vocabulary'];
const VALID_RANGES = ['7', '30', '90', 'all'] as const;

export function ProgressPage() {
  const fb = useCoreFieldbook();
  const { saveStatus } = useSyncStatus();
  const [params, setParams] = useSearchParams();
  const requestedCategory = params.get('category');
  const skill: StudySkill = VALID_CATEGORIES.includes(requestedCategory as StudySkill)
    ? (requestedCategory as StudySkill)
    : (VALID_CATEGORIES.includes(fb.activeSkill as StudySkill) ? (fb.activeSkill as StudySkill) : 'writing');
  function selectCategory(value: string) {
    const next = new URLSearchParams(params);
    next.set('category', value);
    next.delete('task');
    setParams(next, { replace: true });
  }
  const update = (key: string, value: string) => setParams(current => { const next = new URLSearchParams(current); next.set(key, value); return next; }, { replace: true });
  const requestedRange = params.get('range');
  const range: (typeof VALID_RANGES)[number] = VALID_RANGES.includes(requestedRange as (typeof VALID_RANGES)[number])
    ? (requestedRange as (typeof VALID_RANGES)[number])
    : '30';
  const requestedTask = params.get('task');
  const task = (skill === 'speaking' ? ['1', '2', '3'] : ['1', '2']).includes(requestedTask || '') ? (requestedTask as string) : 'all';

  const owner = accountId();
  const hasLocalPractice = useMemo(() => skill === 'writing' &&
    readExamRecoveries(owner, 'writing:skills:v1').length > 0, [owner, skill]);
  const [showCriteria, setShowCriteria] = useState(false);
  const speaking = skill === 'speaking';
  const receptive = skill === 'reading' || skill === 'listening';
  const now = useMemo(() => new Date(), []);
  const since = useMemo(() => progressRangeStart(range, now), [range, now]);
  const {
    sessions,
    assessments,
    scores,
    bands,
    rewrites,
    completedLoops,
    chartData,
    scoreGroups,
    scoreGroupLabels,
    keyLabels,
    keys,
    colors,
    groupColors,
    hasCriteria,
    activity,
    weeks,
    max,
  } = useMemo(() => {
    const allSessions = (fb.state.sessions || []) as ProgressSession[];
    const allAssessments = (fb.state.assessments || []) as ProgressAssessment[];
    const inRange = (date: string) => activityInRange(date, since, now);
    const allSessionsById = new Map(allSessions.map(session => [session.id, session]));
    const sourceSessions = allSessions.filter((session) => sessionSkill(session) === skill &&
      (task === 'all' || String(speaking ? session.part || session.type : session.type) === task));
    const filteredSessions = sourceSessions.filter(session => inRange(session.date));
    const sourceSessionsById = new Map(sourceSessions.map(session => [session.id, session]));
    const filteredAssessments = allAssessments.filter((assessment) => {
      const source = assessment.sessionId ? allSessionsById.get(assessment.sessionId) : undefined;
      const assessmentTask = String(speaking ? assessment.part || '' : String(assessment.task || '').replace('Task ', ''));
      return inRange(assessment.date) && (source ? sourceSessionsById.has(source.id) : (assessment.skill || 'writing') === skill && (task === 'all' || assessmentTask === task));
    });
    const assessmentsById = new Map(filteredAssessments.map(entry => [entry.id, entry]));
    const filteredState = { ...fb.state, sessions: sourceSessions, assessments: filteredAssessments };
    const nextScores = numericOveralls(filteredState, skill, 100) as ProgressScore[];
    const series = criterionSeries(filteredState, skill, 100) as SeriesPoint[];
    const seriesById = new Map(series.map(entry => [entry.id, entry]));
    const nextBands = criterionBands(filteredState, skill, 100) as { bands: Record<string, number | null | undefined> };
    const nextRewrites = filteredSessions.filter((session) => session.parentSessionId);
    const reviewed = new Set<string>();
    const reportsBySession = new Map<string, ProgressAssessment[]>();
    for (const report of allAssessments) {
      if (!report.sessionId) continue;
      const reports = reportsBySession.get(report.sessionId) ?? [];
      reports.push(report);
      reportsBySession.set(report.sessionId, reports);
    }
    for (const child of nextRewrites) {
      const parent = child.parentSessionId && allSessionsById.get(child.parentSessionId);
      if (!parent) continue;
      if (speaking) {
        if (parent.assessmentId) reviewed.add(parent.id);
        continue;
      }
      if (!parent.questionId || parent.questionId !== child.questionId || parent.type !== child.type ||
        !normalizedScript(parent.essay) || !normalizedScript(child.essay) ||
        normalizedScript(parent.essay) === normalizedScript(child.essay)) continue;
      const followed = reportsBySession.get(parent.id)?.some(report =>
        Date.parse(parent.date) <= Date.parse(report.date) && Date.parse(report.date) < Date.parse(child.date)
        && linkedFeedback(report, parent));
      if (followed) reviewed.add(parent.id);
    }
    const nextCompletedLoops = reviewed.size;
    const hasPronunciationScore = speaking && (nextBands.bands.PR != null || series.some((point) => point.scores?.PR != null));
    const nextKeys = speaking ? (hasPronunciationScore ? ['FC', 'LR', 'GRA', 'PR'] : ['FC', 'LR', 'GRA']) : ['TA', 'TR', 'CC', 'LR', 'GRA'];
    const nextColors: Record<string, string> = { TA: 'var(--chart-indigo)', TR: 'var(--chart-plum)', CC: 'var(--chart-cyan)', FC: 'var(--chart-cyan)', LR: 'var(--chart-amber)', GRA: 'var(--red)', PR: 'var(--success)' };
    const nextGroupColors = ['var(--blue)', 'var(--teal)', 'var(--gold)', 'var(--chart-slate)'];
    const nextHasCriteria = nextKeys.some((key) => nextBands.bands[key] != null);
    const nextChartData = nextScores.map((item, index) => {
      const assessment = assessmentsById.get(item.id);
      const source = assessment?.sessionId ? sourceSessionsById.get(assessment.sessionId) : undefined;
      const candidateGroup = String(speaking ? source?.part || assessment?.part || '' : source?.type || String(assessment?.task || '').replace('Task ', '') || '');
      const group = (speaking ? ['1', '2', '3'] : ['1', '2']).includes(candidateGroup) ? candidateGroup : 'unknown';
      return { ...item, attempt: index + 1, overall: Number(item.overall), label: formatDate(item.date, true), group,
        [`group${group}`]: Number(item.overall), ...(seriesById.get(item.id)?.scores || {}) };
    });
    const nextScoreGroups = [...new Set(nextChartData.map((item) => item.group))].filter(Boolean);
    const labelForGroup = (group: string) => group === 'unknown' ? `Unspecified ${speaking ? 'part' : 'task'}` : `${speaking ? 'Part' : 'Task'} ${group}`;
    const nextScoreGroupLabels = Object.fromEntries(nextScoreGroups.map(group => [group, labelForGroup(group)]));
    const nextKeyLabels = Object.fromEntries(nextKeys.map(key => [key, String(criterionLabel(key))]));
    const nextActivity = activityBuckets(filteredSessions.map(session => session.date), since, now);
    const nextWeeks = nextActivity.buckets;
    const nextMax = Math.max(1, ...nextWeeks.map((week) => week.count));
    return {
      sessions: filteredSessions,
      assessments: filteredAssessments,
      scores: nextScores,
      bands: nextBands,
      rewrites: nextRewrites,
      completedLoops: nextCompletedLoops,
      chartData: nextChartData,
      scoreGroups: nextScoreGroups,
      scoreGroupLabels: nextScoreGroupLabels,
      keyLabels: nextKeyLabels,
      keys: nextKeys,
      colors: nextColors,
      groupColors: nextGroupColors,
      hasCriteria: nextHasCriteria,
      activity: nextActivity,
      weeks: nextWeeks,
      max: nextMax,
    };
  }, [fb.state, skill, speaking, task, since, now]);
  const scoreGroupLabel = (group: string) => scoreGroupLabels[group] || group;
  const target = Number(fb.state.settings.targetBand);
  const hasTarget = Number.isFinite(target) && target >= 1 && target <= 9;
  const readiness = useMemo(
    () => computeIeltsReadiness(fb.state, now),
    [fb.state, now],
  );
  const readinessSkills = [
    { key: 'listening', label: 'Listening', info: readiness.skills.listening },
    { key: 'reading', label: 'Reading', info: readiness.skills.reading },
    { key: 'writing', label: 'Writing', info: readiness.skills.writing },
    { key: 'speaking', label: 'Speaking', info: readiness.skills.speaking },
  ] as const;

  return (
    <section className="view active progress-view">
      <div className="page-tools"><p>Practice results and imported feedback.</p><Link to={skill === 'vocabulary' ? '/vocabulary/review' : receptive ? `/${skill}` : `/review?skill=${skill}`} className="btn line">{skill === 'vocabulary' ? 'Review vocabulary' : receptive ? 'Open practice bank' : 'Review attempts'} <ArrowRight size={16} aria-hidden="true" /></Link></div>
      <section className="panel readiness-card" aria-label="IELTS Readiness">
        <div className="section-head">
          <div>
            <h2>IELTS Readiness</h2>
            <p>
              {readiness.track === 'general-training' ? 'General Training' : 'Academic'} track
              {readiness.daysUntilExam !== null
                ? ` · ${readiness.daysUntilExam === 0 ? 'Exam today' : readiness.daysUntilExam === 1 ? '1 day until exam' : readiness.daysUntilExam > 1 ? `${readiness.daysUntilExam} days until exam` : `${Math.abs(readiness.daysUntilExam)} days since exam`}`
                : ''}
            </p>
          </div>
          <div className="readiness-overall">
            <strong>{readiness.overallBand !== null ? readiness.overallBand.toFixed(1) : '—'}</strong>
            <span>
              Overall{readiness.overallEstimated ? ' (estimated)' : ''}
              {readiness.targetBand !== null ? ` · Target ${readiness.targetBand.toFixed(1)}` : ''}
              {readiness.gap !== null
                ? ` · ${readiness.gap === 0 ? 'On target' : readiness.gap > 0 ? `+${readiness.gap.toFixed(1)} above target` : `${readiness.gap.toFixed(1)} (${Math.abs(readiness.gap).toFixed(1)} below target)`}`
                : ''}
            </span>
          </div>
        </div>
        <div className="progress-metrics">
          {readinessSkills.map(({ key, label, info }) => (
            <div className="progress-metric" key={key}>
              <strong>{info.band !== null ? info.band.toFixed(1) : '—'}</strong>
              <span>
                {label} · {info.sourceLabel}
                {key === 'writing' && (readiness.writingBreakdown.task1Band !== null || readiness.writingBreakdown.task2Band !== null)
                  ? ` (Task 1 × 1/3: ${readiness.writingBreakdown.task1Band?.toFixed(1) ?? '—'}, Task 2 × 2/3: ${readiness.writingBreakdown.task2Band?.toFixed(1) ?? '—'})`
                  : ''}
              </span>
              {info.sources.map(source => <Link key={source.id} to={source.link}>
                {source.label} · {formatDate(source.date, true)}
              </Link>)}
              {!info.sources.length && <Link to={info.path}>{info.action}</Link>}
            </div>
          ))}
        </div>
        <p className="rule-note">{readiness.overallBand === null
          ? 'A combined estimate needs all four skills. Practice marks stay in your history.'
          : 'App estimate across separate mocks. Raw thresholds vary by paper. Speaking averages the three assessed parts.'}</p>
        {readinessSkills.some(s => s.info.practice.length) && <details className="measurement-trail">
          <summary>Why some results are separate</summary>
          <p>Up to five recent results per skill. Open the original for details.</p>
          {readinessSkills.map(({key, label, info}) => info.practice.map(row => <p key={key + row.id}>
            <Link to={row.link}>{label} · {row.label} · {row.date ? formatDate(row.date, true) : 'Date unknown'}</Link>
            {' · '}{row.track === 'academic' ? 'Academic' : row.track === 'general-training' ? 'General Training' : 'Category unknown'}
            {' · '}{row.reason || 'An earlier measurement.'}
          </p>))}
        </details>}
      </section>
      {skill !== 'writing' && !fb.state.plans?.some(p => p.kind?.endsWith('-mock') && p.status === 'in_progress') &&
        !fb.state.examAttempts?.some(e => e.mode === 'mock' && ['active','paused'].includes(e.status)) &&
        <NextPractice key={owner + skill} from="progress" category={skill} attempts={fb.state.examAttempts} />}
      <div className="toolbar">
        <FilterMenu label="Progress skill" value={skill} onChange={selectCategory} options={[{ value: 'listening', label: 'Listening' }, { value: 'reading', label: 'Reading' }, { value: 'writing', label: 'Writing' }, { value: 'speaking', label: 'Speaking' }, { value: 'vocabulary', label: 'Vocabulary' }]} />
        <FilterMenu label="Time range" value={range} onChange={value => update('range', value)} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'all', label: 'All time' }]} />
        {!receptive && skill !== 'vocabulary' && <FilterMenu label="Task or part" value={task} onChange={value => update('task', value)} options={speaking ? [{ value: 'all', label: 'All parts' }, { value: '1', label: 'Part 1' }, { value: '2', label: 'Part 2' }, { value: '3', label: 'Part 3' }] : [{ value: 'all', label: 'All tasks' }, { value: '1', label: 'Task 1' }, { value: '2', label: 'Task 2' }]} />}
      </div>
      {skill === 'vocabulary' ? <Suspense fallback={<PanelLoadingState message="Loading vocabulary progress…" />}><VocabularyProgressPage embedded since={since} /></Suspense> : receptive ? <ExamProgressPanel skill={skill} since={since} /> : <>
      <div className="progress-metrics">
        {[{ label: 'Practice attempts', value: sessions.length, icon: PenLine }, { label: 'Feedback received', value: assessments.length, icon: FileCheck2 }, { label: 'Rewrites & retakes', value: rewrites.length, icon: CheckCheck }, { label: 'Feedback followed by practice', value: completedLoops, icon: Repeat2 }].map(({ label, value, icon: Icon }) => <div className="progress-metric" key={label}><Icon size={18} aria-hidden="true" /><strong>{value}</strong><span>{label}</span></div>)}
      </div>
      <div className="progress-score-section">
        <div className="section-head">
          <div>
            <h2>Band trend</h2>
            <p>{plural(scores.length, 'comparable sample')}{hasTarget ? ` · Target ${target}` : ''}</p>
          </div>
          {task === 'all' && hasCriteria ? (
            <button
              type="button"
              className="btn line"
              aria-pressed={showCriteria}
              onClick={() => setShowCriteria((value) => !value)}
            >
              Show criterion bands
            </button>
          ) : null}
        </div>
        {chartData.length ? <>
          <Suspense fallback={<div className="progress-chart"><PanelLoadingState variant="document" message="Loading score chart…" /></div>}>
            <ProgressTrendChart
              ariaLabel={`Band score trend: ${scores.map(score => score.overall).join(', ')}`}
              chartData={chartData}
              hasTarget={hasTarget}
              target={target}
              task={task}
              showCriteria={showCriteria}
              scoreGroups={scoreGroups}
              scoreGroupLabels={scoreGroupLabels}
              groupColors={groupColors}
              keys={keys}
              keyLabels={keyLabels}
              colors={colors}
            />
          </Suspense>
          <div className="progress-legend">
            {task === 'all' ? (
              <>
                {scoreGroups.map((group, index) => (
                  <span key={group}>
                    <i style={{ background: groupColors[index % groupColors.length] }} />
                    {scoreGroupLabel(group)} · {plural(chartData.filter((item) => item.group === group).length, 'sample')}
                  </span>
                ))}
                {showCriteria
                  ? keys
                      .filter((key) => bands.bands[key] != null)
                      .map((key) => (
                        <span key={key}>
                          <i style={{ background: colors[key] }} />
                          {criterionLabel(key)} <strong>{bands.bands[key]}</strong>
                        </span>
                      ))
                  : null}
              </>
            ) : (
              <>
                <span><i style={{ background: 'var(--blue)' }} />Overall</span>
                {keys.filter((key) => bands.bands[key] != null).map((key) => (
                  <span key={key}>
                    <i style={{ background: colors[key] }} />
                    {criterionLabel(key)} <strong>{bands.bands[key]}</strong>
                  </span>
                ))}
              </>
            )}
          </div>
          <div className="progress-score-table" tabIndex={0} role="region" aria-label="Comparable scores by attempt"><table><caption className="sr-only">Comparable scores by attempt</caption><thead><tr><th scope="col">Date</th><th scope="col">Overall</th><th scope="col">Feedback</th></tr></thead><tbody>{scores.slice().reverse().map((score) => <tr key={score.id}><td id={`score-date-${score.id}`}>{formatDate(score.date, true)}</td><td>{score.overall}{score.estimated ? ' · estimated' : ''}</td><td><Link to={`/review/${score.id}`} aria-describedby={`score-date-${score.id}`}>View feedback</Link></td></tr>)}</tbody></table></div>
        </> : <Empty message="No comparable scores in this range." label="Import feedback" onAction={() => fb.openFeedbackImport()} />}
        <p className="rule-note">Short exercises and historical attempts with an unknown training mode are excluded from band trends.{speaking ? ' Transcription-only feedback does not include pronunciation.' : ''}</p>
      </div>
      {skill === 'writing' && (hasLocalPractice
        ? <Suspense fallback={null}><LocalPractice task={task} /></Suspense>
        : <p className="local-writing"><Link to={shortPath('progress', task === '2' ? '2' : '1', params.toString())}>Start a short writing exercise</Link> · Separate from bands and plans</p>)}
      <div className="evidence-grid">
        <section className="progress-section"><h2>{activity.period} practice</h2><div className="week-bars">{weeks.map((week) => <div className="week-bar" key={week.start}><span>{week.label}</span><div className="track"><div className="fill" style={{ width: `${week.count / max * 100}%` }} /></div><strong>{week.count}</strong></div>)}</div></section>
        <ProgressPlansPanel skill={skill} since={since} revision={saveStatus} />
      </div>
      </>}
    </section>
  );
}
