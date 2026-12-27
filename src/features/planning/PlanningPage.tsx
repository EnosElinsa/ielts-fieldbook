import { PracticeLink } from '../writing/transfer/PracticeLink';
import { CardSkeleton, InlineLoadingState } from '../../components/AsyncState';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { CalendarClock, Clock3, Replace, RotateCcw, SkipForward, Check, Plus, Copy, SlidersHorizontal, ArrowUp, ArrowDown, MoreHorizontal, ChevronLeft, ChevronRight, ChevronDown, BookOpen } from 'lucide-react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useToast } from '../../context/ToastContext';
import type { StudyPlan } from '../../domain/plans';
import type { TaskEditorMode } from './TaskEditor';

import { dateKey, addLocalDays } from '../../domain/utils';
import { calendarDays, studyBudget, compareStudyPlans, planSkill, planMinutesLabel, nextUnifiedPlan, previewScheduleReview } from '../../lib/planTemplates';
import { planTaskIdFromHash, studyPlanTitle, studyTargetSummary } from '../../lib/planTargets';
import { receptivePlanCompletionDescription } from '../../lib/receptivePlans';
import { TaskStartButton, useStudySchedule } from './StudySchedule';
import '../../styles/planning.css';
import { useVocabularyPosition } from '../vocabulary/vocabularyNavigation';
import { TaskEditor } from './TaskEditor';
import { accountId } from '../../storage/remote';
import { TaskCollection } from './TaskCollection';
import { ScheduleChanges, ScheduleReviewSuggestion } from './ScheduleChanges';
import { LearningTaskDetails } from './LearningTaskDetails';
import { formatDateKey } from '../../lib/format';
import { modeLabel } from '../vocabulary/practicePresentation';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';

export function PlanningPage(){return <PlanningCalendar/>;}

function usePlanningViewport(){
  const [isMobile,setIsMobile]=useState(()=>Boolean(window.matchMedia?.('(max-width: 640px)').matches));
  useEffect(()=>{
    const media=window.matchMedia?.('(max-width: 640px)');if(!media)return;
    const resize=()=>setIsMobile(Boolean(media.matches));
    resize();
    media.addEventListener('change',resize);return()=>media.removeEventListener('change',resize);
  },[]);
  return isMobile;
}

function PlanningCalendar(){
  const fb=useCoreFieldbook();const schedule=useStudySchedule();const now=schedule.now || new Date();const today=dateKey(now);const [editor,setEditor]=useState<{mode:TaskEditorMode;dateKey:string}|null>(null);
  const isMobile=usePlanningViewport();
  const location=useLocation();const [search,setSearch]=useSearchParams();useVocabularyPosition(location.pathname+location.search+location.hash,!schedule.saving);
  const requestedDate=search.get('date');
  const validDate=Boolean(requestedDate&&/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)&&dateKey(new Date(`${requestedDate}T12:00:00`))===requestedDate);
  const selectDate=(value:string)=>{const next=new URLSearchParams(search);next.set('date',value);setSearch(next,{replace:true,state:location.state});};
  const overdue=fb.state.plans.filter(plan=>(plan.dateKey<today||plan.onHold)&&!plan.archivedAt&&['pending','in_progress'].includes(plan.status)).slice().sort((a,b)=>a.dateKey.localeCompare(b.dateKey));
  const history=fb.state.plans.filter(plan=>['completed','skipped'].includes(plan.status)).sort((a,b)=>-compareStudyPlans(a,b));
  const requestedView=new URLSearchParams(location.search).get('view');
  const selectTab=(value:string)=>{const next=new URLSearchParams(search);next.set('view',value);setSearch(next,{replace:true,state:location.state});};
  const [targetError,setTargetError]=useState(''),[targetRetry,setTargetRetry]=useState(0);
  const targetId = planTaskIdFromHash(location.hash);
  const linkedTask=fb.state.plans.find(plan=>plan.id===targetId);
  const explicitView=Boolean(requestedView&&['schedule','waiting','history','task'].includes(requestedView));
  const tab=explicitView?(requestedView as string):linkedTask?['completed','skipped'].includes(linkedTask.status)?'history':linkedTask.dateKey<today||linkedTask.onHold?'waiting':'schedule':'schedule';
  const anchor=validDate?requestedDate!:tab==='schedule'&&linkedTask?linkedTask.dateKey:today;
  const days=useMemo(()=>calendarDays(new Date(`${anchor}T12:00:00`)),[anchor]);
  const horizon=useMemo(()=>calendarDays(new Date(`${today}T12:00:00`)).at(-1) || today,[today]);
  const dateRange=useMemo(()=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'}).formatRange(new Date(`${days[0]}T12:00:00`),new Date(`${days[6]}T12:00:00`)),[days]);
  const { ensurePlanningRows } = fb;
  const hasLinkedTask = Boolean(linkedTask);
  useEffect(()=>{setTargetError('');if(!targetId||hasLinkedTask)return;let active=true;ensurePlanningRows([targetId]).then(state=>{if(active&&!state.plans.some(plan=>plan.id===targetId))setTargetError('This task is unavailable. Check its link or refresh planning.');}).catch((cause:unknown)=>{if(active)setTargetError(cause instanceof Error?cause.message:'Could not load task.');});return()=>{active=false;};},[targetId,hasLinkedTask,ensurePlanningRows,targetRetry]);
  useEffect(()=>{
    const target=linkedTask;if(!target)return;setTargetError('');
    if(explicitView)return;
    // Legacy task-only links locate the task once; explicit views always win on return.
    const view=['completed','skipped'].includes(target.status)?'history':target.dateKey<today||target.onHold?'waiting':'schedule';
    const next=new URLSearchParams(search);next.set('view',view);if(view==='schedule'&&!validDate)next.set('date',target.dateKey);
    setSearch(next,{replace:true,state:location.state});
  },[linkedTask,explicitView,today,search,validDate,setSearch,location.state]);
  const focus=tab==='schedule'&&days.includes(today)?nextUnifiedPlan(fb.state.plans.filter(plan=>plan.dateKey===today),now):undefined;
  const proposal=useMemo(()=>tab==='schedule'?previewScheduleReview(fb.state,new Date(Math.max(schedule.clock?.getTime() ?? Date.now(),Date.now()))):null,[fb.state,tab,schedule.clock]);
  const needsWordbook=!(fb.state.wordbookEnrollments||[]).length&&!fb.state.plans.some(plan=>plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch'&&!plan.onHold&&!plan.archivedAt&&['pending','in_progress'].includes(plan.status));
  const tasksByDay=(()=>{
    const daySet=new Set(days);
    const map=new Map<string,StudyPlan[]>(days.map(day=>[day,[]]));
    for(const plan of fb.state.plans){
      if(daySet.has(plan.dateKey)&&plan.status!=='skipped'&&!plan.onHold&&!plan.archivedAt)map.get(plan.dateKey)!.push(plan);
    }
    for(const list of map.values())list.sort(compareStudyPlans);
    return map;
  })();
  const planningConflict = Boolean(schedule.error && fb.getPlanningErrorCode?.() === 'PLANNING_CONFLICT' && fb.refreshPlanningState);
  return <section className="view active study-planning"><header className="study-page-head"><h2>Planning</h2></header>
    {schedule.error&&<div className="study-alert" role="alert"><span>{schedule.error}</span>{planningConflict&&<button type="button" className="btn line" disabled={schedule.saving} onClick={()=>void fb.refreshPlanningState().then(()=>schedule.refresh())}>Refresh plan</button>}<button type="button" className="btn line" disabled={schedule.saving} onClick={()=>void schedule.refresh()}>Retry plan</button></div>}
    {targetError&&<div className="study-alert" role="alert"><p>{targetError}</p><button type="button" className="btn line" onClick={()=>setTargetRetry(value=>value+1)}>Retry task</button></div>}
    <div className="study-view-bar"><nav className="study-tabs" aria-label="Planning views">{[['schedule','Schedule'],['waiting',`Waiting · ${overdue.length}`],['history','History']].map(([value,label])=><button type="button" className="btn line" aria-pressed={tab===value} key={value} onClick={()=>selectTab(value)}>{label}</button>)}</nav>{schedule.saving&&<div className="study-sync-status"><InlineLoadingState message="Updating schedule…" /></div>}</div>
    {tab==='task'&&<section className="study-linked-task" aria-label="Linked task"><header><h3>Linked task</h3><p>Requirements and current status for this task.</p></header>{linkedTask?<PlanTask key={linkedTask.id} plan={linkedTask} expanded now={now}/>:!targetId?<p>No task selected. Open Schedule or History to find a task.</p>:!targetError?<p role="status">Loading linked task…</p>:null}</section>}
    {tab==='waiting'&&<TaskCollection tasks={overdue} kind="waiting" renderTask={plan=><PlanTask plan={plan} now={now}/>}/>}
    {tab==='history'&&<TaskCollection tasks={history} kind="history" renderTask={plan=><PlanTask plan={plan} now={now}/>}/>}
    {tab==='schedule'&&<>
    <nav className="study-date-navigation" aria-label="Schedule dates">
      <p className="study-date-range" aria-live="polite" aria-atomic="true">{dateRange}</p>
      <div className="study-date-controls">
        <button type="button" className="btn line study-date-today" onClick={()=>selectDate(today)}>Today</button>
        <button type="button" className="btn line study-week-arrow" aria-label="Previous week" title="Previous week" onClick={()=>selectDate(dateKey(addLocalDays(new Date(`${anchor}T12:00:00`),-7)))}><ChevronLeft size={18} aria-hidden="true"/></button>
        <button type="button" className="btn line study-week-arrow" aria-label="Next week" title="Next week" onClick={()=>selectDate(dateKey(addLocalDays(new Date(`${anchor}T12:00:00`),7)))}><ChevronRight size={18} aria-hidden="true"/></button>
      </div>
    </nav>
    <ScheduleChanges changes={schedule.changes} />
    {anchor<=horizon&&days[6]>=today&&<ScheduleReviewSuggestion proposal={proposal}/>}
    {days[6]>horizon&&<p className="study-planning-window">Automatic planning runs through {formatDateKey(horizon)}. You can add tasks on later dates.</p>}
    {needsWordbook&&studyBudget(fb.state.settings,today).planning.newWordsPerDay>0&&<aside className="study-wordbook-prompt">
      <Link className="btn text" to="/vocabulary/wordbooks"><BookOpen size={16} aria-hidden="true"/>Choose a wordbook</Link>
      <p>Set up new-word tasks for your daily goal.</p>
    </aside>}
    <div className="study-calendar" aria-busy={schedule.saving}>{days.map(day=>{
      const tasks=tasksByDay.get(day)||[];
      const used=tasks.filter(plan=>plan.status!=='skipped').reduce((sum,plan)=>sum+Number(plan.estimatedMinutes||0),0);
      const dayBudget=studyBudget(fb.state.settings,day),budget=dayBudget.daily;
      const newWords=tasks.filter(plan=>plan.status!=='skipped'&&plan.target?.type==='vocabulary'&&plan.target.mode==='learning-batch').reduce((sum,plan)=>{const target=plan.target.type==='vocabulary'?plan.target:null;return sum+(target?.cards?.length||target?.entryIds?.length||Number(plan.quantity||0)||target?.batchSize||0);},0);
      const completed=tasks.filter(plan=>plan.status==='completed').reduce((sum,plan)=>sum+Number(plan.estimatedMinutes||0),0);
      const goal=dayBudget.planning.newWordsPerDay;
      const dayTitle=day===today?'Today':new Date(`${day}T00:00:00`).toLocaleDateString('en-GB',{weekday:'long'});
      const dayDate=new Date(`${day}T00:00:00`).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
      const heading=<h3>{dayTitle}<span>{dayDate}</span></h3>;
      const toggleHeading=<span className="study-day-toggle-title">{dayTitle}<span>{dayDate}</span></span>;
      const addTask=<button type="button" className="btn line study-add-task" disabled={schedule.saving} onClick={()=>setEditor({mode:'add',dateKey:day})}><Plus size={15} aria-hidden="true"/><span className="study-add-label">Add task</span></button>;
      if(!tasks.length&&!(schedule.saving&&budget&&day>=today&&day<=horizon))return <section className={`study-day is-empty${budget?'':' is-rest'}${day===today?' is-today':''}`} key={day}>
        <header className="study-day-header">{heading}<p className="study-day-empty">{!budget?'Rest day':day>horizon?'Outside the current planning window':`No tasks yet · ${budget} min available${goal>0?` · ${goal} new words goal`:''}`}</p>{addTask}</header>
      </section>;
      return <ScheduleDay className={`study-day${day===today?' is-today':''}`} key={day} current={day===today} isMobile={isMobile} forceOpen={tasks.some(plan=>plan.id===targetId||plan.status==='in_progress')} heading={toggleHeading} summary={`${tasks.length} ${tasks.length===1?'task':'tasks'} · ${used} min`}>
        <div className="study-day-content"><header className="study-day-header">
          {heading}
          <div className="study-day-summary" role="group" aria-label="Daily plan summary"><dl className="study-day-stats">
            <div><dt>Planned time</dt><dd className={used>budget?'study-over-budget':''}>{used} <span>/ {budget} min</span><small>{used>budget?`${used-budget} min extra`:budget?`${budget-used} min free`:'No time budget'}</small></dd></div>
            <div><dt>Completed</dt><dd>{completed} <span>min</span><small>{used-completed} min remaining</small></dd></div>
            <div><dt>Planned new words</dt><dd>{newWords}{budget>0&&goal>0&&!needsWordbook&&<span> / {goal}</span>}<small>{day>horizon?'Outside the current planning window':!budget?'No daily goal on rest days':!goal?'Automatic learning paused':needsWordbook?'Choose a wordbook':newWords<goal?`${goal-newWords} below daily goal`:newWords===goal?'Daily goal allocated':`${newWords-goal} above daily goal`}</small></dd></div>
          </dl></div>
          {addTask}
        </header>
        {tasks.length?<div className="study-task-list">{tasks.map(plan=><PlanTask key={plan.id} plan={plan} todayFocus={plan.id===focus?.id} now={now}/>)}</div>:<CardSkeleton/>}</div>
      </ScheduleDay>;
    })}</div></>}
    {editor&&<TaskEditor key={`${accountId()}:${editor.mode}:${editor.dateKey}`} {...editor} onClose={()=>setEditor(null)}/>}
  </section>;
}

function ScheduleDay({current,isMobile,forceOpen,heading,summary,className,children}:{current:boolean;isMobile:boolean;forceOpen:boolean;heading:ReactNode;summary:string;className:string;children:ReactNode}){
  const [expanded,setExpanded]=useState(()=>current||forceOpen||!isMobile);
  // Once opened, retain controls and their state even when the day is folded.
  const [visited,setVisited]=useState(expanded);
  const prevMobile=useRef(isMobile);
  useEffect(()=>{if(forceOpen)setExpanded(true);},[forceOpen]);
  useEffect(()=>{
    if(prevMobile.current!==isMobile){
      prevMobile.current=isMobile;
      setExpanded(current||forceOpen||!isMobile);
    }
  },[current,forceOpen,isMobile]);
  if(current)return <section className={className}>{children}</section>;
  return <details className={`${className} study-day-foldable`} open={expanded} onToggle={event=>{
    setExpanded(event.currentTarget.open);
    if (event.currentTarget.open) setVisited(true);
  }}><summary className="study-day-toggle">{heading}<span>{summary}<ChevronDown size={17} aria-hidden="true"/></span></summary>{(expanded||visited||forceOpen)&&children}</details>;
}

function PlanTask({plan,expanded=false,todayFocus=false,now=new Date()}:{plan:StudyPlan;expanded?:boolean;todayFocus?:boolean;now?:Date}){
  const fb=useCoreFieldbook();const {toast}=useToast();const [dialog,setDialog]=useState<TaskEditorMode|null>(null);const [saving,setSaving]=useState(false);const [error,setError]=useState('');const [errorCode,setErrorCode]=useState<string|null>(null);const [resumeExtra,setResumeExtra]=useState(0);
  const {confirm:confirmSkip,dialog:confirmDialog}=useConfirmationDialog(accountId()||'anonymous');
  const completed=plan.status==='completed';
  async function change(action:Parameters<typeof fb.changePlan>[1]){setSaving(true);setError('');setErrorCode(null);setResumeExtra(0);let feedback='';try{if(await fb.changePlan(plan.id,action,{onError:message=>{feedback=message;}})){setDialog(null);return true;}const message=feedback||'Your task could not be saved. Retry the change.';const over=/exceeds the daily budget by (\d+) minutes/i.exec(message);if(over&&action.type==='resume')setResumeExtra(Number(over[1]));setErrorCode(fb.getPlanningErrorCode?.()||null);setError(message);return false;}catch(cause){const message=cause instanceof Error?cause.message:'Your task could not be saved.';const over=/exceeds the daily budget by (\d+) minutes/i.exec(message);if(over&&action.type==='resume')setResumeExtra(Number(over[1]));setErrorCode(fb.getPlanningErrorCode?.()||null);setError(message);return false;}finally{setSaving(false);}}
  async function skipTask(){
    const skipOwner=accountId();
    if(plan.status==='in_progress'){
      const accepted=await confirmSkip({
        title:'Skip this in-progress task?',
        description:'Skipped tasks move to History and can be restored later.',
        confirmLabel:'Skip task',
        destructive:true,
      });
      if(!accepted||accountId()!==skipOwner)return;
    }
    const skipped=await change({type:'skip'});
    if(!skipped||accountId()!==skipOwner)return;
    toast?.('Task skipped.',{
      action:{
        label:'Undo',
        onAction:()=>{
          if(accountId()!==skipOwner)return;
          let feedback='';
          void Promise.resolve(
            fb.changePlan(plan.id,{type:'restore'},{onError:message=>{feedback=message;}}),
          )
            .then(restored=>{
              if(accountId()!==skipOwner)return;
              if(!restored){
                toast?.(feedback||'Could not restore task. Open History to restore it.');
              }
            })
            .catch(cause=>{
              if(accountId()!==skipOwner)return;
              toast?.(cause instanceof Error&&cause.message?cause.message:'Could not restore task. Open History to restore it.');
            });
        },
      },
    });
  }
  const skill=planSkill(plan);const material=studyTargetSummary(plan);
  const completionDescription=receptivePlanCompletionDescription(plan);
  const status=plan.onHold&&plan.status!=='completed'?'On hold':({pending:'Not started',in_progress:'In progress',completed:'Completed',skipped:'Skipped'})[plan.status] || plan.status;
  const reasons=[
    plan.skipReason&&({"merged-review":"Merged into current review planning","replanned-learning":"Unstarted words returned to the current daily learning plan","bulk-skip":"Skipped in backlog","user-skipped":"Skipped by you","no-longer-due":"No review needed any more"})[plan.skipReason],
    plan.onHold&&'Held tasks stay out of automatic scheduling.',
    typeof plan.waitingReason==='string'&&plan.waitingReason,
    typeof plan.reviewReason==='string'&&plan.reviewReason&&`Review reason: ${({error:'Confirmed mistake',recovery:'Mistake recovery',due:'Scheduled review',missing:'Build a missing skill',spaced:'Spaced consolidation'} as Record<string,string>)[plan.reviewReason]||plan.reviewReason}`,
  ].filter((reason): reason is string => Boolean(reason));
  const hasDetails=Boolean(material||completionDescription||reasons.length);
  return <article id={`task-${plan.id}`} tabIndex={-1} className={`study-task study-plan-task ${plan.status}`}>
    <div className="study-plan-task-body">
      <h4>{studyPlanTitle(plan)}</h4>
      <p className="study-task-meta"><span className={`study-skill study-skill-${skill}`}>{skill}</span><span><Clock3 size={14} aria-hidden="true"/>{planMinutesLabel(plan)}</span><span className="study-task-status">{completed&&<Check size={14} aria-hidden="true"/>}{status}</span>{todayFocus&&<strong className="study-task-focus">Today's focus</strong>}{plan.dateKey<dateKey(now)&&<span>Due {formatDateKey(plan.dateKey)}</span>}{plan.originalDateKey&&plan.originalDateKey!==plan.dateKey&&<span>Moved from {formatDateKey(plan.originalDateKey)}</span>}{plan.origin==='manual'&&<span>Added by you</span>}</p>
      <LearningTaskDetails plan={plan} batchSize={fb.state.settings.vocabulary?.learningBatchSize||10}/>
      {skill==='writing'&&<PracticeLink from="planning" plan={plan}/>}
      {expanded&&<LinkedTaskRequirements plan={plan}/>}

      {hasDetails&&<details className="study-task-details" open={expanded||undefined}><summary>Details</summary>
        {material&&<p className="study-task-material">{material}</p>}
        {completionDescription&&<p className="study-completion-condition"><strong>Done when</strong> {completionDescription}</p>}
        {reasons.map(reason=><p className="study-task-reason" key={reason}>{reason}</p>)}
      </details>}
    </div>
    <div className="study-task-tools">{plan.status==='skipped'?<button type="button" className="btn line" disabled={saving} onClick={()=>{setError('');setDialog('restore');}}><RotateCcw size={16} aria-hidden="true"/>Restore task</button>:<>
      {!plan.onHold&&<TaskStartButton plan={plan} emphasis={plan.status==='in_progress'} now={now}/>}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild><button type="button" className="btn line study-task-menu" aria-label={`Task actions: ${studyPlanTitle(plan)}`} disabled={saving}><MoreHorizontal size={18} aria-hidden="true"/></button></DropdownMenu.Trigger>
        <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content study-task-actions" align="end" sideOffset={6} collisionPadding={12}>
          <DropdownMenu.Label className="dropdown-label">Task actions</DropdownMenu.Label>
          {([
            ['replace','Replace task',Replace,completed||plan.status==='in_progress'],
            ['reschedule','Reschedule task',CalendarClock,completed],
            ['resize','Edit duration',SlidersHorizontal,completed||plan.status==='in_progress'],
            ['duplicate','Duplicate task',Copy,false],
          ] as const).map(([mode,label,Icon,disabled])=><DropdownMenu.Item key={mode} className="dropdown-item" disabled={disabled} onSelect={()=>{setError('');setDialog(mode);}}><Icon size={16} aria-hidden="true"/>{label}</DropdownMenu.Item>)}
          <DropdownMenu.Separator className="dropdown-separator"/>
          <DropdownMenu.Item className="dropdown-item" disabled={completed} onSelect={()=>void change({type:plan.onHold?'resume':'hold'})}>{plan.onHold?(plan.dateKey>=dateKey(now)?'Return to schedule':'Return to waiting'):'Hold task'}</DropdownMenu.Item>
          <DropdownMenu.Item className="dropdown-item" disabled={completed||plan.onHold} onSelect={()=>void change({type:'reorder',direction:'up'})}><ArrowUp size={16} aria-hidden="true"/>Move task up</DropdownMenu.Item>
          <DropdownMenu.Item className="dropdown-item" disabled={completed||plan.onHold} onSelect={()=>void change({type:'reorder',direction:'down'})}><ArrowDown size={16} aria-hidden="true"/>Move task down</DropdownMenu.Item>
          <DropdownMenu.Separator className="dropdown-separator"/>
          <DropdownMenu.Item className="dropdown-item study-task-skip" disabled={completed} onSelect={()=>void skipTask()}><SkipForward size={16} aria-hidden="true"/>Skip task</DropdownMenu.Item>
        </DropdownMenu.Content></DropdownMenu.Portal>
      </DropdownMenu.Root>
    </>}</div>
    {error&&!dialog&&<div className="study-alert" role="alert"><p>{error}</p>{resumeExtra>0&&<button type="button" className="btn line" disabled={saving} onClick={()=>void change({type:'resume',allowOverBudget:true})}>Keep extra {resumeExtra} minutes</button>}{errorCode==='PLANNING_CONFLICT'&&fb.refreshPlanningState&&<button type="button" className="btn line" disabled={saving} onClick={()=>{setSaving(true);void fb.refreshPlanningState().then(()=>{setError('');setErrorCode(null);}).catch(()=>{}).finally(()=>setSaving(false));}}>Refresh plan</button>}</div>}
    {dialog&&<TaskEditor key={`${accountId()}:${plan.id}:${dialog}`} mode={dialog} plan={plan} dateKey={plan.dateKey} onClose={()=>setDialog(null)}/>}
    {confirmDialog}

  </article>;
}

function LinkedTaskRequirements({plan}:{plan:StudyPlan}) {
  const target=plan.target;
  const vocabulary=target?.type==='vocabulary';
  const bookId=vocabulary&&(target.bookId||target.reviewFilter?.bookId);
  const unitId=vocabulary&&(target.unitId||target.reviewFilter?.unitId);
  const source=[VOCABULARY_CATALOG.books.find(book=>book.id===bookId)?.title,
    VOCABULARY_CATALOG.units.find(unit=>unit.bookId===bookId&&unit.id===unitId)?.title].filter(Boolean).join(' · ');
  return <>
    <dl className="study-linked-facts">
      <div><dt>Study date</dt><dd>{formatDateKey(plan.dateKey)}</dd></div>
      {plan.completedAt&&<div><dt>Completed</dt><dd>{new Date(plan.completedAt).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'})}</dd></div>}
      {vocabulary&&<>
        <div><dt>Exercise</dt><dd>{modeLabel(target.assessmentMode||'dictation')}</dd></div>
        <div><dt>Selection</dt><dd>{studyTargetSummary(plan)}</dd></div>
        <div><dt>Source</dt><dd>{source||'Saved task selection'}</dd></div>
      </>}
    </dl>
    {vocabulary&&<p className="study-completion-condition"><strong>Done when</strong> you submit an answer for every planned question. Incorrect answers complete the attempt and stay in mistake review.</p>}
  </>;
}
