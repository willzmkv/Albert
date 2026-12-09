import { useEffect } from 'react';
import { useAlbertStore } from './state/useAlbertStore';

let ran = false;

/**
 * Once per panel session, as soon as trays exist: rename/refile earlier imports and build the animated preview of
 * imported trays that have none (from their clips still on the timeline). Safe to call from any view.
 */
export function useTrayImportMaintenance(): void {
  const count = useAlbertStore((s) => s.traysItems.length);
  const repair = useAlbertStore((s) => s.repairAssetTrays);
  const generate = useAlbertStore((s) => s.generateMissingTrayPreviews);
  useEffect(() => {
    if (ran || count === 0) return;
    ran = true;
    repair();
    void generate();
  }, [count, repair, generate]);
}
