import legacyCompact from './identityLegacyRuntime.json';

export type VocabularyMembershipIdentity = { oldId: string; id: string; entryId: string };

export function buildLegacyMemberships(
  units: readonly { id: string; oldStorageId: string }[],
): VocabularyMembershipIdentity[] {
  return (legacyCompact.groups as [number, [number, string][]][]).flatMap(([unitIndex, rows]) => {
    const unit = units[unitIndex];
    return rows.map(([sourceId, entryId], index) => ({
      oldId: `${unit.oldStorageId}:${sourceId}`,
      id: `${unit.id}-member-${String(index + 1).padStart(3, '0')}`,
      entryId,
    }));
  });
}
