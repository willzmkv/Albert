import type { AssetItem } from '../../shared/types';
import { hostApi } from '../cepBridge';
import { readControlSurfaceStatus } from '../../node/controlSurfaceClient';
import { getNodeProcess } from '../../node/fsBridge';
import { readZipEntrySync } from '../../node/zipEntry';

/**
 * Drags of library files into Premiere. AlbertNative.dll reads this type and presents the file to Premiere the way its
 * own Media Browser and Graphics Templates panels do, so the timeline shows the clip at its real length.
 * The format is parsed in native/premiere-live/src/dragdata.cpp.
 */
export const ALBERT_ASSET_DND_MIME = 'application/x-albert-asset';
/** Set as well for a MOGRT: the timeline refuses one without the definition.json from inside the file. */
export const ALBERT_DEFINITION_DND_MIME = 'application/x-albert-definition';

const NATIVE_DRAG_STATUS = 'library drag';
const RECHECK_MS = 3000;

let ready = false;
let checkedAt = -Infinity;

/** The status file outlives Premiere, so it only counts while the Premiere that wrote it runs. */
function writerIsRunning(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    getNodeProcess().kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** True once the native module of the running Premiere has taken charge of library drags. */
export function isNativeAssetDragReady(now = Date.now()): boolean {
  if (ready || now - checkedAt < RECHECK_MS) return ready;
  checkedAt = now;
  const status = readControlSurfaceStatus();
  ready = Boolean(status?.native?.includes(NATIVE_DRAG_STATUS)) && writerIsRunning(status?.pid);
  return ready;
}

export function resetNativeAssetDragForTests(): void {
  ready = false;
  checkedAt = -Infinity;
}

/**
 * The definition.json of a template, saying that it has no sound, in the same words as one that never had any.
 * Edited as text: it holds 64-bit numbers that JSON.parse would round.
 */
export function silentDefinition(definition: string): string {
  return definition
    .replace(/("hasaudio"\s*:\s*)true/g, '$1false')
    .replace(/("audiochannellayout"\s*:\s*)\[[^\]]*\]/g, '$1[]')
    .replace(/("audiosamplerate"\s*:\s*\{\s*"ticksperframe"\s*:\s*)\d+/g, (_, start: string) => `${start}9223372036854775807`);
}

/** False when the file cannot be offered to the native module: the drag then carries nothing for it. */
export function writeAssetDrag(dt: DataTransfer, item: AssetItem, withAudio = true): boolean {
  if (item.kind === 'mogrt') {
    const definition = readZipEntrySync(item.path, 'definition.json');
    if (!definition) return false;
    dt.setData(ALBERT_DEFINITION_DND_MIME, withAudio ? definition : silentDefinition(definition));
  }
  // The timeline may answer with "move" or "copy"; refusing either would cancel the drop.
  dt.effectAllowed = 'copyMove';
  // Runs while the pointer is still on its way to the timeline. If it fails, the drag still works after most items.
  if (isNativeAssetDragReady()) hostApi.freeSourceTracks().catch(() => {});
  const media = item.kind === 'video' && !withAudio ? 'media-silent' : 'media';
  dt.setData(ALBERT_ASSET_DND_MIME, `${item.kind === 'mogrt' ? 'template' : media}\n${item.path}`);
  return true;
}

/**
 * Offers an Albert placeholder (.albertbricks) to the timeline, through the native module when it is there. Albert
 * replaces the placeholder with the real clips after the drop.
 */
export function writePlaceholderDrag(dt: DataTransfer, path: string): void {
  dt.setData('com.adobe.cep.dnd.file.0', path);
  if (!isNativeAssetDragReady()) return;
  dt.effectAllowed = 'copyMove';
  hostApi.freeSourceTracks().catch(() => {});
  dt.setData(ALBERT_ASSET_DND_MIME, `media\n${path}`);
}
