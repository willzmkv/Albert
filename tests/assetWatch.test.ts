import { describe, expect, it } from 'vitest';
import {
  assetFolderFor,
  assetNameFor,
  burstSignature,
  classifyAsset,
  deriveGraphicName,
  findNewClips,
  isGenericAssetName,
  uniqueTrayName,
  type WatchedClip,
} from '../src/shared/assetWatch';

const clip = (nodeId: string, name: string, kind: 'video' | 'audio', start = '0'): WatchedClip => ({
  nodeId,
  name,
  track: kind === 'video' ? 'V2' : 'A2',
  kind,
  startTicks: start,
  endTicks: '1000',
});

describe('asset watch', () => {
  it('finds only clips that were not known when the watch started', () => {
    const known = new Set(['a', 'b']);
    const now = [clip('a', 'A', 'video'), clip('b', 'B', 'audio'), clip('c', 'C', 'video')];
    expect(findNewClips(known, now).map((c) => c.nodeId)).toEqual(['c']);
    expect(findNewClips(new Set(['a', 'b', 'c']), now)).toEqual([]);
  });

  it('signs a burst independently of order, so a settled import is recognized', () => {
    const one = [clip('x', 'N', 'video'), clip('y', 'N', 'audio')];
    expect(burstSignature(one)).toBe(burstSignature([...one].reverse()));
    expect(burstSignature(one)).not.toBe(burstSignature([...one, clip('z', 'N', 'audio')]));
  });

  it('names the asset after its earliest video clip, falling back to any clip', () => {
    expect(
      assetNameFor([clip('1', 'Glitch Transition 01', 'audio', '0'), clip('2', 'Glitch Transition 01 v', 'video', '5'), clip('3', 'Other', 'video', '50')]),
    ).toBe('Glitch Transition 01 v');
    expect(assetNameFor([clip('1', 'Hollow Pop 01', 'audio', '0')])).toBe('Hollow Pop 01');
    expect(assetNameFor([])).toBe('');
    expect(assetNameFor([clip('1', '  Padded  ', 'video')])).toBe('Padded');
  });

  it('groups transitions by name before anything else', () => {
    expect(classifyAsset('Glitch Transition 03', ['video'], true)).toBe('Transições');
    expect(classifyAsset('Whip Pan 02', ['adjustment'], true)).toBe('Transições');
    expect(classifyAsset('Transição suave', ['mogrt'], false)).toBe('Transições');
  });

  it('groups the rest by the kind of clips that were captured', () => {
    expect(classifyAsset('Lower Third 4', ['mogrt'], false)).toBe('MOGRT');
    expect(classifyAsset('Click 01', ['audio'], false)).toBe('Áudio');
    expect(classifyAsset('Color Grade', ['adjustment'], true)).toBe('Efeitos');
    expect(classifyAsset('Instagram_Gradient', ['still'], false)).toBe('Imagem');
    expect(classifyAsset('Comp 1', ['nested', 'audio'], false)).toBe('Aninhados');
    expect(classifyAsset('Soft Look', ['video'], true)).toBe('Efeitos');
    expect(classifyAsset('Interview Clip', ['video', 'audio'], false)).toBe('Vídeo');
    expect(classifyAsset('Empty', [], false)).toBe('Outros');
  });

  it('treats Animation Composer graphics as transitions and film/grain as overlays', () => {
    expect(classifyAsset('Graphic - Mirror + Wave Warp', ['adjustment', 'mogrt'], true)).toBe('Transições');
    expect(classifyAsset('Film Short 1 (52ddaad1)', ['mogrt', 'audio'], false)).toBe('Overlays');
    expect(classifyAsset('Grain Footage 07', ['video'], false)).toBe('Overlays');
  });

  it('ignores generic clip names when naming an asset (the "Graphic" clip next to the real one)', () => {
    expect(isGenericAssetName('Graphic')).toBe(true);
    expect(isGenericAssetName('Graphic 2')).toBe(true);
    expect(isGenericAssetName('Adjustment Layer')).toBe(true);
    expect(isGenericAssetName('Film 1 (323c92d5)')).toBe(false);
    // same start tick on purpose: the generic V1 clip comes first in track order
    const burst = [
      clip('g', 'Graphic', 'video', '100'),
      clip('f', 'Film 1 (323c92d5)', 'video', '100'),
      clip('s', 'Film Sound 1.wav', 'audio', '100'),
    ];
    expect(assetNameFor(burst)).toBe('Film 1 (323c92d5)');
    expect(assetNameFor([clip('g', 'Graphic', 'video'), clip('h', 'Graphic', 'video')])).toBe('');
  });

  it('derives a readable name for a graphic from its distinctive effects', () => {
    expect(deriveGraphicName(['Opacity', 'Motion', 'Vector Motion', 'Text', 'Mirror', 'Mirror', 'Wave Warp', 'Gaussian Blur (Legacy)', 'Shape'])).toBe(
      'Graphic - Mirror + Wave Warp + Gaussian Blur (Legacy)',
    );
    expect(deriveGraphicName(['Opacity', 'Motion'])).toBe('Graphic');
    expect(deriveGraphicName(['A', 'B', 'C', 'D'])).toBe('Graphic - A + B + C');
  });

  it('never skips an asset because its name is taken: it gets a numbered suffix', () => {
    expect(uniqueTrayName('Film 1', [])).toBe('Film 1');
    expect(uniqueTrayName('Film 1', ['Film 1'])).toBe('Film 1 (2)');
    expect(uniqueTrayName('Film 1', ['film 1', 'Film 1 (2)'])).toBe('Film 1 (3)');
  });

  it('keeps imports in their own flat folder', () => {
    expect(assetFolderFor('Transições')).toBe('AC - Transições');
  });
});

describe('cleanAssetName', () => {
  it('drops the resolution and author some packs append', async () => {
    const { cleanAssetName, assetNameFor } = await import('../src/shared/assetWatch');
    expect(cleanAssetName('Generated Light Leak 1 (d6af88dd) 3840x2160 by Mister Horse')).toBe('Generated Light Leak 1 (d6af88dd)');
    expect(cleanAssetName('Film 1 (323c92d5)')).toBe('Film 1 (323c92d5)');
    expect(cleanAssetName('Clip 1920x1080')).toBe('Clip');
    expect(assetNameFor([{ nodeId: 'a', name: 'Leak (ab12) 3840x2160 by X', kind: 'video', track: 'V1', startTicks: '0', endTicks: '5' }])).toBe('Leak (ab12)');
  });
});
