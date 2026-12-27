import { useEffect, useState } from 'react';
import { accountId, accountGeneration } from '../storage/accountIdentity';
import { conflictKey, deviceKeys } from '../storage/deviceWork';
import { readExamRecovery } from '../storage/examRecovery';

// A retained conflict is also evidence that a prompt has been opened on another
// device. Keep the exposure overlay separate from the original responses.
type Exposure = Map<string, Set<string>>;
export function readExposure(owner:string | null):Exposure {
  const index:Exposure = new Map();
  if (!owner || owner !== accountId()) return index;
  try {
    for (const key of deviceKeys(owner)) {
      if (!key.startsWith(conflictKey)) continue;
      const row = readExamRecovery<{key:string;data:{entries?:{id:string}[]}}>(owner,key);
      if (!row || !Array.isArray(row.data?.entries)) continue;
      const ids = index.get(row.key) ?? new Set<string>();
      for (const e of row.data.entries) if (typeof e?.id === 'string') ids.add(e.id);
      index.set(row.key,ids);
    }
  } catch { /* A failed device write also blocks opening a new prompt. */ }
  return index;
}

export function useExposure(owner:string | null) {
  const [exposure,setExposure] = useState(() => readExposure(owner));
  useEffect(() => {
    const generation = accountGeneration();
    function refresh(event:StorageEvent) {
      if (generation === accountGeneration() && owner === accountId() && (!event.key || event.key.includes(conflictKey))) setExposure(readExposure(owner));
    }
    window.addEventListener('storage',refresh);
    return () => window.removeEventListener('storage',refresh);
  },[owner]);
  return exposure;
}
