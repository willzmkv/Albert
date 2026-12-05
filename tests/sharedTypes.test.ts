import { describe, expect, it } from 'vitest';
import { buildCatalogFolderTree, flattenCatalogEffects } from '../src/shared/effectsUtils';
import {
  classifyExtension,
  isIgnoredDirName,
  isValidMediaExtension,
  MogrtControlType,
  PLATES_FOLDER_NAME,
  LEGACY_STACKS_FOLDER_NAME,
  isPlatesFolderName,
  type ClipEffectsSelectionState,
  type CurveSegmentMetaRecord,
  type SavedCurvePreset,
} from '../src/shared/types';

describe('shared/types', () => {
  it('classifies supported asset extensions case-insensitively', () => {
    expect(classifyExtension('.MOGRT')).toBe('mogrt');
    expect(classifyExtension('.mp4')).toBe('video');
    expect(classifyExtension('.MOV')).toBe('video');
    expect(classifyExtension('.wav')).toBe('audio');
    expect(classifyExtension('.mp3')).toBe('audio');
    expect(classifyExtension('.PNG')).toBe('image');
    expect(classifyExtension('.aep')).toBeNull();
    expect(classifyExtension('.txt')).toBeNull();
    expect(isValidMediaExtension('.mogrt')).toBe(true);
    expect(isValidMediaExtension('.mhitemdata')).toBe(false);
  });

  it('ignores internal AE/cache/tool directories', () => {
    expect(isIgnoredDirName('(Footage)')).toBe(true);
    expect(isIgnoredDirName('_tools')).toBe(true);
    expect(isIgnoredDirName('_AlbertPreviews')).toBe(true);
    expect(isIgnoredDirName('Adobe After Effects Auto-Save')).toBe(true);
    expect(isIgnoredDirName('Transitions')).toBe(false);
  });

  it('matches Adobe MOGRT control enum numeric values', () => {
    expect(MogrtControlType.Checkbox).toBe(1);
    expect(MogrtControlType.Slider).toBe(2);
    expect(MogrtControlType.Color).toBe(4);
    expect(MogrtControlType.Text).toBe(6);
    expect(MogrtControlType.Group).toBe(10);
    expect(MogrtControlType.Dropdown).toBe(13);
    expect(MogrtControlType.Media).toBe(14);
  });

  it('organizes Premiere effects into hierarchical Premiere-style folders', () => {
    const entries = flattenCatalogEffects({
      videoEffects: ['Gaussian Blur', 'Lumetri Color', 'S_Glow'],
      audioEffects: ['Balance', 'Parametric Equalizer'],
      videoTransitions: ['Cross Dissolve'],
      audioTransitions: ['Constant Power'],
    });
    const tree = buildCatalogFolderTree(entries);
    const rootNames = tree.map((n) => n.name);
    expect(rootNames).toEqual([
      'Audio Effects',
      'Audio Transitions',
      'Video Effects',
      'Video Transitions',
    ]);

    const audioRoot = tree.find((n) => n.name === 'Audio Effects')!;
    expect(audioRoot.children.map((c) => c.name)).toContain('Time and Pitch');
    expect(audioRoot.children.map((c) => c.name)).toContain('Filter and EQ');

    const videoRoot = tree.find((n) => n.name === 'Video Effects')!;
    const blurFolder = videoRoot.children.find((c) => c.name === 'Blur & Sharpen')!;
    expect(blurFolder.entries.map((e) => e.name)).toEqual(['Gaussian Blur']);

    const sapphireFolder = videoRoot.children.find((c) => c.name === 'Sapphire')!;
    expect(sapphireFolder.children.find((c) => c.name === 'S_Lighting')?.entries[0].name).toBe(
      'S_Glow',
    );
  });

  it('supports extended ClipEffectsSelectionState and curve persistence types', () => {
    const selection: ClipEffectsSelectionState = {
      hasSequence: true,
      clipNodeId: 'clip-1',
      clipName: 'Intro.mp4',
      trackLabel: 'V1',
      mediaType: 'video',
      durationSeconds: 4,
      fps: 30,
      playheadRatio: 0.5,
      playheadSequenceTimecode: '00:00:02:00',
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      components: [],
    };
    const preset: SavedCurvePreset = {
      id: 'cp-1',
      name: 'Fast Pop',
      curve: [0.22, 1, 0.36, 1],
      createdAt: '2026-12-04T00:00:00.000Z',
    };
    const meta: CurveSegmentMetaRecord = {
      key: 'clip-1:1:3',
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: '0', value: 100, interp: 0 },
        { ticks: '254016000000', value: 150, interp: 0 },
      ],
      segments: {
        '0:254016000000': {
          startTicks: '0',
          endTicks: '254016000000',
          curve: [0.42, 0, 0.58, 1],
          samples: 24,
          startValue: 100,
          endValue: 150,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    expect(selection.trackLabel).toBe('V1');
    expect(selection.playheadSequenceTimecode).toBe('00:00:02:00');
    expect(preset.curve).toEqual([0.22, 1, 0.36, 1]);
    expect(meta.anchors).toHaveLength(2);
  });

  it('recognizes Plates and legacy Albert Stacks folder names', () => {
    expect(PLATES_FOLDER_NAME).toBe('Plates');
    expect(LEGACY_STACKS_FOLDER_NAME).toBe('Albert Stacks');
    expect(isPlatesFolderName('Plates')).toBe(true);
    expect(isPlatesFolderName('  plates  ')).toBe(true);
    expect(isPlatesFolderName('Albert Stacks')).toBe(true);
    expect(isPlatesFolderName('albert stacks')).toBe(true);
    expect(isPlatesFolderName('Video Effects')).toBe(false);
    expect(isPlatesFolderName(undefined)).toBe(false);
  });
});
