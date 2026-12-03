import { getNodeModule } from './fsBridge';

export interface BricksOptions {
  tempDir: string;
  label: string;
  durationSeconds: number;
  fpsNumerator?: number;
  fpsDenominator?: number;
  hasVideo?: boolean;
  hasAudio?: boolean;
}

export function createBricksTempFile(options: BricksOptions): string {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');

  if (!fs.existsSync(options.tempDir)) {
    fs.mkdirSync(options.tempDir, { recursive: true });
  }

  const num = options.fpsNumerator ?? 30000;
  const den = options.fpsDenominator ?? 1001;
  const fps = num / den;
  const frameCount = Math.max(1, Math.round(options.durationSeconds * fps));
  const safeLabel = options.label.replace(/[<>:"\/\\|?*]/g, '_').slice(0, 40) || 'Preview';
  const filePath = path.join(options.tempDir, `${safeLabel}_${Date.now()}.albertbricks`);

  const payload = {
    streams: [
      {
        hasVideo: options.hasVideo !== undefined ? Boolean(options.hasVideo) : true,
        hasAudio: Boolean(options.hasAudio),
        videoFrameRate: num,
        videoFrameRateDivisor: den,
        videoFrameCount: frameCount,
      },
    ],
  };

  fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
  return filePath;
}

export function removeBricksTempFileSafe(filePath?: string | null): void {
  if (!filePath) return;
  try {
    const fs = getNodeModule('fs');
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors for locked/already-removed temp files
  }
}
