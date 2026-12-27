import { accountId, accountGeneration } from '../../storage/accountIdentity';

const labels = {
  today: 'today', progress: 'progress', speaking: 'speaking feedback', vocabulary: 'this meaning',
};
type Source = keyof typeof labels;
type Origin = { source:Source; path:string; generation:number; owner:string | null };
const allowed = {
  today: /^\/today$/, progress: /^\/progress$/, speaking: /^\/review\/[^/]+$/,
  vocabulary: /^\/vocabulary\/(?:entry|dictionary)\/[^/]+$/,
};

export function practiceOrigin(source:Source, path:string) {
  return {practiceOrigin:{source,path,owner:accountId(),generation:accountGeneration()}};
}

export function practiceReturn(state: {practiceOrigin?:Origin} | null) {
  const row = state?.practiceOrigin;
  if (!row || !row.owner || row.owner !== accountId() || row.generation !== accountGeneration() ||
    !Object.hasOwn(allowed,row.source) || typeof row.path !== 'string' || row.path.includes('\\') ||
    !allowed[row.source].test(row.path.split(/[?#]/)[0])) return;
  return {path:row.path, label:labels[row.source], state:{vocabularyRestore:true, practiceFocus:row.source}};
}
