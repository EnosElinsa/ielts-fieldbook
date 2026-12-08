import { lazy, Suspense } from 'react';
import { useModal } from '../context/ModalContext';
import { useSyncStatus } from '../context/SyncStatusContext';
import { useToast } from '../context/ToastContext';
import { accountId } from '../storage/remote';
import { ModalDataBoundary } from './AccountDataBoundary';
import { PanelLoadingState } from './AsyncState';
import { ModalFrame } from './ModalFrame';
import { PageErrorBoundary } from './PageErrorBoundary';
import { SaveFailure } from './SaveFailure';
import { Toast } from './ui';

const SettingsModal = lazy(() => import('../features/modals/SettingsModal').then(m => ({ default: m.SettingsModal })));
const SaveModal = lazy(() => import('../features/modals/SaveModal').then(m => ({ default: m.SaveModal })));
const HistoryModal = lazy(() => import('../features/modals/HistoryModal').then(m => ({ default: m.HistoryModal })));
const VocabularyModal = lazy(() => import('../features/vocabulary/VocabularyModal').then(m => ({ default: m.VocabularyModal })));
const VocabularyImportModal = lazy(() => import('../features/vocabulary/VocabularyImportModal').then(m => ({ default: m.VocabularyImportModal })));
const StoryModal = lazy(() => import('../features/modals/StoryModal').then(m => ({ default: m.StoryModal })));
const BackupModal = lazy(() => import('../features/modals/BackupModal').then(m => ({ default: m.BackupModal })));
const AssessmentImportModal = lazy(() => import('../features/modals/AssessmentImportModal').then(m => ({ default: m.AssessmentImportModal })));
const LegalModal = lazy(() => import('../features/modals/LegalModal').then(m => ({ default: m.LegalModal })));

export function SaveFailureHost() {
  const { saveFailed, saveFailureMessage, saveStatus, retryPendingSave } = useSyncStatus();
  return (
    <SaveFailure
      failed={saveFailed}
      message={saveFailureMessage || undefined}
      saving={saveStatus === 'saving'}
      onRetry={() => void retryPendingSave()}
    />
  );
}

export function ShellModalHost({ legalView, onCloseLegal }: { legalView: string | null; onCloseLegal: () => void }) {
  const { modal, closeModal } = useModal();
  return (
    <PageErrorBoundary
      resetKey={`${accountId()}:${modal}:${legalView}`}
      onDismiss={() => {
        closeModal();
        onCloseLegal();
      }}
    >
      <Suspense
        fallback={
          <ModalFrame
            open={Boolean(modal || legalView)}
            onClose={() => {
              closeModal();
              onCloseLegal();
            }}
            title="Opening dialog"
          >
            <PanelLoadingState variant="form" message="Loading dialog…" />
          </ModalFrame>
        }
      >
        {modal === 'assessment' && (
          <ModalDataBoundary modules={['productive']} title="Import feedback" onClose={() => closeModal()}>
            <AssessmentImportModal />
          </ModalDataBoundary>
        )}
        {legalView && <LegalModal view={legalView} onClose={onCloseLegal} />}
        {modal === 'settings' && <SettingsModal />}
        {modal === 'save' && <SaveModal />}
        {modal === 'history' && (
          <ModalDataBoundary modules={['productive']} title="Attempt" onClose={() => closeModal()}>
            <HistoryModal />
          </ModalDataBoundary>
        )}
        {modal === 'vocabulary' && (
          <ModalDataBoundary modules={['vocabulary']} title="Vocabulary" onClose={() => closeModal()}>
            <VocabularyModal />
          </ModalDataBoundary>
        )}
        {modal === 'vocabularyImport' && (
          <ModalDataBoundary modules={['vocabulary']} title="Import vocabulary" onClose={() => closeModal()}>
            <VocabularyImportModal />
          </ModalDataBoundary>
        )}
        {modal === 'story' && (
          <ModalDataBoundary modules={['productive']} banks={['speaking']} title="Write a story" onClose={() => closeModal()}>
            <StoryModal />
          </ModalDataBoundary>
        )}
        {modal === 'backup' && <BackupModal />}
      </Suspense>
    </PageErrorBoundary>
  );
}

export function ShellToastHost() {
  const { toastMessage, toastVisible, toastRevision } = useToast();
  return <Toast message={toastMessage} visible={toastVisible} revision={toastRevision} />;
}
