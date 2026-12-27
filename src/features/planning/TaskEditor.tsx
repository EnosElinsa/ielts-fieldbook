import { PanelLoadingState } from '../../components/AsyncState';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { ModalFrame } from '../../components/ModalFrame';
import { DateField, FilterMenu } from '../../components/ui';
import { SelectField } from '../../components/SelectField';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import type { StudyPlan, StudySkill } from '../../domain/plans';
import { manualStudyTask, planSkill, studyBudget, validatePlanDuration } from '../../lib/planTemplates';
import { TASK_PRACTICES } from '../../lib/planningTaskOptions';
import { loadExamCatalog, loadExamSections } from '../../storage/examCatalog';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { accountId } from '../../storage/remote';
import { accountSignal } from '../../storage/accountIdentity';
import { staleSchedule } from './StudySchedule';
import { dateKey as todayKey } from '../../domain/utils';
import { studyPlanTitle } from '../../lib/planTargets';
import { receptivePlanCompletionDescription } from '../../lib/receptivePlans';
import { LearningTaskDetails } from './LearningTaskDetails';

export type TaskEditorMode = 'add' | 'replace' | 'resize' | 'reschedule' | 'duplicate' | 'restore';

type MaterialOption = {
  id: string;
  label: string;
  part?: string;
  bookId?: string;
  batches?: number;
};

type SentenceOption = {
  id: string;
  text?: string;
  transcript?: string;
};

const capital = (value: string) => value[0].toUpperCase() + value.slice(1);
const titles: Record<TaskEditorMode, string> = {
  add: 'Add task',
  replace: 'Replace task',
  resize: 'Edit duration',
  reschedule: 'Reschedule task',
  duplicate: 'Duplicate task',
  restore: 'Restore task',
};
const confirmLabels: Record<TaskEditorMode, string> = {
  add: 'Add task',
  duplicate: 'Add copy',
  reschedule: 'Move task',
  restore: 'Restore task',
  replace: 'Replace task',
  resize: 'Save duration',
};


export function TaskEditor({
  mode,
  plan,
  dateKey,
  onClose,
}: {
  mode: TaskEditorMode;
  plan?: StudyPlan | null;
  dateKey?: string;
  onClose: () => void;
}) {
  const fb = useCoreFieldbook();
  const inRouter = useInRouterContext();
  const owner = accountId();
  const [skill, setSkill] = useState<StudySkill>(plan ? planSkill(plan) : 'writing');
  const [practice, setPractice] = useState<string>(() => {
    // Vocabulary has no "recommended" practice; keep the task's own kind.
    if ((plan ? planSkill(plan) : 'writing') === 'vocabulary') {
      return plan?.target?.type === 'vocabulary' && (plan.target.mode === 'due-review' || plan.target.mode === 'learning-batch')
        ? plan.target.mode
        : 'learning-batch';
    }
    return mode === 'replace' ? 'recommended' : plan?.kind?.endsWith('-mock') ? plan.kind : 'recommended';
  });
  const [minutes, setMinutes] = useState<number>(plan?.estimatedMinutes || Math.min(30, studyBudget(fb.state.settings, dateKey).daily) || 30);
  const [date, setDate] = useState<string>(mode === 'restore' ? todayKey(new Date()) : dateKey || plan?.dateKey || '');
  const [material, setMaterial] = useState('');
  const [sentence, setSentence] = useState('');
  const [batch, setBatch] = useState(1);
  const [search, setSearch] = useState('');
  const [materials, setMaterials] = useState<MaterialOption[]>([]);
  const [sentences, setSentences] = useState<SentenceOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [materialError, setMaterialError] = useState('');
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [scope] = useState(accountSignal);
  const current = plan && fb.state.plans.find(row => row.id === plan.id);
  const changed = plan && JSON.stringify(current) !== JSON.stringify(plan);
  const incompatible = plan && (!current || current.status !== plan.status || current.kind !== plan.kind ||
    JSON.stringify(current.target) !== JSON.stringify(plan.target) || current.onHold !== plan.onHold ||
    current.archivedAt !== plan.archivedAt ||
    (['resize', 'replace'].includes(mode) && current.dateKey !== plan.dateKey));
  const [allowOverBudget, setAllowOverBudget] = useState(false);
  const editing = mode === 'add' || mode === 'replace';
  useEffect(() => { if (accountId() !== owner) onClose(); }, [owner, onClose]);
  const { ensureQuestionBank, loadVocabularyCatalog } = fb;
  const latestStateRef = useRef(fb.state);
  latestStateRef.current = fb.state;
  useEffect(() => {
    if (!editing) return;
    let alive = true;
    setLoading(true);
    setMaterialError('');
    setMaterials([]);
    const read = async (): Promise<MaterialOption[]> => {
      const currentState = latestStateRef.current;
      if (skill === 'writing' || skill === 'speaking') {
        const bank = (await ensureQuestionBank?.(skill, retry > 0) || (skill === 'writing' ? currentState.questions : currentState.speakingTopics) || []) as Record<string, unknown>[];
        return bank.filter(row => !row.incomplete).map(row => ({
          id: String(row.id),
          label: String(row.name || row.title || row.topic || row.prompt || `Question ${row.id}`),
          part: String(skill === 'writing' ? row.type : row.part),
        }));
      }
      if (skill === 'vocabulary') {
        await (loadVocabularyCatalog as ((bookId?: string, options?: unknown) => Promise<unknown>) | undefined)?.();
        const enrolled = new Set((currentState.wordbookEnrollments as { bookId: string }[] | undefined)?.map(row => row.bookId));
        return VOCABULARY_CATALOG.units.filter(row => enrolled.has(row.bookId) && row.kind !== 'chapter').map(row => ({
          id: row.id,
          bookId: row.bookId,
          label: `${VOCABULARY_CATALOG.books.find(book => book.id === row.bookId)?.title || row.bookId} / ${row.title}`,
          batches: Math.max(1, Math.ceil((row.entryIds?.length || row.totalSourceWords || 10) / (currentState.settings.vocabulary?.learningBatchSize || 10))),
        }));
      }
      const catalog = await loadExamCatalog(skill, undefined, { force: retry > 0 });
      return catalog.sections.filter(row => row.skill === skill && row.status === 'ready').map(row => ({
        id: row.id,
        label: `${catalog.papers.find(p => p.id === row.paperId)?.title || row.title} / ${skill === 'reading' ? 'Passage' : 'Part'} ${row.part}`,
      }));
    };
    read()
      .then(rows => { if (alive && accountId() === owner) setMaterials(rows); })
      .catch((cause: unknown) => {
        if (alive && accountId() === owner) setMaterialError(cause instanceof Error ? cause.message : 'Materials could not load. Retry.');
      })
      .finally(() => { if (alive && accountId() === owner) setLoading(false); });
    return () => { alive = false; };
  }, [skill, retry, editing, owner, ensureQuestionBank, loadVocabularyCatalog]);
  useEffect(() => {
    setSentences([]);
    setSentence('');
    if (practice !== 'listening-intensive' || !material) return;
    let alive = true;
    setLoading(true);
    setMaterialError('');
    loadExamSections([material])
      .then(catalog => {
        if (alive && accountId() === owner) {
          const section = catalog.sections.find(row => row.id === material) as { sentences?: SentenceOption[] } | undefined;
          setSentences(section?.sentences || []);
        }
      })
      .catch((cause: unknown) => { if (alive) setMaterialError(cause instanceof Error ? cause.message : 'Sentences could not load.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [material, practice, retry, owner]);
  const options = TASK_PRACTICES[skill] || [];
  const selected = materials.find(row => row.id === material);
  const config = useMemo(() => ({
    type: mode,
    skill,
    practice,
    estimatedMinutes: Number(minutes),
    dateKey: date,
    allowOverBudget,
    ...(material && ['writing', 'speaking'].includes(skill) ? { questionId: material } : {}),
    ...(material && ['reading', 'listening'].includes(skill) ? { sectionId: material } : {}),
    ...(sentence ? { sentenceId: sentence } : {}),
    ...(skill === 'vocabulary' && material ? { bookId: selected?.bookId, unitId: material, batchIndex: batch - 1 } : {}),
  }), [mode, skill, practice, minutes, date, allowOverBudget, material, sentence, selected?.bookId, batch]);
  const preview = useMemo((): { task?: StudyPlan; error?: string } => {
    try {
      if (!editing) {
        if (mode === 'resize') validatePlanDuration(plan, Number(minutes));
        return { task: plan || undefined };
      }
      if (skill === 'vocabulary' && material && practice !== 'due-review') {
        const maxBatch = selected?.batches || 1;
        if (!Number.isInteger(batch) || batch < 1 || batch > maxBatch) return { error: `Choose a whole batch number from 1 to ${maxBatch}.` };
      }
      return { task: manualStudyTask(fb.state, config) as StudyPlan };
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : 'Invalid task configuration.' };
    }
  }, [editing, mode, plan, skill, material, practice, selected?.batches, batch, minutes, fb.state, config]);
  const duration = mode === 'resize' || editing ? Number(minutes) : Number(plan?.estimatedMinutes || 0);
  const used = ((fb.state.plans || []) as StudyPlan[])
    .filter(row => row.dateKey === date && row.status !== 'skipped' && !row.onHold && !row.archivedAt && (mode === 'duplicate' || row.id !== plan?.id))
    .reduce((sum, row) => sum + Number(row.estimatedMinutes || 0), 0);
  const budget = studyBudget(fb.state.settings, date).daily;
  const over = Math.max(0, used + duration - budget);
  const kind = preview.task?.kind || '';
  const targetPart = preview.task?.target?.type === 'question' ? preview.task.target.part : undefined;
  const part = skill === 'writing' ? (kind === 'writing-mock' ? '1' : kind) : (targetPart === '3' ? '2' : targetPart || '1');
  const visible = materials.filter(row => (!['writing', 'speaking'].includes(skill) || row.part === part) && (row.id === material || String(row.label).toLowerCase().includes(search.toLowerCase())));
  function reset() { setMaterial(''); setSearch(''); setError(''); setAllowOverBudget(false); }
  async function refresh() {
    if (saving || scope.aborted || accountId() !== owner) return;
    setSaving(true);
    try {
      const fresh = await fb.refreshPlanningState();
      if (scope.aborted) return;
      if (plan && !fresh.plans.some(row => row.id === plan.id)) await fb.ensurePlanningRows([plan.id]);
      if (scope.aborted) return;
      setError('');
      setAllowOverBudget(false);
      setStale(false);
      setRefreshed(true);
    } catch {
      if (!scope.aborted) setError('Refresh failed. Your edits are still here. Retry to load this task.');
    } finally {
      if (!scope.aborted) setSaving(false);
    }
  }
  async function save() {
    if (saving || stale || incompatible || scope.aborted || accountId() !== owner) return;
    setSaving(true);
    setError('');
    const action = editing
      ? config
      : mode === 'resize'
        ? { type: mode, estimatedMinutes: Number(minutes), allowOverBudget }
        : { type: mode, dateKey: date, allowOverBudget };
    let feedback = '';
    try {
      if (await fb.changePlan(plan?.id || null, action, { onError: (message: string) => { feedback = message; } })) {
        if (!scope.aborted && accountId() === owner) onClose();
      } else if (!scope.aborted && accountId() === owner) {
        setStale(staleSchedule(fb.getPlanningErrorCode?.()));
        setError(feedback || 'Your task could not be saved. Retry the change.');
      }
    } catch (cause) {
      if (accountId() === owner) setError(cause instanceof Error ? cause.message : 'Your task could not be saved.');
    } finally {
      if (accountId() === owner) setSaving(false);
    }
  }
  return (
    <ModalFrame
      open
      onClose={onClose}
      title={titles[mode]}
      header={plan ? studyPlanTitle(plan) : 'Build your study day'}
      size={editing ? 'md' : 'sm'}
      busy={saving}
      footer={<>
        <button type="button" className="btn line" disabled={saving} onClick={onClose}>Cancel</button>
        {stale && <button type="button" className="btn line" disabled={saving} onClick={() => void refresh()}>Refresh plan</button>}
        <button type="button" className="btn primary" disabled={saving || stale || incompatible || !date || (over > 0 && !allowOverBudget) || Boolean(preview.error) || (editing && loading)} onClick={() => void save()}>
          {saving ? 'Saving...' : confirmLabels[mode] || 'Save change'}
        </button>
      </>}
    >
      <fieldset className="study-edit-controls task-editor" disabled={saving}>
        {(refreshed || changed) && <div className="study-alert" role="status">
          <p>Latest plan loaded. Your edits are still here.</p>
          {current && <p>Saved task · {studyPlanTitle(current)} · {current.dateKey} · {current.estimatedMinutes} min · {current.status.replace('_', ' ')}</p>}
          {incompatible && <p>This task changed or is no longer available. Close this editor and check the latest plan before making a new change.</p>}
        </div>}
        {editing && (
          <div className="task-editor-grid">
            <div className="study-edit-field">
              <span>Skill</span>
              <FilterMenu
                label="Skill"
                value={skill}
                disabled={saving}
                onChange={value => {
                  const nextSkill = value as StudySkill;
                  setSkill(nextSkill);
                  setPractice(nextSkill === 'vocabulary' ? 'learning-batch' : 'recommended');
                  reset();
                }}
                options={Object.keys(TASK_PRACTICES).map(value => ({ value, label: capital(value) }))}
              />
            </div>
            <label className="study-edit-field">
              Practice type
              <SelectField
                aria-label="Practice type"
                value={practice}
                options={options}
                disabled={saving}
                onValueChange={value => {
                  setPractice(value);
                  reset();
                  const minimum = options.find(row => row.value === value)?.minimum || 1;
                  if (value.endsWith('-mock')) setMinutes(minimum);
                  else if (minutes < minimum) setMinutes(minimum);
                }}
              />
            </label>
          </div>
        )}
        {(editing || mode === 'resize') && (
          <label className="study-edit-field">
            Task minutes
            <input aria-label="Task minutes" type="number" min={1} max={180} value={minutes || ''} onChange={event => { setMinutes(Number(event.target.value)); setAllowOverBudget(false); }} />
          </label>
        )}
        {['add', 'duplicate', 'reschedule', 'restore'].includes(mode) && (
          <div className="study-edit-field">
            <label htmlFor="task-study-date">Study date</label>
            <DateField id="task-study-date" label="Study date" value={date} onChange={value => { setDate(value); setAllowOverBudget(false); }} />
          </div>
        )}
        {editing && !practice.endsWith('-mock') && practice !== 'due-review' && (
          <section className="task-materials">
            <h3>Study material</h3>
            <p>Use the recommendation or choose a specific source.</p>
            {loading ? (
              <PanelLoadingState message="Loading available materials…" onRetry={() => setRetry(value => value + 1)} retryLabel="Retry materials" />
            ) : (
              <>
                <label className="study-edit-field">
                  Search material
                  <input type="search" aria-label="Search material" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search questions, passages or groups" />
                </label>
                <label className="study-edit-field">
                  <span>Material <span className="vocabulary-muted">({visible.length} matching)</span></span>
                  <SelectField
                    aria-label="Material"
                    disabled={saving}
                    value={material}
                    onValueChange={value => { setMaterial(value); setBatch(1); }}
                    options={[{ value: '', label: practice === 'listening-intensive' ? 'Choose a listening part' : 'Recommended material' }, ...visible.map(row => ({ value: row.id, label: row.label }))]}
                  />
                </label>
                {skill === 'vocabulary' && !loading && !materials.length ? (
                  <p className="settings-field-help">
                    No enrolled wordbooks yet.{' '}
                    {inRouter ? (
                      <Link to="/vocabulary/wordbooks">Choose a wordbook</Link>
                    ) : (
                      <a href="/vocabulary/wordbooks">Choose a wordbook</a>
                    )}
                  </p>
                ) : !visible.length ? (
                  <p className="settings-field-help">{search ? 'No matching materials. Try another search.' : 'No selectable materials loaded. You can retry or use a recommendation.'}</p>
                ) : null}
              </>
            )}
            {practice === 'listening-intensive' && material && (
              <label className="study-edit-field">
                Sentence
                <SelectField
                  aria-label="Sentence"
                  value={sentence}
                  disabled={saving}
                  onValueChange={setSentence}
                  options={[{ value: '', label: 'Choose a sentence' }, ...sentences.map((row, index) => ({ value: row.id, label: `Sentence ${index + 1} · ${row.text || row.transcript || ''}` }))]}
                />
              </label>
            )}
            {skill === 'vocabulary' && material && (
              <label className="study-edit-field">
                Batch number
                <input type="number" aria-label="Batch number" min={1} max={selected?.batches || 1} step={1} value={Number.isNaN(batch) ? '' : batch} onChange={event => setBatch(event.target.value === '' ? NaN : Number(event.target.value))} />
              </label>
            )}
          </section>
        )}
        {materialError && (
          <div className="study-alert" role="alert">
            {materialError}
            <button type="button" className="btn line" onClick={() => setRetry(value => value + 1)}>Retry materials</button>
          </div>
        )}
        <section className={`task-budget${over ? ' is-over' : ''}`} aria-label="Task budget">
          <p>Daily budget <strong>{budget} min</strong></p>
          <dl>
            <div><dt>Other tasks</dt><dd>{used} min</dd></div>
            <div><dt>After this change</dt><dd>{used + duration} min</dd></div>
            <div><dt>{over ? 'Extra time' : 'Remaining'}</dt><dd>{over || Math.max(0, budget - used - duration)} min</dd></div>
          </dl>
          {over > 0 && (
            <label className="check-field task-overage-confirm">
              <input type="checkbox" checked={allowOverBudget} onChange={event => setAllowOverBudget(event.target.checked)} />
              Keep extra {over} minutes on this day
            </label>
          )}
        </section>
        {preview.task && (
          <section className="task-preview">
            <h3>{editing ? studyPlanTitle(preview.task) : 'Completion condition'}</h3>
            <p>{receptivePlanCompletionDescription(preview.task) || 'Save the selected practice result.'}</p>
            <small>{editing ? 'This task will be kept when automatic plans are rebuilt.' : 'The chosen material and progress are preserved.'}</small>
            <LearningTaskDetails plan={preview.task} batchSize={fb.state.settings.vocabulary?.learningBatchSize || 10} />
          </section>
        )}
        {preview.error && <p className="study-alert" role="alert">{preview.error}</p>}
        {error && <p className="study-alert" role="alert">{error}</p>}
      </fieldset>
    </ModalFrame>
  );
}
