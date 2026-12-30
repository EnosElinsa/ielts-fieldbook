import { useEffect, useId, useState } from 'react';
import { ModalFrame } from '../../components/ModalFrame';
import { SelectField } from '../../components/SelectField';
import { DateField } from '../../components/ui';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { TaskStartButton } from '../planning/StudySchedule';
import { dateKey } from '../../domain/utils';
import { upcomingReviewTime } from '../../lib/planCatalog';
import { normalizeReviewScope } from '../../domain/vocabulary/reviewPlanning';
import { modeLabel } from './practicePresentation';
import type { VocabularyPracticeController } from './useVocabularyPracticeController';
import type { StudyPlan } from '../../domain/plans';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { formatDateKey } from '../../lib/format';

function reviewRange(plan:StudyPlan){
 const target=plan.target;if(target.type!=='vocabulary')return '';
 const filter=target.reviewFilter||{},book=VOCABULARY_CATALOG.books.find(row=>row.id===filter.bookId),group=VOCABULARY_CATALOG.units.find(row=>row.bookId===filter.bookId&&row.id===filter.unitId);
 const type=target.reviewType==='wrong'?'Words to retry':target.reviewType==='custom'?'Custom selection':'Due for review';
 const scope=target.selectedMeanings?`${target.selectedMeanings.length} selected meanings`:group?.title||book?.title||(filter.entryId?'Selected word':filter.sourceType==='wordbook'?'Wordbooks':'Saved words');
 return `${type} · ${scope}`;
}

export function PlannedReviewList(){
 const fb=useCoreFieldbook();
 const tasks=((fb.state.plans||[]) as StudyPlan[]).filter(plan=>plan.skill==='vocabulary'&&plan.target?.type==='vocabulary'&&plan.target.mode==='due-review'&&!plan.archivedAt&&!plan.onHold&&['pending','in_progress'].includes(plan.status)).sort((a,b)=>a.dateKey.localeCompare(b.dateKey));
 const [, refresh] = useState(0);
 const now = new Date();
 const today = dateKey(now);
 const current: StudyPlan[] = [], upcoming: StudyPlan[] = [];
 let boundary = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
 for (const plan of tasks) {
   const available = upcomingReviewTime(plan, now);
   if (plan.dateKey > today || available) upcoming.push(plan);
   else current.push(plan);
   if (available) boundary = Math.min(boundary, available.getTime());
 }
 const hasUpcoming = upcoming.length > 0;
 useEffect(() => {
   if (!hasUpcoming) return;
   const update = () => refresh(value => value + 1);
   const timer = window.setTimeout(update, Math.max(1, boundary - Date.now() + 1));
   window.addEventListener('focus', update);
   return () => {
     window.clearTimeout(timer);
     window.removeEventListener('focus', update);
   };
 }, [boundary, hasUpcoming]);
 const row=(plan:StudyPlan)=><article key={plan.id}><div><h4>{plan.title}</h4><p>{plan.target.type==='vocabulary'?modeLabel(plan.target.assessmentMode):''} · {plan.target.type==='vocabulary'&&plan.target.binding==='frozen'?`${plan.target.cards.length} fixed questions · ${new Set(plan.target.cards.map(ref=>ref.entryId)).size} words`:`Up to ${plan.quantity||plan.estimatedMinutes} questions`}</p><p>{plan.origin==='manual'?'User arranged':'System arranged'} · {formatDateKey(plan.dateKey)} · {reviewRange(plan)}</p></div><TaskStartButton plan={plan}/></article>;
 return <section className="practice-planned-list" aria-label="Planned review">
  <header><h3>Planned review</h3><p>{current.length?`${current.length} ready today`:hasUpcoming?'No reviews ready yet.':'No planned reviews.'}</p></header>
  {current.slice(0,2).map(row)}
  {current.length>2&&<details><summary>More ready reviews · {current.length-2}</summary>{current.slice(2).map(row)}</details>}
  {upcoming.length>0&&<details><summary>Upcoming reviews · {upcoming.length}</summary>{upcoming.map(row)}</details>}
 </section>;
}

export function ScheduleVocabularyReview({controller:c}:{controller:VocabularyPracticeController}){
 const dateId=useId();
 const fb=useCoreFieldbook();const [open,setOpen]=useState(false),[date,setDate]=useState(dateKey(new Date())),[binding,setBinding]=useState('dynamic'),[extra,setExtra]=useState(false),[saving,setSaving]=useState(false),[message,setMessage]=useState('');
 const assessed=!['audio','production'].includes(c.mode),type=c.wrongOnly?'wrong':c.dueOnly?'due':'custom';
 const cards=c.queue.slice(0,c.preferences.sessionSize).map(({entryId,senseId})=>({entryId,senseId}));
 async function save(){setSaving(true);setMessage('');let error='';try{const count=binding==='frozen'?cards.length:c.preferences.sessionSize;const saved=await fb.changePlan(null,{type:'add',skill:'vocabulary',practice:'due-review',assessmentMode:c.mode,dateKey:date,estimatedMinutes:count,reviewType:type,binding,reviewFilter:normalizeReviewScope(c.filter),questionOrder:c.preferences.order,...(c.customCardIds!==null&&type==='custom'?{selectedMeanings:c.queue.map(({entryId,senseId})=>({entryId,senseId}))}:{}),...(binding==='frozen'?{cards}:{}),allowOverBudget:extra},{onError:(value:string)=>{error=value;}});if(saved){setMessage('Review task saved. It is available in Planned review and Planning.');setOpen(false);}else setMessage(error||'Could not save this review task. Your choices are retained.');}catch(cause){setMessage(cause instanceof Error?cause.message:'Could not save this review task.');}finally{setSaving(false);}}
 return <div className="practice-schedule-review"><button type="button" className="btn line" disabled={!assessed} onClick={()=>setOpen(value=>!value)}>Arrange for a date</button>{!assessed&&<p>Audio loop and Use in context are self-directed activities. Scheduled tasks use assessed modes.</p>}{message&&<p role="status">{message}</p>}{open&&<fieldset disabled={saving}><legend>One-time review task</legend><div className="practice-schedule-date"><label htmlFor={dateId}>Study date</label><DateField id={dateId} label="Study date" value={date} onChange={setDate}/></div><label>Word selection<SelectField aria-label="Word selection" value={binding} disabled={saving} onValueChange={setBinding}><option value="dynamic">Select matching words when I start</option><option value="frozen">Keep this exact question list</option></SelectField></label><p>{binding==='frozen'?`${cards.length} fixed questions`:`Up to ${c.preferences.sessionSize} questions matching this source and review type. You can schedule future due review even when nothing is due today.`}</p><label className="check-field"><input type="checkbox" checked={extra} onChange={event=>setExtra(event.target.checked)}/>Keep extra time if this exceeds the daily budget</label><button type="button" className="btn primary" disabled={!date||binding==='frozen'&&!cards.length} onClick={()=>void save()}>{saving?'Saving…':'Save review task'}</button></fieldset>}</div>;
}

export function ReviewStartButton({controller:c,disabled,label}:{controller:VocabularyPracticeController;disabled:boolean;label:string}){
 const [matching,setMatching]=useState<StudyPlan[]|null>(null);
 useEffect(()=>{if(c.planRequested)setMatching(null);},[c.planRequested]);
 function start(){
  if(c.planRequested||c.study){c.begin();return;}
  const identities=new Set(c.queue.map(card=>JSON.stringify([card.entryId,card.senseId])));
  const type=c.wrongOnly?'wrong':c.dueOnly?'due':'custom';
  const matches=((c.state.plans||[]) as StudyPlan[]).filter(plan=>{
    if (upcomingReviewTime(plan)) return false;
    if(plan.kind!=='vocabulary'||!['pending','in_progress'].includes(plan.status)||plan.archivedAt||plan.onHold||plan.target?.type!=='vocabulary'||plan.target.mode!=='due-review'||plan.target.assessmentMode!==c.mode)return false;
    if(plan.target.binding==='frozen')return plan.target.cards.length>0&&plan.target.cards.every(ref=>identities.has(JSON.stringify([ref.entryId,ref.senseId])));
    const target=plan.target as typeof plan.target&{reviewType?:string;reviewFilter?:unknown};
    return (!target.reviewType?type==='due':target.reviewType===type&&JSON.stringify(normalizeReviewScope(target.reviewFilter))===JSON.stringify(normalizeReviewScope(c.filter)));
  });
  if(matches.length)setMatching(matches);else c.begin();
 }
 return (
  <>
    <button className="btn primary practice-start" type="button" disabled={disabled} aria-busy={!c.localDrafts.ready||!c.catalogReady} onClick={start}>{label}</button>
    <ModalFrame
      open={Boolean(matching)}
      onClose={() => setMatching(null)}
      title="Link to a planned review?"
      description="Choose one task to practise its complete requirements. A separate session updates your vocabulary without completing a plan task."
      size="md"
      footer={<button type="button" className="btn line" onClick={() => { setMatching(null); c.begin(); }}>Start a separate session</button>}
    >
      <div className="practice-match-list">
        {matching?.map(plan => {
          const questionSummary = plan.target?.type === 'vocabulary' && plan.target.binding === 'frozen' && plan.target.cards?.length
            ? `${plan.target.cards.length} fixed questions · `
            : plan.quantity
              ? `${plan.quantity} questions · `
              : '';
          return (
            <article key={plan.id}>
              <strong>{plan.title}</strong>
              <p>{plan.dateKey} · {plan.origin === 'manual' ? 'User arranged' : 'System arranged'} · {questionSummary}{plan.estimatedMinutes} min</p>
              <TaskStartButton plan={plan} />
            </article>
          );
        })}
      </div>
    </ModalFrame>
  </>
 );
}
