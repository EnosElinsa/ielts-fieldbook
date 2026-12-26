import { emptyState } from '../domain/state';
import { accountStoreAvailable, hydrateState, saveState, saveVocabularyImport, saveVocabularySession, loadVocabularyCatalog } from './remote';

export { accountStoreAvailable, hydrateState, saveState, saveVocabularyImport, saveVocabularySession, loadVocabularyCatalog };
export { ensureAccountModule, ensureCompleteAccount, getCollectionStatuses, ensureQuestionBank, subscribeQuestionBank, ensureSpeakingSample } from './remote';
export type { AccountCollection, AccountModule, CollectionStatus, CollectionStatuses, QuestionBankRow, QuestionBankSnapshot } from './remote';

export function loadState() {
  return emptyState();
}

export function readBankCache() {
  return null;
}

export function writeBankCache() {}

export { downloadFile } from './downloadFile';
