import { SelectField } from '../../components/SelectField';
import { useEffect, useRef, useState } from "react";
import { List, Square, Volume2 } from "lucide-react";
import { DeviceVoicePreferences } from './DeviceVoicePreferences';
import { ModalFrame } from "../../components/ModalFrame";
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import {
  normalizeVocabularyPreferences,
  VOCABULARY_PRACTICE_MODES,
  type VocabularyPreferences,
} from "../../domain/vocabulary/preferences";
import "../../styles/vocabulary-practice.css";

type FieldsProps = {
  value: VocabularyPreferences;
  onChange: (next: VocabularyPreferences) => void;
  disabled?: boolean;
  configurationLocked?: boolean;
};

function VocabularyPreferencesFields({
  value,
  onChange,
  disabled = false,
  configurationLocked = false,
}: FieldsProps) {
  const update = (patch: Partial<VocabularyPreferences>) =>
    onChange(normalizeVocabularyPreferences({ ...value, ...patch }));
  const locked = disabled || configurationLocked;
  return (
    <div className="practice-preferences">
      <fieldset disabled={locked}>
        <legend>Practice</legend>
        <div className="practice-preference-grid">
          <label>
            Default mode
            <SelectField
              aria-label="Default mode"
              value={value.mode}
              onChange={(event) =>
                update({
                  mode: event.target.value as VocabularyPreferences["mode"],
                })
              }
            >
              {VOCABULARY_PRACTICE_MODES.map((mode) => (
                <option key={mode.value} value={mode.value}>
                  {mode.label}
                </option>
              ))}
            </SelectField>
          </label>
          <label>
            Review batch size
            <SelectField
              aria-label="Review batch size"
              value={value.sessionSize}
              onChange={(event) =>
                update({ sessionSize: Number(event.target.value) })
              }
            >
              {[5, 10, 20, 50, 100].map((count) => (
                <option value={count} key={count}>
                  {count} words
                </option>
              ))}
            </SelectField>
            <span className="practice-field-hint">Used for review batches. Whole groups use their actual word count.</span>
          </label>
          <label>
            Feedback
            <SelectField
              aria-label="Feedback"
              value={value.feedback}
              onChange={(event) =>
                update({
                  feedback: event.target
                    .value as VocabularyPreferences["feedback"],
                })
              }
            >
              <option value="end">After submission</option>
              <option value="immediate">During practice</option>
            </SelectField>
          </label>
          <label>
            Order
            <SelectField
              aria-label="Order"
              value={value.order}
              onChange={(event) =>
                update({
                  order: event.target.value as VocabularyPreferences["order"],
                })
              }
            >
              <option value="source">Source order</option>
              <option value="due">Due date</option>
              <option value="random">Shuffle</option>
            </SelectField>
          </label>
          <div className="practice-layout-field">
            <span>Layout</span>
            <div
              className="practice-layout-toggle"
              role="group"
              aria-label="Practice layout"
            >
              <button
                type="button"
                title="List"
                aria-label="List layout"
                aria-pressed={value.layout === "list"}
                onClick={() => update({ layout: "list" })}
              >
                <List size={17} aria-hidden="true" />
                List
              </button>
              <button
                type="button"
                title="Focus"
                aria-label="Focus layout"
                aria-pressed={value.layout === "cards"}
                onClick={() => update({ layout: "cards" })}
              >
                <Square size={16} aria-hidden="true" />
                Focus
              </button>
            </div>
          </div>
        </div>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>
          <Volume2 size={16} aria-hidden="true" />
          Audio
        </legend>
        <div className="practice-preference-grid">
          <label>
            Accent
            <SelectField
              aria-label="Accent"
              value={value.accent}
              onChange={(event) =>
                update({
                  accent: event.target.value as VocabularyPreferences["accent"],
                })
              }
            >
              <option value="uk">British English</option>
              <option value="us">American English</option>
            </SelectField>
          </label>
          <label>
            Playback speed
            <SelectField
              aria-label="Playback speed"
              value={value.speechRate}
              onChange={(event) =>
                update({ speechRate: Number(event.target.value) })
              }
            >
              {[0.6, 0.8, 1, 1.2, 1.5].map((rate) => (
                <option key={rate} value={rate}>
                  {rate}×
                </option>
              ))}
            </SelectField>
          </label>
          <label>
            Repeat
            <SelectField
              aria-label="Repeat"
              value={value.repeatCount}
              onChange={(event) =>
                update({ repeatCount: Number(event.target.value) })
              }
            >
              {[1, 2, 3, 5].map((count) => (
                <option key={count} value={count}>
                  {count === 1 ? "Once" : `${count} times`}
                </option>
              ))}
            </SelectField>
          </label>
          <label>
            Repeat gap
            <SelectField
              aria-label="Repeat gap"
              value={value.repeatGapMs}
              onChange={(event) =>
                update({ repeatGapMs: Number(event.target.value) })
              }
            >
              {[0, 500, 800, 1000, 1500, 2000, 3000].map((gap) => (
                <option key={gap} value={gap}>
                  {gap / 1000} seconds
                </option>
              ))}
            </SelectField>
          </label>
          <label>
            Audio loop gap
            <SelectField
              aria-label="Audio loop gap"
              value={value.audioGapMs}
              onChange={(event) =>
                update({ audioGapMs: Number(event.target.value) })
              }
            >
              {[0, 500, 1000, 1500, 2000, 3000, 5000].map((gap) => (
                <option key={gap} value={gap}>
                  {gap / 1000} seconds
                </option>
              ))}
            </SelectField>
          </label>
          <label>
            Volume{" "}
            <span className="practice-volume-value">
              {Math.round(value.volume * 100)}%
            </span>
            <input
              aria-label="Volume"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={value.volume}
              onChange={(event) =>
                update({ volume: Number(event.target.value) })
              }
            />
          </label>
        </div>
        <div className="practice-preference-switches">
          <label className="practice-switch check-field">
            <input
              type="checkbox"
              checked={value.autoPlay}
              onChange={(event) => update({ autoPlay: event.target.checked })}
            />
            Autoplay
          </label>
          <label className="practice-switch check-field">
            <input
              type="checkbox"
              checked={value.audioExamples}
              onChange={(event) =>
                update({ audioExamples: event.target.checked })
              }
            />
            Examples in audio loop
          </label>
        </div>
        <DeviceVoicePreferences disabled={disabled} />
      </fieldset>
      <fieldset disabled={locked}>
        <legend>Shortcuts</legend>
        <label className="practice-switch check-field"><input type="checkbox" checked={value.autoAdvance} onChange={(event) => update({ autoAdvance: event.target.checked })} />Advance with Enter</label>
        <p className="practice-shortcut-hint">Use Tab to move between answers. Enter advances when enabled. Use the audio controls to replay a word.</p>
      </fieldset>
    </div>
  );
}

export function VocabularyPreferencesDialog({
  open,
  onClose,
  preferences,
  onSave,
  busy = false,
  configurationLocked = false,
}: {
  open: boolean;
  onClose: () => void;
  preferences: VocabularyPreferences;
  onSave: (
    value: VocabularyPreferences,
  ) => boolean | void | Promise<boolean | void>;
  busy?: boolean;
  configurationLocked?: boolean;
}) {
  const [draft, setDraft] = useState(() =>
    normalizeVocabularyPreferences(preferences),
  );
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const baseline = useRef(normalizeVocabularyPreferences(preferences));
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const [error, setError] = useState("");
  const { confirm, dialog } = useConfirmationDialog(`preferences:${open}`);
  useEffect(() => {
    if (open) {
      const next = normalizeVocabularyPreferences(preferencesRef.current);
      baseline.current = next;
      setDraft(next);
      setError("");
    }
  }, [open]);
  async function close() {
    if (savingRef.current || busy) return;
    if (JSON.stringify(draft) !== JSON.stringify(baseline.current) && !await confirm({ title: 'Discard unsaved practice settings?', description: 'Your practice preferences have not been saved.', confirmLabel: 'Discard changes', destructive: true })) return;
    onClose();
  }
  async function save() {
    if (savingRef.current || busy) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const saved = await onSave(draft);
      if (saved === false)
        setError("Preferences could not be saved. Try again.");
      else { baseline.current = draft; onClose(); }
    } catch {
      setError("Preferences could not be saved. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }
  return (
    <><ModalFrame
      open={open}
      onClose={close}
      title="Practice settings"
      header="Vocabulary"
      description="Choose your practice, audio and shortcut preferences."
      busy={busy || saving}
      footer={<><button className="btn line" type="button" disabled={busy || saving} onClick={close}>Cancel</button><button className="btn primary" type="button" disabled={busy || saving} onClick={save}>{saving ? 'Saving…' : 'Save preferences'}</button></>}
    >
      <div className="practice-settings-dialog">
        <VocabularyPreferencesFields
          value={draft}
          onChange={setDraft}
          disabled={busy || saving}
          configurationLocked={configurationLocked}
        />
        {error ? (
          <p className="practice-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </ModalFrame>{dialog}</>
  );
}
