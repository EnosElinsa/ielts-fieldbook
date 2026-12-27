/** Local preflight -> explicitly authorised remote comparison -> reviewed apply.
 * Client construction is deferred until the target and local digest agree. */
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = value => JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
const hash = value => digest(canonical(value));
const modes = ['dry-run', 'compare', 'apply'];
const keys = ['target', 'source', 'input', 'confirm', 'confirm-delete', 'catalog', 'assets', 'audit', 'manifest'];

export function seedOptions(args, exam = false) {
  const options = Object.fromEntries([...modes, 'prune', 'help', ...keys].map(key =>
    [key, { type: keys.includes(key) ? 'string' : 'boolean', multiple: true }]));
  const { values } = parseArgs({ args, options, allowPositionals: false });
  if (Object.values(values).some(v => v.length !== 1) || modes.filter(key => values[key]).length > 1)
    throw Error('Use one mode and supply each option once.');
  if (exam ? values.source : values.catalog || values.assets || values.audit || values.manifest)
    throw Error('Use --catalog and --assets for exams or --source for other catalogues.');
  const flags = Object.fromEntries(Object.entries(values).map(([key, list]) =>
    [key === 'confirm-delete' ? 'confirmDelete' : key, list[0]]));
  if ((flags.prune || flags.confirmDelete) && (!flags.apply || !flags.prune || !flags.confirmDelete))
    throw Error('Deletion requires --apply, --prune and --confirm-delete.');
  if (flags.confirm && !flags.apply) throw Error('Only apply accepts a difference confirmation.');
  return flags;
}

export function checkSharedRows(tables) {
  const privateKey = /^(?:user_?id|account_?id|cookies?|access_token|refresh_token|service_role_key|responses|transcriptInput|selfRating|user_audio|history|wrongCount|records|recordings?|session_?id)$/i;
  function check(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (privateKey.test(key)) throw Error('Shared catalogue contains personal data.');
      check(child);
    }
  }
  for (const [table, rows] of Object.entries(tables)) {
    if (!Array.isArray(rows) || !rows.length) throw Error('Missing or empty table ' + table);
    const ids = new Set();
    for (const row of rows) {
      if (typeof row?.id !== 'string' || !row.id.trim() || ids.has(row.id))
        throw Error('Missing or duplicate identifier in ' + table);
      ids.add(row.id);
      check(row.payload ?? row);
    }
  }
}

async function connect(endpoint) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw Error('Administrator configuration is missing.');
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(endpoint, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    storage: client.storage,
    async page(table, start, size) {
      const { data, count, error } = await client.from(table)
        .select('id,payload', { count: 'exact' }).order('id').range(start, start + size - 1);
      if (error) throw Error('Comparison failed for ' + table);
      return { rows: data, count };
    },
    async write(table, rows) {
      const { error } = await client.from(table).upsert(rows, { onConflict: 'id' });
      if (error) throw Error('Write failed for ' + table + '. Recheck the difference before retrying.');
    },
    async remove(table, ids) {
      const { error } = await client.from(table).delete().in('id', ids);
      if (error) throw Error('Removal interrupted. Recheck the difference before retrying.');
    },
  };
}

async function snapshot(adapter, table) {
  const rows = new Map();
  let expected;
  do {
    const { rows: page, count } = await adapter.page(table, rows.size, 250);
    if (!Array.isArray(page) || !Number.isSafeInteger(count) || count < 0 ||
      (expected !== undefined && count !== expected) || rows.size + page.length > count ||
      (!page.length && rows.size !== count)) throw Error('Incomplete or changing remote page.');
    expected = count;
    for (const row of page) {
      if (!row.id || rows.has(row.id) || row.payload === undefined) throw Error('Invalid or repeated remote identifier.');
      rows.set(row.id, hash(row.payload));
    }
  } while (rows.size < expected);
  return rows;
}

async function difference(adapter, tables, target, input) {
  const summary = {}, updates = {}, stale = {}, reviewed = {};
  for (const [table, records] of Object.entries(tables)) {
    const remote = await snapshot(adapter, table);
    const local = new Set(records.map(row => row.id));
    const extra = [...remote].filter(([id]) => !local.has(id));
    let added = 0;
    updates[table] = records.filter(row => {
      if (!remote.has(row.id)) added++;
      return remote.get(row.id) !== hash(row.payload);
    });
    stale[table] = extra;
    reviewed[table] = [...remote];
    summary[table] = { added, changed: updates[table].length - added, extra: extra.length };
  }
  return { summary, updates, stale, confirm: hash({ target, input, reviewed }), confirmDelete: hash({ target, input, stale }) };
}

function checkTarget(flags) {
  const endpoint = flags.endpoint || process.env.SUPABASE_URL;
  if (!flags.target || flags.target !== endpoint) throw Error('The explicit target must match SUPABASE_URL.');
  const url = new URL(endpoint);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.origin !== endpoint || !(url.protocol === 'https:' || loopback && url.protocol === 'http:'))
    throw Error('Use an exact HTTPS target origin or local loopback origin.');
  return endpoint;
}

export async function runSeed(config, flags) {
  const { source, kind, tables, assets = [] } = config;
  if (!Object.keys(tables).length) throw Error('No catalogue supplied.');
  checkSharedRows(tables);
  const input = hash({ source, kind, tables, assets });
  const counts = Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length]));
  const local = { mode: 'dry-run', counts, input, assets: assets.length };
  if (!flags.compare && !flags.apply) return local;
  if (flags.prune && kind !== 'bank') throw Error('Only the writing and speaking bank supports removal.');
  if (flags.input !== input || !(flags.source || flags.catalog) || !source)
    throw Error('Specify and verify the source and reviewed input digest before connecting.');
  const target = checkTarget(flags);
  if (flags.apply && (!flags.confirm || flags.prune && !flags.confirmDelete))
    throw Error('Review and confirm the difference and any deletions first.');
  const adapter = await (config.connect ?? connect)(target);
  const diff = await difference(adapter, tables, target, input);
  if (!flags.apply) {
    const ids = Object.fromEntries(Object.entries(diff.stale).map(([name, rows]) => [name, rows.map(([id]) => id)]));
    return { ...local, mode: 'compare', summary: diff.summary, confirm: diff.confirm,
      ...(kind === 'bank' ? { extraIds: ids, confirmDelete: diff.confirmDelete } : {}) };
  }
  if (flags.confirm !== diff.confirm || flags.prune && flags.confirmDelete !== diff.confirmDelete)
    throw Error('The difference has changed. Compare again.');
  await config.upload?.(adapter);
  for (const [table, updates] of Object.entries(diff.updates)) {
    for (let i = 0; i < updates.length; i += 100) {
      const batch = updates.slice(i, i + 100).map(row => ({ ...row, updated_at: new Date().toISOString() }));
      await adapter.write(table, batch);
    }
  }
  const after = await difference(adapter, tables, target, input);
  if (Object.values(after.updates).some(rows => rows.length) || after.confirmDelete !== diff.confirmDelete)
    throw Error('Write verification failed or remote data changed. No deletions attempted.');
  if (flags.prune) {
    for (const [table, extra] of Object.entries(after.stale)) {
      for (let i = 0; i < extra.length; i += 50)
        await adapter.remove(table, extra.slice(i, i + 50).map(([id]) => id));
    }
    const verified = await difference(adapter, tables, target, input);
    if (Object.values(verified.summary).some(row => row.extra || row.changed || row.added))
      throw Error('Removal verification failed. Compare again.');
  }
  return { ...local, mode: 'apply', summary: diff.summary, pruned: Boolean(flags.prune) };
}

export const asRows = records => records.map(payload => ({ id: payload.id, payload }));
