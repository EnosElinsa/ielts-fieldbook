let currentId: string | null = null;
let generation = 0;
let scope = new AbortController();

function replaceScope() {
  const previous = scope;
  scope = new AbortController();
  previous.abort(new DOMException('Account load superseded', 'AbortError'));
}

export function accountId() { return currentId; }
export function accountGeneration() { return generation; }
/** Capture once before starting a read, including all pages of the same read. */
export function accountSignal() { return scope.signal; }
export function setAccountIdentity(id: string | null) {
  if (id === currentId) return;
  currentId = id;
  replaceScope();
}
export function beginAccountLoad() {
  generation += 1;
  replaceScope();
  return generation;
}
export function resetAccountIdentity() {
  currentId = null;
  beginAccountLoad();
}
