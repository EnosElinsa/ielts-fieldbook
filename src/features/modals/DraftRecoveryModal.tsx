import { useEffect, useMemo, useState } from 'react';
import { ModalFrame } from '../../components/ModalFrame';
import { useFieldbook } from '../../context/FieldbookContext';
import { normalizeDraft } from '../../domain/state';
import { wordCount } from '../../domain/utils';
import { formatDate } from '../../lib/format';
import { readDraftRecovery } from '../../storage/recovery';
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
  const fb = useFieldbook();
  const [choices, setChoices] = useState<Record<string, DraftChoice>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const recoverySavedAt = useMemo(() => {
    if (!open) return '';
    return readDraftRecovery(accountId())?.savedAt || '';
  }, [open, fb.recoveryDrafts]);

  const items = useMemo<DraftDiffItem[]>(() => {
    const recovery = (fb.recoveryDrafts || {}) as Record<string, RawDraftShape>;
    const cloudDrafts = ((fb.state?.drafts || {}) as Record<string, RawDraftShape>);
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
  }, [fb.recoveryDrafts, fb.state?.drafts, fb.state?.questions, fb.state?.speakingTopics]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setChoices((current) => {
      const next: Record<string, DraftChoice> = {};
      for (const item of items) {
        next[item.key] = current[item.key] || 'local';
      }
      return next;
    });
  }, [open, items]);

  const resolve = async (resolution: boolean | Record<string, DraftChoice>) => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const ok = await Promise.resolve(fb.resolveDraftRecovery(resolution));
      if (ok === false) {
        setError(fb.saveFailureMessage || 'Could not save restored drafts. Your local recovery is kept so you can retry.');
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
          <button type="button" className="btn line" disabled={saving || !items.length} onClick={() => void resolve(false)}>
            Keep cloud
          </button>
          <button type="button" className="btn line" disabled={saving || !items.length} onClick={() => void resolve(true)}>
            Restore all
          </button>
          <button type="button" className="btn primary" disabled={saving || !items.length} onClick={() => void resolve(choices)}>
            {saving ? 'Saving…' : 'Apply choices'}
          </button>
        </>
      }
    >
      <div className="draft-recovery-modal" style={{ display: 'grid', gap: '16px' }}>
        {recoverySavedAt ? (
          <p className="file-hint" style={{ margin: 0 }}>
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
                style={{
                  border: '1px solid var(--rule)',
                  borderRadius: '8px',
                  padding: '14px',
                  display: 'grid',
                  gap: '10px',
                }}
              >
                <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <div>
                    <strong>{item.label}</strong>
                    {item.promptText ? <p className="file-hint" style={{ margin: '4px 0 0' }}>{item.promptText}</p> : null}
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
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                  <div style={{ border: '1px solid var(--rule)', borderRadius: '6px', padding: '10px', background: 'var(--surface-soft)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--muted)', marginBottom: '6px' }}>
                      <span>Local draft (this browser)</span>
                      <span>{item.localWords} {item.localWords === 1 ? 'word' : 'words'}</span>
                    </div>
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '13px', maxHeight: '160px', overflow: 'auto' }}>
                      {item.localText}
                    </pre>
                  </div>
                  <div style={{ border: '1px solid var(--rule)', borderRadius: '6px', padding: '10px', background: 'var(--sheet)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--muted)', marginBottom: '6px' }}>
                      <span>Cloud draft (account)</span>
                      <span>{item.cloudWords} {item.cloudWords === 1 ? 'word' : 'words'}</span>
                    </div>
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '13px', maxHeight: '160px', overflow: 'auto' }}>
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
