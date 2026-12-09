import { afterEach, describe, expect, it, vi } from 'vitest';
import * as cepBridge from '../src/client/cepBridge';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

// Premiere cannot set a transition's parameters from a script, so a saved transition (e.g. Push UP) goes in with its
// defaults. The apply must say so instead of reporting a faithful apply.

const transitionPreset = (withParams: boolean) =>
  ({
    id: 'tr1',
    name: 'Push UP',
    folderPath: 'Geral',
    source: 'prfpset',
    createdAt: '2026-01-01T00:00:00.000Z',
    components: [
      {
        displayName: 'Push',
        matchName: 'AE.AE_Impact_Push',
        mediaType: 'video',
        effectKind: 'videoTransition',
        anchorType: 1,
        params: withParams ? [{ paramIndex: 0, displayName: 'Direction', kind: 'number', value: 2, isTimeVarying: false }] : [],
      },
    ],
  }) as never;

describe('applying a preset that holds a customized transition', () => {
  const restore: Array<() => void> = [];
  afterEach(() => {
    while (restore.length) restore.pop()!();
    useAlbertStore.setState({ effectsStatusNote: null, errorMessage: null });
  });

  const apply = async (preset: never, hostRes: Record<string, unknown>, lang: 'en' | 'pt-BR' = 'en') => {
    const cep = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const host = vi.spyOn(cepBridge.hostApi, 'applyEffectStackPreset').mockResolvedValue(hostRes as never);
    restore.push(() => cep.mockRestore(), () => host.mockRestore());
    const cfg = useAlbertStore.getState().config;
    useAlbertStore.getState().updateConfig({ language: lang });
    restore.push(() => useAlbertStore.getState().updateConfig(cfg));
    useAlbertStore.setState({ effectsStatusNote: null });
    await useAlbertStore.getState().applyEffectStackPreset(preset);
    return useAlbertStore.getState().effectsStatusNote ?? '';
  };

  const ok = { appliedComponents: 1, updatedParams: 0, skippedComponents: [] };

  it('tells the user the transition went in with Premiere defaults', async () => {
    const note = await apply(transitionPreset(true), ok);
    expect(note).toMatch(/Push UP/);
    expect(note).toMatch(/defaults/i);
    expect(note).toMatch(/Effects panel/);
  });

  it('says it in Portuguese when the interface is Portuguese', async () => {
    const note = await apply(transitionPreset(true), ok, 'pt-BR');
    expect(note).toMatch(/padrão/);
    expect(note).toMatch(/painel Effects/);
  });

  it('stays quiet for a transition preset with nothing custom saved, and when no effect was applied', async () => {
    expect(await apply(transitionPreset(false), ok)).not.toMatch(/defaults/i);
    expect(await apply(transitionPreset(true), { appliedComponents: 0, updatedParams: 0, skippedComponents: [] })).not.toMatch(/defaults/i);
  });
});
