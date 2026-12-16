import { SelectField } from '../../components/SelectField';
import { PLANNING_SKILLS, type PlanningPreferences } from '../../domain/planningPreferences';
import type { SettingsDraft } from './settingsDraft';
import * as FieldbookModule from '../../context/FieldbookContext';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { Link } from 'react-router-dom';
import { SettingsSection } from './SettingsSection';
import { useEffect, useId, useState, type InputHTMLAttributes } from 'react';
import { plural } from '../../lib/format';
import { accountId } from '../../storage/remote';
const capital=(value:string)=>value[0].toUpperCase()+value.slice(1);

function NumericInput({
  value,
  onCommit,
  emptyValue,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'onBlur'> & {
  value: number | undefined;
  onCommit: (next: number) => void;
  emptyValue?: number;
}) {
  const external = value === undefined ? '' : String(value);
  const [editing, setEditing] = useState<{ base: string; text: string } | null>(null);
  const display = editing && editing.base === external ? editing.text : external;
  return (
    <input
      {...props}
      type="number"
      value={display}
      onChange={event => {
        const raw = event.target.value;
        if (raw === '') {
          setEditing({ base: external, text: '' });
          return;
        }
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          setEditing({ base: String(parsed), text: raw });
          onCommit(parsed);
        } else {
          setEditing({ base: external, text: raw });
        }
      }}
      onBlur={() => {
        if (editing && editing.text === '' && emptyValue !== undefined) {
          onCommit(emptyValue);
        }
        setEditing(null);
      }}
    />
  );
}

export function PlanningSettings({draft,update,section='schedule',resetKey=0}:{draft:SettingsDraft;update:(patch:Partial<SettingsDraft>)=>void;section?:'schedule'|'weights'|'overdue'|'vocabulary';resetKey?:number}) {
  const config=draft.planning;
  const id=useId();
  const change=(patch:Partial<PlanningPreferences>)=>update({planning:{...config,...patch}});
  if(section==='weights')return <SettingsSection title="Module balance" description={`${config.multipleTasks?'Higher weights receive more practice time.':'Higher weights are chosen on more study days.'} A weight of 0 excludes a module from balanced days. A weekday focus overrides this balance.`}><div className="settings-weight-grid">{PLANNING_SKILLS.filter(skill=>draft.skills.includes(skill)).map(skill=><label className="field" key={skill}>{capital(skill)} weight<NumericInput aria-label={`${capital(skill)} weight`} min={0} max={10} value={config.weights[skill]} emptyValue={0} onCommit={next=>change({weights:{...config.weights,[skill]:next}})}/></label>)}</div>{!draft.skills.length&&<p className="settings-field-help">Your plan uses vocabulary only. Select a skill above to adjust its weight.</p>}</SettingsSection>;
  if(section==='overdue')return <>
    <SettingsSection title="Catch up on overdue tasks" description="Choose how much of each study day can be used for unfinished tasks.">
      <div className="settings-catchup-controls">
        <div className="settings-segment" role="group" aria-label="Catch-up limit presets">{[0,15,30,50,100].map(percent=><button type="button" key={percent} aria-pressed={config.carryoverPercent===percent} onClick={()=>change({carryoverPercent:percent})}>{percent===0?'Off':`${percent}%`}</button>)}</div>
        <label className="field settings-custom-time">Daily catch-up limit<div className="settings-number-unit"><NumericInput aria-label="Daily catch-up limit" aria-describedby="settings-catchup-example" min={0} max={100} value={config.carryoverPercent} emptyValue={0} onCommit={next=>change({carryoverPercent:next})}/><span aria-hidden="true">%</span></div></label>
      </div>
      <p id="settings-catchup-example" className="settings-value-explanation" aria-live="polite">{config.carryoverPercent===0?'Automatic catch-up is off. Arrange unfinished tasks from the Waiting list.':config.carryoverPercent>=0&&config.carryoverPercent<=100?`For a ${draft.dailyMinutes}-minute study day: up to ${Math.floor(draft.dailyMinutes*config.carryoverPercent/100)} min for overdue tasks.`:'Choose a limit from 0 to 100%.'}</p>
      <details className="settings-help"><summary>How catch-up works</summary><ul><li>Whole tasks must fit both this limit and the remaining time for their module.</li><li>Tasks that do not fit stay in Waiting. Rest days remain free.</li><li>Started and fixed tasks keep their content and completion requirements.</li></ul></details>
    </SettingsSection>
    <SettingsSection title="Manage waiting tasks" description="Choose a date, hold a task for later, or skip it from your Waiting list."><p className="settings-field-help">Held tasks wait until you resume them. Skipped tasks can be restored from History.</p><Link className="btn line" to="/planning?view=waiting">Open Waiting list</Link></SettingsSection>
    <details className="settings-help settings-reference"><summary>Vocabulary review order</summary><p>The planner uses this fixed order. Each review task shows its reason.</p><ol><li>Confirmed mistakes</li><li>Recovery practice</li><li>Due reviews</li><li>Foundation gaps</li><li>Spaced consolidation</li></ol></details>
  </>;
  if(section==='vocabulary')return <>
    <SettingsSection title="New-word learning" description="Batch size is the maximum number of words you learn together before a recall test. Smaller batches mean shorter study rounds; larger batches test more words at once. It does not change your daily goal or review schedule."><div className="settings-planning-grid">
      <label className="field">Daily new words<NumericInput aria-label="Daily new words" aria-describedby="settings-daily-words-help" min={0} max={100} value={config.newWordsPerDay} emptyValue={0} onCommit={next=>change({newWordsPerDay:next})}/><small id="settings-daily-words-help" className="settings-input-help">Daily goal across all new-word tasks. Use 0 to pause.</small></label>
      <label className="field">Learning batch size<NumericInput aria-label="Learning batch size" aria-describedby="settings-batch-help" min={1} max={50} value={draft.vocabulary.learningBatchSize} emptyValue={1} onCommit={next=>update({vocabulary:{...draft.vocabulary,learningBatchSize:next}})}/><small id="settings-batch-help" className="settings-input-help">Maximum words in one task, also used for learning you start yourself.</small></label>
    </div><p className="settings-value-explanation" role="status" aria-label="Learning limit example">{config.newWordsPerDay===0?'Automatic new-word learning is paused. You can still learn words yourself and complete saved tasks.':Number.isInteger(config.newWordsPerDay)&&config.newWordsPerDay>0&&config.newWordsPerDay<=100&&Number.isInteger(draft.vocabulary.learningBatchSize)&&draft.vocabulary.learningBatchSize>=1&&draft.vocabulary.learningBatchSize<=50?config.newWordsPerDay<=draft.vocabulary.learningBatchSize?`A full ${config.newWordsPerDay}-word day uses 1 batch of ${config.newWordsPerDay} ${config.newWordsPerDay===1?'word':'words'}. The batch limit does not increase the daily goal.`:`A full ${config.newWordsPerDay}-word day uses ${Math.ceil(config.newWordsPerDay/draft.vocabulary.learningBatchSize)} batches of up to ${draft.vocabulary.learningBatchSize} ${draft.vocabulary.learningBatchSize===1?'word':'words'}; the last batch may be smaller.`:'Choose a daily goal from 0 to 100 and a batch size from 1 to 50.'}</p>
      <details className="settings-help"><summary>When a task has fewer words</summary><p>The planner sets aside up to half the available vocabulary time, rounded up to the next minute, for due reviews and mistake recovery. Your daily goal and the available words in each group can also make a batch smaller. Started, manual and fixed selections keep their words.</p></details>
    </SettingsSection>
    <SettingsSection title="Vocabulary time" description="Reserve time for new words and reviews. Unused vocabulary time goes to your other modules."><div className="settings-planning-grid">
      <label className="field">Allocation<SelectField aria-label="Vocabulary allocation" value={config.vocabularyMode} onValueChange={value=>change({vocabularyMode:value as 'ratio'|'fixed'})} options={[{value:'ratio',label:'Percentage of each day'},{value:'fixed',label:'Fixed minutes per day'}]}/></label>
      {config.vocabularyMode==='ratio'?<label className="field">Percent<NumericInput aria-label="Vocabulary percent" min={0} max={100} value={config.vocabularyPercent} emptyValue={0} onCommit={next=>change({vocabularyPercent:next})}/></label>:<label className="field">Minutes<NumericInput aria-label="Vocabulary minutes" min={0} max={180} value={config.vocabularyMinutes} emptyValue={0} onCommit={next=>change({vocabularyMinutes:next})}/></label>}
    </div><p className="settings-value-explanation">{draft.skills.length===0?`No skills are selected, so your whole ${draft.dailyMinutes}-minute study day goes to vocabulary.`:config.vocabularyMode==='ratio'?`${config.vocabularyPercent}% of a ${draft.dailyMinutes}-minute day is ${Math.round(draft.dailyMinutes*config.vocabularyPercent/100)} min for vocabulary.`:`Up to ${config.vocabularyMinutes} min per study day, within your daily time.`}</p></SettingsSection>
  </>;
  return <>
    <SettingsSection title="Weekly template" description="Leave minutes blank to use your daily time. Set 0 for a rest day, or choose a focus for that day."><WeeklyTemplate draft={draft} change={change} resetKey={resetKey}/></SettingsSection>
    <SettingsSection title="Practice structure" description="Choose how remaining study time is shared between skills. Vocabulary learning and reviews are scheduled separately.">
      {draft.skills.length>0 && <fieldset className="settings-practice-choices"><legend>Daily skill practice</legend>{[
        {value:true,label:'Several shorter sessions',description:'Share time across selected skills using module balance. Short days may include fewer skills.'},
        {value:false,label:'One focused session',description:'Use the remaining practice time for one skill, rotating across study days using module balance.'},
      ].map((option,index)=><div className="settings-practice-option" key={String(option.value)}><input id={`${id}-structure-${index}`} name={`${id}-structure`} type="radio" checked={config.multipleTasks===option.value} aria-describedby={`${id}-structure-help-${index}`} onChange={()=>change({multipleTasks:option.value})}/><div><label htmlFor={`${id}-structure-${index}`}>{option.label}</label><p id={`${id}-structure-help-${index}`}>{option.description}</p></div></div>)}</fieldset>}
      <div className="settings-planning-grid"><div className="field"><label htmlFor={`${id}-length`}>Target task length (minutes)</label><NumericInput id={`${id}-length`} aria-describedby={`${id}-length-help`} min={10} max={90} value={config.blockMinutes} emptyValue={10} onCommit={next=>change({blockMinutes:next})}/><small id={`${id}-length-help`} className="settings-input-help">{config.multipleTasks&&draft.skills.length?'Skill sessions stay within this length, except longer writing responses below. It also caps automatic vocabulary review time.':'Caps automatic vocabulary review time. A focused skill session uses the remaining practice time instead.'}</small></div></div>
      {config.multipleTasks&&draft.skills.includes('writing') && <div className="settings-writing-option"><label className="settings-toggle" htmlFor={`${id}-writing`}><input id={`${id}-writing`} type="checkbox" checked={config.preferFullTasks} aria-describedby={`${id}-writing-help`} onChange={event=>change({preferFullTasks:event.target.checked})}/>Allow longer writing sessions</label><p id={`${id}-writing-help`} className="settings-input-help">When writing time allows, keep a complete response together before a shorter remainder: at least 20 minutes for Task 1 or 40 for Task 2. This can exceed the target task length, within your daily budget.</p></div>}
    </SettingsSection>
  </>;
}

function WeeklyTemplate({draft,change,resetKey}:{draft:SettingsDraft;change:(patch:Partial<PlanningPreferences>)=>void;resetKey:number}){
  const config=draft.planning;
  const customised=[1,2,3,4,5,6,7].filter(day=>{const row=config.week[day]||{};return row.minutes!==undefined&&row.minutes!==draft.dailyMinutes||Boolean(row.focus&&row.focus!=='balanced');}).length;
  const syncKey = `${accountId() || 'anonymous'}:${resetKey}`;
  const [openState, setOpenState] = useState(() => ({ key: syncKey, open: customised > 0 }));
  useEffect(() => {
    if (openState.key !== syncKey) {
      setOpenState({ key: syncKey, open: customised > 0 });
    }
  }, [syncKey, openState.key, customised]);
  const open = openState.key === syncKey ? openState.open : customised > 0;
  return <details className="settings-day-overrides" open={open} onToggle={event => setOpenState({ key: syncKey, open: event.currentTarget.open })}><summary>Customise individual days<span>{customised?`${plural(customised,'day')} customised`:`All study days use ${draft.dailyMinutes} min`}</span></summary><div className="settings-week-template">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((label,index)=>{
      const day=index+1;const row=config.week[day]||{};const enabled=draft.days.includes(day);
      const edit=(patch:Partial<typeof row>)=>change({week:{...config.week,[day]:{...row,...patch}}});
      return <div className={`settings-template-row${enabled?'':' is-disabled'}`} key={day}><span>{label}<small>{enabled?'Study':'Rest'}</small></span>
        <label className="field"><span>Minutes</span><input aria-label={`${label} study minutes`} type="number" min={0} max={180} disabled={!enabled} value={row.minutes??''} placeholder={String(draft.dailyMinutes)} onChange={event=>edit({minutes:event.target.value===''?undefined:Number(event.target.value)})}/></label>
        <label className="field"><span>Focus</span><SelectField aria-label={`${label} focus`} disabled={!enabled} value={row.focus||'balanced'} onValueChange={focus=>edit({focus:focus as typeof row.focus})} options={[{value:'balanced',label:'Use module balance'},...draft.skills.map(value=>({value,label:capital(value)}))]}/></label></div>;
    })}</div></details>;
}

export function VocabularySourceSettings({draft,update}:{draft:SettingsDraft;update:(patch:Partial<SettingsDraft>)=>void}){
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  const fb=(hook ?? FieldbookModule.useFieldbook)(),config=draft.planning;
  const enrolled=((fb.state.wordbookEnrollments||[]) as {bookId:string}[]).map(row=>row.bookId);
  const ids=[...new Set([...config.wordbookOrder.filter(id=>enrolled.includes(id)),...enrolled])];
  const change=(patch:Partial<PlanningPreferences>)=>update({planning:{...config,...patch}});
  function move(index:number,delta:number){const order=[...ids];[order[index],order[index+delta]]=[order[index+delta],order[index]];change({wordbookOrder:order});}
  return <SettingsSection title="Automatic learning sources" description="New words come from your enrolled wordbooks. Words already learned in another book are excluded.">
    <label className="field">Wordbook selection<SelectField aria-label="Wordbook selection" value={config.wordbookMode} onValueChange={value=>change({wordbookMode:value as PlanningPreferences['wordbookMode']})} options={[{value:'ordered',label:'Finish books in order'},{value:'round-robin',label:'Rotate after each batch'}]}/></label>
    {ids.length?<><p className="settings-field-help">Pausing a book stops new words from that book. Due reviews continue.</p><ol className="settings-source-list">{ids.map((id,index)=>{const title=VOCABULARY_CATALOG.books.find(book=>book.id===id)?.title||id;return <li key={id}><span>{title}</span><label className="check-chip"><input type="checkbox" checked={config.pausedWordbooks.includes(id)} onChange={event=>change({pausedWordbooks:event.target.checked?[...config.pausedWordbooks,id]:config.pausedWordbooks.filter(value=>value!==id)})}/>Pause new words</label><div className="btn-row"><button type="button" className="btn line" disabled={!index} aria-label={`Move ${title} up`} onClick={()=>move(index,-1)}>↑</button><button type="button" className="btn line" disabled={index===ids.length-1} aria-label={`Move ${title} down`} onClick={()=>move(index,1)}>↓</button></div></li>;})}</ol></>:<div className="settings-empty-source"><p>Enrol in a wordbook to start automatic new-word tasks.</p><Link className="btn line" to="/vocabulary/wordbooks">Browse wordbooks</Link></div>}
  </SettingsSection>;
}
