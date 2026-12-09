import { describe, expect, it } from 'vitest';
import {
  assetFolderFor,
  assetNameFor,
  burstSignature,
  classifyAsset,
  findNewClips,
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
    expect(classifyAsset('Film Look', ['adjustment'], true)).toBe('Efeitos');
    expect(classifyAsset('CRT Texture', ['still'], false)).toBe('Imagem');
    expect(classifyAsset('Comp 1', ['nested', 'audio'], false)).toBe('Aninhados');
    expect(classifyAsset('Grain', ['video'], true)).toBe('Efeitos');
    expect(classifyAsset('Film 7', ['video', 'audio'], false)).toBe('Vídeo');
    expect(classifyAsset('Empty', [], false)).toBe('Outros');
  });

  it('keeps imports in their own flat folder', () => {
    expect(assetFolderFor('Transições')).toBe('AC - Transições');
  });
});
