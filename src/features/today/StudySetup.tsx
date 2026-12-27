import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Clock3, Save } from 'lucide-react';
import { DEFAULT_SETTINGS, type Draft, type StudySettings, type StudyState } from '../../domain/state';
import { dateKey } from '../../domain/utils';
import { enrollWordbook } from '../../domain/vocabulary';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { planningEvidenceView } from '../../domain/planningEvidence';
import { SelectField } from '../../components/SelectField';
import { DateField } from '../../components/ui';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { cloneCollections } from '../../lib/cloneCollections';
import { accountId } from '../../storage/remote';
import { accountSignal } from '../../storage/accountIdentity';
import { settingsChanges, settingsDraft } from '../settings/settingsDraft';

const SETUP_ACTIVITY_KEYS = [
  'sessions',
  'assessments',
  'examAttempts',
  'intensiveSessions',
  'vocabularyReviews',
  'vocabularyEvidence',
  'vocabularyActivities',
  'wordbookEnrollments',
  'vocabularySessions',
  'stories',
] as const;

export function needsStudySetup(
  source: Partial<StudyState> & { settings?: Partial<StudySettings> },
): boolean {
  // Lazy-loaded history can arrive as read-only summaries; they still prove the account is in use.
  const state = planningEvidenceView(source);
  const settings: Partial<StudySettings> = state.settings || {};
  // An explicit skill choice, including none (vocabulary only), is a configured plan.
  if (settings.studySetupCompletedAt || settings.targetBand || settings.examDate || Array.isArray(settings.skills)) return false;
  if (settings.dailyMinutes !== DEFAULT_SETTINGS.dailyMinutes || JSON.stringify(settings.days) !== JSON.stringify(DEFAULT_SETTINGS.days) || settings.skillMix !== DEFAULT_SETTINGS.skillMix) return false;
  if (SETUP_ACTIVITY_KEYS.some(key => (state[key]?.length ?? 0) > 0)) return false;
  if (state.plans?.some(plan => ['in_progress', 'completed'].includes(plan.status))) return false;
  return !Object.values(state.drafts || {}).some((draft: Draft) =>
    [draft.text, draft.transcript, draft.notes, ...Object.values(draft.sections || {})].some(value => String(value || '').trim()),
  );
}

export function StudySetup() {
  const fb = useCoreFieldbook();
  const owner = accountId();
  const baseline = useRef(settingsDraft(fb.state.settings));
  const [draft, setDraft] = useState(baseline.current);
  const [selectedBookId, setSelectedBookId] = useState(baseline.current.vocabulary?.preferredBookId || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  const scope = accountSignal();
  const current = () => alive.current && !scope.aborted && owner === accountId();
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (completed) return null;
  const update = (patch: Partial<typeof draft>) => { setDraft(current => ({ ...current, ...patch })); setError(''); };
  async function save(useCurrent = false) {
    if (busy.current || !current()) return;
    if (!useCurrent) {
      if (!draft.days.length) { setError('Select at least one study day.'); return; }
      if (!Number.isInteger(draft.dailyMinutes) || draft.dailyMinutes < 10 || draft.dailyMinutes > 180) { setError('Use a daily study time from 10 to 180 minutes.'); return; }
      if (draft.targetBand && (!Number.isFinite(Number(draft.targetBand)) || Number(draft.targetBand) < 1 || Number(draft.targetBand) > 9 || !Number.isInteger(Number(draft.targetBand) * 2))) { setError('Use a target band from 1 to 9 in half-band steps.'); return; }
      if (draft.examDate && (!/^\d{4}-\d{2}-\d{2}$/.test(draft.examDate) || draft.examDate < dateKey(new Date()))) { setError('Choose an exam date today or later.'); return; }
    }
    busy.current = true; setSaving(true); setError('');
    try {
      let effectiveDraft = draft;
      if (!useCurrent && selectedBookId) {
        await fb.ensureAccountModule('vocabularyCore');
        if (!current()) return;
        const loaded = await fb.loadVocabularyCatalog(selectedBookId);
        if (!current()) return;
        if (!loaded) {
          setError('Your selected wordbook could not be loaded. Retry saving.');
          return;
        }
        const vocabDraft = cloneCollections(fb.stateRef.current, ['wordbookEnrollments', 'vocabulary', 'vocabularyStates']);
        if (!enrollWordbook(vocabDraft, selectedBookId)) {
          setError('Your selected wordbook is unavailable. Choose another wordbook.');
          return;
        }
        const enrolled = await fb.persistNow(vocabDraft, {
          collections: ['wordbookEnrollments', 'vocabulary', 'vocabularyStates'],
        });
        if (!current()) return;
        if (!enrolled) {
          setError('Your selected wordbook could not be enrolled. Your choices are still here. Retry saving.');
          return;
        }
        effectiveDraft = {
          ...draft,
          planning: {
            ...draft.planning,
            wordbookOrder: [
              selectedBookId,
              ...(draft.planning.wordbookOrder || []).filter((id: string) => id !== selectedBookId),
            ],
          },
          vocabulary: {
            ...draft.vocabulary,
            preferredBookId: selectedBookId,
          },
        };
      }
      const changes = useCurrent ? {} : settingsChanges(effectiveDraft, baseline.current);
      const saved = await fb.saveStudySettings({ ...changes, studySetupCompletedAt: new Date().toISOString() });
      if (!current()) return;
      if (saved) setCompleted(true);
      else setError(fb.getStudySettingsError?.() || 'Your study plan could not be saved. Your choices are still here. Retry saving.');
    } catch { if (current()) setError('Your study plan could not be saved. Your choices are still here. Retry saving.'); }
    finally { busy.current = false; if (alive.current) setSaving(false); }
  }
  return <form className="study-setup" aria-label="First study setup" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
    <header><div><p className="kicker">Getting started</p><h3>Your study plan</h3></div><span className="study-setup-total"><Clock3 size={16} aria-hidden="true" />{draft.dailyMinutes * draft.days.length} min / week</span></header>
    <fieldset className="study-setup-fields" disabled={saving}>
      <div className="study-setup-time"><label className="field">Minutes a day<input type="number" aria-label="Minutes a day" min={10} max={180} step={1} value={draft.dailyMinutes || ''} onChange={event => update({ dailyMinutes: Number(event.target.value) })} /></label><div className="study-setup-presets" role="group" aria-label="Daily time presets">{[15, 30, 45, 60].map(minutes => <button type="button" key={minutes} aria-pressed={draft.dailyMinutes === minutes} onClick={() => update({ dailyMinutes: minutes })}>{minutes} min</button>)}</div></div>
      <fieldset className="study-setup-choices"><legend>Study days</legend><div className="study-setup-days">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, index) => <label className="check-chip" key={label}><input type="checkbox" aria-label={label} checked={draft.days.includes(index + 1)} onChange={event => update({ days: event.target.checked ? [...draft.days, index + 1].sort() : draft.days.filter(day => day !== index + 1) })} /><span>{label}</span></label>)}</div></fieldset>
      <fieldset className="study-setup-choices"><legend>Skills</legend><div className="study-setup-skills">{['listening', 'reading', 'writing', 'speaking'].map(skill => <label className="check-chip" key={skill}><input type="checkbox" checked={draft.skills.includes(skill)} onChange={event => {
        const nextSkills = ['writing', 'speaking', 'reading', 'listening'].filter(value => value === skill ? event.target.checked : draft.skills.includes(value));
        if (!nextSkills.length && draft.skills.length) {
          update({ skills: nextSkills, planning: { ...draft.planning, vocabularyMode: 'ratio', vocabularyPercent: 100 } });
        } else if (nextSkills.length && !draft.skills.length && draft.planning.vocabularyMode === 'ratio' && draft.planning.vocabularyPercent === 100) {
          update({ skills: nextSkills, planning: { ...draft.planning, vocabularyPercent: 20 } });
        } else {
          update({ skills: nextSkills });
        }
      }} /><span>{skill[0].toUpperCase() + skill.slice(1)}</span></label>)}</div></fieldset>
      <div className="field">
        <label htmlFor="setup-wordbook-focus">Wordbook focus (optional)</label>
        <SelectField
          id="setup-wordbook-focus"
          aria-label="Wordbook focus"
          value={selectedBookId}
          onChange={event => { setSelectedBookId(event.target.value); setError(''); }}
        >
          <option value="">Decide later</option>
          {VOCABULARY_CATALOG.books
            .filter(book => book.contentStatus !== 'coming-soon')
            .map(book => (
              <option key={book.id} value={book.id}>{book.title}</option>
            ))}
        </SelectField>
      </div>
      <details className="study-setup-target"><summary>Exam target (optional)</summary><div><label className="field">Target band<input type="number" aria-label="Target band" min={1} max={9} step={0.5} placeholder="None" value={draft.targetBand} onChange={event => update({ targetBand: event.target.value })} /></label><div className="field"><label htmlFor="setup-exam-date">Exam date</label><DateField id="setup-exam-date" label="Exam date" min={dateKey(new Date())} value={draft.examDate} onChange={(examDate: string) => update({ examDate })} /></div></div></details>
    </fieldset>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <footer><button className="btn primary" type="submit" disabled={saving}><Save size={16} aria-hidden="true" />{saving ? 'Saving...' : error ? 'Retry save' : 'Save study plan'}</button><button className="btn text" type="button" disabled={saving} onClick={() => void save(true)}>Use current plan <ArrowRight size={15} aria-hidden="true" /></button></footer>
  </form>;
}
