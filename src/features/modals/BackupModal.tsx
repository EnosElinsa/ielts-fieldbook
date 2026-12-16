import { useEffect, useMemo, useRef, useState } from 'react';
import * as FieldbookModule from '../../context/FieldbookContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { migrateState } from '../../domain/state';
import { mergeBackup, validateBackup } from '../../domain/backup';

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}
import { ModalFrame } from '../../components/ModalFrame';
import { SaveFailure } from '../../components/SaveFailure';
import { formatCount } from '../../lib/format';
import { accountId } from '../../storage/remote';
import { ensureLegacyVocabularyIdentities } from '../../domain/vocabulary/identities';

const COUNT_LABELS: readonly [string, string][] = [
  ['sessions', 'Attempts'],
  ['assessments', 'Scores'],
  ['examAttempts', 'Exam attempts'],
  ['intensiveSessions', 'Intensive sessions'],
  ['vocabulary', 'Vocabulary'],
  ['vocabularySessions', 'Vocabulary sessions'],
  ['stories', 'Stories'],
  ['errors', 'Mistakes'],
  ['plans', 'Plans'],
  ['examAnnotations', 'Exam annotations'],
];

export function BackupModal() {
  const fb = useCoreFieldbook();
  const { modal, pendingBackup, setPendingBackup, closeModal } = useModal();
  const { toast } = useToast();
  const open = modal === 'backup';
  const [importSettings, setImportSettings] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const mounted = useRef(true);
  const rollbackDownloadedFor = useRef<unknown>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [legacyReady, setLegacyReady] = useState(0);
  useEffect(() => {
    if (!open || !pendingBackup) return;
    let active = true;
    void ensureLegacyVocabularyIdentities(pendingBackup).then(() => {
      if (active) setLegacyReady(value => value + 1);
    });
    return () => { active = false; };
  }, [open, pendingBackup]);

  useEffect(() => {
    setError('');
    rollbackDownloadedFor.current = null;
  }, [open, pendingBackup]);

  const preview = useMemo(() => {
    if (!pendingBackup) return null;
    const maybeValidate = (fb as { validateBackup?: typeof validateBackup }).validateBackup ?? validateBackup;
    const validation = maybeValidate(pendingBackup) as { valid: boolean; counts?: Record<string, number> };
    if (!validation.valid || !validation.counts) return null;
    const meta = pendingBackup.backupMeta as { origin?: string } | undefined;
    return {
      counts: validation.counts,
      origin: meta && meta.origin,
    };
  }, [pendingBackup, fb, legacyReady]);

  const close = () => {
    if (saving || lock.current) return;
    setPendingBackup(null);
    closeModal();
  };

  const importBackup = async () => {
    const pending = pendingBackup;
    if (!pending || lock.current) return;
    lock.current = true;
    const importOwner = accountId();
    setSaving(true);
    setError('');
    try {
      if (fb.ensureCompleteAccount) await fb.ensureCompleteAccount();
      await ensureLegacyVocabularyIdentities(pending);
      if (!mounted.current || accountId() !== importOwner) return;
      if (rollbackDownloadedFor.current !== pending) {
        fb.downloadFile(
          `ielts-fieldbook-rollback-${fb.dateKey(new Date())}.json`,
          JSON.stringify(fb.persistShape(fb.stateRef.current), null, 2),
          'application/json',
        );
        rollbackDownloadedFor.current = pending;
      }
      const questions = fb.stateRef.current.questions;
      const maybeMerge = (fb as { mergeBackup?: typeof mergeBackup }).mergeBackup ?? mergeBackup;
      const draft = maybeMerge(structuredClone(fb.stateRef.current), migrateState(pending), {
        includeSettings: importSettings,
      });
      if (questions.length) draft.questions = questions;
      let feedback = '';
      const saved = await fb.persistNow(draft, { onError: (message: string) => { feedback = message; } });
      if (!mounted.current || accountId() !== importOwner) return;
      if (!saved) {
        setError(feedback || 'Backup could not be saved. Retry the merge.');
        return;
      }
      setPendingBackup(null);
      closeModal();
      if (draft.questions[0]) fb.setSelectedQuestionId(String(draft.questions[0].id));
      toast('Backup imported. Existing records were kept.');
    } catch {
      if (mounted.current && accountId() === importOwner) {
        setError('Could not load or save the complete account. Your backup is still here. Try again.');
      }
    } finally {
      lock.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <ModalFrame
      open={open}
      title="Import a backup"
      description="Import study records into your account without deleting existing records."
      onClose={close}
      busy={saving}
      footer={<>
        <button className="btn line" type="button" disabled={saving} onClick={close}>Cancel</button>
        <button className="btn primary" type="button" disabled={saving} onClick={() => void importBackup()}>{saving ? 'Saving...' : 'Back up and import'}</button>
      </>}
    >
      {preview ? (
        <>
          {preview.origin ? (
            <p className="backup-origin">
              From <strong>{preview.origin}</strong>
            </p>
          ) : null}
          <dl className="backup-counts" aria-label="Records in this backup">
            {COUNT_LABELS.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{formatCount(preview.counts[key])}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p>Nothing to preview.</p>
      )}
      <label className="check-field import-settings">
        <input type="checkbox" disabled={saving} checked={importSettings} onChange={(e) => setImportSettings(e.target.checked)} />
        Also import study settings
      </label>
      <SaveFailure failed={Boolean(error)} role="alert" message={error} />
    </ModalFrame>
  );
}
