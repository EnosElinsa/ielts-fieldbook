import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { IconButton, TooltipProvider } from '../../components/IconButton';
import { Expand, Minimize2, Undo2, Redo2, Pause, Play, RotateCcw, Save, ArrowRight, Shuffle } from 'lucide-react';
import { writingSaveBlockers, writingWordSoftConfirm, emptySections } from '../../domain';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { attemptLabel, displayName, formatClock, formatDate, plural, safeImage, typeName } from '../../lib/format';
import { useWorkspaceDeskContext, useWorkspacePageState } from '../../lib/workspacePageState';
import { accountId } from '../../storage/remote';
import { useElapsedCountdown } from '../../lib/useElapsedCountdown';
import { navigateTabs } from '../../lib/tabNavigation';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { usePracticeNavigationGuard } from '../../lib/practiceNavigation';
import { WritingTaskPrompt } from './WritingReferenceModal';
import { WritingPracticeGuide } from './WritingPracticeGuide';
import { questionLesson } from './lessonMatch';
import { useWritingDeskDraft } from './useWritingDeskDraft';
import '../../styles/desk.css';

export { WritingTaskPrompt };

const FRAGMENT_MODES = new Set(['overview', 'outline', 'compare', 'body']);

export function WritingDeskPage() {
  const fb = useCoreFieldbook();
  if (fb.writingQuestionUnavailable) {
    return <section className="view active">
      <h2>Question unavailable</h2>
      <p>The selected question could not be found. Your draft and any assigned task are unchanged.</p>
      <button type="button" className="btn primary" onClick={() => fb.navigate('/write/questions')}>Open question bank</button>
      <button type="button" className="btn text" onClick={() => fb.navigate('/planning')}>View plan</button>
    </section>;
  }
  return <AvailableWritingDesk />;
}

function AvailableWritingDesk() {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const { openModal, setPendingAttempt, setViewedSession } = useModal();
  const selected = fb.selectedQuestion;
  const owner = accountId();
  const mode = fb.currentDeskMode();
  const fragment = FRAGMENT_MODES.has(mode);
  const mock = !fb.standaloneWriting && fb.state.plans.some(plan => plan.id === fb.state.activePlanId && plan.kind === 'writing-mock');
  const task1 = String(selected.type) === '1';
  const topic = questionLesson(selected);
  const diagram = topic === 'cycle' || topic === 'process';
  const map = topic === 'map';
  const reportChecks = diagram ? ['Stages', 'Sequence', topic === 'cycle' ? 'Repetition' : 'Outcome']
    : map ? ['Landmarks', 'Directions', 'Dates'] : ['Series', 'Units', 'Time'];
  const overviewCue = diagram ? 'Describe the main phases and how the sequence ends or repeats.'
    : map ? 'Summarise the main changes and what stayed in place.'
    : 'State the main trend or standout feature in the chart.';
  const fieldId = useId();
  const limit = mode === 'overview' || mode === 'outline' ? 120 : 180;
  const paragraphPractice = mode === 'compare' || mode === 'body';
  const lengthHint = paragraphPractice ? '40 to 180 words' : 'Up to 120 words';
  const editorTitle =
    (
      {
        overview: 'Introduction and overview',
        outline: task1 ? 'Task 1 outline' : 'Task 2 outline',
        compare: diagram ? 'Process paragraph' : 'Comparison paragraph',
        body: 'Body paragraph',
      } as Record<string, string>
    )[mode] || 'Full response';
  const uiKey = `writing:desk:${selected.id}:${mode}`;
  const defaultSeconds = task1 ? 1200 : 2400;
  const { confirm, dialog } = useConfirmationDialog(`${owner}:${uiKey}`);
  useWorkspaceDeskContext(
    { skill: 'writing', id: String(selected.id), mode },
    (saved) => {
      fb.setSelectedQuestionId(saved.id);
      fb.setActiveDeskMode(saved.mode);
    },
    (id) => fb.state.questions.some((question) => String(question.id) === id),
    fb.booted !== false,
  );

  const scope = JSON.stringify([owner, selected.id, mode]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const mountedRef = useRef(true);

  const {
    essay,
    sections,
    history,
    fieldRefs,
    draftRevision,
    draftStatus,
    draftStatusLabel,
    composed,
    words,
    paragraphs,
    parent,
    correction,
    targetErrorIds,
    attempts,
    onEssayChange,
    onSectionChange,
    restore,
    keyboardHistory,
  } = useWritingDeskDraft({
    selected,
    mode,
    fragment,
    owner,
    scope,
    scopeRef,
    mountedRef,
  });

  const [timerSeconds, setTimerSeconds] = useWorkspacePageState(
    `${uiKey}:seconds`,
    defaultSeconds,
    (value): value is number => typeof value === 'number' && value >= 0 && value <= 7200,
  );
  const [running, setRunning] = useState(false);
  const [checks, setChecks] = useWorkspacePageState<Record<string, boolean>>(
    `${uiKey}:checks`,
    {},
    (value): value is Record<string, boolean> =>
      Boolean(value && typeof value === 'object' && Object.values(value).every((item) => typeof item === 'boolean')),
  );
  const [missingChecksHighlight, setMissingChecksHighlight] = useState(false);
  const [focused, setFocused] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [mobileTab, setMobileTab] = useWorkspacePageState<'answer' | 'prompt'>(
    `${uiKey}:mobileTab`,
    'answer',
    (value): value is 'answer' | 'prompt' => value === 'answer' || value === 'prompt',
  );
  const [widerPrompt, setWiderPrompt] = useState(() => {
    try {
      return Number(localStorage.getItem('fieldbook.writingSplit')) >= 45;
    } catch {
      return false;
    }
  });
  const workspaceRef = useRef<HTMLElement | null>(null);
  const deskCheckRef = useRef<HTMLFieldSetElement | null>(null);
  const restoreFocusOnExitRef = useRef(false);
  const bypassGuardRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!focused) return;
    const root = workspaceRef.current;
    const markedInert: HTMLElement[] = [];
    const externalSelectors =
      'aside.rail, .main > .top, .main > .save-failure, .main > .recovery-banner, .mobile-navigation, .skip-link';
    document.querySelectorAll<HTMLElement>(externalSelectors).forEach((el) => {
      if (el.id === 'toast' || el.closest('[role="dialog"], #toast, [data-radix-portal]') || (root && el.contains(root))) {
        return;
      }
      const alreadyInert = el.hasAttribute('inert') || Boolean((el as HTMLElement & { inert?: boolean }).inert);
      if (alreadyInert) return;
      if ('inert' in el) (el as HTMLElement & { inert: boolean }).inert = true;
      el.setAttribute('inert', '');
      markedInert.push(el);
    });

    const isFocusableVisible = (el: HTMLElement) => {
      if (!root) return false;
      if (el.closest('[hidden], [inert]') || el.closest('details:not([open]) > :not(summary)')) return false;
      let cur: HTMLElement | null = el;
      while (cur && cur !== root) {
        const style = getComputedStyle(cur);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        cur = cur.parentElement;
      }
      return true;
    };
    const getFocusables = () => {
      if (!root) return [];
      return [
        ...root.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], textarea:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter(isFocusableVisible);
    };

    if (root && (!document.activeElement || !root.contains(document.activeElement))) {
      getFocusables()[0]?.focus({ preventScroll: true });
    }

    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const focusables = getFocusables();
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !root?.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !document.querySelector('[role="dialog"]')) {
        restoreFocusOnExitRef.current = true;
        setFocused(false);
      }
    };

    document.addEventListener('keydown', trapTab);
    window.addEventListener('keydown', exit);
    return () => {
      document.removeEventListener('keydown', trapTab);
      window.removeEventListener('keydown', exit);
      markedInert.forEach((el) => {
        if ('inert' in el) (el as HTMLElement & { inert: boolean }).inert = false;
        el.removeAttribute('inert');
      });
    };
  }, [focused]);

  useLayoutEffect(() => {
    if (!focused && restoreFocusOnExitRef.current) {
      restoreFocusOnExitRef.current = false;
      workspaceRef.current?.querySelector<HTMLButtonElement>('[data-focus-toggle]')?.focus({ preventScroll: true });
    }
  }, [focused]);

  useEffect(() => {
    setRunning(false);
    setReferenceOpen(false);
  }, [selected.id, mode, draftRevision, owner]);

  useElapsedCountdown({
    seconds: timerSeconds,
    running,
    scope: JSON.stringify([owner, uiKey]),
    setSeconds: setTimerSeconds,
    onBackground: () => {
      setRunning(false);
      toast('Timer paused while this page is in the background.');
    },
    onComplete: () => {
      setRunning(false);
      toast('Time is up. Check the answer.');
    },
  });

  const tips: Record<string, string> = {
    overview: 'Write only the introduction and overview.',
    outline: diagram ? 'Trace the sequence. Divide it into two phases.'
      : map ? 'Find a fixed landmark and group the changes by area.'
      : task1
      ? 'Find the main trend and group the figures for comparison.'
      : 'Plan your answer in brief notes. You can develop these ideas into paragraphs in a full response.',
    compare: diagram ? 'Link a group of stages in the order shown.' : 'Make at least two real comparisons in this paragraph.',
    body: 'Write one full body paragraph and make the example clear.',
    timed: 'Use the exam time. Start the timer.',
    full: diagram || map ? overviewCue : task1
      ? 'Check the units, categories, time period and overall pattern before you write.'
      : 'Answer every part of the question. Explain each point with a specific example.',
  };

  const image = safeImage(selected.image);
  const guardActive = running || draftStatus === 'failed';
  const runningRef = useRef(running);
  runningRef.current = running;
  const confirmDeparture = async () => {
    const accepted = await confirm({
      title: 'Leave writing practice?',
      description: runningRef.current
        ? 'Your writing timer is running. Leaving pauses it. Check the save status before closing this tab.'
        : 'Your latest draft changes have not synced. Cancel to retry or copy the text.',
      confirmLabel: 'Leave practice',
    });
    if (!accepted || !mountedRef.current || scopeRef.current !== scope || owner !== accountId()) return false;
    setRunning(false);
    fb.flushDraftPersist();
    return true;
  };
  const confirmDepartureRef = useRef(confirmDeparture);
  confirmDepartureRef.current = confirmDeparture;

  usePracticeNavigationGuard({
    active: guardActive,
    bypassRef: bypassGuardRef,
    onBeforeUnload: () => fb.flushDraftPersist(),
    onConfirmLeave: (proceed) => {
      let pending!: Promise<boolean>;
      flushSync(() => {
        pending = confirmDepartureRef.current();
      });
      void pending.then((accepted) => {
        if (accepted) proceed();
      });
    },
  });

  const wordGoal = String(selected.type) === '1' ? 150 : 250;
  const wordPct = Math.min(100, Math.round((words / wordGoal) * 100));
  const showChecklist = mode === 'timed' || mode === 'full';
  const requiredCheckKeys = useMemo(
    () => (String(selected.type) === '1' ? ['series', 'units', 'time', 'overview'] : ['prompt', 'position', 'body']),
    [selected.type],
  );

  useEffect(() => {
    setMissingChecksHighlight(false);
  }, [selected.id, mode, owner]);

  useEffect(() => {
    if (missingChecksHighlight && requiredCheckKeys.every((key) => Boolean(checks[key]))) {
      setMissingChecksHighlight(false);
    }
  }, [missingChecksHighlight, checks, requiredCheckKeys]);

  const openSave = async () => {
    const text = String(composed || '').trim();
    const blockers = writingSaveBlockers(mode, String(selected.type || ''), text, checks, sections);
    if (blockers.length) {
      if (showChecklist && text && requiredCheckKeys.some((key) => !checks[key])) {
        setMissingChecksHighlight(true);
        const firstUnchecked = [...(deskCheckRef.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') || [])].find(
          (el) => !el.checked,
        );
        firstUnchecked?.focus();
      }
      if ((diagram || map) && mode === 'outline' && ![sections.position, sections.pointA, sections.pointB].every(value => value?.trim())) {
        toast(diagram ? 'Add the overall picture and both phases.' : 'Add the overall picture and both areas.');
      } else if ((diagram || map) && showChecklist && text) {
        toast('Complete the four checks before saving.');
      } else toast(blockers[0]);
      return;
    }
    setMissingChecksHighlight(false);
    if (!text) {
      toast('Write something first.');
      return;
    }
    const soft = writingWordSoftConfirm(mode, String(selected.type || ''), text);
    if (soft && !(await confirm({ title: 'Finish this response?', description: soft, confirmLabel: 'Finish practice' }))) {
      return;
    }
    fb.setChecklistToastNeeded(false);
    fb.setWritingDraft(selected.id, text, {
      sections: fragment || fb.standaloneWriting ? sections : emptySections(),
      practiceMode: mode,
      targetErrorIds,
    });
    if (!fb.flushDraftPersist()) fb.persistNow(undefined, { collections: ['drafts'] });
    setPendingAttempt({
      id: crypto.randomUUID(),
      essay: text,
      sections: fragment ? structuredClone(sections) : undefined,
      question: selected,
      parentSessionId: parent?.id || null,
      planId: fb.standaloneWriting ? null : fb.state.activePlanId,
      keepPracticeNotes: fb.standaloneWriting && Object.values(sections).some((value) => value.trim()),
      skill: 'writing',
      reviewErrorId: correction?.id || null,
      practiceMode: mode,
      targetErrorIds,
    });
    openModal('save');
  };

  const sectionField = (key: string, label: string, help: string, minHeight = 120) => (
    <div className="section-field" key={key}>
      <label htmlFor={`${fieldId}-${key}`}>{label}</label>
      <small id={`${fieldId}-${key}-help`}>{help}</small>
      <textarea
        ref={(el) => {
          fieldRefs.current[key] = el;
        }}
        id={`${fieldId}-${key}`}
        aria-describedby={`${fieldId}-${key}-help`}
        data-testid={`section-${key}`}
        style={{ minHeight }}
        value={sections[key] || ''}
        onKeyDown={keyboardHistory}
        onChange={(e) => onSectionChange(key, e.target.value, e.target)}
      />
    </div>
  );

  return (
    <TooltipProvider delayDuration={250}>
      <section ref={workspaceRef} className={`view active writing-workspace${focused ? ' focus-workspace' : ''}`}>
        <div className="page-tools desk-tools">
          <p>
            {fragment
              ? typeName(selected)
              : task1
                ? 'Task 1 · at least 150 words · 20 minutes.'
                : 'Task 2 · at least 250 words · 40 minutes.'}{' '}
            <span className="draft-status" role="status">
              {draftStatusLabel}
            </span>
          </p>
          <div className="desk-controls">
            <button
              type="button"
              className="btn line writing-prompt-width"
              aria-pressed={widerPrompt}
              aria-controls="writing-prompt"
              onClick={() => {
                const next = !widerPrompt;
                setWiderPrompt(next);
                try {
                  localStorage.setItem('fieldbook.writingSplit', next ? '50' : '40');
                } catch {
                  /* Browser preference is optional. */
                }
              }}
            >
              Wider prompt
            </button>
            <IconButton
              label={focused ? 'Exit focus mode' : 'Enter focus mode'}
              className="btn line icon-btn"
              data-focus-toggle="true"
              onClick={() => setFocused((value) => !value)}
            >
              {focused ? <Minimize2 size={17} aria-hidden="true" /> : <Expand size={17} aria-hidden="true" />}
            </IconButton>
            {!mock && <button
              className="btn text"
              type="button"
              onClick={async () => {
                if (guardActive && !(await confirmDeparture())) return;
                if (!mountedRef.current || scopeRef.current !== scope || owner !== accountId()) return;
                const next =
                  fb.selectWritingQuestion(fb.state, selected?.type != null ? String(selected.type) : undefined, fb.state.questions) ||
                  fb.state.questions[0];
                fb.flushDraftPersist();
                fb.chooseQuestion(next.id);
              }}
            >
              <Shuffle size={16} aria-hidden="true" /> Another question
            </button>}
          </div>
        </div>
        <div className="workspace-layout-tools">
          <div className="mobile-desk-tabs" role="tablist" aria-label="Writing workspace">
            {(['prompt', 'answer'] as const).map((tab) => (
              <button
                key={tab}
                id={`writing-tab-${tab}`}
                type="button"
                className={mobileTab === tab ? 'active' : ''}
                role="tab"
                tabIndex={mobileTab === tab ? 0 : -1}
                aria-selected={mobileTab === tab}
                aria-controls={`writing-${tab}`}
                onKeyDown={navigateTabs}
                onClick={() => setMobileTab(tab)}
              >
                {tab === 'prompt' ? 'Prompt' : 'Answer'}
              </button>
            ))}
          </div>
        </div>
        <div className={`desk-stack${widerPrompt ? ' writing-prompt-wide' : ''}`}>
          <div
            className={`prompt${mobileTab === 'prompt' ? ' mobile-active' : ''}`}
            id="writing-prompt"
            role="tabpanel"
            aria-labelledby="writing-tab-prompt"
          >
            <span className="pill blue">{typeName(selected)}</span>
            <h2>{displayName(selected.name)}</h2>
            <WritingTaskPrompt prompt={selected.prompt} image={image} />
            {!fragment && !mock && !running && !focused && <div className="prompt-tip">{tips[mode] || tips.full}</div>}
            {!mock && mode !== 'timed' && !running && !focused && <>
            {correction ? (
              <div className="prompt-tip correction-note">Recheck your revision · {correction.code} · {correction.text}</div>
            ) : null}
            <div className="question-history">
              <div className="history-head">
                <h3>Earlier attempts</h3>
                <span>{attempts.length === 1 ? '1 attempt' : `${attempts.length} attempts`}</span>
              </div>
              <div className="history-list">
                {attempts.length ? (
                  attempts.map((session, index) => (
                    <div className="history-item" key={session.id}>
                      <div className="history-meta">
                        <span>{formatDate(session.date, true)}</span>
                        <span>
                          Attempt {attempts.length - index} · {plural(session.words, 'word')} · {attemptLabel(session)}
                        </span>
                      </div>
                      <p>{session.essay}</p>
                      <div className="history-actions">
                        <button
                          className="btn line"
                          type="button"
                          onClick={() => {
                            setViewedSession(session);
                            openModal('history');
                          }}
                        >
                          View
                        </button>
                        <button
                          className="btn line"
                          type="button"
                          onClick={async () => {
                            if (guardActive && !(await confirmDeparture())) return;
                            if (!mountedRef.current || scopeRef.current !== scope || owner !== accountId()) return;
                            await fb.startTargetedPractice(session);
                          }}
                        >
                          Continue
                        </button>
                        {session.assessmentId ? (
                          <button
                            className="btn line"
                            type="button"
                            onClick={async () => {
                              if (guardActive && !(await confirmDeparture())) return;
                              if (!mountedRef.current || scopeRef.current !== scope || owner !== accountId()) return;
                              fb.flushDraftPersist();
                              const target = `/review/${session.assessmentId}`;
                              if (typeof fb.navigate === 'function') fb.navigate(target);
                              else window.location.assign(target);
                            }}
                          >
                            Score
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="empty">No earlier attempts.</div>
                )}
              </div>
            </div>
            </>}
          </div>
          <div
            className={`editor${running ? ' is-writing' : ''}${mobileTab === 'answer' ? ' mobile-active' : ''}`}
            id="writing-answer"
            role="tabpanel"
            aria-labelledby="writing-tab-answer"
          >
            <div className="editor-head">
              <h2>{editorTitle}</h2>
              <span className={`timer${running ? ' is-live' : ''}`}>{formatClock(timerSeconds)}</span>
            </div>
            <div className="editor-bar">
              <div className="word-meter">
                <span className="count" data-testid="word-count">
                  {words} words
                </span>
                {fragment ? (
                  <span className="count">{lengthHint}</span>
                ) : (
                  <>
                    <span className="count">/ {wordGoal}</span>
                    <span className="word-track" aria-hidden="true">
                      <span className={`word-fill${words >= wordGoal ? ' is-met' : ''}`} style={{ width: `${wordPct}%` }} />
                    </span>
                  </>
                )}
                {words && !fragment ? (
                  <span className="count">{paragraphs === 1 ? '1 paragraph' : `${paragraphs} paragraphs`}</span>
                ) : null}
              </div>
              <div className="btn-row writing-editor-controls" role="group" aria-label="Writing tools">
                <IconButton
                  label="Undo"
                  className="btn line icon-btn"
                  onClick={() => restore('undo')}
                  disabled={!history.canUndo}
                >
                  <Undo2 size={17} aria-hidden="true" />
                </IconButton>
                <IconButton
                  label="Redo"
                  className="btn line icon-btn"
                  onClick={() => restore('redo')}
                  disabled={!history.canRedo}
                >
                  <Redo2 size={17} aria-hidden="true" />
                </IconButton>
                <button
                  className="btn line"
                  type="button"
                  onClick={() => {
                    if (!timerSeconds) setTimerSeconds(defaultSeconds);
                    setRunning((r) => !r);
                  }}
                >
                  {running ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                  {running ? 'Pause' : 'Start timer'}
                </button>
                <IconButton
                  label="Reset timer"
                  className="btn line icon-btn"
                  onClick={async () => {
                    const resetOwner = owner;
                    const resetScope = scope;
                    if (running || timerSeconds < defaultSeconds) {
                      const accepted = await confirm({
                        title: 'Reset writing timer?',
                        description: 'Reset the timer back to the full duration?',
                        confirmLabel: 'Reset timer',
                      });
                      if (!accepted || !mountedRef.current || scopeRef.current !== resetScope || resetOwner !== accountId()) {
                        return;
                      }
                    }
                    setRunning(false);
                    setTimerSeconds(defaultSeconds);
                  }}
                >
                  <RotateCcw size={17} aria-hidden="true" />
                </IconButton>
              </div>
            </div>
            <details
              key={selected.id}
              className="writing-answer-prompt"
              onToggle={(event) => setReferenceOpen(event.currentTarget.open)}
            >
              <summary>Task prompt</summary>
              {referenceOpen ? <WritingTaskPrompt prompt={selected.prompt} image={image} /> : null}
            </details>
            {!mock && mode !== 'timed' && !running && !focused && (
              <WritingPracticeGuide key={scope} question={selected} mode={mode} />
            )}
            {fragment && <p className="writing-exercise-guide">{tips[mode]}</p>}
            {mode === 'overview' ? (
              <div className="section-fields">
                {sectionField('intro', 'Introduction', 'Paraphrase the question…', 110)}
                {sectionField('overview', 'Overview', overviewCue, 140)}
              </div>
            ) : null}
            {mode === 'outline' ? (
              <div className="section-fields">
                {task1 ? (
                  <>
                    {sectionField('position', 'Overall picture', overviewCue, 90)}
                    {sectionField('pointA', diagram ? 'First phase' : map ? 'First area' : 'First comparison',
                      diagram ? 'Choose a starting point and follow the arrows to a major change.' : map ? 'Locate a landmark and compare nearby features.' : 'Group related figures and note one comparison worth reporting.', 110)}
                    {sectionField('pointB', diagram ? 'Second phase' : map ? 'Second area' : 'Second comparison',
                      diagram ? 'Trace the remaining steps to the output or the start of the next cycle.' : map ? 'Move to a different area and describe replacements or additions.' : 'Identify another group or contrast and note the figures that illustrate it.', 110)}
                  </>
                ) : (
                  <>
                    {sectionField('position', 'Your position', 'Answer the question directly in one sentence. State your view if the prompt asks for it.', 90)}
                    {sectionField('pointA', 'First supporting idea', 'Note one reason and how you would explain or illustrate it.', 110)}
                    {sectionField('pointB', 'Second supporting idea', 'Choose a different reason, or address another part of the question.', 110)}
                  </>
                )}
              </div>
            ) : null}
            {mode === 'compare' || mode === 'body' ? (
              <div className="section-fields">
                {sectionField(
                  'paragraph',
                  editorTitle,
                  diagram ? 'Describe one phase in sequence.' : map ? 'Compare the same area across the maps.'
                    : mode === 'compare' ? 'Compare at least two figures or trends…' : 'One full body paragraph with an example…',
                  280,
                )}
              </div>
            ) : null}
            {!fragment ? (
              <div className="manuscript">
                <textarea
                  ref={(el) => {
                    fieldRefs.current.essay = el;
                  }}
                  data-testid="essay-input"
                  placeholder="Write your answer here…"
                  value={essay}
                  aria-label="Writing answer"
                  onKeyDown={keyboardHistory}
                  onChange={(e) => onEssayChange(e.target.value, e.target)}
                />
              </div>
            ) : null}
            {showChecklist ? (
              <fieldset ref={deskCheckRef} className={`desk-check${missingChecksHighlight ? ' has-missing' : ''}`}>
                <legend>Pre-finish self-check (required)</legend>
                {(task1
                  ? [
                      ['series', reportChecks[0]],
                      ['units', reportChecks[1]],
                      ['time', reportChecks[2]],
                      ['overview', 'Overview'],
                    ]
                  : [
                      ['prompt', 'Question'],
                      ['position', 'Position'],
                      ['body', 'Two paragraphs'],
                    ]
                ).map(([key, labelText]) => {
                  const isMissing = missingChecksHighlight && !checks[key];
                  return (
                    <label className={`check-field${isMissing ? ' is-missing' : ''}`} key={key}>
                      <input
                        type="checkbox"
                        checked={Boolean(checks[key])}
                        onChange={(e) => setChecks((c) => ({ ...c, [key]: e.target.checked }))}
                      />
                      {labelText}
                    </label>
                  );
                })}
              </fieldset>
            ) : null}
            <div className="editor-foot">
              <p>
                {fragment
                  ? words > limit
                    ? `Remove ${plural(words - limit, 'word')} to meet the limit.`
                    : 'Focused feedback on this exercise'
                  : words >= wordGoal
                    ? 'Minimum length reached.'
                    : `${wordGoal - words} words to the minimum.`}
              </p>
              <div>
                <button
                  className="btn line"
                  type="button"
                  onClick={async () => {
                    fb.setWritingDraft(selected.id, composed, { sections, practiceMode: mode, targetErrorIds });
                    const pending = fb.flushDraftPersist();
                    const saved = await (pending ?? fb.persistNow(undefined, { collections: ['drafts'] }));
                    if (saved) toast('Draft saved.');
                  }}
                >
                  <Save size={16} aria-hidden="true" /> {draftStatus === 'failed' ? 'Retry save' : 'Save draft'}
                </button>
                <button className="btn primary" type="button" onClick={openSave} data-testid="writing-finished">
                  Finish practice <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
        {dialog}
      </section>
    </TooltipProvider>
  );
}
