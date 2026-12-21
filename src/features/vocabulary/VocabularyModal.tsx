import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { useCoreFieldbook } from "../../context/useCoreFieldbook";
import { useModal, type VocabularySeed } from "../../context/ModalContext";
import { useToast } from "../../context/ToastContext";
import { cloneCollections } from "../../lib/cloneCollections";
import { accountId } from "../../storage/remote";
import { ModalFrame } from "../../components/ModalFrame";
import { useConfirmationDialog } from "../../components/useConfirmationDialog";
import { FilterMenu } from "../../components/ui";
import {
  addVocabularyItem,
  updateVocabularyItem,
  type VocabularyEntry,
  type VocabularySense,
  type VocabularySkill,
  type VocabularySource,
} from "../../domain/vocabulary";
import "../../styles/vocabulary.css";
import { VocabularyCollectionDialog } from './VocabularyCollectionDialog';

type VocabularyFormState = {
  term: string;
  category: VocabularyEntry['category'];
  meaning: string;
  example: string;
  tags: string;
  skill: string;
  pos: string;
  collocations: string;
  usage: string;
  synonyms: string;
  antonyms: string;
};

const VALID_SKILLS: readonly VocabularySkill[] = ['writing', 'speaking', 'listening', 'reading'];
const VALID_SOURCE_TYPES: readonly VocabularySource['type'][] = [
  'personal',
  'wordbook',
  'assessment',
  'writing',
  'speaking',
  'listening',
  'reading',
];

function formatSenseTerms(values: unknown): string {
  if (!Array.isArray(values)) return '';
  return values
    .map((value) => {
      if (typeof value === 'string') return value;
      if (value && typeof value === 'object' && 'term' in value && typeof (value as { term?: unknown }).term === 'string') {
        return (value as { term: string }).term;
      }
      return '';
    })
    .filter(Boolean)
    .join('; ');
}

/** The meaning the learner chose to edit is the one displayed, which is not always senses[0]. */
function editedSenseOf(
  editing: VocabularyEntry | undefined,
  seed: VocabularySeed | null | undefined,
): VocabularySense | undefined {
  const displayed = editing && seed?.id === editing.id ? seed.editSense : undefined;
  return displayed?.id ? displayed : editing?.senses?.[0];
}

export function VocabularyModal() {
  const modalId = useId();
  const fb = useCoreFieldbook();
  const { modal, editingVocabularyId, vocabularySeed, setEditingVocabularyId, setVocabularySeed, closeModal } = useModal();
  const { toast } = useToast();
  const open = modal === "vocabulary";
  const [form, setForm] = useState<VocabularyFormState>({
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
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const sourceQuote = (editing || vocabularySeed)?.sources
    ?.filter((source) => Boolean(source.exam?.quote))
    .map((source) => source.exam?.quote)
    .filter((quote): quote is string => Boolean(quote))
    .join(' ');
  useEffect(() => {
    if (!open) return;
    const currentEditing = editingRef.current;
    const item: Partial<Omit<VocabularyEntry, 'tags'>> & Partial<VocabularySeed> = currentEditing || vocabularySeed || {};
    const sense: Partial<VocabularySense> =
      (currentEditing ? editedSenseOf(currentEditing, vocabularySeed) : item.senses?.[0]) || {};
    const nextForm: VocabularyFormState = {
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
      synonyms: formatSenseTerms(sense.synonyms),
      antonyms: formatSenseTerms(sense.antonyms),
    };
    setForm(nextForm);
    setInitialSnapshot({ key: `${editingVocabularyId || ""}:${open}`, json: JSON.stringify(nextForm) });
    setError("");
    lock.current = false;
    setSaving(false);
  }, [open, editingVocabularyId, vocabularySeed]);
  const change = <K extends keyof VocabularyFormState>(key: K, value: VocabularyFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const split = (value: string) =>
    value
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean);
  const save = async (event: FormEvent<HTMLFormElement>) => {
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
    const draft = cloneCollections(fb.stateRef.current, ['vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'wordbookProgress']);
    const original: Partial<Omit<VocabularyEntry, 'tags'>> & Partial<VocabularySeed> = editing || vocabularySeed || {};
    const target = editing ? editedSenseOf(editing, vocabularySeed) : undefined;
    const storedTarget = target ? (original.senses || []).find((sense) => sense.id === target.id) : undefined;
    // A displayed meaning absent from the saved entry is added under its own id.
    const addDisplayed = Boolean(target && !storedTarget);
    const editsFirst = !target || (original.senses || [])[0]?.id === target.id;
    const firstSense: Partial<VocabularySense> = (editing ? storedTarget || target : original.senses?.[0]) || {};
    const sourceSkill = form.skill;
    const validSkill = VALID_SKILLS.includes(sourceSkill as VocabularySkill)
      ? (sourceSkill as VocabularySkill)
      : undefined;
    const rawSourceType = original.sourceType || sourceSkill || "personal";
    const sourceType: VocabularySource['type'] = VALID_SOURCE_TYPES.includes(rawSourceType as VocabularySource['type'])
      ? (rawSourceType as VocabularySource['type'])
      : 'personal';
    const normalizedCollocations = split(form.collocations);
    const normalizedSynonyms = split(form.synonyms);
    const normalizedAntonyms = split(form.antonyms);
    const normalizedUsage = form.usage.trim();
    const existingUsage = Array.isArray(firstSense.usage) ? firstSense.usage.join('; ') : firstSense.usage || '';
    const existingSynonyms = (firstSense.synonyms || []).map((v) => (typeof v === 'string' ? v : (v as { term: string }).term));
    const existingAntonyms = (firstSense.antonyms || []).map((v) => (typeof v === 'string' ? v : (v as { term: string }).term));
    const contentChanged = Boolean(
      editing && (
        form.meaning.trim() !== (firstSense.definition || '').trim() ||
        form.example.trim() !== (firstSense.example || '').trim() ||
        form.pos !== (firstSense.pos || '') ||
        (normalizedCollocations.length > 0 || firstSense.collocations !== undefined) && JSON.stringify(normalizedCollocations) !== JSON.stringify(firstSense.collocations || []) ||
        (normalizedUsage.length > 0 || firstSense.usage !== undefined) && normalizedUsage !== existingUsage.trim() ||
        (normalizedSynonyms.length > 0 || firstSense.synonyms !== undefined) && JSON.stringify(normalizedSynonyms) !== JSON.stringify(existingSynonyms) ||
        (normalizedAntonyms.length > 0 || firstSense.antonyms !== undefined) && JSON.stringify(normalizedAntonyms) !== JSON.stringify(existingAntonyms)
      )
    );
    const editedSense: VocabularySense = {
      id: firstSense.id || '',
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
    const sources: VocabularySource[] = original.sources?.length
      ? original.sources
      : [
          {
            type: sourceType,
            id: original.sourceId || original.source || "manual",
            ...(validSkill ? { skill: validSkill } : {}),
            ...(original.context ? { context: original.context } : {}),
          },
        ];
    const commonInput = {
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
      sources,
    };
    const updated = editingVocabularyId
      ? updateVocabularyItem(draft, editingVocabularyId, {
          ...commonInput,
          skill: validSkill ?? '',
        })
      : null;
    let addResult = editingVocabularyId
      ? null
      : addVocabularyItem(draft, {
          id: original.id,
          pronunciation: original.pronunciation,
          enrichmentPending: original.enrichmentPending,
          createdAt: original.createdAt,
          updatedAt: original.updatedAt,
          ...commonInput,
          skill: validSkill,
          source: original.source,
          sourceId: original.sourceId,
          sourceType,
        });
    if (updated && addDisplayed) {
      addResult = addVocabularyItem(draft, {
        term: form.term.trim(),
        category: form.category,
        senses: [editedSense],
        sources: updated.sources || original.sources,
      });
    }
    if ((editingVocabularyId ? !updated || Boolean(addResult?.invalid) : !addResult || addResult.invalid)) {
      setError(
        addResult?.reason ||
          "This entry could not be saved. Check the word and definition.",
      );
      lock.current = false;
      setSaving(false);
      return;
    }
    const isDuplicate = Boolean(addResult?.duplicate);
    let feedback = '';
    try {
      const ok = await fb.persistNow(draft, { collections: ['vocabulary', 'vocabularyStates'], onError: message => { feedback = message; } });
      if (!mounted.current || accountId() !== saveOwner) return;
      if (ok) {
        setEditingVocabularyId(null);
        setVocabularySeed(null);
        closeModal();
        toast(
          isDuplicate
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
  const fields: ReadonlyArray<readonly [Exclude<keyof VocabularyFormState, 'category' | 'skill'>, string]> = [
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
  const fieldPlaceholders: Partial<Record<keyof VocabularyFormState, string>> = {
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
              onChange={(value) => change("category", value as VocabularyEntry['category'])}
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
