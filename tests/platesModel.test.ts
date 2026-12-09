import { describe, expect, it } from 'vitest';
import {
  defaultPlateSelection,
  groupPlates,
  moveItem,
  plateChanged,
  plateFolderNames,
  plateFolderOf,
  removeItem,
} from '../src/client/platesModel';
import type { ClipEffectComponentInfo, EffectStackPreset } from '../src/shared/types';

const comp = (displayName: string, matchName = displayName) => ({
  displayName,
  matchName,
  mediaType: 'video' as const,
  anchorType: 1,
  params: [],
});
const plate = (id: string, name: string, folderPath: string, components = [comp('Blur')], source: 'albert' | 'prfpset' = 'albert') =>
  ({ id, name, folderPath, source, createdAt: '2026-01-01T00:00:00.000Z', components }) as EffectStackPreset;

describe('groupPlates', () => {
  const all = [
    plate('1', 'Zoom', 'Brilhos'),
    plate('2', 'Alfa', 'Plates'),
    plate('3', 'Beta', ''),
    plate('4', 'Glow', 'Brilhos', [comp('S_Glow')]),
    plate('5', 'Premiere preset', 'Presets', [comp('Blur')], 'prfpset'),
  ];

  it('lists only Albert plates, the default folder first, the rest A-Z, plates A-Z inside', () => {
    const groups = groupPlates(all, '');
    expect(groups.map((g) => g.folder)).toEqual(['Plates', 'Brilhos']);
    expect(groups[0].plates.map((p) => p.name)).toEqual(['Alfa', 'Beta']); // an empty folder counts as Plates
    expect(groups[1].plates.map((p) => p.name)).toEqual(['Glow', 'Zoom']);
  });

  it('searches names, folders and the effects inside, all words must match', () => {
    expect(groupPlates(all, 's_glow').flatMap((g) => g.plates.map((p) => p.name))).toEqual(['Glow']);
    expect(groupPlates(all, 'brilhos').flatMap((g) => g.plates.map((p) => p.name))).toEqual(['Glow', 'Zoom']);
    expect(groupPlates(all, 'ALFA').flatMap((g) => g.plates.map((p) => p.name))).toEqual(['Alfa']);
    expect(groupPlates(all, 'zoom glow')).toEqual([]);
    expect(groupPlates(all, '   ').flatMap((g) => g.plates)).toHaveLength(4);
  });

  it('knows its folders, always including the default one', () => {
    expect(plateFolderNames(all)).toEqual(['Brilhos', 'Plates']);
    expect(plateFolderNames([])).toEqual(['Plates']);
    expect(plateFolderOf({ folderPath: '  ' })).toBe('Plates');
  });
});

describe('defaultPlateSelection', () => {
  const info = (componentIndex: number, isIntrinsic: boolean) =>
    ({ componentIndex, displayName: `c${componentIndex}`, matchName: 'm', mediaType: 'video', isIntrinsic, properties: [] }) as ClipEffectComponentInfo;

  it('starts from the added effects, leaving built-ins (Motion, Opacity) out', () => {
    expect(defaultPlateSelection([info(0, true), info(1, false), info(2, false)])).toEqual([1, 2]);
  });
  it('falls back to everything when the clip only has built-in effects', () => {
    expect(defaultPlateSelection([info(0, true), info(1, true)])).toEqual([0, 1]);
    expect(defaultPlateSelection([])).toEqual([]);
  });
});

describe('moveItem / removeItem / plateChanged', () => {
  it('moves within bounds and never mutates', () => {
    const list = ['a', 'b', 'c'];
    expect(moveItem(list, 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(list, 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(list, 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(list, 2, 1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(list, 5, 1)).toEqual(['a', 'b', 'c']);
    expect(list).toEqual(['a', 'b', 'c']);
    expect(removeItem(list, 1)).toEqual(['a', 'c']);
  });

  it('detects real edits only', () => {
    const saved = plate('1', 'Fundo', 'Plates', [comp('A'), comp('B')]);
    const same = { name: 'Fundo', folder: 'Plates', components: saved.components };
    expect(plateChanged(saved, same)).toBe(false);
    expect(plateChanged(saved, { ...same, name: ' Fundo ' })).toBe(false);
    expect(plateChanged(saved, { ...same, folder: '' })).toBe(false); // empty means the default folder
    expect(plateChanged(saved, { ...same, name: 'Outro' })).toBe(true);
    expect(plateChanged(saved, { ...same, folder: 'Novo' })).toBe(true);
    expect(plateChanged(saved, { ...same, components: [...saved.components].reverse() })).toBe(true);
    expect(plateChanged(saved, { ...same, components: [saved.components[0]] })).toBe(true);
  });
});
