import type { TrayItem, TrayProfile } from '../shared/types';
import { getDefaultDataDir } from './configStore';
import { getNodeModule } from './fsBridge';

/** Where the animated-preview thumbnails of Trays live: `<data dir>/Trays/previews/<trayId>/tNN.jpg`. */
export function resolveTrayPreviewsDir(): string {
  const path = getNodeModule('path');
  return path.join(getDefaultDataDir(), 'Trays', 'previews');
}

function normalize(p: string): string {
  const path = getNodeModule('path');
  return path.resolve(p).replace(/\\/g, '/').toLowerCase();
}

/**
 * Deletes the preview frames of a removed Tray, unless another Tray (a duplicate shares them) still lists the file.
 * Only image files inside the previews folder are ever deleted: a Tray file edited by hand cannot make this remove
 * anything else. Emptied folders go too.
 */
export function pruneTrayPreviewFrames(
  removed: TrayItem,
  profiles: TrayProfile[],
  previewsRoot: string = resolveTrayPreviewsDir(),
): void {
  const frames = removed.preview?.frames ?? [];
  if (frames.length === 0) return;
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const root = `${normalize(previewsRoot)}/`;
  const stillUsed = new Set(
    profiles.flatMap((p) => p.items).flatMap((item) => item.preview?.frames ?? []).map(normalize),
  );
  const dirs = new Set<string>();
  for (const frame of frames) {
    const key = normalize(frame);
    if (stillUsed.has(key) || !key.startsWith(root) || !/\.(jpe?g|png)$/i.test(key)) continue;
    try {
      fs.unlinkSync(frame);
      dirs.add(path.dirname(frame));
    } catch {
      // already gone or locked: leaving a thumbnail behind is harmless
    }
  }
  for (const dir of dirs) {
    if (!`${normalize(dir)}/`.startsWith(root)) continue;
    try {
      fs.rmdirSync(dir); // fails (and is ignored) unless the folder is empty
    } catch {
      // not empty
    }
  }
}
