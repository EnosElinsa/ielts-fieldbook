import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Download, Eye, Upload } from "lucide-react";
import { useCoreFieldbook } from "../../context/useCoreFieldbook";
import { useModal } from "../../context/ModalContext";
import { useToast } from "../../context/ToastContext";
import type { StudyState } from "../../domain/state";
import { accountId } from "../../storage/remote";
import { ModalFrame } from "../../components/ModalFrame";
import {
  mergeVocabularyImport,
  parseVocabularyImport,
  previewVocabularyImport,
} from "../../domain/vocabulary/import";
import "../../styles/vocabulary.css";

type ParsedBatch = ReturnType<typeof parseVocabularyImport>;
type ImportReport = ReturnType<typeof previewVocabularyImport>;
type ImportCountKey = 'matched' | 'imported' | 'duplicated' | 'missingEnrichment' | 'manualReviewRequired' | 'invalid';
type ImportPreviewItem = {
  id?: string;
  term?: string;
  word?: string;
  status?: string;
  manualStatus?: string;
};
type ImportPreviewReport = Omit<Partial<ImportReport>, 'warnings'> & {
  counts?: Partial<Record<ImportCountKey, number>>;
  warnings?: Array<string | { reason?: string; message?: string }>;
};
type MergeVocabularyResult = Omit<ImportPreviewReport, 'invalid'> & {
  invalid?: boolean | number;
  reason?: string;
  batchId?: string;
  batch?: { id?: string };
};
type ImportPreviewBatch = ParsedBatch & {
  id?: string;
  entries?: ImportPreviewItem[];
  records?: Array<ImportPreviewItem & { [key: string]: unknown }>;
};
type ImportPreviewState = {
  batch: ImportPreviewBatch;
  report: ImportPreviewReport;
};

const SAMPLE_VOCABULARY_CSV = [
  "term,meaning,example,pos,tags,definition,collocations",
  'resilient,able to recover quickly from difficulties,"Coastal cities need resilient infrastructure to handle extreme weather.",adjective,"ielts;environment","Able to withstand or recover quickly from difficult conditions.","resilient economy;resilient infrastructure"',
  'mitigate,make something less severe or painful,"Public transport investment can help mitigate urban congestion.",verb,"ielts;policy","To make something less harmful, unpleasant, or severe.","mitigate risk;mitigate the impact"',
].join("\n");

export function VocabularyImportModal() {
  const fb = useCoreFieldbook();
  const { modal, closeModal } = useModal();
  const { toast } = useToast();
  const open = modal === "vocabularyImport";
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("vocabulary.csv");
  const [preview, setPreview] = useState<ImportPreviewState | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef<{ draft: StudyState; batchId: string; owner: string | null } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) {
      setText("");
      setFilename("vocabulary.csv");
      setPreview(null);
      setError("");
      setSaving(false);
      lock.current = false;
      pending.current = null;
    }
  }, [open]);
  const resetPreview = () => {
    setPreview(null);
    setError("");
    pending.current = null;
  };
  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (lock.current || saving || !file) return;
    resetPreview();
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Choose a CSV vocabulary file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Choose a file smaller than 10 MB.");
      return;
    }
    const readOwner = accountId();
    try {
      const content = await file.text();
      if (!mounted.current || accountId() !== readOwner) return;
      setText(content);
      setFilename(file.name);
    } catch {
      if (mounted.current && accountId() === readOwner) {
        setError("The selected file could not be read.");
      }
    }
  };
  const inspect = () => {
    setError("");
    pending.current = null;
    if (/^\s*[[{]/.test(text)) {
      setPreview(null);
      setError('Paste CSV vocabulary data.');
      return;
    }
    try {
      const parsed = parseVocabularyImport(text, "csv") as ImportPreviewBatch & {
        valid?: boolean;
        reason?: string;
        batch?: ImportPreviewBatch;
      };
      if (parsed.valid === false) {
        setPreview(null);
        setError(
          parsed.reason || "This file is not a supported vocabulary export.",
        );
        return;
      }
      const batch = parsed.batch || parsed;
      const report = previewVocabularyImport(fb.stateRef.current, batch) as ImportPreviewReport;
      setPreview({ batch, report });
    } catch (failure) {
      setPreview(null);
      setError(
        failure instanceof Error
          ? failure.message
          : "This file is not a supported vocabulary export.",
      );
    }
  };
  const commit = async () => {
    if (!preview || lock.current || saving) return;
    lock.current = true;
    setSaving(true);
    setError("");
    const saveOwner = accountId();
    try {
      if (pending.current && pending.current.owner !== saveOwner) {
        pending.current = null;
      }
      if (!pending.current) {
        const draft = structuredClone(fb.stateRef.current);
        const previousIds = new Set(
          (draft.vocabularyImportBatches || []).map((batch) => batch.id),
        );
        const result = mergeVocabularyImport(draft, preview.batch) as unknown as MergeVocabularyResult;
        if (result?.invalid === true) {
          setError(result.reason || "Import validation failed.");
          return;
        }
        const inserted = (draft.vocabularyImportBatches || []).find(
          (batch) => !previousIds.has(batch.id),
        );
        const batchId =
          preview.batch.id ||
          result?.batchId ||
          result?.batch?.id ||
          inserted?.id;
        if (!batchId) {
          setError("This export has already been imported.");
          return;
        }
        pending.current = { draft, batchId, owner: saveOwner };
      }
      let feedback = '';
      const ok = await fb.persistVocabularyImport(
        pending.current.draft,
        pending.current.batchId,
        { onError: message => { feedback = message; } },
      );
      if (!mounted.current || accountId() !== saveOwner) return;
      if (ok) {
        closeModal();
        toast("Vocabulary import saved.");
        pending.current = null;
      } else {
        setError(`${feedback || 'Import could not be saved.'} Retry to save this same batch.`);
      }
    } catch (failure) {
      if (mounted.current && accountId() === saveOwner) {
        setError(
          failure instanceof Error
            ? failure.message
            : "Import could not be saved. Retry to save this same batch.",
        );
      }
    } finally {
      lock.current = false;
      if (mounted.current) setSaving(false);
    }
  };
  const downloadSampleCsv = () => {
    const sampleFilename = "vocabulary-sample.csv";
    const mime = "text/csv;charset=utf-8";
    if (typeof fb.downloadFile === "function") {
      fb.downloadFile(sampleFilename, SAMPLE_VOCABULARY_CSV, mime);
      return;
    }
    const url = URL.createObjectURL(new Blob([SAMPLE_VOCABULARY_CSV], { type: mime }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = sampleFilename;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 500);
  };
  const counts: Partial<Record<ImportCountKey, number>> = preview?.report?.counts || preview?.report || {};
  const reportFields: ReadonlyArray<readonly [ImportCountKey, string]> = [
    ["matched", "Matched entries"],
    ["imported", "New entries"],
    ["duplicated", "Duplicates"],
    ["missingEnrichment", "Enrichment pending"],
    ["manualReviewRequired", "Manual review"],
    ["invalid", "Invalid records"],
  ];
  return (
    <ModalFrame
      open={open}
      title="Import vocabulary"
      description="Choose a CSV file or paste its contents, then preview before importing."
      busy={saving}
      onClose={() => {
        if (!saving) closeModal();
      }}
      footer={<>
        <button
          className="btn line"
          type="button"
          disabled={saving}
          onClick={() => closeModal()}
        >
          Cancel
        </button>
        <button
          className="btn primary"
          type="button"
          disabled={!preview || saving}
          onClick={commit}
        >
          <Upload size={16} aria-hidden="true" />
          {saving
            ? "Saving import..."
            : error && pending.current
              ? "Retry import"
              : "Import vocabulary"}
        </button>
      </>}
    >
      <div className="vocabulary-import-body">
        <div className="vocabulary-csv-guide">
          <div className="vocabulary-csv-guide-head">
            <strong>CSV column guide</strong>
            <button
              type="button"
              className="btn line"
              disabled={saving}
              onClick={downloadSampleCsv}
            >
              <Download size={15} aria-hidden="true" />
              Download sample CSV
            </button>
          </div>
          <p className="vocabulary-csv-columns">
            Required: <code>term</code>. Optional: <code>meaning</code>, <code>example</code>, <code>pos</code>, <code>tags</code>, <code>definition</code>, <code>collocations</code>.
          </p>
        </div>
        <div className="vocabulary-import-file">
          <label htmlFor="vocabulary-import-file" className="vocabulary-import-label">CSV vocabulary file</label>
          <input
            ref={fileInput}
            id="vocabulary-import-file"
            type="file"
            accept=".csv,text/csv"
            hidden
            disabled={saving}
            onChange={readFile}
          />
          <div className="vocabulary-file-picker"><button type="button" className="btn line" disabled={saving} onClick={()=>fileInput.current?.click()}><Upload size={15} aria-hidden="true" />{text ? 'Change file' : 'Choose file'}</button><span aria-live="polite">{text ? filename : 'No file selected'}</span></div>
        </div>
        <label htmlFor="vocabulary-import-text" className="vocabulary-import-label">CSV contents</label>
        <textarea
          id="vocabulary-import-text"
          className="vocabulary-import-text"
          value={text}
          disabled={saving}
          onChange={(event) => {
            setText(event.target.value);
            resetPreview();
          }}
          spellCheck={false}
        />
        <div className="actions">
          <button
            className="btn line"
            type="button"
            disabled={!text.trim() || saving}
            onClick={inspect}
          >
            <Eye size={16} aria-hidden="true" />
            Preview import
          </button>
        </div>
        {preview ? (
          <>
            <div className="vocabulary-import-report">
              {reportFields.map(([key, title]) => (
                <div key={key}>
                  {title}
                  <strong>{counts[key] || 0}</strong>
                </div>
              ))}
            </div>
            {preview.report?.warnings?.length ? (
              <div className="vocabulary-import-footnote">
                {preview.report.warnings.map((warning, index) => (
                  <p key={index}>
                    {typeof warning === "string"
                      ? warning
                      : warning.reason || warning.message}
                  </p>
                ))}
              </div>
            ) : null}
            <div className="vocabulary-import-preview">
              {(preview.batch.entries || preview.batch.records || [])
                .slice(0, 12)
                .map((item, index) => (
                  <div key={item.id || index}>
                    <strong>
                      {item.term || item.word || "Unmatched record"}
                    </strong>
                    <span>{item.status || item.manualStatus || ""}</span>
                  </div>
                ))}
            </div>
          </>
        ) : null}
        {error ? (
          <p role="alert" className="vocabulary-error">
            {error}
          </p>
        ) : null}
      </div>
    </ModalFrame>
  );
}
