import { createContext, useContext, useMemo, type Context } from 'react';
import type { Attempt, SpeakingTopic, WritingQuestion } from '../domain/state';
import type { VocabularyEntry, VocabularySense, VocabularySkill, VocabularySource } from '../domain/vocabulary/types';
import * as FieldbookModule from './FieldbookContext';
import type { FieldbookContextValue } from './FieldbookContext';

const EMPTY_TOPIC_IDS: string[] = [];
const NOOP = () => {};
const NULL_FIELDBOOK_CONTEXT = createContext<Partial<FieldbookContextValue> | null>(null);

function readFieldbookContext(): Context<Partial<FieldbookContextValue> | null> | undefined {
  try {
    return 'FieldbookContext' in FieldbookModule
      ? (FieldbookModule as { FieldbookContext?: Context<Partial<FieldbookContextValue> | null> }).FieldbookContext
      : undefined;
  } catch {
    return undefined;
  }
}

function readFallbackFieldbook(): Partial<FieldbookContextValue> {
  let reader: (() => Partial<FieldbookContextValue>) | undefined;
  try {
    reader = 'useFieldbook' in FieldbookModule
      ? (FieldbookModule as { useFieldbook?: () => Partial<FieldbookContextValue> }).useFieldbook
      : undefined;
  } catch {
    reader = undefined;
  }
  if (typeof reader !== 'function') {
    throw new Error('useFieldbook requires FieldbookProvider');
  }
  return reader();
}

export type ModalName =
  | 'save'
  | 'history'
  | 'vocabulary'
  | 'vocabularyImport'
  | 'story'
  | 'backup'
  | 'assessment'
  | null;

export type PendingAttempt = {
  id: string;
  question: WritingQuestion | SpeakingTopic;
  essay: string;
  sections?: Record<string, string>;
  parentSessionId?: string | null;
  planId?: string | null;
  keepPracticeNotes?: boolean;
  skill: 'writing' | 'speaking';
  part?: string;
  notes?: string;
  owner?: string | null;
  audioId?: string | null;
  audioAssessed?: boolean;
  promptKey?: string;
  promptText?: string;
  promptIndex?: number;
  reviewErrorId?: string | null;
  practiceMode?: string;
  targetErrorIds?: string[];
};

export type PendingBackup = Record<string, unknown> & {
  backupMeta?: { origin?: string };
};

export type VocabularySeed = Omit<Partial<VocabularyEntry>, 'tags'> & {
  tags?: string[] | string;
  skill?: VocabularySkill | string;
  sourceId?: string;
  sourceType?: VocabularySource['type'] | string;
  context?: string;
  sessionId?: string;
  source?: string;
  editSense?: VocabularySense;
};

export type ModalContextValue = {
  modal: ModalName;
  openModal: (name: string | null) => void;
  closeModal: () => void;
  pendingAttempt: PendingAttempt | null;
  setPendingAttempt: (value: PendingAttempt | null) => void;
  pendingBackup: PendingBackup | null;
  setPendingBackup: (value: PendingBackup | null) => void;
  viewedSession: Attempt | null;
  setViewedSession: (value: Attempt | (Partial<Attempt> & { id: string; name: string }) | null) => void;
  editingVocabularyId: string | null;
  setEditingVocabularyId: (value: string | null) => void;
  vocabularySeed: VocabularySeed | null;
  setVocabularySeed: (value: VocabularySeed | null) => void;
  editingStoryId: string | null;
  setEditingStoryId: (value: string | null) => void;
  storyPresetTopicIds: string[];
  setStoryPresetTopicIds: (value: string[]) => void;
};

export const ModalContext = createContext<ModalContextValue | null>(null);

export function useModal(): ModalContextValue {
  const split = useContext(ModalContext);
  const FieldbookCtx = readFieldbookContext();
  const fallbackCtx = useContext(split || !FieldbookCtx ? NULL_FIELDBOOK_CONTEXT : FieldbookCtx);
  let fb: Partial<FieldbookContextValue> | null = null;
  if (!split) {
    if (fallbackCtx) fb = fallbackCtx;
    else if (FieldbookCtx) throw new Error('useFieldbook requires FieldbookProvider');
    else fb = readFallbackFieldbook();
  }
  const modal = fb?.modal ?? null;
  const openModal = fb?.openModal ?? NOOP;
  const closeModal = fb?.closeModal ?? NOOP;
  const pendingAttempt = fb?.pendingAttempt ?? null;
  const setPendingAttempt = fb?.setPendingAttempt ?? NOOP;
  const pendingBackup = fb?.pendingBackup ?? null;
  const setPendingBackup = fb?.setPendingBackup ?? NOOP;
  const viewedSession = fb?.viewedSession ?? null;
  const setViewedSession = fb?.setViewedSession ?? NOOP;
  const editingVocabularyId = fb?.editingVocabularyId ?? null;
  const setEditingVocabularyId = fb?.setEditingVocabularyId ?? NOOP;
  const vocabularySeed = fb?.vocabularySeed ?? null;
  const setVocabularySeed = fb?.setVocabularySeed ?? NOOP;
  const editingStoryId = fb?.editingStoryId ?? null;
  const setEditingStoryId = fb?.setEditingStoryId ?? NOOP;
  const storyPresetTopicIds = fb?.storyPresetTopicIds ?? EMPTY_TOPIC_IDS;
  const setStoryPresetTopicIds = fb?.setStoryPresetTopicIds ?? NOOP;
  const fallbackValue = useMemo<ModalContextValue>(
    () => ({
      modal,
      openModal,
      closeModal,
      pendingAttempt,
      setPendingAttempt,
      pendingBackup,
      setPendingBackup,
      viewedSession,
      setViewedSession,
      editingVocabularyId,
      setEditingVocabularyId,
      vocabularySeed,
      setVocabularySeed,
      editingStoryId,
      setEditingStoryId,
      storyPresetTopicIds,
      setStoryPresetTopicIds,
    }),
    [
      modal,
      openModal,
      closeModal,
      pendingAttempt,
      setPendingAttempt,
      pendingBackup,
      setPendingBackup,
      viewedSession,
      setViewedSession,
      editingVocabularyId,
      setEditingVocabularyId,
      vocabularySeed,
      setVocabularySeed,
      editingStoryId,
      setEditingStoryId,
      storyPresetTopicIds,
      setStoryPresetTopicIds,
    ],
  );
  return split ?? fallbackValue;
}
