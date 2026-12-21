import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import { composeEssay, normalizeSections, todaySession } from '../../domain';
import type { WritingQuestion } from '../../domain/state';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useDraftStatus } from '../../context/DraftStatusContext';
import { accountId } from '../../storage/remote';
import { useDraftHistory } from './useDraftHistory';

const DRAFT_STATUS_LABELS: Record<string, string> = {
  unsaved: 'Draft has unsaved changes',
  pending: 'Waiting to save draft...',
  saving: 'Saving draft...',
  failed: 'Draft could not be saved',
};

export function useWritingDeskDraft({
  selected,
  mode,
  fragment,
  owner,
  scope,
  scopeRef,
  mountedRef,
}: {
  selected: WritingQuestion;
  mode: string;
  fragment: boolean;
  owner: string | null;
  scope: string;
  scopeRef: MutableRefObject<string>;
  mountedRef: MutableRefObject<boolean>;
}) {
  const fb = useCoreFieldbook();
  const { draftRevision, draftSaveStatus } = useDraftStatus();

  const [essay, setEssay] = useState(() => fb.writingDraft(selected.id));
  const [sections, setSections] = useState<Record<string, string>>(() => {
    const draft = fb.state.drafts[selected.id];
    return normalizeSections(draft && draft.sections);
  });
  const history = useDraftHistory({ essay, sections });
  const fieldRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const selectionRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (selectionRafRef.current !== null) {
        cancelAnimationFrame(selectionRafRef.current);
        selectionRafRef.current = null;
      }
    };
  }, []);

  const draftSyncRef = useRef({
    drafts: fb.state.drafts,
    writingDraft: fb.writingDraft,
    historyReset: history.reset,
  });
  draftSyncRef.current = {
    drafts: fb.state.drafts,
    writingDraft: fb.writingDraft,
    historyReset: history.reset,
  };

  useEffect(() => {
    const { drafts, writingDraft: readWritingDraft, historyReset } = draftSyncRef.current;
    const draft = drafts[selected.id];
    const nextEssay = readWritingDraft(selected.id);
    const nextSections = normalizeSections(draft && draft.sections);
    setEssay(nextEssay);
    setSections(nextSections);
    historyReset({ essay: nextEssay, sections: nextSections });
  }, [selected.id, mode, draftRevision, owner]);

  const fbStateRef = useRef(fb.state);
  fbStateRef.current = fb.state;
  const {
    plans,
    activePlanId,
    settings,
    sessions,
    errors,
    assessments,
    vocabulary,
    vocabularyStates,
  } = fb.state;
  const writingSessionPlan = useMemo(
    () =>
      todaySession(
        {
          ...fbStateRef.current,
          plans,
          activePlanId,
          settings: { ...fbStateRef.current.settings, planning: settings.planning },
          sessions,
          errors,
          assessments,
          vocabulary,
          vocabularyStates,
        },
        undefined,
        'writing',
      ),
    [
      plans,
      activePlanId,
      settings.planning,
      sessions,
      errors,
      assessments,
      vocabulary,
      vocabularyStates,
    ],
  );
  const dueCorrection = writingSessionPlan.steps.find((step) => step.id === 'correction');
  const correctionSource = dueCorrection
    ? fb.state.sessions.find(
        (session) => session.id === fb.state.errors?.find((error) => error.id === dueCorrection.errorId)?.sourceSessionId,
      )
    : null;
  const correction =
    correctionSource && String(correctionSource.type) === String(selected.type) ? dueCorrection : null;
  const targetErrorIds = [
    ...new Set([
      ...(fb.state.drafts[selected.id]?.targetErrorIds || []),
      ...(correction?.errorId ? [correction.errorId] : []),
    ]),
  ];

  const attempts = useMemo(
    () =>
      fb.state.sessions
        .filter((session) => String(session.questionId) === String(selected.id) && session.essay)
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    [fb.state.sessions, selected.id],
  );

  const composed = fragment ? composeEssay(mode, sections, essay) : essay;
  const words = fb.wordCount(composed);
  const draftStatus = draftSaveStatus(selected.id);
  const draftStatusLabel = DRAFT_STATUS_LABELS[draftStatus] || (words ? 'Draft saved' : 'Autosave enabled');
  const paragraphs = String(composed || '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean).length;

  const persistDraft = (nextEssay: string, nextSections: Record<string, string>) => {
    const text = fragment ? composeEssay(mode, nextSections, nextEssay) : nextEssay;
    fb.setWritingDraft(selected.id, text, { sections: nextSections, practiceMode: mode, targetErrorIds });
    fb.scheduleDraftPersist();
  };

  const onEssayChange = (value: string, target?: HTMLTextAreaElement) => {
    const selection = target
      ? { field: 'essay', start: target.selectionStart ?? value.length, end: target.selectionEnd ?? value.length }
      : null;
    history.push({ essay: value, sections }, { selection, prevText: essay, nextText: value });
    setEssay(value);
    persistDraft(value, sections);
  };

  const onSectionChange = (key: string, value: string, target?: HTMLTextAreaElement) => {
    const prevText = sections[key] || '';
    const selection = target
      ? { field: key, start: target.selectionStart ?? value.length, end: target.selectionEnd ?? value.length }
      : null;
    const next = { ...sections, [key]: value };
    history.push({ essay, sections: next }, { selection, prevText, nextText: value });
    setSections(next);
    persistDraft(essay, next);
  };

  const restore = (direction: 'undo' | 'redo') => {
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

  const keyboardHistory = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent?.isComposing ||
      event.nativeEvent?.keyCode === 229 ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey
    ) {
      return;
    }
    if (event.key.toLowerCase() === 'z') {
      event.preventDefault();
      restore(event.shiftKey ? 'redo' : 'undo');
    } else if (event.key.toLowerCase() === 'y') {
      event.preventDefault();
      restore('redo');
    }
  };

  return {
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
    correction,
    targetErrorIds,
    attempts,
    onEssayChange,
    onSectionChange,
    restore,
    keyboardHistory,
  };
}
