import { emptyState } from '../domain/state';
import { accountStoreAvailable, hydrateState, saveState, saveVocabularyImport, saveVocabularySession, loadVocabularyCatalog } from './remote';

export const STORE_KEY = 'ielts-writing-fieldbook';

export { accountStoreAvailable, hydrateState, saveState, saveVocabularyImport, saveVocabularySession, loadVocabularyCatalog };
export { ensureAccountModule, ensureCompleteAccount, getCollectionStatuses, ensureQuestionBank, subscribeQuestionBank, ensureSpeakingSample } from './remote';
export type { AccountCollection, AccountModule, CollectionStatus, CollectionStatuses, QuestionBankRow, QuestionBankSnapshot } from './remote';

export function loadState() {
  return emptyState();
}

export function readBankCache() {
  return null;
}

export function applyBankCache() {}

export function writeBankCache() {}

export function downloadFile(name: string, text: BlobPart, mime?: string) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' }));
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 500);
}
