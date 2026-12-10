import { describe, expect, it } from 'vitest';
import {
  defaultPlateSelection,
  groupPlates,
  groupTrayEffects,
  isBuiltInEffect,
  isStandaloneEffect,
  moveItem,
  plateChanged,
  plateFolderNames,
  plateFolderOf,
  removeItem,
  groupTrays,
} from '../src/client/platesModel';
import type { ClipEffectComponentInfo, EffectStackPreset, TrayItem } from '../src/shared/types';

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

describe('Tray effects', () => {
  const fx = (effectName: string, matchName = effectName, isAudio = false) => ({ effectName, matchName, isAudio, properties: [] });
  const clip = (id: string, clipName: string, effects: ReturnType<typeof fx>[]) => ({ id, clipName, effects }) as never;
  const tray = (id: string, name: string, folder: string, clips: never[]) => ({ id, name, folder, clips }) as unknown as TrayItem;

  it('knows the built-in components', () => {
    expect(['AE.ADBE Motion', 'AE.ADBE Opacity', 'AE.ADBE Time Remapping', 'ADBE Volume', 'ADBE Pan'].every(isBuiltInEffect)).toBe(true);
    expect(isBuiltInEffect('AE.ADBE Gaussian Blur 2')).toBe(false);
  });

  it('tells real effects from the internals of a clip or MOGRT', () => {
    for (const internal of ['Graphic Parameters', 'Text', 'Shape', 'Vector Motion', 'Volume', 'Channel Volume', 'Motion', 'Opacity', 'Parâmetros gráficos']) {
      expect(isStandaloneEffect(internal, internal)).toBe(false);
    }
    expect(isStandaloneEffect('Anything', 'AE.ADBE Capsule')).toBe(false);
    for (const real of ['Mirror', 'Tint', 'Alpha Adjust', 'Transform', 'Gaussian Blur']) expect(isStandaloneEffect(real, `AE.ADBE ${real}`)).toBe(true);
  });

  const trays = [
    tray('t2', 'Zoom Pop', 'Geral', [clip('c1', 'Titulo', [fx('Motion', 'AE.ADBE Motion'), fx('Gaussian Blur', 'AE.ADBE Gaussian Blur 2')])]),
    tray('t1', 'Glow', 'AC - Overlays', [
      clip('c2', 'Fundo', [fx('S_Glow'), fx('Fill', 'AE.ADBE Fill')]),
      clip('c3', 'So internos', [fx('Text'), fx('Graphic Parameters'), fx('Motion', 'AE.ADBE Motion')]),
      clip('c4', 'Sem efeitos', []),
    ]),
    tray('t3', 'Vazio', 'Geral', [clip('c5', 'Nada', [])]),
    tray('t4', 'Sem pasta', '', [clip('c6', 'Alfa', [fx('Tint')])]),
  ];

  it('lists clips with real effects, grouped by the Tray folder (blank is Geral)', () => {
    const groups = groupTrayEffects(trays, '');
    expect(groups.map((g) => g.folder)).toEqual(['AC - Overlays', 'Geral']);
    expect(groups[0].entries.map((e) => e.label)).toEqual(['Glow']);
    expect(groups[0].entries[0].components.map((c) => c.displayName)).toEqual(['S_Glow', 'Fill']);
    expect(groups[1].entries.map((e) => e.label)).toEqual(['Sem pasta', 'Zoom Pop']);
    expect(groups[1].entries[1].components.map((c) => c.displayName)).toEqual(['Gaussian Blur']);
  });

  it('adds the clip name to the label only when a Tray has several clips with effects', () => {
    const several = tray('t5', 'Duo', 'Geral', [clip('a', 'Um', [fx('Tint')]), clip('b', 'Dois', [fx('Mirror')])]);
    expect(groupTrayEffects([several], '')[0].entries.map((e) => e.label)).toEqual(['Duo · Dois', 'Duo · Um']);
  });

  it('keeps one entry for clips of a Tray that carry the very same effects', () => {
    const twice = tray('t6', 'Film 1', 'AC - Overlays', [
      clip('a', 'Graphic', [fx('Tint'), fx('Mirror')]),
      clip('b', 'Film 1', [fx('Graphic Parameters')]),
      clip('c', 'Graphic', [{ ...fx('Tint'), properties: [{ paramIndex: 0, displayName: 'Amount', kind: 'number', value: 40 }] } as never, fx('Mirror')]), // same effects, other values
    ]);
    const entries = groupTrayEffects([twice], '')[0].entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].label).toBe('Film 1'); // a single entry needs no clip name
    expect(entries[0].clipId).toBe('a');
    const different = tray('t7', 'Duo', 'Geral', [clip('x', 'A', [fx('Tint')]), clip('y', 'B', [fx('Tint'), fx('Mirror')])]);
    expect(groupTrayEffects([different], '')[0].entries.map((e) => e.label)).toEqual(['Duo · A', 'Duo · B']);
  });

  it('turns snapshot effects into plate components', () => {
    const entry = groupTrayEffects([tray('t', 'T', 'Geral', [clip('c', 'C', [fx('Blur Audio', 'AE.Blur', true)])])], '')[0].entries[0];
    expect(entry.components[0]).toMatchObject({ displayName: 'Blur Audio', matchName: 'AE.Blur', mediaType: 'audio', params: [] });
    expect(entry.key).toBe('tray:t:c');
  });

  it('filters by folder, Tray, clip or effect name', () => {
    expect(groupTrayEffects(trays, 'overlays').map((g) => g.folder)).toEqual(['AC - Overlays']);
    expect(groupTrayEffects(trays, 'glow').map((g) => g.folder)).toEqual(['AC - Overlays']);
    expect(groupTrayEffects(trays, 'titulo').map((g) => g.folder)).toEqual(['Geral']);
    expect(groupTrayEffects(trays, 'gaussian').map((g) => g.folder)).toEqual(['Geral']);
    expect(groupTrayEffects(trays, 'nothing here')).toEqual([]);
  });

  it('carries the Tray preview: its frames, fps and the middle frame as the poster', () => {
    const withPreview = { ...tray('tp', 'Com preview', 'Geral', [clip('c', 'C', [fx('Tint')])]), preview: { frames: ['a.png', 'b.png', 'c.png'], fps: 12 } } as unknown as TrayItem;
    const [entry] = groupTrayEffects([withPreview], '')[0].entries;
    expect(entry).toMatchObject({ frames: ['a.png', 'b.png', 'c.png'], fps: 12, poster: 'b.png' });
    const [bare] = groupTrayEffects([tray('tb', 'Sem preview', 'Geral', [clip('c', 'C', [fx('Tint')])])], '')[0].entries;
    expect(bare).toMatchObject({ frames: [], poster: null });
  });

  it('puts a Tray in the folder the user chose, falling back to the Tray folder when there is none', () => {
    const overrides = { t1: 'Filmes', t2: '   ', t4: 'Filmes' };
    const groups = groupTrayEffects(trays, '', overrides);
    expect(groups.map((g) => g.folder)).toEqual(['Filmes', 'Geral']);
    expect(groups[0].entries.map((e) => e.trayId).sort()).toEqual(['t1', 't4']);
    expect(groups[1].entries.map((e) => e.trayId)).toEqual(['t2']); // blank override: the Tray's own folder
    expect(groupTrayEffects(trays, 'filmes', overrides).map((g) => g.folder)).toEqual(['Filmes']); // the search sees the folder
  });

  it('ignores inherited keys when looking up a folder', () => {
    const tricky = tray('constructor', 'Odd', 'Geral', [clip('c', 'C', [fx('Tint')])]);
    expect(groupTrayEffects([tricky], '', {})[0].folder).toBe('Geral');
  });
});

describe('groupTrays (every Tray as a card)', () => {
  const fx = (effectName: string, matchName = effectName) => ({ effectName, matchName, isAudio: false, properties: [] });
  const clip = (id: string, clipName: string, effects: ReturnType<typeof fx>[]) => ({ id, clipName, effects }) as never;
  const tray = (id: string, name: string, folder: string, clips: never[], extra: Record<string, unknown> = {}) =>
    ({ id, name, folder, clips, ...extra }) as unknown as TrayItem;
  const trays = [
    tray('t1', 'Zoom 10', 'AC - Overlays', [clip('a', 'A', [fx('Tint'), fx('Mirror')])], { preview: { frames: ['a.png', 'b.png', 'c.png'], fps: 12 } }),
    tray('t2', 'Zoom 2', 'AC - Overlays', [clip('b', 'B', [])]),
    tray('t3', 'Solo', '', [clip('c', 'C', [fx('Text'), fx('Graphic Parameters')])]),
    tray('t4', 'Duo', 'Geral', [clip('d', 'D1', [fx('Tint')]), clip('e', 'D2', [fx('Tint'), fx('Mirror'), fx('Alpha Adjust')])]),
  ];

  it('lists every Tray, even without effects, one card each, by folder (blank is Geral) and by natural name order', () => {
    const groups = groupTrays(trays, '');
    expect(groups.map((g) => g.folder)).toEqual(['AC - Overlays', 'Geral']);
    expect(groups[0].entries.map((e) => e.tray.name)).toEqual(['Zoom 2', 'Zoom 10']);
    expect(groups[1].entries.map((e) => e.tray.name)).toEqual(['Duo', 'Solo']);
  });

  it('carries the preview and the effects worth keeping as a plate (the clip with the most real effects)', () => {
    const [overlays, geral] = groupTrays(trays, '');
    const zoom10 = overlays.entries[1];
    expect(zoom10).toMatchObject({ frames: ['a.png', 'b.png', 'c.png'], fps: 12, poster: 'b.png' });
    expect(zoom10.effects?.components.map((c) => c.displayName)).toEqual(['Tint', 'Mirror']);
    expect(overlays.entries[0].effects).toBeNull(); // no effects at all
    expect(geral.entries[0].effects?.components).toHaveLength(3); // Duo: the richer of its two clips
    expect(geral.entries[1].effects).toBeNull(); // Solo: only the internals of a clip
  });

  it('puts a Tray in the folder the user chose, and the search sees folders, Trays, clips and effects', () => {
    const own = { t1: 'Filmes', t3: '  ' };
    expect(groupTrays(trays, '', own).map((g) => g.folder)).toEqual(['AC - Overlays', 'Filmes', 'Geral']);
    expect(groupTrays(trays, 'filmes', own).flatMap((g) => g.entries.map((e) => e.tray.id))).toEqual(['t1']);
    expect(groupTrays(trays, 'mirror').flatMap((g) => g.entries.map((e) => e.tray.id)).sort()).toEqual(['t1', 't4']);
    expect(groupTrays(trays, 'd2').flatMap((g) => g.entries.map((e) => e.tray.id))).toEqual(['t4']);
    expect(groupTrays(trays, 'nothing here')).toEqual([]);
  });

  it('ignores inherited keys when looking up a folder', () => {
    expect(groupTrays([tray('constructor', 'Odd', 'Geral', [])], '', {})[0].folder).toBe('Geral');
  });
});
