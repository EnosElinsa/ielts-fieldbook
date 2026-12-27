import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useDraftStatus } from '../../context/DraftStatusContext';
import { accountId } from '../../storage/accountIdentity';
import { deviceKeys } from '../../storage/deviceWork';
import { readExamRecovery } from '../../storage/examRecovery';
import type { ExamAttempt } from '../../domain/exam/types';
import { useExposure } from '../practiceExposure';
import { choosePractice, recentCause, practiceRoute, type PracticeSummary } from './practiceAdvice';
import { practiceIndex } from './practiceIndex';
import { practiceOrigin } from './practiceOrigin';

function localSummaries(owner:string | null) {
  if (!owner) return [];
  try {
    return deviceKeys(owner).flatMap(key => {
      if (!key.startsWith('guides:v1:') && !key.startsWith('writing:skills:v1:')) return [];
      const lesson = key.split(':').at(-1)!;
      if (!Object.hasOwn(practiceIndex,lesson)) return [];
      const row = readExamRecovery<PracticeSummary>(owner,key);
      const entries = row?.entries;
      return Array.isArray(entries) && entries.length <= 3 &&
        entries.every(e => e && typeof e.id === 'string' && typeof e.phase === 'string' && Number.isFinite(e.opened))
        ? [{lesson,entries,key}] : [];
    });
  } catch { return []; }
}

export function NextPractice({from, fallback, category, attempts}:{
  from:'today'|'progress'; fallback?:ReactNode; category?:string; attempts?:ExamAttempt[];
}) {
  const location = useLocation();
  const owner = accountId();
  const exposure = useExposure(owner);
  const [skip,setSkip] = useState(false);
  const {draftStatuses} = useDraftStatus();
  const [books] = useState(() => ({owner, rows:localSummaries(owner)}));
  const link = useRef<HTMLAnchorElement>(null);
  const selected = useMemo(() => books.owner === owner ? books.rows.filter(b =>
    !category || practiceRoute(b.lesson,from,'').area === category).map(b => ({...b,seen:exposure.get(b.key)})) : [],[books,owner,category,from,exposure]);
  const cause = useMemo(() => attempts && category && ['reading','listening'].includes(category)
    ? recentCause(attempts,category) : undefined,[attempts,category]);
  const unsafe = Object.values(draftStatuses).some(d => ['unsaved','failed','saving','pending'].includes(d.status));
  const suggestion = choosePractice(selected,Date.now(),unsafe,cause?.lesson);
  useEffect(() => {
    if (location.state?.practiceFocus === from) link.current?.focus();
  },[location.key,location.state,from]);
  if (!suggestion) return fallback ?? null;
  if (suggestion.kind === 'protect') return <p className="rule-note" role="status">{suggestion.reason}</p>;
  const {lesson,kind,reason} = suggestion;
  const {route,...info} = practiceRoute(lesson,from,location.search);
  const back = location.pathname + location.search + location.hash;
  if (skip) return <p className="writing-warmup"><Link to={route.split('?')[0]}>Choose a lesson</Link></p>;
  return <div className="writing-warmup" role="group" aria-label="Optional practice">
    <Link ref={link} to={route} state={practiceOrigin(info.source,back)}>
      {kind === 'resume' ? 'Resume' : kind === 'due' ? 'New check' : 'Review'} · {info.title} · {info.minutes} min
    </Link>
    <span>{reason} Finish with a self-check. Your plan stays unchanged.</span>
    {kind === 'cause' && cause && <Link to={cause.path}>Review the original answer</Link>}
    <button type="button" className="btn line" onClick={() => setSkip(true)}>Skip for now</button>
  </div>;
}
