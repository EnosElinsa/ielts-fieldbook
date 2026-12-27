import { useEffect, useMemo, useState } from 'react';
import { ModalFrame } from '../../components/ModalFrame';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useSyncStatus } from '../../context/SyncStatusContext';
import { useDraftStatus } from '../../context/DraftStatusContext';
import { normalizeDraft } from '../../domain/state';
import { wordCount } from '../../domain/utils';
import { formatDate } from '../../lib/format';
import { readDraftRecovery } from '../../storage/recovery';
import { accountSignal } from '../../storage/accountIdentity';
import { downloadFile } from '../../storage/downloadFile';
import { accountId } from '../../storage/remote';

type DraftChoice = 'local' | 'cloud';

type DraftDiffItem = {
  key: string;
  label: string;
  promptText?: string;
  localText: string;
  cloudText: string;
  localWords: number;
  cloudWords: number;
};

type RawDraftShape = {
  text?: string;
  transcript?: string;
  notes?: string;
  part?: string;
  promptText?: string;
  sections?: Record<string, string>;
  responses?: Record<string, RawDraftShape>;
};

function summarizeDraftContent(draft: RawDraftShape): string {
  const parts: string[] = [];
  if (draft.text?.trim()) parts.push(draft.text.trim());
  if (draft.transcript?.trim()) parts.push(draft.transcript.trim());
  if (draft.sections && typeof draft.sections === 'object') {
    const sectionLines = Object.entries(draft.sections)
      .filter(([, value]) => String(value || '').trim())
      .map(([section, value]) => `${section}: ${String(value).trim()}`);
    if (sectionLines.length) parts.push(sectionLines.join('\n'));
  }
  if (draft.notes?.trim()) parts.push(`Notes: ${draft.notes.trim()}`);
  return parts.join('\n\n') || '(Empty)';
}

function draftHasContent(draft: RawDraftShape): boolean {
  return Boolean(
    draft.text?.trim() ||
      draft.transcript?.trim() ||
      draft.notes?.trim() ||
      Object.values(draft.sections || {}).some((value) => String(value || '').trim()),
  );
}


export function DraftRecoveryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const fb = useCoreFieldbook();
  const { saveFailureMessage } = useSyncStatus();
  const [choices, setChoices] = useState<Record<string, DraftChoice>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const owner = accountId();
  const scope = accountSignal();
  const download = () => {
    if (!owner || accountId() !== owner || scope.aborted || !fb.recoveryDrafts) return;
    try {
      const versions = fb.getRecoveryVersions().map(({ id, local, cloud, current, otherLocal }) => ({ id, local, cloud, current, otherLocal }));
      downloadFile('fieldbook-draft-versions.json', JSON.stringify({ versions }, null, 2), 'application/json');
    } catch {
      setError('This browser could not download the drafts. Copy both versions before choosing one.');
    }
  };

  const recoverySavedAt = useMemo(() => {
    if (!open || !fb.recoveryDrafts) return '';
    return readDraftRecovery(accountId())?.savedAt || '';
  }, [open, fb.recoveryDrafts]);

  // Receipts can change independently of the editor value and the core context.
  useDraftStatus();
  const versions = open ? fb.getRecoveryVersions?.() : undefined;
  const pending = versions?.some(row => row.pending);
  const others = versions?.flatMap(row => row.otherLocal || []) || [];
  const items = useMemo<DraftDiffItem[]>(() => {
    const recovery = (fb.recoveryDrafts || {}) as Record<string, RawDraftShape>;
    const cloudDrafts = versions ? Object.fromEntries(versions.map(row => [row.id, row.cloud])) : fb.state.drafts;
    const questions = (fb.state?.questions || []) as { id: string | number; name?: string }[];
    const topics = (fb.state?.speakingTopics || []) as { id: string | number; title?: string }[];

    const titleFor = (id: string) => {
      const q = questions.find((row) => String(row.id) === String(id));
      if (q?.name) return q.name;
      const t = topics.find((row) => String(row.id) === String(id));
      if (t?.title) return t.title;
      return `Draft ${id}`;
    };

    const list: DraftDiffItem[] = [];
    for (const [id, rawLocal] of Object.entries(recovery)) {
      const localDraft = normalizeDraft(rawLocal) as RawDraftShape;
      const cloudDraft = normalizeDraft(cloudDrafts[id]) as RawDraftShape;
      const baseTitle = titleFor(id);
      const localResponses = localDraft.responses && typeof localDraft.responses === 'object' ? localDraft.responses : null;
      const responseEntries = localResponses ? Object.entries(localResponses) : [];

      if (responseEntries.length > 0) {
        for (const [promptKey, rawLocalResp] of responseEntries) {
          const localResp = normalizeDraft(rawLocalResp) as RawDraftShape;
          const cloudResp = normalizeDraft(cloudDraft.responses?.[promptKey]) as RawDraftShape;
          if (!draftHasContent(localResp) && JSON.stringify(localResp) === JSON.stringify(cloudResp)) continue;
          const localText = summarizeDraftContent(localResp);
          const cloudText = summarizeDraftContent(cloudResp);
          const partLabel = localResp.part ? `Part ${localResp.part}` : promptKey;
          list.push({
            key: `${id}::${promptKey}`,
            label: `${baseTitle} · ${partLabel}`,
            promptText: localResp.promptText || undefined,
            localText,
            cloudText,
            localWords: wordCount(localResp.transcript || localResp.text || ''),
            cloudWords: wordCount(cloudResp.transcript || cloudResp.text || ''),
          });
        }
        if (draftHasContent(localDraft)) {
          list.push({
            key: id,
            label: baseTitle,
            localText: summarizeDraftContent(localDraft),
            cloudText: summarizeDraftContent(cloudDraft),
            localWords: wordCount(localDraft.text || localDraft.transcript || ''),
            cloudWords: wordCount(cloudDraft.text || cloudDraft.transcript || ''),
          });
        }
      } else {
        list.push({
          key: id,
          label: baseTitle,
          localText: summarizeDraftContent(localDraft),
          cloudText: summarizeDraftContent(cloudDraft),
          localWords: wordCount(localDraft.text || localDraft.transcript || ''),
          cloudWords: wordCount(cloudDraft.text || cloudDraft.transcript || ''),
        });
      }
    }
    return list;
  }, [fb.recoveryDrafts, fb.state.drafts, fb.state?.questions, fb.state?.speakingTopics, versions]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setChoices({});
  }, [open, fb.recoveryDrafts]);

  const resolve = async (resolution: boolean | Record<string, DraftChoice>) => {
    if (saving || scope.aborted || owner !== accountId() || pending) return;
    setSaving(true);
    setError('');
    try {
      const ok = await Promise.resolve(fb.resolveDraftRecovery(resolution));
      if (scope.aborted || owner !== accountId()) return;
      if (ok === false) {
        setError(saveFailureMessage || 'Could not save restored drafts. Your local recovery is kept so you can retry.');
        return;
      }
      onClose();
    } catch {
      setError('Could not save restored drafts. Your local recovery is kept so you can retry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      title="Review unsaved drafts"
      description="Compare drafts stored in this browser against your cloud workspace before deciding which version to keep."
      size="lg"
      busy={saving}
      footer={
        <>
          <button type="button" className="btn line" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn line" disabled={saving || pending || !items.length} onClick={() => void resolve(false)}>
            Keep cloud
          </button>
          <button type="button" className="btn line" disabled={saving || pending || !items.length} onClick={() => void resolve(true)}>
            Restore all
          </button>
          <button type="button" className="btn primary" disabled={saving || pending || !items.length} onClick={() => void resolve(Object.fromEntries(items.map(item => [item.key, choices[item.key] || 'local'])))}>
            {saving ? 'Saving…' : 'Apply choices'}
          </button>
        </>
      }
    >
      <div className="draft-recovery-modal">
        {items.length > 0 && <p className="file-hint">
          Save a private copy before choosing one. The file contains your answers and any newer edits.{' '}
          <button type="button" className="btn line" disabled={saving} onClick={download}>Download both versions</button>
        </p>}
        {pending && <div className="save-failure" role="alert">
          <span>You edited this draft after opening the workspace. Download a copy before reloading. Save the current draft before applying older versions.</span>
        </div>}
        {others.length > 0 && <p className="file-hint" role="status">
          Additional local copies are included in the download. Your choice applies only to the copies shown below. Review remaining copies separately.
        </p>}
        {versions?.map(({ id, current }) => current && <section key={id} className="draft-recovery-card">
          <strong>Current editor · {items.find(item => item.key === id || item.key.startsWith(id + '::'))?.label}</strong>
          <pre className="draft-recovery-text">{summarizeDraftContent(current)}</pre>
          {Object.entries(current.responses || {}).map(([key, response]) => <pre className="draft-recovery-text" key={key}>
            {response.promptText} {summarizeDraftContent(response)}
          </pre>)}
        </section>)}
        {recoverySavedAt ? (
          <p className="file-hint draft-recovery-snapshot">
            Local browser snapshot saved {formatDate(recoverySavedAt, true)}.
          </p>
        ) : null}
        {error ? (
          <div className="save-failure" role="alert">
            <span>{error}</span>
          </div>
        ) : null}
        {items.length === 0 ? (
          <p className="empty">No differing local drafts remain.</p>
        ) : (
          items.map((item) => {
            const selected = choices[item.key] || 'local';
            return (
              <section
                key={item.key}
                aria-label={item.label}
                className="draft-recovery-card"
              >
                <header className="draft-recovery-head">
                  <div className="draft-recovery-title">
                    <strong>{item.label}</strong>
                    {item.promptText ? <p className="file-hint draft-recovery-prompt">{item.promptText}</p> : null}
                  </div>
                  <div className="btn-row" role="group" aria-label={`Version choice for ${item.label}`}>
                    <button
                      type="button"
                      className={`btn ${selected === 'local' ? 'primary' : 'line'}`}
                      aria-pressed={selected === 'local'}
                      disabled={saving}
                      onClick={() => setChoices((prev) => ({ ...prev, [item.key]: 'local' }))}
                    >
                      Keep local
                    </button>
                    <button
                      type="button"
                      className={`btn ${selected === 'cloud' ? 'primary' : 'line'}`}
                      aria-pressed={selected === 'cloud'}
                      disabled={saving}
                      onClick={() => setChoices((prev) => ({ ...prev, [item.key]: 'cloud' }))}
                    >
                      Keep cloud
                    </button>
                  </div>
                </header>
                <div className="draft-recovery-panes">
                  <div className="draft-recovery-pane is-local">
                    <div className="draft-recovery-pane-head">
                      <span>Local draft (this browser)</span>
                      <span>{item.localWords} {item.localWords === 1 ? 'word' : 'words'}</span>
                    </div>
                    <pre className="draft-recovery-text">
                      {item.localText}
                    </pre>
                  </div>
                  <div className="draft-recovery-pane is-cloud">
                    <div className="draft-recovery-pane-head">
                      <span>Last confirmed cloud draft</span>
                      <span>{item.cloudWords} {item.cloudWords === 1 ? 'word' : 'words'}</span>
                    </div>
                    <pre className="draft-recovery-text">
                      {item.cloudText}
                    </pre>
                  </div>
                </div>
              </section>
            );
          })
        )}
      </div>
    </ModalFrame>
  );
}
