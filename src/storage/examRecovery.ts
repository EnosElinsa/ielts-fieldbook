const prefix = 'fieldbook-exam-recovery-v1';
const keyFor = (owner: string, key: string) => `${prefix}:${owner}:${key}`;
export const invalidRecovery = Symbol('invalid-recovery');

export function recoverySnapshot<T>(owner: string | null, key: string): { data: T; raw: string } | null | typeof invalidRecovery {
  if (!owner) return null;
  try {
    const text = localStorage.getItem(keyFor(owner, key));
    if (text === null) return null;
    const raw = JSON.parse(text);
    return raw?.version === 1 && raw.owner === owner && raw.data != null ? { data: raw.data as T, raw: text } : invalidRecovery;
  } catch { return invalidRecovery; }
}

export function inspectExamRecovery<T>(owner: string | null, key: string) {
  const snapshot = recoverySnapshot<T>(owner, key);
  return snapshot === invalidRecovery ? invalidRecovery : snapshot?.data ?? null;
}

export function readExamRecovery<T>(owner: string | null, key: string): T | null {
  const record = inspectExamRecovery<T>(owner, key);
  return record === invalidRecovery ? null : record;
}
/** Read this account's exact recovery scope and its plan/retry child scopes. */
export function readExamRecoveries<T>(owner: string | null, scope: string): T[] {
  if (!owner) return [];
  try {
    const base = keyFor(owner, scope);
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    return keys.flatMap(key => {
      if (!key || (key !== base && !key.startsWith(`${base}:`))) return [];
      const data = readExamRecovery<T>(owner, key.slice(keyFor(owner, '').length));
      return data ? [data] : [];
    });
  } catch { return []; }
}
export function writeExamRecovery<T>(owner: string | null, key: string, data: T, revision?: string): boolean {
  if (!owner) return false;
  try { localStorage.setItem(keyFor(owner, key), JSON.stringify({ version: 1, owner, data, revision, savedAt: new Date().toISOString() })); return true; }
  catch { return false; }
}
export function clearExamRecovery(owner: string | null, key: string): void {
  if (owner) { try { localStorage.removeItem(keyFor(owner, key)); } catch { /* storage unavailable */ } }
}
export function clearAccountExamRecovery(owner: string | null): void {
  if (!owner) return;
  try {
    const accountPrefix = `${prefix}:${owner}:`;
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    keys.filter((key): key is string => !!key && key.startsWith(accountPrefix)).forEach(key => localStorage.removeItem(key));
  } catch { /* storage unavailable */ }
}
