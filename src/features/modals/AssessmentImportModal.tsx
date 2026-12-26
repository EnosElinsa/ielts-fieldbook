import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { ModalFrame } from '../../components/ModalFrame';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { accountId } from '../../storage/remote';
import { isBandScore, isUnscoredPronunciation, parseAssessmentFile } from '../../domain/assessment';
import { focusedWriting, normalizedScript } from '../../domain/writingFeedback';


const isSupportedFeedbackFile = (file: File) => {
  const name = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();
  if (/\.(md|markdown|txt)$/i.test(name)) return true;
  return type === 'text/markdown' || type === 'text/plain';
};

type ImportFeedbackResult = {
  invalid?: boolean;
  reason?: string;
  saved?: boolean;
  error?: string;
  assessment?: { id: string } | null;
  duplicate?: boolean;
  updatedPlan?: unknown;
};

export function AssessmentImportModal() {
  const fb = useCoreFieldbook();
  const { modal, closeModal } = useModal();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [filename, setFilename] = useState('pasted-score.md');
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const open = modal === 'assessment';
  useEffect(() => {
    if (!open) setDragging(false);
  }, [open]);

  const preview = useMemo(() => {
    if (!text.trim()) return null;
    try {
      const parsed = parseAssessmentFile(text, filename);
      const looksLikeRequest = /^##\s+Review instructions\s*$/im.test(parsed.rawText || '');
      const missingContent = !parsed.overall && !(parsed.criteria || []).length && !parsed.summary && !parsed.nextExercise;
      const unscoredPronunciation = (parsed.criteria || []).some(item => isUnscoredPronunciation(item.name, item.score));
      const diagnostics: string[] = [];
      const focused = parsed.skill === 'writing' && focusedWriting(parsed.practiceMode, parsed.reviewContractVersion);
      if (parsed.skill === 'writing' && parsed.candidateResponse && parsed.editRows.some(row =>
        !normalizedScript(parsed.candidateResponse).includes(row.original))) {
        diagnostics.push('Some quotes are missing from the candidate response. Only exact matches in the saved script can become corrections.');
      }
      if (looksLikeRequest || missingContent) {
        diagnostics.push('Missing overall score, criteria, or summary. Check that this is completed feedback rather than a request prompt.');
      }
      if (parsed.inventedPronunciation) {
        diagnostics.push('Speaking review is transcript only (no audio attached), so that criterion will be excluded from scored criteria.');
      } else if (unscoredPronunciation) {
        diagnostics.push('Speaking review is unscored (transcript only).');
      }
      return { parsed, focused, diagnostics, parseError: '' };
    } catch (failure) {
      return {
        parsed: null,
        diagnostics: [],
        parseError: failure instanceof Error ? failure.message : 'Could not preview this Markdown feedback.',
      };
    }
  }, [text, filename]);

  const submit = async (content: string, sourceName = filename) => {
    if (busyRef.current) return;
    if (!content.trim()) { setError('Paste feedback or choose a marked feedback file.'); return; }
    const owner = accountId();
    busyRef.current = true; setBusy(true); setError('');
    let result: ImportFeedbackResult;
    try { result = await fb.importFeedback(content, sourceName); }
    catch { if (alive.current && owner === accountId()) setError('Could not import feedback. Your text is still here.'); return; }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
    if (!alive.current || owner !== accountId()) return;
    if (result.invalid) { setError(result.reason || 'Could not import feedback.'); return; }
    if (!result.saved) { setError(`${result.error || 'Could not save feedback to your account.'} Your text is still here. Retry importing.`); return; }
    setError('');
    setText('');
    closeModal();
    fb.navigate(result.assessment ? `/review/${result.assessment.id}` : '/review');
    toast(result.duplicate ? 'This feedback is already saved.' : result.updatedPlan ? 'Feedback imported. Your next practice is ready.' : 'Feedback imported.');
  };
  const readFile = async (file: File) => {
    if (busyRef.current) return;
    if (!isSupportedFeedbackFile(file)) {
      setError('Choose or drop a Markdown (.md) or text (.txt) file.');
      return;
    }
    const owner = accountId();
    busyRef.current = true; setBusy(true); setError('');
    try {
      const content = typeof file.text === 'function'
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? ''));
            reader.onerror = () => reject(new Error('Could not read file'));
            reader.readAsText(file);
          });
      busyRef.current = false;
      if (!alive.current || owner !== accountId()) {
        if (alive.current) setBusy(false);
        return;
      }
      setText(content); setFilename(file.name); setError(''); setBusy(false);
    } catch {
      busyRef.current = false;
      if (alive.current && owner === accountId()) {
        setBusy(false);
        setError('Could not read that file. Choose it again.');
      }
    }
  };
  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (busyRef.current) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) void readFile(file);
  };
  return (
    <ModalFrame
      open={open}
      busy={busy}
      onClose={() => closeModal()}
      header="Feedback"
      title="Import feedback"
      description="Paste the completed Markdown feedback from your marker, or drop a .md or .txt file here."
      footer={<>
        <button className="btn line" type="button" disabled={busy} onClick={() => input.current?.click()}><FileUp size={16} aria-hidden="true" />Choose file</button>
        <button className="btn primary" type="button" disabled={busy} onClick={() => void submit(text)}>{busy ? 'Importing...' : error ? 'Retry import' : 'Import feedback'}</button>
      </>}
    >
      <div
        className={`modal feedback-import-modal${dragging ? ' is-dragging' : ''}`}
        onDragEnter={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
        onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
        onDrop={handleDrop}
      >
        <p className="feedback-drop-hint">{dragging ? 'Drop your feedback file to import it.' : 'Drag and drop a .md or .txt file anywhere in this dialog, or choose a file below.'}</p>
        <input ref={input} type="file" accept=".md,.txt,text/markdown,text/plain" hidden disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void readFile(file); }} />
        <textarea aria-label="Feedback text" className="feedback-paste" disabled={busy} value={text} onChange={(e) => { setText(e.target.value); setError(''); }} placeholder="Paste the completed feedback here…" />
        {preview ? (
          <section className="assessment-preview" aria-label="Feedback preview">
            {preview.parseError ? (
              <p className="assessment-preview-warning">{preview.parseError}</p>
            ) : preview.parsed ? (
              <>
                <div className="assessment-preview-head">
                  <strong>
                    {preview.parsed.skill === 'speaking'
                      ? `Speaking${preview.parsed.part ? ` · Part ${preview.parsed.part}` : ''}`
                      : `Writing${preview.parsed.task ? ` · ${preview.parsed.task}` : ''}`}
                  </strong>
                  {preview.focused ? <span>Focused exercise · No band</span> : <span>Overall band: {preview.parsed.overall || 'Not specified'}</span>}
                </div>
                {(preview.parsed.criteria || []).length > 0 ? (
                  <ul className="assessment-preview-criteria">
                    {preview.parsed.criteria.map((criterion, index) => (
                      <li key={`${criterion.name}-${index}`}>
                        <span>{criterion.name}</span>
                        <strong>
                          {preview.focused && isBandScore(criterion.score) ? 'Focused feedback' : criterion.score}
                          {preview.parsed.inventedPronunciation && /pronunciation/i.test(criterion.name)
                            ? ' (excluded)'
                            : ''}
                        </strong>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {preview.diagnostics.map((item, index) => (
                  <p key={index} className="assessment-preview-warning">{item}</p>
                ))}
              </>
            ) : null}
          </section>
        ) : null}
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
      </div>
    </ModalFrame>
  );
}
