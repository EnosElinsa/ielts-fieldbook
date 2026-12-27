import { accountId } from './accountIdentity';
import { downloadFile } from './downloadFile';
import { invalidRecovery, recoverySnapshot } from './examRecovery';

export const deviceLimit = 6 * 1024 * 1024;
export const deviceFormat = 'fieldbook-device-practice';
export const practiceKey = /^(?:guides:v1:[a-z-]+|writing:skills:v1:[a-z-]+|writing:lessons:v1:(?:[12]|[a-z-]+)(?::(?:timed|support))?)$/;
export const conflictKey = 'practice-copy:v1:';

export function deviceKeys(owner: string) {
  if (!owner || accountId() !== owner) throw new Error('Account changed. Open the file again.');
  const prefix = 'fieldbook-exam-recovery-v1:' + owner + ':';
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
    .filter((key): key is string => !!key && key.startsWith(prefix))
    .map(key => key.slice(prefix.length))
    .filter(key => practiceKey.test(key) || key.startsWith(conflictKey)).sort();
}

export function hasDeviceWork(owner: string) {
  try { return deviceKeys(owner).length > 0; }
  catch { return true; }
}

export function deviceFile(owner: string) {
  const records = deviceKeys(owner).map(key => {
    const snapshot = recoverySnapshot(owner, key);
    if (!snapshot || snapshot === invalidRecovery) throw new Error('A device record could not be read. Keep this tab open.');
    return { key, data: snapshot.data };
  });
  if (records.length > 512) throw new Error('Over 512 records. Download individual lessons instead.');
  const file = JSON.stringify({ format: deviceFormat, version: 1, owner, records });
  if (new Blob([file]).size > deviceLimit) throw new Error('This file exceeds 6 MiB. Download individual lessons instead.');
  return file;
}

export function downloadDeviceWork(owner: string) {
  downloadFile('fieldbook-device-practice.json', deviceFile(owner), 'application/json');
}
