// @ts-nocheck
import { useEffect, useId, useRef, useState } from "react";
import { Save } from "lucide-react";
import * as FieldbookModule from "../../context/FieldbookContext";
import { useModal } from "../../context/ModalContext";
import { useToast } from "../../context/ToastContext";
import * as remoteModule from "../../storage/remote";
import { accountId } from "../../storage/remote";
import { ModalFrame } from "../../components/ModalFrame";
import { useConfirmationDialog } from "../../components/useConfirmationDialog";
import { FilterMenu } from "../../components/ui";
import {
  addVocabularyItem,
  updateVocabularyItem,
} from "../../domain/vocabulary";
import "../../styles/vocabulary.css";
import { VocabularyCollectionDialog } from './VocabularyCollectionDialog';

/** The meaning the learner chose to edit is the one displayed, which is not always senses[0]. */
function editedSenseOf(editing, seed) {
  const displayed = editing && seed?.id === editing.id ? seed.editSense : undefined;
  return displayed?.id ? displayed : editing?.senses?.[0];
}

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

function cloneVocabularyModalScope<T extends Record<string, any>>(state: T): T {
  let remoteClone: typeof remoteModule.cloneCollections | undefined;
  try {
    remoteClone = 'cloneCollections' in remoteModule ? remoteModule.cloneCollections : undefined;
  } catch {
    remoteClone = undefined;
  }
  if (remoteClone) return remoteClone(state, ['vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'wordbookProgress']);
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
  for (const key of ['vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'wordbookProgress']) {
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      Object.defineProperty(next, key, {
        value: structuredClone(state[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return next;
}

export function VocabularyModal() {
  const modalId = useId();
  const fb = useCoreFieldbook();
  const { modal, editingVocabularyId, vocabularySeed, setEditingVocabularyId, setVocabularySeed, closeModal } = useModal();
  const { toast } = useToast();
  const open = modal === "vocabulary";
  const [form, setForm] = useState({
    term: "",
    category: "word",
    meaning: "",
    example: "",
    tags: "",
    skill: "",
    pos: "",
    collocations: "",
    usage: "",
    synonyms: "",
    antonyms: "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [initialSnapshot, setInitialSnapshot] = useState<{ key: string; json: string } | null>(null);
  const lock = useRef(false);
  const mounted = useRef(true);
  const { confirm, dialog } = useConfirmationDialog(`${accountId()}:${editingVocabularyId || "edit"}:vocabulary`);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const editing = (fb.state.vocabulary || []).find(
    (item) => item.id === editingVocabularyId,
  );
  const sourceQuote = (editing || vocabularySeed)?.sources?.filter(source => source.exam?.quote).map(source => source.exam.quote).join(' ');
  useEffect(() => {
    if (!open) return;
    const item = editing || vocabularySeed || {};
    const sense = (editing ? editedSenseOf(editing, vocabularySeed) : item.senses?.[0]) || {};
    const nextForm = {
      term: item.term || "",
      category: item.category || "word",
      meaning: sense.definition || item.meaning || "",
      example: sense.example || item.example || "",
      tags: Array.isArray(item.tags) ? item.tags.join("; ") : item.tags || "",
      skill:
        item.sources?.find((source) => source.skill)?.skill || item.skill || "",
      pos: sense.pos || "",
      collocations: (sense.collocations || []).join("; "),
      usage: Array.isArray(sense.usage)
        ? sense.usage.join("; ")
        : sense.usage || "",
      synonyms: (sense.synonyms || [])
        .map((value) => (typeof value === "string" ? value : value.term))
        .join("; "),
      antonyms: (sense.antonyms || [])
        .map((value) => (typeof value === "string" ? value : value.term))
        .join("; "),
    };
    setForm(nextForm);
    setInitialSnapshot({ key: `${editingVocabularyId || ""}:${open}`, json: JSON.stringify(nextForm) });
    setError("");
    lock.current = false;
    setSaving(false);
  }, [open, editingVocabularyId, vocabularySeed]);
  const change = (key, value) =>
    setForm((current) => ({ ...current, [key]: value }));
  const split = (value) =>
    value
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean);
  const save = async (event) => {
    event.preventDefault();
    if (lock.current || saving) return;
    if (!form.term.trim()) {
      setError("Enter a word, phrase, or sentence pattern.");
      return;
    }
    lock.current = true;
    setSaving(true);
    setError("");
    const saveOwner = accountId();
    const draft = cloneVocabularyModalScope(fb.stateRef.current);
    const original = editing || vocabularySeed || {};
    const target = editing ? editedSenseOf(editing, vocabularySeed) : undefined;
    const storedTarget = target ? (original.senses || []).find((sense) => sense.id === target.id) : undefined;
    // A displayed meaning absent from the saved entry is added under its own id.
    const addDisplayed = Boolean(target && !storedTarget);
    const editsFirst = !target || (original.senses || [])[0]?.id === target.id;
    const firstSense = (editing ? storedTarget || target : original.senses?.[0]) || {};
    const sourceSkill = form.skill;
    const normalizedCollocations = split(form.collocations);
    const normalizedSynonyms = split(form.synonyms);
    const normalizedAntonyms = split(form.antonyms);
    const normalizedUsage = form.usage.trim();
    const contentChanged = Boolean(
      editing && (
        form.meaning.trim() !== (firstSense.definition || '').trim() ||
        form.example.trim() !== (firstSense.example || '').trim() ||
        form.pos !== (firstSense.pos || '') ||
        (normalizedCollocations.length > 0 || firstSense.collocations !== undefined) && JSON.stringify(normalizedCollocations) !== JSON.stringify(firstSense.collocations || []) ||
        (normalizedUsage.length > 0 || firstSense.usage !== undefined) && normalizedUsage !== (Array.isArray(firstSense.usage) ? firstSense.usage.join('; ') : firstSense.usage || '').trim() ||
        (normalizedSynonyms.length > 0 || firstSense.synonyms !== undefined) && JSON.stringify(normalizedSynonyms) !== JSON.stringify((firstSense.synonyms || []).map(v => typeof v === 'string' ? v : v.term)) ||
        (normalizedAntonyms.length > 0 || firstSense.antonyms !== undefined) && JSON.stringify(normalizedAntonyms) !== JSON.stringify((firstSense.antonyms || []).map(v => typeof v === 'string' ? v : v.term))
      )
    );
    const editedSense = {
      ...firstSense,
      definition: form.meaning.trim(),
      example: form.example.trim(),
      pos: form.pos,
      ...(firstSense.collocations !== undefined || normalizedCollocations.length ? { collocations: normalizedCollocations } : {}),
      ...(firstSense.usage !== undefined || normalizedUsage ? { usage: normalizedUsage } : {}),
      ...(firstSense.synonyms !== undefined || normalizedSynonyms.length ? { synonyms: normalizedSynonyms } : {}),
      ...(firstSense.antonyms !== undefined || normalizedAntonyms.length ? { antonyms: normalizedAntonyms } : {}),
      ...(contentChanged ? { source: 'Personal note' } : {}),
    };
    const input = {
      ...original,
      term: form.term.trim(),
      category: form.category,
      // Top-level meaning/example mirror senses[0]; never send them for another meaning.
      meaning: editsFirst ? form.meaning.trim() : undefined,
      example: editsFirst ? form.example.trim() : undefined,
      tags: split(form.tags),
      senses: addDisplayed
        ? undefined
        : editsFirst
          ? [editedSense, ...(original.senses || []).slice(1)]
          : [editedSense],
      sources: original.sources?.length
        ? original.sources
        : [
            {
              type: original.sourceType || sourceSkill || "personal",
              id: original.sourceId || original.source || "manual",
              ...(sourceSkill ? { skill: sourceSkill } : {}),
              ...(original.context ? { context: original.context } : {}),
            },
          ],
      skill: sourceSkill,
    };
    let result = editingVocabularyId
      ? updateVocabularyItem(draft, editingVocabularyId, input)
      : addVocabularyItem(draft, input);
    if (result && !result.invalid && addDisplayed) {
      result = addVocabularyItem(draft, {
        term: form.term.trim(),
        category: form.category,
        senses: [editedSense],
        sources: result.sources || original.sources,
      });
    }
    if (!result || result.invalid) {
      setError(
        result?.reason ||
          "This entry could not be saved. Check the word and definition.",
      );
      lock.current = false;
      setSaving(false);
      return;
    }
    let feedback = '';
    try {
      const ok = await fb.persistNow(draft, { collections: ['vocabulary', 'vocabularyStates'], onError: message => { feedback = message; } });
      if (!mounted.current || accountId() !== saveOwner) return;
      if (ok) {
        setEditingVocabularyId(null);
        setVocabularySeed(null);
        closeModal();
        toast(
          result.duplicate
            ? "Existing vocabulary updated."
            : "Vocabulary saved.",
        );
      } else
        setError(feedback || 'Vocabulary could not be saved. Your changes are still here.');
    } catch {
      if (mounted.current && accountId() === saveOwner) {
        setError("Vocabulary could not be saved. Your changes are still here.");
      }
    } finally {
      lock.current = false;
      if (mounted.current) setSaving(false);
    }
  };
  const fields = [
    ["term", "Word / phrase / pattern"],
    ["meaning", "English definition"],
    ["example", "Example sentence"],
    ["tags", "Tags"],
    ["pos", "Part of speech"],
    ["collocations", "Collocations"],
    ["usage", "Usage notes"],
    ["synonyms", "Synonyms"],
    ["antonyms", "Antonyms"],
  ];
  const fieldPlaceholders: Record<string, string> = {
    tags: "academic; environment",
    collocations: "mitigate risk; pose a threat",
    synonyms: "resilient; adaptable",
    antonyms: "fragile; rigid",
  };
  const openKey = `${editingVocabularyId || ""}:${open}`;
  const isDirty = Boolean(open && initialSnapshot?.key === openKey && JSON.stringify(form) !== initialSnapshot.json);
  const requestClose = async () => {
    if (saving || lock.current) return;
    if (isDirty) {
      const owner = accountId();
      const accepted = await confirm({
        title: "Discard unsaved changes?",
        description: "Your unsaved edits will be lost.",
        confirmLabel: "Discard changes",
        destructive: true,
      });
      if (!accepted || !mounted.current || accountId() !== owner) return;
    }
    closeModal();
  };
  if (!editing) return <VocabularyCollectionDialog open={open} seed={vocabularySeed} />;
  return (
    <>
    <ModalFrame
      open={open}
      busy={saving}
      title={editing ? "Edit vocabulary" : "Add vocabulary"}
      onClose={() => {
        void requestClose();
      }}
    >
      <form className="modal vocabulary-modal" onSubmit={save}>
        <h3>{editing ? "Edit vocabulary" : "Add vocabulary"}</h3>
        {sourceQuote && <div className="vocabulary-capture-context"><strong>Original selection</strong><blockquote>{sourceQuote}</blockquote><p>You can edit the term to its dictionary form. The original wording and source link are kept.</p></div>}
        <div className="form">
          <div className="field">
            <label htmlFor={`${modalId}-type`}>Type</label>
            <FilterMenu
              id={`${modalId}-type`}
              label="Vocabulary type"
              value={form.category}
              onChange={(value) => change("category", value)}
              options={[
                { value: "word", label: "Word" },
                { value: "phrase", label: "Phrase" },
                { value: "sentence", label: "Sentence pattern" },
              ]}
            />
          </div>
          <div className="field">
            <label htmlFor={`${modalId}-skill`}>Source skill</label>
            <FilterMenu
              id={`${modalId}-skill`}
              label="Source skill"
              value={form.skill}
              onChange={(value) => change("skill", value)}
              options={[
                { value: "", label: "No skill assigned" },
                ...["writing", "speaking", "listening", "reading"].map(
                  (value) => ({
                    value,
                    label: value[0].toUpperCase() + value.slice(1),
                  }),
                ),
              ]}
            />
          </div>
          {fields.map(([key, title]) => (
            <div
              className={`field${["meaning", "example", "usage"].includes(key) ? " full" : ""}`}
              key={key}
            >
              <label htmlFor={`vocabulary-${key}`}>{title}</label>
              {["example", "usage"].includes(key) ? (
                <textarea
                  id={`vocabulary-${key}`}
                  value={form[key]}
                  onChange={(event) => change(key, event.target.value)}
                  rows={3}
                />
              ) : (
                <input
                  id={`vocabulary-${key}`}
                  value={form[key]}
                  placeholder={fieldPlaceholders[key]}
                  onChange={(event) => change(key, event.target.value)}
                  required={key === "term"}
                />
              )}
            </div>
          ))}
        </div>
        {error ? (
          <p role="alert" className="vocabulary-error">
            {error}
          </p>
        ) : null}
        <div className="modal-foot">
          <button
            className="btn line"
            type="button"
            disabled={saving}
            onClick={() => void requestClose()}
          >
            Cancel
          </button>
          <button className="btn primary" type="submit" disabled={saving}>
            <Save size={16} aria-hidden="true" />
            {saving ? "Saving..." : "Save vocabulary"}
          </button>
        </div>
      </form>
    </ModalFrame>
    {dialog}
    </>
  );
}
