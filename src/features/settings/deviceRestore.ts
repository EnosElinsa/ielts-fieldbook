import { accountId, accountSignal } from '../../storage/accountIdentity';
import { conflictKey, deviceFormat, deviceKeys, deviceLimit, practiceKey } from '../../storage/deviceWork';
import { invalidRecovery, recoverySnapshot, writeExamRecovery } from '../../storage/examRecovery';
import { reading, v1Reading } from '../guides/reading';
import { listening, v1Listening } from '../guides/listening';
import { speaking, v1Speaking } from '../guides/speaking';
import { vocabulary, v1Vocabulary } from '../guides/vocabulary';
import { validBook, type Book } from '../guides/journal';
import { tracks } from '../writing/lessons/catalog';
import { readWorkbook, type Workbook } from '../writing/lessons/course';
import { readRewrite, type Rewrite } from '../writing/lessons/progress';
import { validJournal, type Journal } from '../writing/transfer/journal';

type Row = { key: string; data: unknown };
type Step = { key: string; data: unknown; destination: string; before: string | null };
type DevicePreview = {
  owner: string; scope: AbortSignal; steps: Step[]; invalid: number; added: number; identical: number; conflicts: number;
};
const guides = [...reading, ...listening, ...speaking, ...vocabulary];
const legacy = [...v1Reading, ...v1Listening, ...v1Speaking, ...v1Vocabulary];
const courses = Object.values(tracks).flat();

function fields(value: unknown, names: string) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => names.split(' ').includes(key));
}
function dates(value: unknown, keys: string) {
  return value === undefined || (fields(value, keys) && Object.values(value as object).every(at => Number.isSafeInteger(at) && at > 0));
}

function restoreData(row: Row): unknown {
  const { key, data } = row;
  if (!practiceKey.test(key) || !data) return;
  if (key.startsWith('guides:')) {
    const b = data as Book;
    const lesson = (b.edition === 2 ? guides : legacy).find(l => key === 'guides:v1:' + l.id);
    if (!lesson || !fields(b, 'current entries edition') || !validBook(b, lesson) ||
      !b.entries.every(e => fields(e, 'id opened updated support plays playedThrough notes draft answers followUp phase revisions reflection finished interruptedAt helpAt playback imported order') &&
        e.answers.every(a => fields(a, 'text at support')) &&
        (!e.answers.length || !key.includes(':l-') || e.playedThrough || e.support.includes('transcript')) &&
        (e.interruptedAt === undefined || (Number.isSafeInteger(e.interruptedAt) && e.interruptedAt >= e.opened && e.interruptedAt <= e.updated)) &&
        dates(e.helpAt, 'guided hint familiar replay transcript') &&
        (key.includes(':l-') || (!e.plays && !e.playback?.length && !e.support.some(s => s === 'transcript' || s === 'replay'))) &&
        (b.edition !== 2 || (e.helpAt && Object.keys(e.helpAt).length === e.support.length &&
          e.support.every(s => e.helpAt![s]! >= e.opened && e.helpAt![s]! <= e.updated) &&
          e.answers.every(a => e.support.every(s => a.support.includes(s) ? e.helpAt![s]! <= a.at : e.helpAt![s]! >= a.at)) &&
          (e.playback?.filter(p => p.event === 'start').length ?? 0) === e.plays &&
          !!e.playback?.some(p => p.event === 'end') === e.playedThrough)) &&
        (e.playback === undefined || (Array.isArray(e.playback) && e.playback.every((p,i,list) => fields(p, 'event at') &&
          (p.event === 'start' || list[i-1]?.event === 'start') && (!i || list[i-1].at <= p.at) &&
          ['start','pause','end','failure'].includes(p.event) && Number.isSafeInteger(p.at) && p.at >= e.opened && p.at <= e.updated))))) return;
    return { ...b, entries: b.entries.map(e => ({ ...e, imported: true })) };
  }
  if (key.startsWith('writing:skills:')) {
    const j = data as Journal;
    if (!fields(j, 'current entries edition stamp') || !validJournal(j, key.split(':').at(-1)!) ||
      !j.entries.every(e => fields(e, 'id opened imported supportAt order phase draft first submitted interruptedAt revisions choices hint model familiar reflection completed') &&
        (e.interruptedAt === undefined || (Number.isSafeInteger(e.interruptedAt) && e.interruptedAt >= e.opened)) &&
        dates(e.supportAt, 'hint model familiar') &&
        (j.edition !== 2 || (e.supportAt && (['model','hint','familiar'] as const).every(k =>
          e[k] ? e.supportAt![k]! >= e.opened : e.supportAt![k] === undefined))) &&
        (!e.reflection || ['done','revise','review'].includes(e.phase)) && (!e.model || e.hint || e.familiar) &&
        (!e.revisions.length || !!e.completed))) return;
    return { ...j, entries: j.entries.map(e => ({ ...e, imported: true })) };
  }
  const [, , , id, suffix] = key.split(':');
  const course = courses.find(c => (['line', 'discussion'].includes(c.id) ? c.task : c.id) === id);
  if (!course) return;
  if (suffix === 'support') return ['hints','guided','timed'].includes(String(data)) && typeof data === 'string' ? data : undefined;
  if (suffix === 'timed') {
    const r = data as Rewrite;
    if (!fields(r,'phase seconds text checks revision') || !Array.isArray(r.checks)) return;
    const clean = readRewrite(course,r);
    if (r.phase === clean.phase && r.seconds === clean.seconds && r.text === clean.text && r.revision === clean.revision &&
      JSON.stringify(r.checks) === JSON.stringify(clean.checks)) return r;
    return;
  }
  const b = data as Workbook;
  if (!fields(b,'step answers notes checks sentence') || !Array.isArray(b.answers) || !Array.isArray(b.notes) || !Array.isArray(b.checks)) return;
  const clean = readWorkbook(course,b);
  if (clean.step !== b.step || clean.answers.length !== b.answers.length || (b.sentence !== undefined && clean.sentence !== b.sentence) ||
    JSON.stringify(clean.notes) !== JSON.stringify(b.notes) || JSON.stringify(clean.checks) !== JSON.stringify(b.checks)) return;
  if (!b.answers.every((a,i) => fields(a,'choice text compared checked') && a.choice === clean.answers[i].choice &&
    a.text === clean.answers[i].text && (a.compared ?? false) === !!clean.answers[i].compared &&
    (a.checked ?? false) === !!clean.answers[i].checked)) return;
  return b;
}

function snapshot(owner: string, key: string) {
  const disk = recoverySnapshot(owner, key);
  if (disk === invalidRecovery) throw new Error('A device copy is damaged. Nothing was replaced.');
  return disk;
}

export function previewDevice(text: string, owner: string): DevicePreview {
  if (!owner || owner !== accountId()) throw new Error('Sign in to the original account.');
  if (new Blob([text]).size > deviceLimit) throw new Error('The file exceeds 6 MiB.');
  let file;
  try { file = JSON.parse(text); } catch { throw new Error('This file is not readable JSON.'); }
  if (!file || file.format !== deviceFormat || file.version !== 1 || !Array.isArray(file.records) ||
      !file.records.length || file.records.length > 512) throw new Error('Choose a version 1 practice package with 1–512 records.');
  if (file.owner !== owner) throw new Error('This file belongs to another account.');
  const preview: DevicePreview = { owner, scope: accountSignal(), added: 0, identical: 0, conflicts: 0, invalid: 0, steps: [] };
  const copies = deviceKeys(owner).filter(k => k.startsWith(conflictKey)).map(k => snapshot(owner,k)?.data as Row);
  const seen = new Set<string>();
  for (const raw of file.records as Row[]) {
    try {
      if (!fields(raw, 'key data') || typeof raw.key !== 'string' || seen.has(raw.key)) throw new Error();
      seen.add(raw.key);
      const copied = raw.key.startsWith(conflictKey);
      const row = copied ? raw.data as Row : raw;
      if (!fields(row, 'key data') || typeof row.key !== 'string') throw new Error();
      const data = restoreData(row);
      if (data === undefined) throw new Error();
      const disk = snapshot(owner, row.key);
      if ((disk && (JSON.stringify(disk.data) === JSON.stringify(row.data) || JSON.stringify(disk.data) === JSON.stringify(data))) ||
          copies.some(c => c?.key === row.key && JSON.stringify(c.data) === JSON.stringify(data))) {
        preview.identical++;
        continue;
      }
      const conflict = copied || !!disk;
      if (conflict) {
        copies.push({key:row.key,data});
        preview.conflicts++;
      }
      else preview.added++;
      preview.steps.push({ key: row.key, data: conflict ? { key: row.key, data } : data,
        destination: conflict ? conflictKey + crypto.randomUUID() : row.key, before: disk?.raw ?? null });
    } catch { preview.invalid++; }
  }
  // A package may carry a current record plus a separate copy of the same key.
  // Write copies first so the original destination precondition stays true.
  preview.steps.sort((a,b) => Number(a.destination === a.key) - Number(b.destination === b.key));
  return preview;
}

// Add only. A failed write leaves an idempotent prefix. Re-preview the same file to resume.
export function applyDevice(preview: DevicePreview) {
  const { owner, scope } = preview;
  function check(step?: Step) {
    if (scope.aborted || owner !== accountId()) throw new Error('Account changed. Open the file again.');
    if (step && ((snapshot(owner,step.key)?.raw ?? null) !== step.before || snapshot(owner,step.destination)))
      throw new Error('Practice changed in another tab. Preview the file again.');
  }
  check();
  preview.steps.forEach(check);
  for (const step of preview.steps) {
    check(step);
    const rev = crypto.randomUUID();
    if (!writeExamRecovery(owner,step.destination,step.data,rev) ||
      JSON.parse(snapshot(owner,step.destination)?.raw ?? '{}').revision !== rev)
      throw new Error('Restore stopped. Keep the file, check storage and preview again to continue.');
  }
}
