import { VocabularyLink as Link, VocabularyBackLink, useVocabularyReturn } from './VocabularyRouteLink';
import { useLocation, useNavigationType } from 'react-router-dom';
import { useContext, useEffect, useMemo, useRef } from 'react';
import { WorkspaceScrollRestoration } from '../../components/WorkspaceScrollRestoration';
import { accountId } from '../../storage/remote';
import { isRegionalSpellingDifference } from '../../domain/vocabulary/spelling';
import { ArrowRight, Check, RotateCcw } from "lucide-react";
import { FilterMenu } from "../../components/ui";
import type { VocabularySessionRecord } from "../../domain/vocabulary/session";
import { dateLabel, modeLabel, resultName } from "./practicePresentation";
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { resolveVocabularyLearningContext } from '../../domain/vocabulary/context';
import { lessonRevisions } from '../../domain/vocabulary/curriculum';
import { dictionaryExampleText, dictionaryDisplayText, isDictionaryExcerpt, vocabularyPartOfSpeech, vocabularySensePresentation } from '../../domain/vocabulary/dictionaryPresentation';
import type { VocabularyEntry, VocabularyState } from '../../domain/vocabulary/types';
import { createVocabularyMasteryIndex, deriveProductiveUseStatus, isVocabularyLeech, supportsMode } from '../../domain/vocabulary';
import { Pronunciation } from './Pronunciation';
import { entryUrl, practiceUrl } from './vocabularyNavigation';
import {getVocabularyNextPractice} from '../../domain/vocabulary/nextPractice';
import {VocabularyNextPractice} from './VocabularyNextPractice';
import { closestAcceptedAnswer } from './answerDiff';
import { VocabularyAnswerDiff } from './VocabularyAnswerDiff';
import { VocabularySourceLinks, VocabularyWordbookSources } from './VocabularySourceLinks';
import type { VocabularySessionResult } from '../../domain/vocabulary/session';
import type { VocabularyPracticeController } from "./useVocabularyPracticeController";
import { vocabularyTaskSubmissionOutcome } from '../../domain/vocabulary/submissionOutcome';
import { reviewedExampleForm } from '../../domain/vocabulary/content';
import { isVocabularyReadingNote } from '../../domain/vocabulary/readiness';
import { VocabularyExampleText } from './VocabularyExampleText';

function indexFirst<T>(items: readonly T[] | undefined, keyOf: (item: T) => string) {
  const map = new Map<string, T>();
  if (items) for (const item of items) {
    const key = keyOf(item);
    if (!map.has(key)) map.set(key, item);
  }
  return map;
}

export function VocabularyPracticeResults({ controller, results }: {
  controller: VocabularyPracticeController;
  results: VocabularySessionRecord;
}) {
  const { resultFilter, setResultFilter, resultRows, nextGroup, nextBatch, resetResults, resultReturnTo, retryMistakes, retryPreparing } = controller;
  const wordCounts = new Map<string, number>();
  const meaningNumbers = new Map<string, number>();
  if (results.mode === 'dictation') for (const row of results.results) {
    const count = (wordCounts.get(row.entryId) || 0) + 1;
    wordCounts.set(row.entryId, count);
    meaningNumbers.set(row.cardId, count);
  }
  const repeatedWords = [...wordCounts.values()].some(count => count > 1);
  const table = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const origin = useVocabularyReturn('/vocabulary/history');
  const returnsToToday = ['/', '/today'].includes(origin.to.split(/[?#]/)[0]);
  const workspaceScroll = useContext(WorkspaceScrollRestoration);
  const navigationType = useNavigationType();
  const positionKey = `fieldbook:session-position:${accountId()}:${results.id}:${resultFilter}`;
  useEffect(() => {
    let frame = 0;
    try {
      const position = JSON.parse(sessionStorage.getItem(positionKey) || 'null');
      if (position && (navigationType === 'POP' || location.state?.vocabularyRestore)) frame = requestAnimationFrame(() => {
        if (workspaceScroll?.current.key !== location.key || !workspaceScroll.current.restored) window.scrollTo(0, position.y);
        if (table.current) { table.current.scrollLeft = position.x; table.current.scrollTop = position.tableY || 0; }
        const rowId = position.cardId || position.entryId;
        if (rowId) document.getElementById(`session-row-${rowId}`)?.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true });
      });
      else if (navigationType === 'PUSH') frame = requestAnimationFrame(() => {
        if (workspaceScroll?.current.key !== location.key || !workspaceScroll.current.restored) window.scrollTo?.(0, 0);
      });
    } catch { /* Browser storage may be disabled. */ }
    return () => cancelAnimationFrame(frame);
  }, [positionKey, navigationType, location.state, location.key, workspaceScroll]);
  const rememberPosition = (cardId: string) => {
    try { sessionStorage.setItem(positionKey, JSON.stringify({ y: window.scrollY, x: table.current?.scrollLeft || 0, tableY: table.current?.scrollTop || 0, cardId })); } catch { /* Navigation works without storage. */ }
  };
  const snapshotByCardId = useMemo(
    () => indexFirst(results.cardSnapshots, card => card.id),
    [results.cardSnapshots],
  );
  const vocabById = useMemo(
    () => indexFirst(controller.state.vocabulary as VocabularyEntry[] | undefined, entry => entry.id),
    [controller.state.vocabulary],
  );
  const catalogRevision = controller.vocabularyCatalogRevision;
  const rawCatalogEntries = VOCABULARY_CATALOG.entries as unknown as VocabularyEntry[] | undefined;
  const catalogEntryById = useMemo(() => {
    void catalogRevision;
    return indexFirst(rawCatalogEntries, entry => entry.id);
  }, [rawCatalogEntries, catalogRevision]);
  const rawCatalogMemberships = VOCABULARY_CATALOG.memberships;
  const membershipKeys = useMemo(() => {
    void catalogRevision;
    return new Set((rawCatalogMemberships || []).map(member => `${member.bookId}\0${member.unitId}\0${member.entryId}`));
  }, [rawCatalogMemberships, catalogRevision]);
  const currentRow = (row: VocabularySessionResult) => {
    const snapshot = snapshotByCardId.get(row.cardId);
    const raw = vocabById.get(row.entryId) || catalogEntryById.get(row.entryId) || snapshot?.entry || ({ id: row.entryId, term: row.term, category: 'word', meaning: row.definition, example: row.example, tags: [], sources: [], senses: [{ id: row.senseId, definition: row.definition, example: row.example, pos: 'word' }], createdAt: '', updatedAt: '' } as VocabularyEntry);
    const bookId = row.context?.bookId || (results.selection && 'bookId' in results.selection ? results.selection.bookId : results.filter.bookId);
    const unitId = row.context?.unitId || (results.selection && 'unitId' in results.selection ? results.selection.unitId : results.filter.unitId);
    const valid = Boolean(raw && bookId && unitId && (membershipKeys.has(`${bookId}\0${unitId}\0${row.entryId}`) || raw.sources.some(source => source.bookId === bookId && source.unitId === unitId)));
    const context = valid ? {bookId,unitId} : {};
    const exact = resolveVocabularyLearningContext(raw, {...context, senseId:row.senseId}).sense;
    // Without a frozen card, only a sense that still carries the tested definition can
    // supply part of speech; an edited wordbook sense must not relabel old results.
    const saved = snapshot?.entry.senses.find(sense=>sense.id===row.senseId) || raw.senses?.find(sense=>sense.id===row.senseId && dictionaryDisplayText(sense.definition)===dictionaryDisplayText(row.definition));
    // Reloading a result can present a small catalogue entry with a dictionary
    // example under the same ID. Recover the lesson only from its saved text.
    if (!valid && saved && lessonRevisions(row.entryId).some(({ sense }) =>
      sense.id === row.senseId && sense.definition === row.definition && sense.example === row.example &&
      sense.pos === saved.pos && sense.source === saved.source && sense.editorial?.source === saved.editorial?.source)) {
      const current = resolveVocabularyLearningContext(raw);
      if (current.sense?.id === row.senseId && current.sense.example === row.example && current.sense.definition === row.definition) {
        return { raw: current.entry, resolved: current.sense, saved,
          context: { ...context, lesson: 'default' as const }, detail: entryUrl(row.entryId, {}, resultReturnTo) };
      }
    }
    const resolved = valid ? resolveVocabularyLearningContext(raw,context).sense : exact;
    return {raw,resolved,saved,context,detail:entryUrl(row.entryId,{...context,senseId:row.senseId,exactMeaning:'true'},resultReturnTo)};
  };
  const hasMistakes = results.mode !== "audio" && results.results.some(row => row.result === "failure" || row.result === "partial");
  const recoveryMode = results.mode === 'audio' ? undefined : results.mode;
  const learningStates = controller.state.vocabularyStates as VocabularyState[];
  const learningStateByKey = useMemo(
    () => indexFirst(learningStates, item => `${item.entryId}\0${item.senseId}`),
    [learningStates],
  );
  const masteryIndex = useMemo(
    () => createVocabularyMasteryIndex(controller.state),
    [controller.state],
  );
  const activeWrongKeys = useMemo(() => {
    const keys = new Set<string>();
    if (recoveryMode && learningStates) for (const item of learningStates) {
      if (item.wrong?.modes?.[recoveryMode]?.active) keys.add(`${item.entryId}\0${item.senseId}`);
    }
    return keys;
  }, [learningStates, recoveryMode]);
  const followUp=(()=>{
    for(const row of resultRows){
      if(row.result!=='failure')continue;
      const learning=learningStateByKey.get(`${row.entryId}\0${row.senseId}`);
      if(results.mode==='audio' || !learning?.wrong?.modes?.[results.mode]?.active)continue;
      const current=currentRow(row);
      const recommendation=getVocabularyNextPractice(controller.state,current.raw,{...current.context,senseId:row.senseId});
      if(recommendation?.status==='ready' && recommendation.reason==='error'
        && recommendation.error?.sessionId===results.id && recommendation.error.cardId===row.cardId)
        return {row,current,recommendation};
    }
  })();
  const recoveringWords = new Set(results.results.filter(row =>
    row.result === 'success' && Boolean(recoveryMode) && activeWrongKeys.has(`${row.entryId}\0${row.senseId}`),
  ).map(row => `${row.entryId}:${row.senseId}`)).size;
  const taskOutcome=controller.submissionOutcome||vocabularyTaskSubmissionOutcome(controller.state,results);
  const planStatus=controller.resultsPlanStatus||'ready';
  const taskMessage=planStatus==='loading'?'Checking the linked task…':planStatus==='error'?'The linked task could not be loaded, so its status is unknown. Your learning was saved.':taskOutcome.message;
  return (
    <section className="practice-results">
      <aside className="practice-task-outcome" role="status" aria-busy={planStatus==='loading'}><strong>{results.sourceSnapshot?.origin==='manual'?'User-arranged review':results.planId?'Planned review':'Self-directed review'}</strong><p>{taskMessage}</p>{planStatus==='error'&&<button className="btn line" type="button" onClick={controller.retryResultsPlan}><RotateCcw size={15} aria-hidden="true"/>Retry loading task</button>}{results.planId&&<Link className="btn line" to={`/planning?view=task#task-${encodeURIComponent(results.planId)}`}>View task requirements<ArrowRight size={15} aria-hidden="true"/></Link>}</aside>
      <div className="practice-result-title">
        <div>
          <span>
            {modeLabel(results.mode)} ·{" "}
            {dateLabel(results.submittedAt || results.startedAt)}
          </span>
          <h1>
            {results.mode === "audio"
              ? "Listening activity saved"
              : `${results.summary.correct} of ${results.summary.total} correct`}
          </h1>
        </div>
        <Check size={26} aria-hidden="true" />
      </div>
      <dl className="practice-result-summary">
        <div>
          <dt>Total</dt>
          <dd>{results.summary.total}</dd>
        </div>
        {results.mode === "audio" ? (
          <div>
            <dt>Listened</dt>
            <dd>{results.summary.listened || 0}</dd>
          </div>
        ) : (
          <>
            <div>
              <dt>Correct</dt>
              <dd>{results.summary.correct}</dd>
            </div>
            <div>
              <dt>Incorrect</dt>
              <dd>{results.summary.incorrect}</dd>
            </div>
            <div>
              <dt>Pending</dt>
              <dd>{results.summary.pending}</dd>
            </div>
            {results.summary.unanswered ? <div>
              <dt>Unanswered</dt>
              <dd>{results.summary.unanswered}</dd>
            </div> : null}
          </>
        )}
      </dl>
      {recoveringWords ? <aside className="practice-recovery-note" aria-label="Mistake review status">
        <strong>{recoveringWords} {recoveringWords === 1 ? 'word remains' : 'words remain'} in mistake review.</strong>
        <p>Recovery needs 3 correct retries in the same mode, each spaced at least 24 hours apart. A single correct retry is a useful first step.</p>
        <Link className="btn text" to={`/vocabulary/review?wrongOnly=true&dueOnly=false&mode=${encodeURIComponent(results.mode)}`}>Open mistake review<ArrowRight size={14} aria-hidden="true" /></Link>
      </aside> : null}
      {followUp ? <VocabularyNextPractice title="Suggested follow-up" recommendation={followUp.recommendation}
        meaning={{term:followUp.row.term,definition:followUp.row.definition}}
        to={mode=>practiceUrl(followUp.row.entryId,followUp.row.senseId,followUp.current.context,resultReturnTo,mode)}/> : null}
      <div className="practice-result-controls">
        <span className="practice-result-filter-label">Filter results</span>
        <FilterMenu label="Result filter" value={resultFilter} onChange={setResultFilter} options={[
          { value: 'all', label: 'All results' }, { value: 'incorrect', label: 'Incorrect' },
          { value: 'unanswered', label: 'Unanswered' }, { value: 'pending', label: 'Awaiting feedback' }, { value: 'flagged', label: 'Flagged' },
        ]} />
        <span>{resultRows.length} of {results.results.length} results</span>
        {repeatedWords ? <p>This saved session includes separate meanings of the same word.</p> : null}
        {results.selection?.kind === 'unit' ? <p>Group practice saved. Mastery is tracked separately across reviews.</p> : null}
      </div>
      <div className="practice-result-table-wrap" ref={table} tabIndex={0} role="region" aria-label="Session word results">
        <table>
          <thead>
            <tr>
              <th scope="col">Word</th>
              <th scope="col" className="practice-response-column">Your response</th>
              <th scope="col" className="practice-expected-column">Expected answer</th>
              <th scope="col">Result</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            {resultRows.map((row, index) => {
              const current = currentRow(row);
              const learning = current.resolved && vocabularySensePresentation(current.resolved);
              const savedDefinition = dictionaryDisplayText(row.definition);
              const frozen = snapshotByCardId.get(row.cardId);
              // Earlier clients sometimes copied a different sense's summary into an empty result.
              const borrowed = frozen && current.saved?.example === '' && row.example === frozen.entry.example;
              const savedExample = borrowed ? '' : dictionaryExampleText(row.example);
              const savedForm = current.saved && row.example === current.saved.example ? reviewedExampleForm(row.entryId, row.term, current.saved) : undefined;
              const savedReadingNote = current.saved && row.example === current.saved.example && isVocabularyReadingNote(row.entryId, current.saved);
              const partOfSpeech = vocabularyPartOfSpeech(current.saved?.pos);
              const learningPos = vocabularyPartOfSpeech(current.resolved?.pos);
              const changed = learning?.definition && (learning.definition !== savedDefinition || learning.example !== savedExample || Boolean(partOfSpeech && learningPos !== partOfSpeech));
              const excerpt = current.saved && row.example === current.saved.example && isDictionaryExcerpt(current.saved);
              const frozenAudio = frozen?.pronunciation !== undefined && frozen.pronunciation !== 'legacy';
              const audioEntry = frozenAudio ? frozen!.entry : {...current.raw,term:row.term};
              const expected = closestAcceptedAnswer(row.response,row.expectedAnswer,frozen?.task?.acceptedAnswers);
              const diff = !['production','audio'].includes(results.mode) && row.result === 'failure' && Boolean(row.response.trim()) && !isRegionalSpellingDifference(expected,row.response) && row.response.normalize('NFKC').toLocaleLowerCase() !== expected.normalize('NFKC').toLocaleLowerCase();
              const learningState = learningStateByKey.get(`${row.entryId}\0${row.senseId}`);
              const rowMastery = masteryIndex.getMastery(row.entryId, row.senseId);
              const productive = deriveProductiveUseStatus(learningState, rowMastery);
              const isLeech = learningState ? isVocabularyLeech(learningState, controller.state) : false;
              const leechSense = current.resolved || current.saved || frozen?.entry.senses.find(item => item.id === row.senseId);
              const confusionNotes = [
                ...(leechSense?.distinctions || []),
                ...(leechSense?.distinctionTask?.explanation ? [leechSense.distinctionTask.explanation] : []),
              ].filter((note, idx, arr) => Boolean(note?.trim()) && arr.indexOf(note) === idx);
              const leechMode = leechSense
                ? (supportsMode(current.raw, leechSense, 'distinction')
                    ? 'distinction'
                    : supportsMode(current.raw, leechSense, 'cloze')
                      ? 'cloze'
                      : null)
                : null;
              return (
              <tr key={`${row.cardId}:${index}`} id={`session-row-${row.cardId}`}>
                <th scope="row">
                  <Link
                    to={current.detail} onClick={() => rememberPosition(row.cardId)}
                  >
                    {row.term}
                  </Link>
                  {(wordCounts.get(row.entryId) || 0) > 1 ? <small className="practice-result-meaning">Meaning {meaningNumbers.get(row.cardId)} of {wordCounts.get(row.entryId)}</small> : null}
                  <small>{changed && <strong>Meaning in this session · </strong>}{partOfSpeech && <><span className="practice-definition-pos">{partOfSpeech}</span>{' '}</>}{savedDefinition}</small>
                  {savedExample && <small className="practice-result-context">{savedReadingNote ? 'Reading note · ' : excerpt ? 'Source excerpt · ' : null}<VocabularyExampleText text={savedExample} term={savedReadingNote || excerpt ? undefined : row.term} form={savedForm} pos={partOfSpeech} /></small>}
                  <VocabularyWordbookSources sources={frozen?.sources || current.raw.sources} context={current.context} onNavigate={() => rememberPosition(row.cardId)} />
                  {changed && current.resolved && <details className="practice-current-reference">
                    <summary>Current {current.context.bookId ? 'wordbook meaning' : 'meaning'}</summary>
                    <p>{learningPos && <><span className="practice-definition-pos">{learningPos}</span>{' '}</>}{learning.definition}</p>
                    {learning.example && <p><VocabularyExampleText text={learning.example} term={isVocabularyReadingNote(row.entryId, current.resolved) ? undefined : current.raw.term} form={reviewedExampleForm(row.entryId, current.raw.term, current.resolved)} pos={learningPos} /></p>}
                    {current.resolved.id !== row.senseId && <Link to={entryUrl(row.entryId,{...current.context,senseId:current.resolved.id,exactMeaning:'true'},resultReturnTo)} onClick={() => rememberPosition(row.cardId)}>View current meaning</Link>}
                  </details>}
                  {current.raw ? <Pronunciation compact entry={audioEntry} sense={audioEntry.senses.find(sense=>sense.id===row.senseId) || null} options={{pronunciation:frozen?.pronunciation ?? 'legacy'}} accent={frozenAudio ? results.preferences.accent : controller.preferences.accent}/> : null}
                  {row.prompt && results.mode !== 'dictation' ? <small className="practice-result-context">{row.prompt}</small> : null}
                  {productive !== 'none' ? (
                    <span className={productive === 'verified' ? 'pill green' : 'pill'}>
                      {productive === 'verified' ? 'Productive: Verified' : 'Productive: Building'}
                    </span>
                  ) : null}
                  {isLeech ? (
                    <aside className="practice-leech-callout" role="note" aria-label="Leech confusion check">
                      <span className="pill red">Leech · Confusion check</span>
                      {confusionNotes.map((note, noteIndex) => (
                        <small key={noteIndex}>{note}</small>
                      ))}
                      {leechMode ? (
                        <Link
                          className="btn line"
                          to={practiceUrl(row.entryId, row.senseId, current.context, resultReturnTo, leechMode)}
                        >
                          {leechMode === 'distinction' ? 'Practice distinction' : 'Practice cloze'}
                          <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      ) : null}
                    </aside>
                  ) : null}
                </th>
                <td className="practice-response-column" data-label="Your response">
                  <span className="practice-cell-label">Your response</span>
                  {row.response ? <>{diff?<VocabularyAnswerDiff response={row.response} expected={expected} side="actual"/>:row.response}</> : (
                    <span className="practice-unanswered">Unanswered</span>
                  )}
                </td>
                <td className="practice-expected-column" data-label="Expected answer"><span className="practice-cell-label">Expected answer</span><>{diff?<VocabularyAnswerDiff response={row.response} expected={expected} side="expected"/>:row.expectedAnswer}</>{diff && expected !== row.expectedAnswer ? <details className="practice-saved-answers"><summary>Saved accepted answers</summary><span>{row.expectedAnswer}</span></details> : null}</td>
                <td data-label="Result">
                  <span className="practice-cell-label">Result</span>
                  <span
                    className={`practice-result-badge is-${row.result}`}
                  >
                    {results.mode === "audio"
                      ? row.response
                        ? "Listened"
                        : "Unplayed"
                      : row.errorType === 'unanswered' ? 'Unanswered' : resultName(row.result)}
                  </span>
                  {results.mode === 'dictation' && row.result === 'success' && isRegionalSpellingDifference(row.expectedAnswer || row.term, row.response) ? <small className="practice-result-explanation">UK/US spelling accepted</small> : null}
                  {row.errorType ? <small className="practice-result-explanation">{row.errorType === 'unanswered' ? 'No response submitted' : row.errorType}</small> : null}
                  {row.explanation ? <small className="practice-result-explanation">{row.explanation}</small> : null}
                </td>
                <td data-label="Details">
                  <span className="practice-cell-label">Details</span>
                  <Link
                    to={current.detail} onClick={() => rememberPosition(row.cardId)}
                  >
                    Details
                    <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                  <VocabularySourceLinks sources={frozen?.sources || current.raw.sources} senseId={row.senseId} filter={results.filter} />
                </td>
              </tr>
            );})}
          </tbody>
        </table>
      </div>
      {!resultRows.length ? <p className="practice-load-status">No results in this view.</p> : null}
      <div className="actions practice-results-actions">
        {hasMistakes ? (
          <button
            className="btn primary"
            type="button"
            disabled={retryPreparing}
            aria-busy={retryPreparing}
            onClick={() => void retryMistakes()}
          >
            <RotateCcw size={15} aria-hidden="true" />
            {retryPreparing ? 'Preparing retry…' : 'Retry mistakes'}
          </button>
        ) : null}
        {nextBatch ? <Link className={`btn ${hasMistakes ? 'line' : 'primary'}`} to={nextBatch}>Next batch<ArrowRight size={15} aria-hidden="true" /></Link> : nextGroup ? <Link className={`btn ${hasMistakes ? "line" : "primary"}`} to={`/vocabulary/wordbooks/${encodeURIComponent(nextGroup.bookId)}/groups/${encodeURIComponent(nextGroup.id)}/learn`}>Next group <ArrowRight size={15} aria-hidden="true" /></Link> : null}
        {results.planId && !returnsToToday ? <Link className="btn line" to="/">Back to Today<ArrowRight size={15} aria-hidden="true" /></Link> : null}
        <button className="btn line" type="button" onClick={resetResults}>
          New session
        </button>
        <VocabularyBackLink className="btn line" fallback="/vocabulary/history"/>
      </div>
    </section>
  );
}
