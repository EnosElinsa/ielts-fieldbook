import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ModalFrame } from '../../components/ModalFrame';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { planTaskIdFromHash, studyPlanTitle } from '../../lib/planTargets';
import { needsCarryoverConfirmation, previewBacklogChange, suggestWaitingTaskDate } from '../../lib/planTemplates';
import { dateKey } from '../../domain/utils';
import { formatDateKey } from '../../lib/format';
import type { StudyPlan } from '../../domain/plans';
import type { ReactNode } from 'react';
import { useVocabularyPosition } from '../vocabulary/vocabularyNavigation';
import { DateField } from '../../components/ui';
import { SelectField } from '../../components/SelectField';
import { CheckCircle2, ListFilter } from 'lucide-react';
import { InlineLoadingState, PanelLoadingState } from '../../components/AsyncState';
import { ScheduleChanges, scheduleChangeReason, scheduleChangeWhen } from './ScheduleChanges';
import { staleSchedule } from './StudySchedule';
import { accountSignal } from '../../storage/accountIdentity';
import { readBoundPlanningEvidence } from '../../storage/remoteHydration';

const PAGE_SIZE=20;
const SYSTEM_REASONS=['merged-review','no-longer-due','replanned-learning'];
const DEFAULT_FILTERS={status:'all',skill:'all',origin:'all',reason:'all',from:'',to:''};

export function TaskCollection({tasks,kind,renderTask}:{tasks:StudyPlan[];kind:'waiting'|'history';renderTask:(plan:StudyPlan)=>ReactNode}){
  const fb=useCoreFieldbook(),location=useLocation();
  const fieldId=useId();
  const [filters,setFilters]=useState(DEFAULT_FILTERS);
  const [includeStarted,setIncludeStarted]=useState(false),[selected,setSelected]=useState<string[]>([]);
  const [page,setPage]=useState(0),[preview,setPreview]=useState<ReturnType<typeof previewBacklogChange>|null>(null),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const [scheduleDate,setScheduleDate]=useState(dateKey(new Date()));
  const [stale, setStale] = useState(false);
  const [pending,setPending]=useState<{type:string;ids:string[];extra:Record<string,unknown>}|null>(null),[savedChanges,setSavedChanges]=useState<ReturnType<typeof previewBacklogChange>['changes']>([]);
  const server=kind==='history'&&Boolean(fb.loadPlanningHistoryPage);
  const [remote,setRemote]=useState({plans:[] as StudyPlan[],total:0,offset:0}),[loading,setLoading]=useState(server),[reload,setReload]=useState(0),[preparing,setPreparing]=useState(false);
  const located=useRef('');
  const plansRevisionRef=useRef(fb.plansRevision);
  plansRevisionRef.current=fb.plansRevision;
  const savingBacklogRef=useRef(false);
  const suppressNextPlansRevisionRef=useRef<number|undefined>(undefined);
  const prevHistoryDepsRef=useRef<{server:boolean;readHistory:unknown;filters:typeof filters;page:number;reload:number;targetId:string;archivedTarget:boolean;plansRevision:unknown}|null>(null);
  const filtered=useMemo(()=>tasks.filter(plan=>(filters.status==='all'?!plan.archivedAt:filters.status==='archived'?Boolean(plan.archivedAt):filters.status==='system'?!plan.archivedAt&&SYSTEM_REASONS.includes(plan.skipReason||''):filters.status==='held'?!plan.archivedAt&&Boolean(plan.onHold):plan.status===filters.status&&!plan.archivedAt&&(filters.status!=='skipped'||!SYSTEM_REASONS.includes(plan.skipReason||'')))&&(filters.skill==='all'||plan.skill===filters.skill)&&(filters.origin==='all'||(plan.origin||'automatic')===filters.origin)&&(filters.reason==='all'||plan.skipReason===filters.reason)&&(!filters.from||plan.dateKey>=filters.from)&&(!filters.to||plan.dateKey<=filters.to)),[tasks,filters]);
  const targetId = planTaskIdFromHash(location.hash);
  const targetIndex=filtered.findIndex(plan=>plan.id===targetId);
  useEffect(()=>{if(!server&&targetIndex>=0)setPage(Math.floor(targetIndex/PAGE_SIZE));},[server,targetId,targetIndex]);
  const archivedTarget=Boolean(targetId&&tasks.some(plan=>plan.id===targetId&&plan.archivedAt));
  useEffect(()=>{if(archivedTarget)setFilters(value=>({...value,status:'archived'}));},[targetId,archivedTarget]);
  useEffect(()=>{located.current='';},[targetId,archivedTarget]);
  const readHistory=fb.loadPlanningHistoryPage;
  useEffect(()=>{
    const prev=prevHistoryDepsRef.current;
    const onlyPlansRevisionChanged=Boolean(
      prev&&
      prev.server===server&&
      prev.readHistory===readHistory&&
      prev.filters===filters&&
      prev.page===page&&
      prev.reload===reload&&
      prev.targetId===targetId&&
      prev.archivedTarget===archivedTarget&&
      prev.plansRevision!==fb.plansRevision,
    );
    prevHistoryDepsRef.current={server,readHistory,filters,page,reload,targetId,archivedTarget,plansRevision:fb.plansRevision};
    if(onlyPlansRevisionChanged&&(savingBacklogRef.current||(suppressNextPlansRevisionRef.current!==undefined&&fb.plansRevision===suppressNextPlansRevisionRef.current))){
      suppressNextPlansRevisionRef.current=undefined;
      return;
    }
    if(prev&&prev.reload===reload&&fb.plansRevision===suppressNextPlansRevisionRef.current){
      suppressNextPlansRevisionRef.current=undefined;
    }
    if(!server)return;let active=true;setLoading(true);setError('');
    readHistory({...filters,offset:page*PAGE_SIZE,limit:PAGE_SIZE,...(targetId&&located.current!==targetId?{targetId}:{})}).then(result=>{
      if(!active)return;
      if(result.targetArchived&&filters.status!=='archived'){setFilters(value=>value.status==='archived'?value:{...value,status:'archived'});setPage(0);return;}
      if(result.plans.some((plan:StudyPlan)=>plan.id===targetId))located.current=targetId;
      setRemote(result);const actual=Math.floor(result.offset/PAGE_SIZE);if(actual!==page)setPage(actual);
    }).catch(cause=>{if(active)setError(cause instanceof Error?cause.message:'History could not load. Retry.');}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[server,readHistory,filters,page,reload,targetId,archivedTarget,fb.plansRevision]);
  const total=server?remote.total:filtered.length;
  const pages=Math.max(1,Math.ceil(total/PAGE_SIZE)),current=server?Math.floor(remote.offset/PAGE_SIZE):Math.min(page,pages-1),visible=server?remote.plans.map(plan=>tasks.find(row=>row.id===plan.id)||plan):filtered.slice(current*PAGE_SIZE,(current+1)*PAGE_SIZE);
  useVocabularyPosition(location.pathname+location.search+location.hash,!loading&&(!targetId||visible.some(plan=>plan.id===targetId)));
  const eligible=(plan:StudyPlan)=>kind==='history'||includeStarted||!(plan.status==='in_progress'||plan.startedAt);
  const selection=server?selected:selected.filter(id=>filtered.some(plan=>plan.id===id&&eligible(plan)));
  function filter(key:string,value:string){setFilters(current=>({...current,[key]:value}));setPage(0);setSelected([]);}
  async function prepare(type: string, ids = selection, extra = {}) {
    if (saving || preparing) return;
    const scope = accountSignal();
    setError(''); setPreparing(true); setSavedChanges([]);
    try {
      const latest = stale ? await fb.refreshPlanningState() : undefined;
      if (scope.aborted) return;
      const state = server ? await fb.ensurePlanningRows(ids) : latest ? { ...fb.state, ...latest } : fb.state;
      if (scope.aborted) return;
      if (ids.some(id => !state.plans.some(plan => plan.id === id))) {
        throw new Error('Some tasks are unavailable. Return to the selection and check the updated list.');
      }
      const evidence = type === 'replan' ? await readBoundPlanningEvidence(state.plans) : undefined;
      if (scope.aborted) return;
      const next = previewBacklogChange(state, { type, ids, includeStarted, ...extra }, new Date(), evidence);
      if (stale && preview) {
        if (ids.some(id => {
          const original = preview.plans.find(plan => plan.id === id);
          const updated = next.plans.find(plan => plan.id === id);
          return original?.kind !== updated?.kind || JSON.stringify(original?.target) !== JSON.stringify(updated?.target);
        })) throw new Error('The selected tasks changed. Return to the selection and check the latest requirements.');
        setError('Latest plan loaded. Review the updated changes before saving.');
      }
      setStale(false);
      setPending({ type, ids, extra });
      setPreview(next);
    } catch (cause) {
      if (!scope.aborted) setError(cause instanceof Error ? cause.message : 'The selected change is unavailable.');
    } finally {
      if (!scope.aborted) setPreparing(false);
    }
  }
  async function selectAll(){setError('');if(!server){setSelected(filtered.filter(eligible).map(plan=>plan.id));return;}setPreparing(true);try{const result=await readHistory({...filters,allIds:true});setSelected(result.ids||[]);}catch(cause){setError(cause instanceof Error?cause.message:'Selection could not load.');}finally{setPreparing(false);}}
  async function archiveSkipped(){if(!server){void prepare('archive',filtered.filter(plan=>plan.status==='skipped'&&!plan.archivedAt).map(plan=>plan.id));return;}setPreparing(true);setError('');try{const result=await readHistory({...filters,allIds:true,skippedOnly:true});if(!result.ids?.length)throw new Error('No skipped tasks match these filters.');await prepare('archive',result.ids);}catch(cause){setError(cause instanceof Error?cause.message:'Skipped tasks could not load.');}finally{setPreparing(false);}}
  async function save() {
    if (!preview || saving || preparing || stale) return;
    const scope = accountSignal();
    setSaving(true); setError('');
    let message = '';
    const revAtSaveStart = plansRevisionRef.current;
    savingBacklogRef.current = true;
    try {
      const saved = await fb.saveBacklogPreview(preview, { onError: text => { message = text; } });
      if (scope.aborted) return;
      if (!saved) {
        setStale(staleSchedule(fb.getPlanningErrorCode?.()));
        setError(message || 'Changes could not be saved. Your selection is retained for retry.');
        return;
      }
      setSavedChanges(preview.changes); setPreview(null); setPending(null); setSelected([]);
      if (typeof revAtSaveStart === 'number' && plansRevisionRef.current === revAtSaveStart) {
        suppressNextPlansRevisionRef.current = revAtSaveStart + 1;
      }
      setReload(value => value + 1);
    } catch (cause) {
      if (scope.aborted) return;
      setStale(staleSchedule(fb.getPlanningErrorCode?.()));
      setError(cause instanceof Error ? cause.message : 'Changes could not be saved.');
    } finally {
      savingBacklogRef.current = false;
      if (!scope.aborted) setSaving(false);
    }
  }
  const filtersActive=Object.entries(DEFAULT_FILTERS).some(([key,value])=>filters[key as keyof typeof filters]!==value);
  const showFilters=kind==='history'||filtersActive||total>0||loading||Boolean(error);
  const controlsDisabled=saving||preparing;
  const selectedCount = preview?.changes.filter(change => change.selected).length ?? 0;
  const relatedCount = (preview?.changes.length ?? 0) - selectedCount;
  const previewHelp = pending?.type === 'unarchive'
    ? ' Unarchiving restores visibility. Choose a date separately to run a skipped task again.'
    : pending?.type === 'replan' ? ' Tasks that cannot fit remain waiting.' : '';
  return <section className="study-collection" aria-label={kind==='waiting'?'Waiting list':'Task history'}>
    <header><h3>{kind==='waiting'?'Waiting list':'History'}</h3><p>{kind==='waiting'?'Unfinished tasks waiting for a date or room in your schedule. Held tasks stay out of automatic planning.':'Completed tasks, your skips and system decisions. Archive results to hide them from this list.'}</p></header>
    {showFilters&&<fieldset className={`study-collection-filters is-${kind}`} disabled={controlsDisabled}><legend className="sr-only">Filter tasks</legend>
      <div className="study-filter-heading"><span><ListFilter size={16} aria-hidden="true"/>Filters</span><button type="button" className="btn text study-clear-filters" disabled={!filtersActive} onClick={()=>{setFilters(DEFAULT_FILTERS);setPage(0);setSelected([]);}}>Reset filters</button></div>
      <div className="study-filter-fields">
      <label>Status<SelectField aria-label="Status" disabled={controlsDisabled} value={filters.status} onValueChange={value=>filter('status',value)}><option value="all">All visible</option>{kind==='history'?<><option value="completed">Completed</option><option value="skipped">Skipped by you</option><option value="system">System handled</option><option value="archived">Archived</option></>:<><option value="pending">Not started</option><option value="in_progress">In progress</option><option value="held">On hold</option></>}</SelectField></label>
      <label>Module<SelectField aria-label="Module" disabled={controlsDisabled} value={filters.skill} onValueChange={value=>filter('skill',value)}><option value="all">All modules</option>{['vocabulary','listening','reading','writing','speaking'].map(value=><option key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}</SelectField></label>
      <label>Source<SelectField aria-label="Source" disabled={controlsDisabled} value={filters.origin} onValueChange={value=>filter('origin',value)}><option value="all">All sources</option><option value="automatic">System arranged</option><option value="manual">User arranged</option></SelectField></label>
      {kind==='history'&&<label>Reason<SelectField aria-label="Reason" disabled={controlsDisabled} value={filters.reason} onValueChange={value=>filter('reason',value)} options={[{value:'all',label:'All reasons'},{value:'user-skipped',label:'Skipped individually'},{value:'bulk-skip',label:'Skipped in bulk'},{value:'merged-review',label:'Merged into review'},{value:'replanned-learning',label:'Learning replanned'},{value:'no-longer-due',label:'No longer due'}]}/></label>}
      <div className="study-date-filters">
        <div className="study-collection-date"><label htmlFor={`${fieldId}-from`}>From</label><DateField id={`${fieldId}-from`} label="From" value={filters.from} max={filters.to||undefined} onChange={value=>filter('from',value)}/></div>
        <div className="study-collection-date"><label htmlFor={`${fieldId}-to`}>To</label><DateField id={`${fieldId}-to`} label="To" value={filters.to} min={filters.from||undefined} onChange={value=>filter('to',value)}/></div>
      </div>
      </div>
    </fieldset>}
    {total>0&&<fieldset disabled={saving||loading||preparing} className="study-collection-actions"><legend className="sr-only">Batch task actions</legend>
      <div className="study-selection-toolbar">
        <p className="study-selection-summary" role="status">{selection.length} selected · {total} matching tasks</p>
        <div className="btn-row study-selection-controls"><button type="button" className="btn line" disabled={!visible.some(eligible)} onClick={()=>setSelected([...new Set([...selection,...visible.filter(eligible).map(plan=>plan.id)])])}>Select this page</button><button type="button" className="btn line" disabled={!total} onClick={()=>void selectAll()}>Select all filtered results</button><button type="button" className="btn text" disabled={!selection.length} onClick={()=>setSelected([])}>Clear selection</button></div>
      </div>
      {kind==='waiting'&&<label className="check-field study-include-started"><input type="checkbox" checked={includeStarted} onChange={event=>{setIncludeStarted(event.target.checked);setSelected([]);}}/>Include started tasks in selection</label>}
      {!selection.length&&<p className="study-selection-hint">{kind==='waiting'?'Select tasks below to arrange a date, hold them for later or skip them.':'Select tasks below to preview an archive change.'}</p>}
      {selection.length>0&&<div className={`study-bulk-controls is-${kind}`} role="group" aria-label="Selected task actions">{kind==='waiting'?<>
        <section className="study-bulk-group"><h4>Schedule</h4><div className="btn-row">
          <button type="button" className="btn primary" onClick={()=>prepare('replan')}>Preview automatic replan</button>
          <button type="button" className="btn line" onClick={()=>prepare('reschedule',selection,{dateKey:dateKey(new Date())})}>Preview arrange today</button>
        </div></section>
        <section className="study-bulk-group"><h4>Choose a date</h4><div className="study-arrange-controls">
          <div className="study-collection-date"><label className="sr-only" htmlFor={`${fieldId}-arrange`}>Arrange date</label><DateField id={`${fieldId}-arrange`} label="Arrange date" value={scheduleDate} onChange={setScheduleDate}/></div>
          <button type="button" className="btn line" disabled={!scheduleDate} onClick={()=>prepare('reschedule',selection,{dateKey:scheduleDate})}>Preview arrange</button>
        </div></section>
        <section className="study-bulk-group"><h4>Task status</h4><div className="btn-row">
          <button type="button" className="btn line" onClick={()=>prepare('hold')}>Preview hold</button>
          <button type="button" className="btn line" disabled={!selection.some(id=>tasks.find(plan=>plan.id===id)?.onHold)} onClick={()=>prepare('resume')}>{(()=>{const held=selection.map(id=>tasks.find(plan=>plan.id===id)).filter(plan=>plan?.onHold),today=dateKey(new Date());return held.length&&held.every(plan=>plan!.dateKey>=today)?'Preview return to schedule':held.length&&held.every(plan=>plan!.dateKey<today)?'Preview return to waiting':'Preview return';})()}</button>
          <button type="button" className="btn line" onClick={()=>prepare('skip')}>Preview skip</button>
        </div></section>
      </>:<>
        <button type="button" className="btn line" onClick={()=>prepare(filters.status==='archived'?'unarchive':'archive')}>{filters.status==='archived'?'Preview unarchive':'Preview archive'}</button>
      </>}</div>
      }
      {kind==='history'&&<div className="study-history-utility"><button type="button" className="btn line" disabled={server?['completed','archived'].includes(filters.status):!filtered.some(plan=>plan.status==='skipped'&&!plan.archivedAt)} onClick={()=>void archiveSkipped()}>Archive skipped results</button></div>}
    </fieldset>}
    {error&&!preview&&<div role="alert"><p>{error}</p>{server&&<button type="button" className="btn line" onClick={()=>void fb.refreshPlanningState().then(()=>setReload(value=>value+1)).catch(cause=>setError(cause.message))}>Refresh history</button>}</div>}
    {loading&&<PanelLoadingState variant="list" message="Loading history…" onRetry={()=>setReload(value=>value+1)} retryLabel="Retry history" />}
    {preparing&&<InlineLoadingState message="Preparing selected tasks…" />}
    {savedChanges.length>0&&<section className="study-saved-changes" aria-label="Saved task changes"><ScheduleChanges changes={savedChanges} open/></section>}
    {!loading&&<div className="study-task-list">{visible.map(plan=>{
      const needsDate=kind==='waiting' && !plan.onHold && plan.dateKey<dateKey(new Date()) && needsCarryoverConfirmation(plan);
      const suggested=needsDate ? suggestWaitingTaskDate(fb.state,plan) : undefined;
      return <div key={plan.id} className="study-selectable-task">
        <label className="check-field"><input type="checkbox" aria-label={`Select ${studyPlanTitle(plan)}`} checked={selection.includes(plan.id)} disabled={saving||preparing||!eligible(plan)} onChange={event=>setSelected(event.target.checked?[...selection,plan.id]:selection.filter(id=>id!==plan.id))}/>Select task</label>
        {renderTask(plan)}
        {needsDate&&<div className="study-waiting-date">
          {suggested ? <><span>Suggested date {formatDateKey(suggested)}</span><button type="button" className="btn line" disabled={controlsDisabled} onClick={()=>void prepare('replan',[plan.id],{includeStarted:true})}>Preview move</button></>
            : <span>Use Reschedule task to choose a date.</span>}
        </div>}
      </div>;
    })}</div>}
    {!loading&&!preparing&&!error&&!total&&<div className="study-collection-empty">{!filtersActive&&kind==='waiting'?<CheckCircle2 size={26} aria-hidden="true"/>:<ListFilter size={26} aria-hidden="true"/>}<h4>{filtersActive?'No tasks match these filters':kind==='waiting'?'All caught up':'No visible history'}</h4><p>{filtersActive?'Change a filter or use Reset filters to see more tasks.':kind==='waiting'?'There are no unfinished tasks waiting for a date. Continue with your schedule.':'Completed and skipped tasks appear here. Use Status to view archived tasks.'}</p></div>}
    {pages>1&&<nav className="study-pagination" aria-label={`${kind} pages`}><button type="button" className="btn line" disabled={!current||loading||preparing} onClick={()=>setPage(current-1)}>Previous page</button><span>Page {current+1} of {pages} · {total} tasks · {PAGE_SIZE} per page</span><button type="button" className="btn line" disabled={current+1>=pages||loading||preparing} onClick={()=>setPage(current+1)}>Next page</button></nav>}
    <ModalFrame
      open={Boolean(preview)}
      onClose={() => setPreview(null)}
      title="Review task changes"
      description={preview ? `${selectedCount} selected task${selectedCount === 1 ? '' : 's'} · ${relatedCount} related schedule change${relatedCount === 1 ? '' : 's'}.${previewHelp}` : undefined}
      busy={controlsDisabled}
      size="md"
      footer={<>
        <button type="button" className="btn line" disabled={controlsDisabled} onClick={() => setPreview(null)}>Back to selection</button>
        {stale && pending
          ? <button type="button" className="btn primary" disabled={controlsDisabled} onClick={() => void prepare(pending.type, pending.ids, pending.extra)}>Refresh preview</button>
          : <button type="button" className="btn primary" disabled={controlsDisabled} onClick={() => void save()}>{saving ? 'Saving…' : 'Save task changes'}</button>}
      </>}
    >
      <div className="study-backlog-preview">
        <ul>
          {preview?.changes.map(change => (
            <li key={String(change.id)}>
              <strong>{change.title}</strong>
              <small>{change.selected ? 'Selected task' : 'Related schedule change'}</small>
              {change.previousTitle && change.previousTitle !== change.title && <p>Previously: {change.previousTitle}</p>}
              <span>{scheduleChangeWhen(change)}</span>
              {change.requirementsChanged && <p>Task requirements updated.</p>}
              <p>{change.reason || scheduleChangeReason(change)}</p>
            </li>
          ))}
        </ul>
        {preview?.overBudget?.map(item => {
          const allowedDates = (pending?.extra.allowOverBudgetDates as Record<string, boolean> | undefined) || {};
          return (
            <label key={item.dateKey} className="check-field task-overage-confirm">
              <input
                type="checkbox"
                checked={Boolean(allowedDates[item.dateKey])}
                disabled={saving || preparing}
                onChange={event => {
                  if (!pending) return;
                  const nextDates = { ...allowedDates, [item.dateKey]: event.target.checked };
                  void prepare(pending.type, pending.ids, { ...pending.extra, allowOverBudgetDates: nextDates });
                }}
              />
              Keep extra {item.minutes} minutes on {formatDateKey(item.dateKey)}
            </label>
          );
        })}
        {error && <p role="alert">{error}</p>}
      </div>
    </ModalFrame>
  </section>;
}
