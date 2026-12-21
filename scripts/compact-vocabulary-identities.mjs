import { readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

export function compactVocabularyScope(mapping) {
  const bookIndexes = new Map(mapping.books.map((book, index) => [book.id, index]));
  const books = mapping.books.map(book =>
    book.oldId === `guixue:${book.sourceBookId}`
      ? [book.id, book.sourceBookId]
      : [book.id, book.sourceBookId, book.oldId],
  );
  const units = mapping.units.map(unit => {
    const bookIndex = bookIndexes.get(unit.bookId);
    assert.notEqual(bookIndex, undefined, `Unknown book for unit: ${unit.id}`);
    const book = mapping.books[bookIndex];
    const shortId = unit.id.startsWith(`${book.id}-`) ? unit.id.slice(book.id.length + 1) : `=${unit.id}`;
    const row = [shortId, bookIndex, unit.sourceUnitId];
    const defaultOldId = unit.sourceUnitId;
    const defaultOldStorageId = `${book.oldId}:${unit.oldId || defaultOldId}`;
    if (unit.oldId !== defaultOldId || unit.oldStorageId !== defaultOldStorageId) {
      row.push(unit.oldId);
      if (unit.oldStorageId !== defaultOldStorageId) row.push(unit.oldStorageId);
    }
    return row;
  });
  return { version: mapping.version, books, units };
}

export function compactVocabularyLegacy(mapping) {
  const groups = new Map();
  const units = new Map(mapping.units.map((unit, index) => [unit.oldStorageId, index]));
  for (const member of mapping.memberships) {
    const split = member.oldId.lastIndexOf(':');
    const unit = units.get(member.oldId.slice(0, split));
    assert.notEqual(unit, undefined, `Unknown legacy group: ${member.oldId}`);
    const rows = groups.get(unit) || [];
    const sourceId = member.oldId.slice(split + 1);
    assert.equal(String(Number(sourceId)), sourceId, 'Legacy member identifiers must be losslessly numeric');
    assert.equal(member.id, `${mapping.units[unit].id}-member-${String(rows.length + 1).padStart(3, '0')}`);
    rows.push([Number(sourceId), member.entryId]);
    groups.set(unit, rows);
  }
  return { version: mapping.version, groups: [...groups] };
}

export function compactVocabularyIdentities(mapping) {
  return {
    scope: compactVocabularyScope(mapping),
    legacy: compactVocabularyLegacy(mapping),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const input = await readFile(path.join(root, 'src/domain/vocabulary/identityMapping.json'), 'utf8');
  const { scope, legacy } = compactVocabularyIdentities(JSON.parse(input));
  const scopeOutput = JSON.stringify(scope) + '\n';
  const legacyOutput = JSON.stringify(legacy) + '\n';
  assert.ok(Buffer.byteLength(scopeOutput) < 10 * 1024, `identityScopeRuntime.json exceeds 10 KB (${Buffer.byteLength(scopeOutput)} bytes)`);
  const scopeTarget = path.join(root, 'src/domain/vocabulary/identityScopeRuntime.json');
  const legacyTarget = path.join(root, 'src/domain/vocabulary/identityLegacyRuntime.json');
  const obsoleteTarget = path.join(root, 'src/domain/vocabulary/identityRuntime.json');
  if (process.argv.includes('--check')) {
    assert.equal((await readFile(scopeTarget, 'utf8')).replace(/\r\n/g, '\n'), scopeOutput, 'Run node scripts/compact-vocabulary-identities.mjs to refresh identityScopeRuntime.json');
    assert.equal((await readFile(legacyTarget, 'utf8')).replace(/\r\n/g, '\n'), legacyOutput, 'Run node scripts/compact-vocabulary-identities.mjs to refresh identityLegacyRuntime.json');
  } else {
    await writeFile(scopeTarget, scopeOutput);
    await writeFile(legacyTarget, legacyOutput);
    await rm(obsoleteTarget, { force: true });
  }
  console.log(`Vocabulary identity resources: scope=${Buffer.byteLength(scopeOutput)} bytes, legacy=${Buffer.byteLength(legacyOutput)} bytes (authoring: ${Buffer.byteLength(input)} bytes)`);
}
