import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigStore, getDefaultDataDir } from '../src/node/configStore';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

describe('updateEffectPreset (editing a plate)', () => {
  const comp = (displayName: string) => ({ displayName, matchName: displayName, mediaType: 'video' as const, anchorType: 1, params: [] });
  const plate = (over: Record<string, unknown> = {}) => ({
    id: 'p1',
    name: 'Fundo',
    folderPath: 'Plates',
    source: 'albert' as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    components: [comp('A'), comp('B')],
    ...over,
  });

  beforeEach(() => {
    useAlbertStore.getState().updateConfig({ language: 'en' });
    // plates live on disk (the test profile is isolated, see tests/isolateUserData.ts)
    const disk = new ConfigStore({ dataDir: getDefaultDataDir(), defaultLibraryCandidates: [] });
    for (const existing of disk.getEffectPresets()) disk.deleteEffectPreset(existing.id);
    disk.saveEffectPreset(plate() as never);
    const all = disk.saveEffectPreset(plate({ id: 'p2', name: 'Outro' }) as never);
    useAlbertStore.setState({ albertEffectPresets: all, effectsError: null, effectsStatusNote: null });
  });
  afterEach(() => {
    useAlbertStore.setState({ albertEffectPresets: [], effectsError: null, effectsStatusNote: null });
  });

  it('saves the edited plate in place, trims the name and defaults an empty folder to Plates', () => {
    const ok = useAlbertStore.getState().updateEffectPreset(plate({ name: '  Fundo 2 ', folderPath: '  ', components: [comp('B'), comp('A')] }) as never);
    expect(ok).toBe(true);
    const list = useAlbertStore.getState().albertEffectPresets;
    expect(list.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(list[0]).toMatchObject({ name: 'Fundo 2', folderPath: 'Plates' });
    expect(list[0].components.map((c) => c.displayName)).toEqual(['B', 'A']);
    expect(useAlbertStore.getState().effectsStatusNote).toMatch(/Fundo 2.*updated.*2/);
    expect(useAlbertStore.getState().effectsError).toBeNull();
    // and it is on disk, in the same position
    const onDisk = new ConfigStore({ dataDir: getDefaultDataDir(), defaultLibraryCandidates: [] }).getEffectPresets();
    expect(onDisk.map((p) => `${p.id}:${p.name}`)).toEqual(['p1:Fundo 2', 'p2:Outro']);
  });

  it('refuses an empty name, no effects, or a plate that is not saved, and changes nothing', () => {
    const before = useAlbertStore.getState().albertEffectPresets;
    expect(useAlbertStore.getState().updateEffectPreset(plate({ name: '   ' }) as never)).toBe(false);
    expect(useAlbertStore.getState().effectsError).toMatch(/name and at least one effect/);
    expect(useAlbertStore.getState().updateEffectPreset(plate({ components: [] }) as never)).toBe(false);
    expect(useAlbertStore.getState().updateEffectPreset(plate({ id: 'nope' }) as never)).toBe(false);
    expect(useAlbertStore.getState().albertEffectPresets).toBe(before);
  });

  it('says so in Portuguese', () => {
    useAlbertStore.getState().updateConfig({ language: 'pt-BR' });
    useAlbertStore.getState().updateEffectPreset(plate({ name: '' }) as never);
    expect(useAlbertStore.getState().effectsError).toMatch(/nome e de pelo menos um efeito/);
  });
});

describe('addPlateFromComponents (saving captured effects, for example from a Tray, as a plate)', () => {
  const comp = (displayName: string) => ({ displayName, matchName: displayName, mediaType: 'video' as const, params: [] });

  beforeEach(() => {
    useAlbertStore.getState().updateConfig({ language: 'en' });
    const disk = new ConfigStore({ dataDir: getDefaultDataDir(), defaultLibraryCandidates: [] });
    for (const existing of disk.getEffectPresets()) disk.deleteEffectPreset(existing.id);
    useAlbertStore.setState({ albertEffectPresets: [], effectsError: null, effectsStatusNote: null });
  });
  afterEach(() => {
    useAlbertStore.setState({ albertEffectPresets: [], effectsError: null, effectsStatusNote: null });
  });

  it('saves a trimmed name into the Plates folder by default, in the store and on disk', () => {
    const ok = useAlbertStore.getState().addPlateFromComponents('  Glow · Fundo ', [comp('S_Glow'), comp('Fill')]);
    expect(ok).toBe(true);
    const saved = useAlbertStore.getState().albertEffectPresets;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: 'Glow · Fundo', folderPath: 'Plates', source: 'albert' });
    expect(saved[0].components.map((c) => c.displayName)).toEqual(['S_Glow', 'Fill']);
    expect(useAlbertStore.getState().effectsStatusNote).toMatch(/Glow · Fundo.*saved.*2/);
    const onDisk = new ConfigStore({ dataDir: getDefaultDataDir(), defaultLibraryCandidates: [] }).getEffectPresets();
    expect(onDisk.map((p) => p.name)).toEqual(['Glow · Fundo']);
  });

  it('uses the folder it is given, and falls back to Plates when it is blank', () => {
    useAlbertStore.getState().addPlateFromComponents('A', [comp('X')], 'Brilhos');
    useAlbertStore.getState().addPlateFromComponents('B', [comp('Y')], '   ');
    expect(useAlbertStore.getState().albertEffectPresets.map((p) => p.folderPath)).toEqual(['Brilhos', 'Plates']);
  });

  it('refuses an empty name or no effects and changes nothing', () => {
    expect(useAlbertStore.getState().addPlateFromComponents('   ', [comp('X')])).toBe(false);
    expect(useAlbertStore.getState().addPlateFromComponents('A', [])).toBe(false);
    expect(useAlbertStore.getState().albertEffectPresets).toEqual([]);
  });

  it('says so in Portuguese', () => {
    useAlbertStore.getState().updateConfig({ language: 'pt-BR' });
    useAlbertStore.getState().addPlateFromComponents('Glow', [comp('S_Glow')]);
    expect(useAlbertStore.getState().effectsStatusNote).toMatch(/Plate "Glow" salvo \(1 efeito/);
  });
});

describe('setTrayEffectFolder (the user folders for Tray effects)', () => {
  const folders = () => useAlbertStore.getState().config.trayEffectFolders ?? {};

  beforeEach(() => {
    useAlbertStore.getState().updateConfig({ trayEffectFolders: {} });
  });
  afterEach(() => {
    useAlbertStore.getState().updateConfig({ trayEffectFolders: {} });
  });

  it('puts the Trays in a trimmed folder and keeps it on disk', () => {
    useAlbertStore.getState().setTrayEffectFolder(['t1', 't2'], '  Filmes ');
    expect(folders()).toEqual({ t1: 'Filmes', t2: 'Filmes' });
    const onDisk = new ConfigStore({ dataDir: getDefaultDataDir(), defaultLibraryCandidates: [] }).loadConfig();
    expect(onDisk.trayEffectFolders).toEqual({ t1: 'Filmes', t2: 'Filmes' });
  });

  it('moves one Tray without touching the others, and null sends it back to its own folder', () => {
    useAlbertStore.getState().setTrayEffectFolder(['t1', 't2'], 'Filmes');
    useAlbertStore.getState().setTrayEffectFolder(['t2'], 'Texto');
    expect(folders()).toEqual({ t1: 'Filmes', t2: 'Texto' });
    useAlbertStore.getState().setTrayEffectFolder(['t1'], null);
    expect(folders()).toEqual({ t2: 'Texto' });
    useAlbertStore.getState().setTrayEffectFolder(['t2'], '   ');
    expect(folders()).toEqual({});
  });

  it('ignores unsafe ids and changes nothing when nothing changes', () => {
    useAlbertStore.getState().setTrayEffectFolder(['__proto__', 'constructor', 'prototype', ''], 'Nope');
    expect(folders()).toEqual({});
    useAlbertStore.getState().setTrayEffectFolder(['t1'], 'Filmes');
    const before = useAlbertStore.getState().config;
    useAlbertStore.getState().setTrayEffectFolder(['t1'], 'Filmes');
    useAlbertStore.getState().setTrayEffectFolder(['never-set'], null);
    expect(useAlbertStore.getState().config).toBe(before);
  });
});
