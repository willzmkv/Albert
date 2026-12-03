import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBricksTempFile } from '../src/node/bricksBuilder';

describe('bricksBuilder', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-bricks-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes valid .albertbricks stream metadata file', () => {
    const filePath = createBricksTempFile({
      tempDir: tmpDir,
      label: 'Hero Title',
      durationSeconds: 5,
      fpsNumerator: 30000,
      fpsDenominator: 1001,
      hasAudio: true,
    });

    expect(filePath.endsWith('.albertbricks')).toBe(true);
    expect(fs.existsSync(filePath)).toBe(true);
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    expect(parsed.streams).toEqual([
      {
        hasVideo: true,
        hasAudio: true,
        videoFrameRate: 30000,
        videoFrameRateDivisor: 1001,
        videoFrameCount: 150,
      },
    ]);
  });
});
