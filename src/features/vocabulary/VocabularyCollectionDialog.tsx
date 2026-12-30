import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import { VocabularyExampleText } from './VocabularyExampleText';
import { ModalFrame } from '../../components/ModalFrame';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { SelectField } from '../../components/SelectField';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import type { VocabularySeed } from '../../context/ModalContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { accountId } from '../../storage/remote';
import type { VocabularyEntry, VocabularySource } from '../../domain/vocabulary';
import { lookupVocabularyCapture, type VocabularyCaptureLookup } from './vocabularyCaptureLookup';
import { vocabularyPartOfSpeech, vocabularySensePresentation, isDictionaryExcerpt } from '../../domain/vocabulary/dictionaryPresentation';
import { isVocabularyReadingNote } from '../../domain/vocabulary/readiness';
import { Pronunciation } from './Pronunciation';
import './vocabulary-collection.css';

type Seed = VocabularySeed;
const blankForm = { meaning: '', example: '', pos: '', tags: '', collocations: '', usage: '', synonyms: '', antonyms: '' };
const advancedPlaceholders: Partial<Record<keyof typeof blankForm, string>> = {
  tags: 'academic; environment',
  collocations: 'mitigate risk; pose a threat',
  synonyms: 'resilient; adaptable',
  antonyms: 'fragile; rigid',
};
const split = (value: string) => value.split(';').map(row => row.trim()).filter(Boolean);
const collectionSnapshot = (
  term: string,
  form: typeof blankForm,
  category: VocabularyEntry['category'],
  skill: string,
  selected: string,
) => JSON.stringify({ term, form, category, skill, selected });

export function VocabularyCollectionDialog({ open, seed }: { open: boolean; seed?: Seed | null }) {
  const fb = useCoreFieldbook();
  const { ensureAccountModule, stateRef, collectVocabularyEntry } = fb;
  const { toast } = useToast();
  const { setVocabularySeed, setEditingVocabularyId, closeModal } = useModal();
  const formId = useId();
  const owner = accountId();
  const [term, setTerm] = useState('');
  const [form, setForm] = useState(blankForm);
  const [category, setCategory] = useState<VocabularyEntry['category']>('word');
  const [skill, setSkill] = useState('');
  const [lookup, setLookup] = useState<VocabularyCaptureLookup | null>(null);
  const [loading, setLoading] = useState(false);
  const [accountReady, setAccountReady] = useState(false);
  const [selected, setSelected] = useState('');
  const [personal, setPersonal] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [initialSnapshot, setInitialSnapshot] = useState<{ owner: string | null; seed: Seed | null | undefined; json: string } | null>(null);
  const { confirm, dialog } = useConfirmationDialog(`${owner || 'anonymous'}:vocabulary-collection`);
  const lock = useRef(false);
  const generation = useRef(0);
  const openedFor = useRef(owner);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    generation.current += 1;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    generation.current++; openedFor.current = owner; lock.current = false;
    if (!open) return;
    const first = seed?.senses?.[0];
    const initTerm = seed?.term || '';
    const initCategory = seed?.category || 'word';
    const initSkill = seed?.skill || seed?.sources?.find(source => source.skill)?.skill || '';
    const initForm = { ...blankForm, meaning: first?.definition || seed?.meaning || '', example: first?.example || seed?.example || seed?.context || '', pos: first?.pos || '', tags: Array.isArray(seed?.tags) ? seed.tags.join('; ') : seed?.tags || '' };
    setTerm(initTerm); setCategory(initCategory); setSkill(initSkill);
    setForm(initForm);
    setPersonal(Boolean(first?.definition || seed?.meaning)); setSelected(''); setLookup(null); setRetry(0); setAccountReady(false); setSaving(false); setError(''); setLoadError('');
    setInitialSnapshot({ owner, seed, json: collectionSnapshot(initTerm, initForm, initCategory, initSkill, '') });
  }, [open, owner, seed]);
  useEffect(() => {
    if (!open || !term.trim()) { setLoading(false); return; }
    let active = true;
    setLoading(true); setAccountReady(false); setLoadError('');
    const timer = setTimeout(() => {
      void (async () => {
        try {
          await ensureAccountModule('vocabulary');
          if (!active || accountId() !== owner) return;
          setAccountReady(true);
          const result = await lookupVocabularyCapture(term, stateRef.current.vocabulary || [], { force: retry > 0 });
          if (active && accountId() === owner) setLookup(result);
        } catch {
          if (active && accountId() === owner) setLoadError('Your vocabulary could not be loaded. Retry before saving to avoid duplicate words.');
        } finally { if (active && accountId() === owner) setLoading(false); }
      })();
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [open, term, retry, owner, ensureAccountModule, stateRef]);
  const changeTerm = (value: string) => { setTerm(value); setSelected(''); setLookup(null); setError(''); };
  const match = lookup?.matches.find(row => row.key === selected);
  const originalQuotes = [...new Set((seed?.sources || []).flatMap(source => source.exam?.quote ? [source.exam.quote] : []))];
  const sourceContext = seed?.context || seed?.sources?.find(source => source.context)?.context || seed?.example;
  const change = (field: keyof typeof blankForm, value: string) => setForm(current => ({ ...current, [field]: value }));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (lock.current || saving || loading || !accountReady || !term.trim() || !personal && !match || accountId() !== openedFor.current) return;
    lock.current = true; setSaving(true); setError('');
    const version = generation.current, saveOwner = openedFor.current;
    const sources: VocabularySource[] = seed?.sources?.length ? seed.sources : [{ type: (seed?.sourceType || skill || 'personal') as VocabularySource['type'], id: seed?.sourceId || seed?.source || 'manual', ...(skill ? { skill: skill as VocabularySource['skill'] } : {}), ...(sourceContext ? { context: sourceContext } : {}) }];
    const targetEntry = personal ? lookup?.entries[0] : match?.entry;
    const sense = personal ? { id: '', definition: form.meaning.trim(), example: form.example.trim(), pos: form.pos.trim() || 'expression',
      collocations: split(form.collocations), usage: form.usage.trim(), synonyms: split(form.synonyms), antonyms: split(form.antonyms), source: 'Personal note' } : match!.sense;
    let feedback = '';
    try {
      const ok = await collectVocabularyEntry({ term: term.trim(), entry: targetEntry, ...(personal ? { category } : {}),
        sense, sources, ...(personal ? { tags: split(form.tags) } : {}) }, { onError: (message: string) => { feedback = message; } });
      if (!mounted.current || generation.current !== version || accountId() !== saveOwner) return;
      if (ok) { setVocabularySeed(null); setEditingVocabularyId(null); closeModal(); toast('Saved to My words.'); }
      else setError(`${feedback || 'Vocabulary could not be saved.'} Your selections and edits are kept; retry saving.`);
    } catch {
      if (mounted.current && generation.current === version && accountId() === saveOwner) setError('Vocabulary could not be saved. Your selections and edits are kept; retry saving.');
    } finally {
      if (mounted.current && generation.current === version && accountId() === saveOwner) { lock.current = false; setSaving(false); }
    }
  };
  const isDirty = Boolean(
    open
    && initialSnapshot
    && initialSnapshot.owner === owner
    && initialSnapshot.seed === seed
    && collectionSnapshot(term, form, category, skill, selected) !== initialSnapshot.json,
  );
  const requestClose = async () => {
    if (saving || lock.current) return;
    if (isDirty) {
      const currentOwner = accountId();
      const accepted = await confirm({
        title: 'Discard unsaved changes?',
        description: 'Your unsaved edits will be lost.',
        confirmLabel: 'Discard changes',
        destructive: true,
      });
      if (!accepted || !mounted.current || accountId() !== currentOwner) return;
    }
    closeModal();
  };
  return <><ModalFrame open={open} busy={saving} title="Add vocabulary" size="md" onClose={() => void requestClose()}
    description="Save to My words. Collecting does not mark a word as learned or start a review schedule."
    footer={<>
      {error && <p role="alert" className="vocabulary-collection-error">{error}</p>}
      <button className="btn line" type="button" disabled={saving} onClick={() => void requestClose()}>Cancel</button>
      <button className="btn primary" form={formId} type="submit" disabled={saving || loading || !accountReady || !term.trim() || !personal && !match}><Save size={16} aria-hidden="true" />{saving ? 'Saving…' : 'Save to My words'}</button>
    </>}>
    <form id={formId} className="vocabulary-collection" onSubmit={event => void save(event)}>
      {originalQuotes.length > 0 && <div className="vocabulary-capture-context"><strong>Original selection</strong><blockquote>{originalQuotes.join(' · ')}</blockquote><p>The original wording and source link are kept when you choose a dictionary form.</p></div>}
      <fieldset disabled={saving} className="vocabulary-collection-fields">
        <label>Word / phrase / pattern<input value={term} onChange={event => changeTerm(event.target.value)} required autoComplete="off" /></label>
        {sourceContext && <details className="vocabulary-collection-source"><summary>Source sentence</summary><blockquote>{sourceContext}</blockquote></details>}
        {loading && <p role="status">Looking up saved words and dictionary meanings…</p>}
        {loadError && <p role="alert">{loadError}</p>}
        {(loadError || lookup?.unavailable) && <div className="vocabulary-collection-warning">{!loadError && <p>Some vocabulary sources could not be checked. You can use an available meaning or add a personal meaning.</p>}<button className="btn line" type="button" onClick={() => setRetry(value => value + 1)}>Retry lookup</button></div>}
        {!!lookup?.suggestions.length && <div className="vocabulary-collection-suggestions"><span>Possible dictionary forms</span>{lookup.suggestions.map(value => <button className="btn line" type="button" key={value} onClick={() => { changeTerm(value); setPersonal(false); }}>Use {value}</button>)}</div>}
        {!!lookup?.matches.length && <fieldset className="vocabulary-collection-matches"><legend>Choose the meaning used here</legend>{lookup.matches.map(row => {
          const shown = vocabularySensePresentation(row.sense);
          const note = row.entry && isVocabularyReadingNote(row.entry.id, row.sense);
          return <label className={`vocabulary-collection-match${!personal && selected === row.key ? ' is-selected' : ''}`} key={row.key}>
          <input type="radio" name="collected-meaning" checked={!personal && selected === row.key} onChange={() => { setSelected(row.key); setPersonal(false); }} />
          <span><small>{row.saved ? 'Already in My words' : 'Dictionary meaning'} · {vocabularyPartOfSpeech(row.sense.pos)}</small>
            <strong>{shown.definition}</strong>
            {shown.example && <span>{note ? 'Reading note · ' : isDictionaryExcerpt(row.sense) ? 'Source excerpt · ' : null}<VocabularyExampleText text={shown.example} term={note || isDictionaryExcerpt(row.sense) ? undefined : term} pos={row.sense.pos} /></span>}
          </span>
        </label>;
        })}</fieldset>}
        {!loading && lookup && !lookup.matches.length && !lookup.unavailable && <p>No exact meaning found. Choose a suggested form or add a personal meaning.</p>}
        <button className="btn line" type="button" aria-pressed={personal} onClick={() => { setPersonal(true); setSelected(''); }}>Add a personal meaning</button>
        {!personal && match?.entry && <Pronunciation compact entry={match.entry} sense={match.sense} />}
        {(personal ? lookup?.entries[0] : match?.entry)?.tags.includes('archived') && <p>Collecting restores this archived word to My words.</p>}
        {personal && <div className="vocabulary-collection-personal">
          <label>English definition<textarea rows={2} value={form.meaning} onChange={event => change('meaning', event.target.value)} /></label>
          {!form.meaning.trim() && <p className="vocabulary-collection-pending">Pending definition: you can collect this word now and complete its meaning in My words before practising.</p>}
          <label>Example sentence<textarea rows={3} value={form.example} onChange={event => change('example', event.target.value)} /></label>
          <details><summary>More information</summary><div className="vocabulary-collection-advanced">
            <label>Type<SelectField aria-label="Type" value={category} disabled={saving} onValueChange={value => setCategory(value as VocabularyEntry['category'])}>{['word', 'phrase', 'sentence'].map(value => <option key={value} value={value}>{value === 'sentence' ? 'Sentence pattern' : value[0].toUpperCase() + value.slice(1)}</option>)}</SelectField></label>
            <label>Source skill<SelectField aria-label="Source skill" value={skill} disabled={saving || Boolean(seed?.sources?.some(source => source.exam))} onValueChange={setSkill}><option value="">No skill assigned</option>{['listening', 'reading', 'writing', 'speaking'].map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</SelectField></label>
            {([['pos', 'Part of speech'], ['tags', 'Tags'], ['collocations', 'Collocations'], ['usage', 'Usage notes'], ['synonyms', 'Synonyms'], ['antonyms', 'Antonyms']] as const).map(([key, label]) => <label key={key}>{label}<input value={form[key]} placeholder={advancedPlaceholders[key]} onChange={event => change(key, event.target.value)} /></label>)}
          </div></details>
        </div>}
      </fieldset>
    </form>
  </ModalFrame>{dialog}</>;
}
