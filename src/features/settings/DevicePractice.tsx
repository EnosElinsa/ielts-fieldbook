import { useRef, useState } from 'react';
import { accountId, accountSignal } from '../../storage/accountIdentity';
import { conflictKey, deviceKeys, deviceLimit, downloadDeviceWork, hasDeviceWork } from '../../storage/deviceWork';
import { readExamRecovery } from '../../storage/examRecovery';
import type { previewDevice } from './deviceRestore';
import { SettingsSection } from './SettingsSection';

type Preview = ReturnType<typeof previewDevice>;

function copiesFor(owner: string) {
  try {
    return deviceKeys(owner).filter(k => k.startsWith(conflictKey)).flatMap(k => {
      const row = readExamRecovery<{key: string; data: unknown}>(owner, k);
      return row && typeof row.key === 'string' ? [{ ...row, id: k }] : [];
    });
  } catch { return []; }
}

export function DevicePractice() {
  const owner = accountId();
  const [preview, setPreview] = useState<Preview>();
  const [copies, setCopies] = useState(() => owner ? copiesFor(owner) : []);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const report = (error: unknown) => setMessage(error instanceof Error ? error.message : 'Could not open this package.');
  async function load(file?: File) {
    if (!owner || !file || busy) return;
    const scope = accountSignal();
    setMessage('');
    setPreview(undefined);
    setBusy(true);
    try {
      if (file.size > deviceLimit) throw new Error('Choose a package no larger than 6 MiB.');
      const [text, api] = await Promise.all([file.text(), import('./deviceRestore')]);
      if (!scope.aborted) setPreview(api.previewDevice(text, owner));
    } catch (error) {
      if (!scope.aborted) report(error);
    } finally { if (!scope.aborted) setBusy(false); }
  }
  async function restore() {
    if (!owner || !preview || busy) return;
    setBusy(true);
    try {
      const { applyDevice } = await import('./deviceRestore');
      applyDevice(preview);
      setMessage('Practice restored on this device. Open the lesson to continue. Restored checks are treated as familiar.');
    } catch (error) {
      if (!preview.scope.aborted) report(error);
    } finally {
      if (!preview.scope.aborted) {
        setCopies(copiesFor(owner));
        setPreview(undefined);
        setBusy(false);
      }
    }
  }
  return <SettingsSection title="Practice on this device" description="This private file includes local lessons, timed rewrites and short practice. Download notes keeps just the current lesson. Save recordings separately. Signing out clears device practice.">
    <div className="btn-row">
      <button type="button" className="btn line" disabled={!owner || busy || !hasDeviceWork(owner)} onClick={() => {
        try { if (owner) downloadDeviceWork(owner); } catch (error) { report(error); }
      }}>Download practice package</button>
      <button type="button" className="btn line" disabled={!owner || busy} onClick={() => input.current?.click()}>Preview practice package</button>
      <input hidden type="file" accept=".json,application/json" aria-label="Practice package" ref={input} onChange={event => {
        void load(event.target.files?.[0]);
        event.target.value = '';
      }} />
    </div>
    {message && <p role="status">{message}</p>}
    {preview && <div>
      <p role="status">{preview.added} new · {preview.identical} identical · {preview.conflicts} conflicting · {preview.invalid} unreadable</p>
      <p>Existing work stays in place. Conflicts become separate copies. Unreadable records stay in the file. Only restore files you created for this account.</p>
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={busy || !preview.steps.length} onClick={() => void restore()}>Restore practice</button>
        <button type="button" className="btn line" disabled={busy} onClick={() => setPreview(undefined)}>Cancel</button>
      </div>
    </div>}
    {copies.map(copy => <details key={copy.id} className="device-copy">
      <summary>Separate copy · {copy.key.split(':').slice(2).join(' · ')}</summary>
      <pre>{JSON.stringify(copy.data, null, 2)}</pre>
    </details>)}
  </SettingsSection>;
}
