import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { useCoreFieldbook } from "../../context/useCoreFieldbook";
import { useModal } from "../../context/ModalContext";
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

const split = (value: string) => value.split(';').map(item => item.trim()).filter(Boolean);

function initialForm(entry: VocabularyEntry, sense?: VocabularySense): VocabularyFormState {
  return {
    term: entry.term,
    category: entry.category,
    meaning: sense?.definition ?? entry.meaning ?? '',
    example: sense?.example ?? entry.example ?? '',
    tags: (entry.tags || []).join('; '),
    skill: entry.sources?.find(source => source.skill)?.skill || '',
    pos: sense?.pos || '',
    collocations: (sense?.collocations || []).join('; '),
    usage: Array.isArray(sense?.usage) ? sense.usage.join('; ') : sense?.usage || '',
    synonyms: formatSenseTerms(sense?.synonyms),
    antonyms: formatSenseTerms(sense?.antonyms),
  };
}

// Displayed teaching can differ from storage even when the sense ID matches.
// Only explicit edits to the displayed fields belong in the learner's note.
function changedSenseFields(initial: VocabularyFormState, form: VocabularyFormState) {
  const changes: Partial<VocabularySense> = {};
  if (initial.meaning.trim() !== form.meaning.trim()) changes.definition = form.meaning.trim();
  for (const key of ['example', 'pos', 'usage'] as const) {
    if (initial[key].trim() !== form[key].trim()) changes[key] = form[key].trim();
  }
  for (const key of ['collocations', 'synonyms', 'antonyms'] as const) {
    const next = split(form[key]);
    if (JSON.stringify(split(initial[key])) !== JSON.stringify(next)) changes[key] = next;
  }
  return changes;
}

export function VocabularyModal() {
  const fb = useCoreFieldbook();
  const { modal, editingVocabularyId, vocabularySeed } = useModal();
  const open = modal === 'vocabulary';
  const editing = fb.state.vocabulary?.find(item => item.id === editingVocabularyId);
  if (!editing) return <VocabularyCollectionDialog open={open} seed={vocabularySeed} />;
  if (!open) return null;
  const displayed = vocabularySeed?.id === editing.id ? vocabularySeed.editSense : undefined;
  const sense = displayed?.id ? displayed : editing.senses?.[0];
  return <VocabularyEditor key={JSON.stringify([accountId(), editing.id, sense?.id])} entry={editing} sense={sense} />;
}

function VocabularyEditor({ entry, sense }: { entry: VocabularyEntry; sense?: VocabularySense }) {
  const modalId = useId();
  const fb = useCoreFieldbook();
  const { setEditingVocabularyId, setVocabularySeed, closeModal } = useModal();
  const { toast } = useToast();
  const [initial] = useState(() => ({
    owner: accountId(),
    form: initialForm(entry, sense),
    target: sense,
    stored: entry.senses.some(item => item.id === sense?.id),
  }));
  const [form, setForm] = useState(initial.form);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const mounted = useRef(true);
  const { confirm, dialog } = useConfirmationDialog(`${initial.owner}:${entry.id}:vocabulary`);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const sourceQuote = entry.sources
    ?.filter((source) => Boolean(source.exam?.quote))
    .map((source) => source.exam?.quote)
    .filter((quote): quote is string => Boolean(quote))
    .join(' ');
  const change = <K extends keyof VocabularyFormState>(key: K, value: VocabularyFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (lock.current || saving || accountId() !== initial.owner) return;
    if (!form.term.trim()) {
      setError("Enter a word, phrase, or sentence pattern.");
      return;
    }
    const draft = cloneCollections(fb.stateRef.current, ['vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'wordbookProgress']);
    const current = draft.vocabulary.find(item => item.id === entry.id);
    const stored = current?.senses.find(item => item.id === initial.target?.id);
    const changes = changedSenseFields(initial.form, form);
    const contentChanged = Object.keys(changes).length > 0;
    if (!current || (contentChanged && initial.stored && !stored)) {
      setError("This entry has changed. Reopen it before saving.");
      return;
    }
    lock.current = true;
    setSaving(true);
    setError("");
    const saveOwner = initial.owner;
    const validSkill = VALID_SKILLS.find(skill => skill === form.skill);
    const editedSense: VocabularySense | undefined = contentChanged ? {
      id: '', definition: '', example: '', pos: '',
      ...(stored || initial.target),
      ...changes,
      source: 'Personal note',
    } : undefined;
    const updated = updateVocabularyItem(draft, entry.id, {
      ...(form.term !== initial.form.term ? { term: form.term.trim() } : {}),
      ...(form.category !== initial.form.category ? { category: form.category } : {}),
      ...(form.tags !== initial.form.tags ? { tags: split(form.tags) } : {}),
      ...(form.skill !== initial.form.skill ? { skill: validSkill ?? '' } : {}),
      ...(editedSense && stored ? { senses: [editedSense] } : {}),
      ...(editedSense && stored && stored === current.senses[0]
        ? { meaning: editedSense.definition, example: editedSense.example }
        : {}),
    });
    const addResult = updated && editedSense && !stored
      ? addVocabularyItem(draft, {
          term: updated.term,
          category: updated.category,
          senses: [editedSense],
          sources: updated.sources,
        })
      : null;
    if (!updated || addResult?.invalid) {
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
  const isDirty = JSON.stringify(form) !== JSON.stringify(initial.form);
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
  return (
    <>
    <ModalFrame
      open
      busy={saving}
      title="Edit vocabulary"
      onClose={() => {
        void requestClose();
      }}
    >
      <form className="modal vocabulary-modal" onSubmit={save}>
        <h3>Edit vocabulary</h3>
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
