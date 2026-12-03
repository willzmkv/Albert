import { describe, expect, it } from 'vitest';
import { buildCatalogFolderTree, flattenCatalogEffects } from '../src/shared/effectsUtils';
import {
  classifyExtension,
  isIgnoredDirName,
  isValidMediaExtension,
  MogrtControlType,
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
});
