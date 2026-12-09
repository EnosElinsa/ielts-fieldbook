// @ts-nocheck
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { InlineLoadingState } from '../../components/AsyncState';
import * as Dialog from '@radix-ui/react-dialog';
import { IconButton, TooltipProvider } from '../../components/IconButton';
import { Download, Expand, Minimize2, Undo2, Redo2, X, ZoomIn, Pause, Play, RotateCcw, Save, ArrowRight, Shuffle } from 'lucide-react';
import { useDraftHistory } from './useDraftHistory';
import { todaySession, composeEssay, writingSaveBlockers, writingWordSoftConfirm, normalizeSections, emptySections } from '../../domain';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useDraftStatus } from '../../context/DraftStatusContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { attemptLabel, displayName, formatClock, formatDate, plural, safeImage, typeName } from '../../lib/format';
import { useWorkspaceDeskContext, useWorkspacePageState } from '../../lib/workspacePageState';
import { accountId } from '../../storage/remote';
import { useElapsedCountdown } from '../../lib/useElapsedCountdown';
import { navigateTabs } from '../../lib/tabNavigation';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';

const FRAGMENT_MODES = new Set(['overview', 'outline', 'compare', 'body']);
const retrySrc = (src: string, retry: number) => {
  if (!retry || !src || /^(?:data|blob):/i.test(src)) return src;
  return `${src}${src.includes('?') ? '&' : '?'}retry=${retry}`;
};
const DRAFT_STATUS_LABELS = {
  unsaved: 'Draft has unsaved changes',
  pending: 'Waiting to save draft...',
  saving: 'Saving draft...',
  failed: 'Draft could not be saved',
};

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

export function WritingDeskPage() {
  const fb = useCoreFieldbook();
  const { toast } = useToast();
  const { openModal, setPendingAttempt, setViewedSession } = useModal();
  const { draftRevision, draftSaveStatus } = useDraftStatus();
  const selected = fb.selectedQuestion;
  const owner = accountId();
  const mode = fb.currentDeskMode();
  const fragment = FRAGMENT_MODES.has(mode);
  const task1 = String(selected.type) === '1';
  const fieldId = useId();
  const limit = mode === 'overview' || mode === 'outline' ? 120 : 180;
  const paragraphPractice = mode === 'compare' || mode === 'body';
  const lengthHint = paragraphPractice ? '40 to 180 words' : 'Up to 120 words';
  const editorTitle = {
    overview: 'Introduction and overview',
    outline: task1 ? 'Task 1 outline' : 'Task 2 outline',
    compare: 'Comparison paragraph',
    body: 'Body paragraph',
  }[mode] || 'Full response';
  const uiKey = `writing:desk:${selected.id}:${mode}`;
  const { confirm, dialog } = useConfirmationDialog(`${owner}:${uiKey}`);
  useWorkspaceDeskContext({skill:'writing', id:String(selected.id), mode}, saved => {
    fb.setSelectedQuestionId(saved.id);
    fb.setActiveDeskMode(saved.mode);
  }, id => fb.state.questions.some(question => String(question.id) === id), fb.booted !== false);

  const [essay, setEssay] = useState(() => fb.writingDraft(selected.id));
  const [sections, setSections] = useState(() => {
    const draft = fb.state.drafts[selected.id];
    return normalizeSections(draft && draft.sections);
  });
  const [timerSeconds, setTimerSeconds] = useWorkspacePageState(`${uiKey}:seconds`, selected.type === '1' ? 1200 : 2400, value => typeof value === 'number' && value >= 0 && value <= 7200);
  const [running, setRunning] = useState(false);
  const [checks, setChecks] = useWorkspacePageState(`${uiKey}:checks`, {}, value => Boolean(value && typeof value === 'object' && Object.values(value).every(item => typeof item === 'boolean')));
  const [focused, setFocused] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [mobileTab, setMobileTab] = useWorkspacePageState(`${uiKey}:mobileTab`, 'answer', value => value === 'answer' || value === 'prompt');
  const [widerPrompt, setWiderPrompt] = useState(() => {
    try { return Number(localStorage.getItem('fieldbook.writingSplit')) >= 45; }
    catch { return false; }
  });
  const history = useDraftHistory({ essay, sections });
  const workspaceRef = useRef<HTMLElement | null>(null);
  const fieldRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const mountedRef = useRef(true);
  const selectionRafRef = useRef<number | null>(null);
  const restoreFocusOnExitRef = useRef(false);
  const scope = JSON.stringify([owner, selected.id, mode]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const bypassGuardRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (selectionRafRef.current !== null) {
        cancelAnimationFrame(selectionRafRef.current);
        selectionRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!focused) return;
    const root = workspaceRef.current;
    const markedInert: HTMLElement[] = [];
    const externalSelectors = 'aside.rail, .main > .top, .main > .save-failure, .main > .recovery-banner, .mobile-navigation, .skip-link';
    document.querySelectorAll<HTMLElement>(externalSelectors).forEach((el) => {
      if (el.id === 'toast' || el.closest('[role="dialog"], #toast, [data-radix-portal]') || (root && el.contains(root))) return;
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
      return [...root.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], textarea:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])')].filter(isFocusableVisible);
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
    const draft = fb.state.drafts[selected.id];
    setEssay(fb.writingDraft(selected.id));
    setSections(normalizeSections(draft && draft.sections));
    setRunning(false);
    setReferenceOpen(false);
    history.reset({ essay: fb.writingDraft(selected.id), sections: normalizeSections(draft && draft.sections) });
  }, [selected.id, mode, draftRevision, owner]);

  useElapsedCountdown({
    seconds: timerSeconds, running, scope: JSON.stringify([owner, uiKey]), setSeconds: setTimerSeconds,
    onBackground: () => { setRunning(false); toast('Timer paused while this page is in the background.'); },
    onComplete: () => { setRunning(false); toast('Time is up. Check the answer.'); },
  });

  const tips = {
    overview: 'Write only the introduction and overview.',
    outline: task1 ? 'Find the main trend and group the figures for comparison.' : 'Plan your answer in brief notes. You can develop these ideas into paragraphs in a full response.',
    compare: 'Make at least two real comparisons in this paragraph.',
    body: 'Write one full body paragraph and make the example clear.',
    timed: 'Use the exam time. Start the timer.',
    full:
      selected.type === '1'
        ? 'Task 1: check the series, units, time, and the overall trend before you write.'
        : 'Task 2: answer every part, state your position, and develop two points with examples.',
  };
  const writingSessionPlan = useMemo(
    () => todaySession(fb.state, null, 'writing'),
    [
      fb.state.plans,
      fb.state.activePlanId,
      fb.state.settings.planning,
      fb.state.sessions,
      fb.state.errors,
      fb.state.assessments,
      fb.state.vocabulary,
      fb.state.vocabularyStates,
    ],
  );
  const dueCorrection = writingSessionPlan.steps.find((step) => step.id === 'correction');
  const correctionSource = dueCorrection ? fb.state.sessions.find((session) => session.id === fb.state.errors?.find((error) => error.id === dueCorrection.errorId)?.sourceSessionId) : null;
  const correction = correctionSource && String(correctionSource.type) === String(selected.type) ? dueCorrection : null;
  const targetErrorIds = [...new Set([...(fb.state.drafts[selected.id]?.targetErrorIds || []), ...(correction?.errorId ? [correction.errorId] : [])])];
  const attempts = useMemo(
    () =>
      fb.state.sessions
        .filter((session) => String(session.questionId) === String(selected.id) && session.essay)
        .sort((a, b) => new Date(b.date) - new Date(a.date)),
    [fb.state.sessions, selected.id],
  );
  const image = safeImage(selected.image);
  const composed = fragment ? composeEssay(mode, sections, essay) : essay;
  const words = fb.wordCount(composed);
  const draftStatus = draftSaveStatus(selected.id);
  const guardActive = running || draftStatus === 'failed';
  const runningRef = useRef(running);
  runningRef.current = running;
  const confirmDeparture = async () => {
    const accepted = await confirm({
      title: 'Leave writing practice?',
      description: runningRef.current
        ? 'Your writing timer is running. Your draft will stay saved if you leave now.'
        : 'Your latest draft changes could not be saved yet.',
      confirmLabel: 'Leave practice',
    });
    if (!accepted || !mountedRef.current || scopeRef.current !== scope || owner !== accountId()) return false;
    setRunning(false);
    fb.flushDraftPersist();
    return true;
  };
  const confirmDepartureRef = useRef(confirmDeparture);
  confirmDepartureRef.current = confirmDeparture;

  useEffect(() => {
    if (!guardActive) return undefined;
    bypassGuardRef.current = false;
    const guardedHref = window.location.href;
    const warn = (event: BeforeUnloadEvent) => {
      if (bypassGuardRef.current) return;
      event.preventDefault();
      event.returnValue = 'Your writing practice is still active.';
      return event.returnValue;
    };
    window.addEventListener('beforeunload', warn);
    const guardLink = (event: MouseEvent) => {
      if (event.defaultPrevented || bypassGuardRef.current || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? (event.target.closest('a[href]') as HTMLAnchorElement | null) : null;
      if (!link || link.hasAttribute('download') || link.hasAttribute('data-practice-navigation') || link.target === '_blank') return;
      const destination = new URL(link.href, window.location.href);
      if (destination.protocol === 'blob:' || (destination.pathname === window.location.pathname && destination.search === window.location.search)) return;
      event.preventDefault();
      event.stopPropagation();
      let pending!: Promise<boolean>;
      flushSync(() => {
        pending = confirmDepartureRef.current();
      });
      void pending.then((accepted) => {
        if (!accepted) return;
        bypassGuardRef.current = true;
        if (destination.origin === window.location.origin && typeof fb.navigate === 'function') {
          fb.navigate(`${destination.pathname}${destination.search}${destination.hash}`);
        } else {
          window.location.assign(destination.href);
        }
      });
    };
    document.addEventListener('click', guardLink, true);
    const guardRequest = (event: Event) => {
      if (event.defaultPrevented || bypassGuardRef.current) return;
      event.preventDefault();
      const detail = (event as CustomEvent<{ proceed?: () => void }>).detail;
      let pending!: Promise<boolean>;
      flushSync(() => {
        pending = confirmDepartureRef.current();
      });
      void pending.then((accepted) => {
        if (!accepted) return;
        bypassGuardRef.current = true;
        detail?.proceed?.();
      });
    };
    document.addEventListener('fieldbook:before-navigate', guardRequest);
    const guardPopState = () => {
      if (bypassGuardRef.current) return;
      window.history.pushState(window.history.state, '', guardedHref);
      let pending!: Promise<boolean>;
      flushSync(() => {
        pending = confirmDepartureRef.current();
      });
      void pending.then((accepted) => {
        if (!accepted) return;
        bypassGuardRef.current = true;
        window.history.back();
      });
    };
    window.addEventListener('popstate', guardPopState);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', guardLink, true);
      document.removeEventListener('fieldbook:before-navigate', guardRequest);
      window.removeEventListener('popstate', guardPopState);
    };
  }, [guardActive, scope, owner]);
  const draftStatusLabel = DRAFT_STATUS_LABELS[draftStatus] || (words ? 'Draft saved' : 'Autosave enabled');
  const wordGoal = String(selected.type) === '1' ? 150 : 250;
  const wordPct = Math.min(100, Math.round((words / wordGoal) * 100));
  const paragraphs = String(composed || '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean).length;
  const showChecklist = mode === 'timed' || mode === 'full';

  const persistDraft = (nextEssay, nextSections) => {
    const text = fragment ? composeEssay(mode, nextSections, nextEssay) : nextEssay;
    fb.setWritingDraft(selected.id, text, { sections: nextSections, practiceMode: mode, targetErrorIds });
    fb.scheduleDraftPersist();
  };

  const onEssayChange = (value, target?) => {
    const selection = target
      ? { field: 'essay', start: target.selectionStart ?? value.length, end: target.selectionEnd ?? value.length }
      : null;
    history.push({ essay: value, sections }, { selection, prevText: essay, nextText: value });
    setEssay(value);
    persistDraft(value, sections);
  };

  const onSectionChange = (key, value, target?) => {
    const prevText = sections[key] || '';
    const selection = target
      ? { field: key, start: target.selectionStart ?? value.length, end: target.selectionEnd ?? value.length }
      : null;
    const next = { ...sections, [key]: value };
    history.push({ essay, sections: next }, { selection, prevText, nextText: value });
    setSections(next);
    persistDraft(essay, next);
  };

  const restore = (direction) => {
    const entry = direction === 'undo' ? history.undo() : history.redo();
    if (!entry) return;
    setEssay(entry.value.essay);
    setSections(entry.value.sections);
    persistDraft(entry.value.essay, entry.value.sections);
    const sel = entry.selection;
    if (sel) {
      const restoreOwner = owner;
      if (selectionRafRef.current !== null) cancelAnimationFrame(selectionRafRef.current);
      selectionRafRef.current = requestAnimationFrame(() => {
        selectionRafRef.current = null;
        if (!mountedRef.current || restoreOwner !== accountId() || scopeRef.current !== scope) return;
        const el = fieldRefs.current[sel.field];
        if (!el) return;
        const max = el.value.length;
        const start = Math.max(0, Math.min(sel.start, max));
        const end = Math.max(start, Math.min(sel.end, max));
        el.setSelectionRange(start, end);
      });
    }
  };
  const keyboardHistory = (event) => {
    if (event.defaultPrevented || event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229 || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key.toLowerCase() === 'z') {
      event.preventDefault();
      restore(event.shiftKey ? 'redo' : 'undo');
    } else if (event.key.toLowerCase() === 'y') {
      event.preventDefault();
      restore('redo');
    }
  };

  const openSave = async () => {
    const text = String(composed || '').trim();
    const blockers = writingSaveBlockers(mode, selected.type, text, checks, sections);
    if (blockers.length) {
      toast(blockers[0]);
      return;
    }
    if (!text) {
      toast('Write something first.');
      return;
    }
    const soft = writingWordSoftConfirm(mode, selected.type, text);
    if (soft && !await confirm({ title: 'Finish this response?', description: soft, confirmLabel: 'Finish practice' })) return;
    fb.setChecklistToastNeeded(false);
    fb.setWritingDraft(selected.id, text, { sections: fragment || fb.standaloneWriting ? sections : emptySections(), practiceMode: mode, targetErrorIds });
    if (!fb.flushDraftPersist()) fb.persistNow(undefined, { collections: ['drafts'] });
    setPendingAttempt({
      id: crypto.randomUUID(),
      essay: text,
      sections: fragment ? structuredClone(sections) : undefined,
      question: selected,
      parentSessionId: fb.state.drafts[selected.id]?.parentSessionId || null,
      planId: fb.standaloneWriting ? null : fb.state.activePlanId,
      keepPracticeNotes: fb.standaloneWriting && Object.values(sections).some(value => value.trim()),
      skill: 'writing',
      reviewErrorId: correction ? correction.errorId : null,
      practiceMode: mode,
      targetErrorIds,
    });
    openModal('save');
  };

  const sectionField = (key, label, help, minHeight = 120) => (
    <div className="section-field" key={key}>
      <label htmlFor={`${fieldId}-${key}`}>{label}</label>
      <small id={`${fieldId}-${key}-help`}>{help}</small>
      <textarea
        ref={(el) => { fieldRefs.current[key] = el; }}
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
    <TooltipProvider delayDuration={250}><section ref={workspaceRef} className={`view active writing-workspace${focused ? ' focus-workspace' : ''}`}>
      <div className="page-tools desk-tools">
        <p>
          {fragment ? typeName(selected) : task1 ? 'Task 1 · at least 150 words · 20 minutes.' : 'Task 2 · at least 250 words · 40 minutes.'}{' '}
          <span className="draft-status" role="status">{draftStatusLabel}</span>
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
              try { localStorage.setItem('fieldbook.writingSplit', next ? '50' : '40'); }
              catch { /* Browser preference is optional. */ }
            }}
          >
            Wider prompt
          </button>
          <IconButton label={focused ? 'Exit focus mode' : 'Enter focus mode'} className="btn line icon-btn" data-focus-toggle="true" onClick={() => setFocused((value) => !value)}>
            {focused ? <Minimize2 size={17} aria-hidden="true" /> : <Expand size={17} aria-hidden="true" />}
          </IconButton>
          <button
            className="btn text"
            type="button"
            onClick={async () => {
              if (guardActive && !(await confirmDeparture())) return;
              if (!mountedRef.current || scopeRef.current !== scope || owner !== accountId()) return;
              const next =
                fb.selectWritingQuestion(fb.state, selected && selected.type, fb.state.questions) ||
                fb.state.questions[0];
              fb.flushDraftPersist();
              fb.chooseQuestion(next.id);
            }}
          >
            <Shuffle size={16} aria-hidden="true" /> Another question
          </button>
        </div>
      </div>
      <div className="workspace-layout-tools">
        <div className="mobile-desk-tabs" role="tablist" aria-label="Writing workspace">
          {['prompt', 'answer'].map((tab) => <button key={tab} id={`writing-tab-${tab}`} type="button" className={mobileTab === tab ? 'active' : ''} role="tab" tabIndex={mobileTab === tab ? 0 : -1} aria-selected={mobileTab === tab} aria-controls={`writing-${tab}`} onKeyDown={navigateTabs} onClick={() => setMobileTab(tab)}>{tab === 'prompt' ? 'Prompt' : 'Answer'}</button>)}
        </div>
      </div>
      <div className={`desk-stack${widerPrompt ? ' writing-prompt-wide' : ''}`}>
        <div className={`prompt${mobileTab === 'prompt' ? ' mobile-active' : ''}`} id="writing-prompt" role="tabpanel" aria-labelledby="writing-tab-prompt">
          <span className="pill blue">{typeName(selected)}</span>
          <h2>{displayName(selected.name)}</h2>
          <WritingTaskPrompt prompt={selected.prompt} image={image} />
          {!fragment && <div className="prompt-tip">{tips[mode] || tips.full}</div>}
          {correction ? (
            <div className="prompt-tip correction-note">Use this correction at least once: {correction.detail}</div>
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
        </div>
        <div className={`editor${running ? ' is-writing' : ''}${mobileTab === 'answer' ? ' mobile-active' : ''}`} id="writing-answer" role="tabpanel" aria-labelledby="writing-tab-answer">
          <div className="editor-head">
            <h2>{editorTitle}</h2>
            <span className={`timer${running ? ' is-live' : ''}`}>{formatClock(timerSeconds)}</span>
          </div>
          <div className="editor-bar">
            <div className="word-meter">
              <span className="count" data-testid="word-count">
                {words} words
              </span>
              {fragment ? <span className="count">{lengthHint}</span> : <>
                <span className="count">/ {wordGoal}</span>
                <span className="word-track" aria-hidden="true">
                  <span className={`word-fill${words >= wordGoal ? ' is-met' : ''}`} style={{ width: `${wordPct}%` }} />
                </span>
              </>}
              {words && !fragment ? (
                <span className="count">{paragraphs === 1 ? '1 paragraph' : `${paragraphs} paragraphs`}</span>
              ) : null}
            </div>
            <div className="btn-row writing-editor-controls" role="group" aria-label="Writing tools">
              <IconButton label="Undo" className="btn line icon-btn" onClick={() => restore('undo')} disabled={!history.canUndo}><Undo2 size={17} aria-hidden="true" /></IconButton>
              <IconButton label="Redo" className="btn line icon-btn" onClick={() => restore('redo')} disabled={!history.canRedo}><Redo2 size={17} aria-hidden="true" /></IconButton>
              <button className="btn line" type="button" onClick={() => { if (!timerSeconds) setTimerSeconds(selected.type === '1' ? 1200 : 2400); setRunning((r) => !r); }}>
                {running ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{running ? 'Pause' : 'Start timer'}
              </button>
              <IconButton label="Reset timer" className="btn line icon-btn" onClick={() => {
                setRunning(false);
                setTimerSeconds(selected.type === '1' ? 1200 : 2400);
              }}><RotateCcw size={17} aria-hidden="true" /></IconButton>
            </div>
          </div>
          <details key={selected.id} className="writing-answer-prompt" onToggle={(event) => setReferenceOpen(event.currentTarget.open)}><summary>Task prompt</summary>{referenceOpen ? <WritingTaskPrompt prompt={selected.prompt} image={image} /> : null}</details>
          {fragment && <p className="writing-exercise-guide">{tips[mode]}</p>}
          {mode === 'overview' ? (
            <div className="section-fields">
              {sectionField('intro', 'Introduction', 'Paraphrase the question…', 110)}
              {sectionField('overview', 'Overview', 'State the overall trend…', 140)}
            </div>
          ) : null}
          {mode === 'outline' ? (
            <div className="section-fields">
              {task1 ? <>
                {sectionField('position', 'Overall picture', 'State the main trend or standout feature in the chart.', 90)}
                {sectionField('pointA', 'First comparison', 'Group related figures and note one comparison worth reporting.', 110)}
                {sectionField('pointB', 'Second comparison', 'Identify another group or contrast and note the figures that illustrate it.', 110)}
              </> : <>
                {sectionField('position', 'Your position', 'Answer the question directly in one sentence. State your view if the prompt asks for it.', 90)}
                {sectionField('pointA', 'First supporting idea', 'Note one reason and how you would explain or illustrate it.', 110)}
                {sectionField('pointB', 'Second supporting idea', 'Choose a different reason, or address another part of the question.', 110)}
              </>}
            </div>
          ) : null}
          {mode === 'compare' || mode === 'body' ? (
            <div className="section-fields">
              {sectionField(
                'paragraph',
                mode === 'compare' ? 'Comparison paragraph' : 'Body paragraph',
                mode === 'compare' ? 'Compare at least two figures or trends…' : 'One full body paragraph with an example…',
                280,
              )}
            </div>
          ) : null}
          {!fragment ? (
            <div className="manuscript">
              <textarea
                ref={(el) => { fieldRefs.current.essay = el; }}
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
            <div className="desk-check">
              {selected.type === '1' ? (
                <>
                  {['series', 'units', 'time', 'overview'].map((key) => (
                    <label className="check-field" key={key}>
                      <input
                        type="checkbox"
                        checked={Boolean(checks[key])}
                        onChange={(e) => setChecks((c) => ({ ...c, [key]: e.target.checked }))}
                      />
                      {key === 'series' ? 'Series' : key === 'units' ? 'Units' : key === 'time' ? 'Time' : 'Overview'}
                    </label>
                  ))}
                </>
              ) : (
                <>
                  {['prompt', 'position', 'body'].map((key) => (
                    <label className="check-field" key={key}>
                      <input
                        type="checkbox"
                        checked={Boolean(checks[key])}
                        onChange={(e) => setChecks((c) => ({ ...c, [key]: e.target.checked }))}
                      />
                      {key === 'prompt' ? 'Question' : key === 'position' ? 'Position' : 'Two paragraphs'}
                    </label>
                  ))}
                </>
              )}
            </div>
          ) : null}
          <div className="editor-foot">
            <p>{fragment
              ? words > limit ? `Remove ${plural(words - limit, 'word')} to meet the limit.` : 'Focused feedback on this exercise'
              : words >= wordGoal ? 'Minimum length reached.' : `${wordGoal - words} words to the minimum.`}</p>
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
    </section></TooltipProvider>
  );
}

export function WritingTaskPrompt({ prompt, image }) {
  return <div className={image ? 'prompt-with-figure' : 'prompt-body'}>
    <div className="prompt-copy">{prompt}</div>
    {image ? <WritingTaskChart key={image} image={image} /> : null}
  </div>;
}

function chartFilename(imageUrl: string) {
  const clean = String(imageUrl || '').split('?')[0].split('/').pop() || 'task-chart.png';
  return clean.includes('.') ? clean : `${clean}.png`;
}

function WritingTaskChart({ image }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const src = retrySrc(image, retry);
  useEffect(() => {
    if (failed || loaded) return undefined;
    const timer = window.setTimeout(() => setFailed(true), 15_000);
    return () => window.clearTimeout(timer);
  }, [failed, loaded, src]);
  return <figure className="prompt-figure" aria-busy={!failed && !loaded}>
    {failed ? <div className="task-chart-error" role="status"><p>The task chart could not load.</p><button type="button" className="btn line" onClick={() => { setFailed(false); setLoaded(false); setRetry(value => value + 1); }}><RotateCcw size={15} aria-hidden="true" />Retry chart</button></div> : <>
      <Dialog.Root>
        <Dialog.Trigger asChild><button type="button" className={`figure-zoom${loaded ? '' : ' is-loading'}`} disabled={!loaded} aria-label="Zoom task chart"><img key={src} src={src} alt="Task chart" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />{loaded ? <span><ZoomIn size={16} aria-hidden="true" /> Zoom</span> : <span className="task-chart-loading"><InlineLoadingState message="Loading chart…" /></span>}</button></Dialog.Trigger>
        <Dialog.Portal><Dialog.Overlay className="chart-dialog-overlay" /><Dialog.Content className="chart-dialog-content"><div className="chart-dialog-head"><Dialog.Title>Task chart</Dialog.Title><Dialog.Close asChild><button type="button" className="btn line icon-btn" aria-label="Close task chart"><X size={20} aria-hidden="true" /></button></Dialog.Close></div><Dialog.Description className="sr-only">Full-size chart for the current writing prompt.</Dialog.Description><div className="chart-dialog-image"><img src={src} alt="Task chart enlarged" onError={() => setFailed(true)} /></div></Dialog.Content></Dialog.Portal>
      </Dialog.Root>
      {loaded ? <div className="task-chart-actions"><a
        className="btn line task-chart-download"
        href={image}
        download={chartFilename(image)}
        onClick={(event) => {
          if (!/^https?:\/\//i.test(image) || image.startsWith(window.location.origin)) return;
          event.preventDefault();
          void fetch(image)
            .then((response) => {
              if (!response.ok) throw new Error('download-failed');
              return response.blob();
            })
            .then((blob) => {
              const blobUrl = URL.createObjectURL(blob);
              const anchor = document.createElement('a');
              anchor.href = blobUrl;
              anchor.download = chartFilename(image);
              anchor.click();
              window.setTimeout(() => URL.revokeObjectURL(blobUrl), 500);
            })
            .catch(() => {
              window.open(image, '_blank', 'noopener');
            });
        }}
      ><Download size={15} aria-hidden="true" />Download chart</a></div> : null}
    </>}
  </figure>;
}
