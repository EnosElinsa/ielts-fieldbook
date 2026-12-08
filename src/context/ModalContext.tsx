import { createContext, useContext, useMemo } from 'react';
import { useFieldbook } from './FieldbookContext';

const EMPTY_TOPIC_IDS: string[] = [];

export type ModalName =
  | 'settings'
  | 'save'
  | 'history'
  | 'vocabulary'
  | 'vocabularyImport'
  | 'story'
  | 'backup'
  | 'assessment'
  | null;

export type ModalContextValue = {
  modal: ModalName;
  openModal: (name: string | null) => void;
  closeModal: () => void;
  pendingAttempt: any;
  setPendingAttempt: (value: any) => void;
  pendingBackup: any;
  setPendingBackup: (value: any) => void;
  viewedSession: any;
  setViewedSession: (value: any) => void;
  editingVocabularyId: string | null;
  setEditingVocabularyId: (value: string | null) => void;
  vocabularySeed: any;
  setVocabularySeed: (value: any) => void;
  editingStoryId: string | null;
  setEditingStoryId: (value: string | null) => void;
  storyPresetTopicIds: string[];
  setStoryPresetTopicIds: (value: string[]) => void;
};

export const ModalContext = createContext<ModalContextValue | null>(null);

export function useModal(): ModalContextValue {
  const split = useContext(ModalContext);
  if (split) return split;
  const fb = useFieldbook();
  const storyPresetTopicIds = fb.storyPresetTopicIds ?? EMPTY_TOPIC_IDS;
  return useMemo<ModalContextValue>(
    () => ({
      modal: fb.modal ?? null,
      openModal: fb.openModal,
      closeModal: fb.closeModal,
      pendingAttempt: fb.pendingAttempt ?? null,
      setPendingAttempt: fb.setPendingAttempt,
      pendingBackup: fb.pendingBackup ?? null,
      setPendingBackup: fb.setPendingBackup,
      viewedSession: fb.viewedSession ?? null,
      setViewedSession: fb.setViewedSession,
      editingVocabularyId: fb.editingVocabularyId ?? null,
      setEditingVocabularyId: fb.setEditingVocabularyId,
      vocabularySeed: fb.vocabularySeed ?? null,
      setVocabularySeed: fb.setVocabularySeed,
      editingStoryId: fb.editingStoryId ?? null,
      setEditingStoryId: fb.setEditingStoryId,
      storyPresetTopicIds,
      setStoryPresetTopicIds: fb.setStoryPresetTopicIds,
    }),
    [
      fb.modal,
      fb.openModal,
      fb.closeModal,
      fb.pendingAttempt,
      fb.setPendingAttempt,
      fb.pendingBackup,
      fb.setPendingBackup,
      fb.viewedSession,
      fb.setViewedSession,
      fb.editingVocabularyId,
      fb.setEditingVocabularyId,
      fb.vocabularySeed,
      fb.setVocabularySeed,
      fb.editingStoryId,
      fb.setEditingStoryId,
      storyPresetTopicIds,
      fb.setStoryPresetTopicIds,
    ],
  );
}
