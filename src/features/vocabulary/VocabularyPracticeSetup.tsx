import { PanelLoadingState, StateMessage } from '../../components/AsyncState';
import { useEffect, useState } from "react";
import { VocabularyGroupPicker } from "./VocabularyGroupPicker";
import { VocabularyLink as Link } from './VocabularyRouteLink';
import { ArrowRight, Headphones, List, Play, Square } from "lucide-react";
import { FilterMenu } from "../../components/ui";

import { isSpecialistVocabularyMode, normalizeVocabularyPreferences } from "../../domain/vocabulary/preferences";
import { MODES, dateLabel, modeLabel } from "./practicePresentation";
import type { VocabularyPracticeController } from "./useVocabularyPracticeController";
import { PlannedReviewList, ScheduleVocabularyReview, ReviewStartButton } from './VocabularyReviewPlanning';
import { CustomVocabularySelection } from './CustomVocabularySelection';

export function VocabularyPracticeSetup({ controller }: { controller: VocabularyPracticeController }) {
  const { study, explicitEntry, preferences, setPreferences, mode, bookId, setBook, unitId, setUnit, dueOnly, setDue, wrongOnly, setWrong, catalogStatus, queue, unitQueue, books, selectedUnit, selectedBook, chapter, catalogReady, studyReady, resume, recent, changeFilter, changeMode, recover, discardResume, showRecentSession, retryCatalog } = controller;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sizeInput,setSizeInput]=useState(String(preferences.sessionSize));
  useEffect(()=>setSizeInput(String(preferences.sessionSize)),[preferences.sessionSize]);
  const validSize=/^\d+$/.test(sizeInput)&&Number(sizeInput)>=1&&Number(sizeInput)<=100;
  const locked = controller.planRequested;
  const plannedTarget = controller.boundVocabularyPlan?.target;
  const plannedBook = plannedTarget?.bookId ? books.find(book => book.id === plannedTarget.bookId) : undefined;
  const plannedUnit = plannedTarget?.unitId ? controller.units.find(unit => unit.id === plannedTarget.unitId && (!plannedTarget.bookId || unit.bookId === plannedTarget.bookId)) : undefined;
  const specialist = isSpecialistVocabularyMode(mode);
  const launchCount = study || controller.plannedReview ? queue.length : Math.min(preferences.sessionSize, queue.length);
  const preparing = !catalogReady && catalogStatus.status !== 'error';
  const batchOptions = !locked && !study && !explicitEntry;

  const focused = controller.focusedPractice;
  const queuedSense = queue[0]?.entry.senses.find(sense => sense.id === queue[0]?.senseId);
  const selectedMeaning = controller.filter.senseId ? focused?.sense : queuedSense || focused?.sense;
  const unsupportedMode = Boolean(catalogReady && controller.filter.senseId && focused?.sense && !focused.reference && !focused.entry.tags.includes('archived') && !focused.modes.includes(mode === 'audio' ? 'dictation' : mode));
  const fallbackMode = !locked && unsupportedMode && !controller.boundAssessmentMode && focused?.modes.includes('definition') ? 'definition' : undefined;
  return (
    <>
      {controller.localDrafts.error&&<p role="alert">{controller.localDrafts.error} Your open answers are retained.</p>}
      {controller.localDrafts.drafts.length>1&&<section className="practice-resume-list"><h3>Unfinished sessions on this device</h3>{controller.localDrafts.drafts.map(row=><button type="button" className="btn line" key={row.session.id} disabled={controller.recovering} onClick={()=>void recover(row.session)}>{modeLabel(row.session.mode)} · {row.session.cardIds.length} questions · {row.session.planId?'Planned task':'Self-directed'} · {dateLabel(row.savedAt)}</button>)}</section>}
      {resume ? (
        <div className="practice-resume">
          <div>
            <strong>Continue your session · This device</strong>
            <span>
              {modeLabel(resume.mode)} ·{" "}
              {
                Object.values(resume.answers).filter((answer) =>
                  answer.response.trim(),
                ).length
              }{" "}
              of {resume.cardIds.length} answered
            </span>
          </div>
          <div className="actions">
            <button className="btn primary" type="button" disabled={controller.recovering} onClick={() => void recover()}>
              <Play size={15} aria-hidden="true" />
              {controller.recovering ? 'Loading session…' : 'Resume session'}
            </button>
            <button
              className="btn line"
              type="button"
              disabled={controller.recovering}
              onClick={discardResume}
            >
              Discard session
            </button>
          </div>
        </div>
      ) : null}
      {!locked&&!study&&!explicitEntry&&<><PlannedReviewList/><h3>Self-directed review</h3></>}
      <div className="practice-context">
        {!locked && (study || explicitEntry) ? <>
          <h3>{study ? selectedBook?.title || 'Choose a wordbook' : focused?.entry.term || queue[0]?.entry.term || 'Practise this word'}</h3>
          <p>{study ? [chapter?.title, selectedUnit?.title].filter(Boolean).join(' / ') || (selectedBook ? 'Choose a group below to begin.' : 'Select a wordbook under Word source, then choose a group.') : !catalogReady ? preparing ? 'Loading your selected meaning…' : 'Retry loading to see your selected meaning.' : selectedMeaning?.definition || 'This selected meaning is unavailable.'}</p>
        </> : !locked ? <p>Review due words, retry mistakes, or build a custom review.</p> : null}
        {mode === 'dictation' && !batchOptions ? <p>British and American spellings are both accepted.</p> : null}
        {mode === 'production' ? <p>Your sentences are saved for review. A self-rating does not verify correct usage.</p> : null}
        {!locked && wrongOnly && (study || explicitEntry) ? <p>For recovery, answer correctly three times in the same mode, at least 24 hours apart.</p> : null}
        {!locked && explicitEntry && dueOnly ? <button type="button" className="btn line" onClick={()=>controller.setReviewPreset('custom')} aria-label="Remove due filter">Due for review · Remove filter</button> : null}
        {controller.batchRequest ? <strong>{queue.length} words in this batch</strong> : study && unitQueue && selectedUnit ? <strong>{unitQueue.totalWords} words in this group · {unitQueue.eligibleWords} ready for {modeLabel(mode).toLowerCase()}</strong> : null}
        {!locked && controller.filter.sourceId ? <p>Source Part: {controller.filter.sourceId} · {queue.length} matching {queue.length === 1 ? 'word' : 'words'}</p> : null}
        {controller.learningBatch.error ? <p role="alert">{controller.learningBatch.error}</p> : null}
        {controller.planFailure === 'no-longer-due' ? <p role="status">These words are no longer due. This task was skipped without marking it complete.</p> : null}
        {controller.planFailure === 'stale-target' ? <p role="alert">This planned task is no longer available. Return to Planning and retry.</p> : null}
        {controller.plannedReview && catalogReady && !studyReady && !controller.planFailure ? <p role="alert">The planned review could not be prepared. Your task has not been completed.</p> : null}
        {!locked ? <Link className="btn line" to={study ? '/vocabulary/review' : '/vocabulary/wordbooks'}>{study ? 'Switch to vocabulary review' : 'Study a complete wordbook group'} <ArrowRight size={14} aria-hidden="true" /></Link> : null}
      </div>
      {batchOptions ? <details className="practice-review-help"><summary>How review works</summary>
        <p>Each planned session follows one task's assigned mode and complete question list. Submit every planned answer to complete the task; mistakes stay in your review schedule.</p>
        <p>{wrongOnly?'Words to retry includes unresolved mistakes in this mode, even before their due date. For recovery, answer correctly three times in the same mode, at least 24 hours apart.':dueOnly?'Due for review includes meanings whose saved schedule for this mode is due. Submitting assessed answers creates or updates that schedule.':'Choose saved or learned words and meanings for this session.'}</p>
        {mode === 'dictation' ? <p>British and American spellings are both accepted.</p> : null}
      </details> : null}
      {locked ? <section className="practice-planned-task" aria-label="Planned task">
        <span className="practice-locked-label">Locked planned task</span>
        <dl>
          <div><dt>Mode</dt><dd>{controller.boundAssessmentMode ? modeLabel(controller.boundAssessmentMode) : 'Unavailable'}</dd></div>
          <div><dt>Prompts</dt><dd>{controller.boundVocabularyPlan ? `${controller.boundVocabularyPlan.target.cards.length} prompts` : 'Unavailable'}</dd></div>
          <div><dt>Source</dt><dd>{controller.origin.label.replace(/^Back to /, '')}{plannedBook ? ` · ${plannedBook.title}` : ''}{plannedUnit ? ` / ${plannedUnit.title}` : ''}</dd></div>
        </dl>
        <p>Submit an answer for every planned word to complete this task. Incorrect answers count as completed attempts; they stay in your review schedule.</p>
      </section> : <>
      <div className="practice-setup-controls">
        <div className="practice-field"><span className="practice-field-label">Mode</span>
        {controller.boundAssessmentMode ? <span>{modeLabel(controller.boundAssessmentMode)}</span> : controller.groupModes?.length === 0 ? <span>No practice tasks are available in this group.</span> : <FilterMenu
          label={study || explicitEntry ? 'Practice mode' : 'Review mode'}
          value={mode}
          options={controller.groupModes ? controller.groupModes.filter(item => !controller.batchRequest || item.value !== 'audio' && controller.learningBatch.batch?.selection.cards.every(ref => item.queue.cards.some(card => card.entryId === ref.entryId && card.senseId === ref.senseId))).map(item=>{ const count = controller.batchRequest ? queue.length : item.queue.eligibleWords; return {value:item.value,label:`${item.label} · ${count} ${count === 1 ? 'word' : 'words'}${item.value==='audio'?' · Listening activity':''}`}; }) : MODES}
          onChange={changeMode}
        />}
        </div>
        {!explicitEntry ? <div className="practice-field"><span className="practice-field-label">Word source</span><FilterMenu
          label="Wordbook"
          value={bookId}
          options={[
            { value: "all", label: study ? "Choose a wordbook" : "Saved and learned words" },
            ...books.map((book) => ({
              value: book.id,
              label: String(book.title),
            })),
          ]}
          onChange={(value) => {
            setBook(value);
            setUnit("all");
            changeFilter("bookId", value);
          }}
        /></div> : null}
        {!explicitEntry ? <div className="practice-field"><span className="practice-field-label">{study?'Group':'Review type'}</span>{study ? <button className="btn line" type="button" disabled={bookId === 'all'} onClick={() => setPickerOpen(true)}>{selectedUnit?.title || 'Choose a group'}</button> : <FilterMenu label="Review preset" value={wrongOnly ? 'wrong' : dueOnly ? 'due' : 'custom'} options={[{value:'due',label:'Due for review'},{value:'wrong',label:'Words to retry'},{value:'custom',label:'Custom selection'}]} onChange={value => { setDue(value === 'due'); setWrong(value === 'wrong'); controller.setReviewPreset(value); }} />}</div> : null}
        {pickerOpen ? <VocabularyGroupPicker state={controller.state} bookId={bookId} currentUnitId={unitId} onClose={() => setPickerOpen(false)} onSelect={(value: string) => { setUnit(value); changeFilter('unitId',value); }} /> : null}
      </div>
      </>}
      {controller.modeNotice ? <p role="status">{controller.modeNotice}</p> : null}
      {!locked&&!study&&!explicitEntry&&<>{bookId!=='all'&&<div className="practice-field"><span className="practice-field-label">Group</span><button type="button" className="btn line" onClick={()=>setPickerOpen(true)}>{selectedUnit?.title||'All groups'}</button></div>}{!dueOnly&&!wrongOnly&&<CustomVocabularySelection controller={controller}/>}</>}
      <section className="practice-setup-details practice-session-card" aria-label="Session"><h3>Session</h3>
      <div className="practice-setup-options">
        <div className="practice-configuration">
          {batchOptions ?
          <div className="practice-session-size">
            <span className="practice-field-label">Session size</span>
            <div className="practice-size-controls">
              <div className="practice-size-presets" role="group" aria-label="Session size">
                {[5,10,20,50,100].map(count=><button className="btn line" type="button" key={count} aria-pressed={validSize&&Number(sizeInput)===count} onClick={()=>{setSizeInput(String(count));setPreferences(current=>({...current,sessionSize:count}));}}>{count}</button>)}
              </div>
              <label className="practice-custom-size"><span>Custom</span><input type="number" aria-label="Custom question count" aria-invalid={!validSize} min={1} max={100} step={1} value={sizeInput} onChange={event=>{setSizeInput(event.target.value);if(/^\d+$/.test(event.target.value)&&Number(event.target.value)>=1&&Number(event.target.value)<=100)setPreferences(current=>({...current,sessionSize:Number(event.target.value)}));}}/></label>
            </div>
            {!validSize&&<span className="practice-size-error" role="alert">Enter a whole number from 1 to 100.</span>}
          </div>
          : null}
          {batchOptions ? <div className="practice-field"><span className="practice-field-label">Question order</span><FilterMenu
            label="Order"
            value={preferences.order}
            options={[
              { value: "source", label: bookId==='all'?'Saved order':'Source order' },
              { value: "due", label: "Due date" },
              { value: "random", label: "Shuffle" },
            ]}
            onChange={(value) =>
              setPreferences((current) =>
                normalizeVocabularyPreferences({
                  ...current,
                  order: value,
                }),
              )
            }
          /></div> : study && !locked && selectedUnit ? <span className="practice-switch">Wordbook order · {controller.batchRequest ? 'selected batch' : 'whole group'}</span> : null}
          <div className="practice-field"><span className="practice-field-label">Feedback timing</span><FilterMenu
            label="Feedback"
            value={preferences.feedback}
            options={[
              { value: "end", label: "After submission" },
              { value: "immediate", label: "After each answer" },
            ]}
            onChange={(value) =>
              setPreferences((current) =>
                normalizeVocabularyPreferences({
                  ...current,
                  feedback: value,
                }),
              )
            }
          /></div>
          <div className="practice-field"><span className="practice-field-label">Practice layout</span>
          <div
            className="practice-layout-toggle"
            role="group"
            aria-label="Practice layout"
          >
            <button type="button" className="btn line"
              aria-label="List layout"
              aria-pressed={preferences.layout === "list"}
              onClick={() =>
                setPreferences((current) => ({
                  ...current,
                  layout: "list",
                }))
              }
            >
              <List size={18} aria-hidden="true" />List
            </button>
            <button type="button" className="btn line"
              aria-label="Focus layout"
              aria-pressed={preferences.layout === "cards"}
              onClick={() =>
                setPreferences((current) => ({
                  ...current,
                  layout: "cards",
                }))
              }
            >
              <Square size={17} aria-hidden="true" />Focus
            </button>
          </div></div>
        </div>
      </div>
      {catalogStatus.status === 'loading' && study ? <PanelLoadingState message="Loading the complete wordbook…" onRetry={retryCatalog} retryLabel="Retry catalog" /> : null}
      {catalogStatus.status === 'error' ? <StateMessage kind="error" message="The wordbook could not be loaded." onRetry={retryCatalog} retryLabel="Retry catalog" /> : null}
      {study && !controller.batchRequest && catalogReady && unitQueue && selectedUnit ? <div className="practice-eligibility" role="status">
        {!unitQueue.complete ? <p>Group content is incomplete. Reload the catalog before starting.</p> : null}
        {unitQueue.archivedWords ? <p>{unitQueue.archivedWords} archived words excluded.</p> : null}
        {unitQueue.unavailableWords ? <p>{unitQueue.unavailableWords} words have no {modeLabel(mode).toLowerCase()} task. Choose another mode to practise them.</p> : null}
        {unitQueue.missingWords ? <p>{unitQueue.missingWords} word entries unavailable.</p> : null}
      </div> : null}
      <div className="practice-launch">
        <div className="practice-launch-content">
          <span className="practice-mode-icon">
            {mode === "dictation" || mode === "audio" ? (
              <Headphones size={26} aria-hidden="true" />
            ) : (
              <Square size={26} aria-hidden="true" />
            )}
          </span>
          <h3>{modeLabel(mode)}</h3>
          <p role={preparing ? 'status' : undefined}>
            {preparing ? 'Preparing practice…' : !catalogReady ? 'Retry loading the wordbook to prepare practice.' : queue.length
              ? `${launchCount} ${locked ? launchCount === 1 ? 'prompt' : 'prompts' : launchCount === 1 ? 'word' : 'words'} · ${preferences.layout === "list" ? "List" : "Focus"} · ${preferences.feedback === "end" ? "Results after submission" : "Feedback after each answer"}`
              : locked ? 'This planned task cannot start. Use the recovery action above.' : study && !selectedUnit ? 'Choose a group to prepare your session.' : unsupportedMode ? 'No exercise is available for this meaning in this mode.' : "No words match these filters."}
          </p>
          {!locked && !study && controller.filter.scheduledOnly ? <p className="vocabulary-muted">Only saved meanings with an existing review schedule are included.</p> : null}
          {fallbackMode ? <button type="button" className="btn line" onClick={() => changeMode(fallbackMode)}>Try {modeLabel(fallbackMode)}</button> : null}
          {study && catalogReady && !controller.batchRequest && controller.unitQueue && controller.unitQueue.unavailableWords > 0 ? <p role="status">{specialist ? <>{controller.unitQueue.eligibleWords} of {controller.unitQueue.totalWords} words have a {modeLabel(mode).toLowerCase()} exercise. This optional practice covers these words only. Choose Dictation to study the complete group.</> : <>Some words are unavailable for this mode. Reload the wordbook or choose Dictation to study the complete group.</>}</p> : null}
          <div className="practice-launch-actions"><ReviewStartButton controller={controller} disabled={!controller.localDrafts.ready || !queue.length || batchOptions&&!validSize || !studyReady || Boolean(study && !controller.batchRequest && !specialist && unitQueue?.unavailableWords)} label={study && specialist && controller.unitQueue && controller.unitQueue.unavailableWords > 0 ? 'Start specialist subset' : 'Start session'}/>
          {batchOptions ? <ScheduleVocabularyReview controller={controller}/> : null}</div>
          {!locked&&!study&&<p>{preferences.sessionSize} requested · {launchCount} available questions · {new Set(queue.slice(0,launchCount).map(card=>card.entryId)).size} words</p>}
          {!locked && catalogReady && !queue.length ? (
            <Link
              className="btn line practice-empty-link"
              to="/vocabulary/wordbooks"
            >
              Explore wordbooks
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </div>
      </section>
      {recent.length ? (
        <section className="practice-recent">
          <h3>Recent sessions</h3>
          <div>
            {recent.map((log) => (
              <button
                type="button"
                className="practice-history-row"
                key={log.id}
                onClick={() => showRecentSession(log)}
              >
                <span>
                  <strong>{modeLabel(log.mode)}</strong>
                  <small>
                    {dateLabel(log.submittedAt || log.startedAt)}
                  </small>
                </span>
                <span>{log.summary.total} words</span>
                <span>
                  {log.mode === "audio"
                    ? "Listening activity"
                    : `${log.summary.correct} correct · ${log.summary.incorrect} incorrect`}
                </span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
