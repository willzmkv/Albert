import { filePathToUrl } from './cepBridge';
import { getNodeModule } from '../node/fsBridge';
import { thumbnailPathFor } from '../shared/trayBrowse';

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = url;
  });
}

/**
 * Shrinks exported full-size PNG frames to small JPG thumbnails next to them (t00.jpg, ...) and deletes the PNGs.
 * Returns the thumbnail paths; a frame that fails to convert is dropped.
 */
export async function downscaleFramesToThumbnails(frames: string[], width: number): Promise<string[]> {
  const fs = getNodeModule('fs');
  const out: string[] = [];
  for (const frame of frames) {
    try {
      const img = await loadImage(`${filePathToUrl(frame)}?t=${Date.now()}`);
      const height = Math.max(1, Math.round((width * img.naturalHeight) / Math.max(1, img.naturalWidth)));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const base64 = canvas.toDataURL('image/jpeg', 0.82).split(',')[1] ?? '';
      if (!base64) continue;
      const target = thumbnailPathFor(frame);
      fs.writeFileSync(target, Buffer.from(base64, 'base64'));
      try {
        fs.unlinkSync(frame);
      } catch {
        // leaving the big file behind only wastes space
      }
      out.push(target);
    } catch {
      // skip this frame
    }
  }
  return out;
}
