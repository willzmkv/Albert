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
