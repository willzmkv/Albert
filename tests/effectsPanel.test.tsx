// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { EffectsPanel } from '../src/client/components/EffectsPanel';
import { resetPanelStateForTests } from '../src/client/state/usePanelState';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

const catalog = {
  videoEffects: ['Gaussian Blur', 'Lumetri Color', 'Mirror'],
  audioEffects: ['Reverb'],
  videoTransitions: ['Cross Dissolve'],
  audioTransitions: [],
};

const preset = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  folderPath: 'Geral',
  source: 'albert',
  createdAt: '2026-01-01T00:00:00.000Z',
  components: [{ displayName: 'Motion', matchName: 'AE.Motion', mediaType: 'video', anchorType: 1, properties: [] }],
  ...over,
});

const tray = {
  id: 'tray-1',
  name: 'Zoom Punch',
  folder: 'Geral',
  scope: 'general',
  videoClipCount: 2,
  audioClipCount: 1,
  defaultInsertOptions: { action: 'insert' },
  clips: [],
} as never;

describe('EffectsPanel', () => {
  let fn: Record<string, ReturnType<typeof vi.fn>>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
    resetPanelStateForTests();
    fn = {
      refreshTrays: vi.fn(async () => undefined),
      refreshEffectsCatalog: vi.fn(async () => undefined),
      refreshClipEffects: vi.fn(async () => undefined),
      refreshEffectPresets: vi.fn(),
      applyInstalledEffect: vi.fn(async () => undefined),
      applyEffectStackPreset: vi.fn(async () => undefined),
      applySelectedCatalogEffects: vi.fn(async () => undefined),
      prepareEffectBricksDrag: vi.fn(() => 'C:\\tmp\\fx.albertbricks'),
      finishEffectBricksDrop: vi.fn(async () => undefined),
      prepareTrayBricksDrag: vi.fn(() => 'C:\\tmp\\tray.albertbricks'),
      finishTrayBricksDrop: vi.fn(async () => undefined),
      insertTrayItem: vi.fn(async () => undefined),
      openValetSlotEditor: vi.fn(),
    };
    const s = useAlbertStore.getState() as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {
      ...fn,
      effectsCatalog: catalog,
      albertEffectPresets: [],
      premiereEffectPresets: [],
      traysItems: [],
      selectedCatalogKeys: [],
      expandedEffectFolders: {},
      selectedPresetIds: [],
      applyingEffects: false,
      effectsError: null,
      config: { ...(s.config as object), bricksEnabled: true, pinnedEffectFolders: [] },
    };
    prev = {};
    for (const k of Object.keys(patch)) prev[k] = s[k];
    useAlbertStore.setState(patch as never);
  });
  afterEach(() => {
    cleanup();
    useAlbertStore.setState(prev as never);
  });

  const search = (q: string) =>
    fireEvent.change(screen.getByRole('textbox'), { target: { value: q } });
  const rowOf = (name: string) => screen.getByText(name, { selector: '.effects-row-title' }).closest('.effects-row-card') as HTMLElement;
  const tab = (re: RegExp) => fireEvent.click(screen.getByText(re).closest('button')!);
  const openTraysFolder = () => fireEvent.click(screen.getByText('Trays', { selector: '.effects-folder-name' }).closest('button')!);
  const dt = () => ({ setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' });
  const dragStart = (el: HTMLElement) => {
    const data = dt();
    const ev = createEvent.dragStart(el, { dataTransfer: data });
    fireEvent(el, ev);
    return { data, prevented: ev.defaultPrevented };
  };

  it('counts what is installed per sub tab and filters the catalog by search', () => {
    useAlbertStore.setState({ albertEffectPresets: [preset('p1', 'Pop In')] } as never);
    render(<EffectsPanel />);
    expect(screen.getByText(/Effects \(5\)/)).toBeTruthy();
    expect(screen.getByText(/Plates \(1\)/)).toBeTruthy();
    search('blur');
    expect(rowOf('Gaussian Blur')).toBeTruthy();
    expect(screen.queryByText('Mirror', { selector: '.effects-row-title' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Clear search/ }));
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  });

  it('shows how many of how many entries a search leaves, so a leftover search is not mistaken for deleted plates', () => {
    useAlbertStore.setState({
      albertEffectPresets: [
        preset('p1', 'Pop In'),
        preset('p2', 'Glow Plate', { components: [{ displayName: 'S_Glow', matchName: 'S_Glow', mediaType: 'video', anchorType: 1, properties: [] }] }),
        preset('p3', 'Glow Plate', { components: [{ displayName: 'S_Glow', matchName: 'S_Glow', mediaType: 'video', anchorType: 1, properties: [] }] }),
      ],
    } as never);
    render(<EffectsPanel />);
    expect(screen.getByText(/Plates \(3\)/)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    search('s_glow');
    expect(screen.getByText(/Plates \(2\/3\)/)).toBeTruthy();
    expect(screen.getByText(/Presets \(2\/3\)/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/s_glow/);
    tab(/Plates \(2\/3\)/);
    expect(screen.getByRole('status').textContent).toMatch(/2 of 3|2 de 3/);
    fireEvent.click(screen.getByRole('button', { name: /Show all|Mostrar todos/ }));
    expect(screen.getByText(/Plates \(3\)/)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('applies an effect on double click with its kind', () => {
    render(<EffectsPanel />);
    search('reverb');
    fireEvent.doubleClick(rowOf('Reverb'));
    expect(fn.applyInstalledEffect).toHaveBeenCalledWith('Reverb', 'audioEffect');
  });

  it('does not apply while effects are being applied', () => {
    useAlbertStore.setState({ applyingEffects: true });
    render(<EffectsPanel />);
    search('mirror');
    fireEvent.doubleClick(rowOf('Mirror'));
    expect(fn.applyInstalledEffect).not.toHaveBeenCalled();
    expect(dragStart(rowOf('Mirror')).prevented).toBe(true);
  });

  it('drags one effect with the Albert payload and a bricks file, and lets the host place it when dropped outside', () => {
    render(<EffectsPanel />);
    search('mirror');
    const { data } = dragStart(rowOf('Mirror'));
    const mime = data.setData.mock.calls.find(([k]) => k !== 'com.adobe.cep.dnd.file.0')!;
    expect(JSON.parse(mime[1])).toMatchObject({
      payloadKind: 'catalog',
      label: 'Mirror',
      hasVideo: true,
      hasAudio: false,
      effects: [{ effectName: 'Mirror', effectKind: 'videoEffect' }],
    });
    expect(data.setData).toHaveBeenCalledWith('com.adobe.cep.dnd.file.0', 'C:\\tmp\\fx.albertbricks');
    fireEvent.dragEnd(rowOf('Mirror'));
    expect(fn.finishEffectBricksDrop).toHaveBeenCalledTimes(1);
    expect(fn.finishEffectBricksDrop.mock.calls[0][0]).toMatchObject({
      label: 'Mirror',
      tempBricksPath: 'C:\\tmp\\fx.albertbricks',
      droppedInsideAlbert: false,
    });
  });

  it('drags every selected effect together, but only the one under the cursor when it is not selected', () => {
    useAlbertStore.setState({ selectedCatalogKeys: [] } as never);
    render(<EffectsPanel />);
    search('e'); // matches several
    const keys = (useAlbertStore.getState().effectsCatalog.videoEffects ?? []).slice(0, 2);
    expect(keys.length).toBe(2);
    fireEvent.click(rowOf('Gaussian Blur'));
    fireEvent.click(rowOf('Lumetri Color'));
    const { data } = dragStart(rowOf('Gaussian Blur'));
    const payload = JSON.parse(data.setData.mock.calls.find(([k]) => k !== 'com.adobe.cep.dnd.file.0')![1]);
    expect(payload.label).toMatch(/2 effects|2 efeitos/);
    expect(payload.effects.map((e: { effectName: string }) => e.effectName).sort()).toEqual(['Gaussian Blur', 'Lumetri Color']);
    fireEvent.dragEnd(rowOf('Gaussian Blur'));
    const single = dragStart(rowOf('Mirror'));
    const p2 = JSON.parse(single.data.setData.mock.calls.find(([k]) => k !== 'com.adobe.cep.dnd.file.0')![1]);
    expect(p2.effects).toHaveLength(1);
    expect(p2.label).toBe('Mirror');
  });

  it('with Bricks off the drag has no timeline file and nothing is finished unless it landed inside Albert', () => {
    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, bricksEnabled: false } });
    render(<EffectsPanel />);
    search('mirror');
    const { data } = dragStart(rowOf('Mirror'));
    expect(fn.prepareEffectBricksDrag).not.toHaveBeenCalled();
    expect(data.setData.mock.calls.some(([k]) => k === 'com.adobe.cep.dnd.file.0')).toBe(false);
    fireEvent.dragEnd(rowOf('Mirror'));
    expect(fn.finishEffectBricksDrop).not.toHaveBeenCalled();
  });

  it('presets: applies on double click, pins to Valet as a plate and drags with their components', () => {
    useAlbertStore.setState({ albertEffectPresets: [preset('p1', 'Pop In')] } as never);
    render(<EffectsPanel />);
    tab(/Plates \(1\)/);
    fireEvent.doubleClick(rowOf('Pop In'));
    expect(fn.applyEffectStackPreset).toHaveBeenCalledTimes(1);
    expect(fn.applyEffectStackPreset.mock.calls[0][0]).toMatchObject({ id: 'p1' });

    fireEvent.click(within(rowOf('Pop In')).getByRole('button', { name: /Valet/ }));
    expect(fn.openValetSlotEditor.mock.calls[0][0].prefillSlot).toMatchObject({
      label: 'Pop In',
      action: { kind: 'plate', plateId: 'p1' },
    });

    const { data } = dragStart(rowOf('Pop In'));
    const payload = JSON.parse(data.setData.mock.calls.find(([k]) => k !== 'com.adobe.cep.dnd.file.0')![1]);
    expect(payload).toMatchObject({ payloadKind: 'preset', label: 'Pop In', hasVideo: true, hasAudio: false });
    expect(payload.components).toHaveLength(1);
  });

  it('pins a Premiere .prfpset preset with its anchor type and file path', () => {
    useAlbertStore.setState({
      premiereEffectPresets: [
        preset('pp1', 'Slide Out', { source: 'prfpset', sourceFile: 'C:\\p\\Slide Out.prfpset', components: [{ displayName: 'Motion', matchName: 'm', mediaType: 'video', anchorType: 2, properties: [] }] }),
      ],
    } as never);
    render(<EffectsPanel />);
    tab(/Presets \(1\)/);
    fireEvent.click(within(rowOf('Slide Out')).getByRole('button', { name: /Valet/ }));
    expect(fn.openValetSlotEditor.mock.calls[0][0].prefillSlot.action).toMatchObject({
      kind: 'prfpset',
      presetPath: 'C:\\p\\Slide Out.prfpset',
      presetName: 'Slide Out',
      anchorType: 'out',
    });
  });

  it('trays: inserts, pins to Valet, and only drags with Bricks on', () => {
    useAlbertStore.setState({ traysItems: [tray] } as never);
    render(<EffectsPanel />);
    openTraysFolder();
    expect(screen.getByText(/3 clip/)).toBeTruthy();
    fireEvent.doubleClick(rowOf('Zoom Punch'));
    expect(fn.insertTrayItem).toHaveBeenCalledTimes(1);
    fireEvent.click(within(rowOf('Zoom Punch')).getByRole('button', { name: /Pin .* to Valet|Fixar .* no Valet/ }));
    expect(fn.openValetSlotEditor.mock.calls[0][0].prefillSlot.action).toEqual({ kind: 'tray', trayId: 'tray-1', mode: 'insert' });

    const { data } = dragStart(rowOf('Zoom Punch'));
    expect(data.setData).toHaveBeenCalledWith('com.adobe.cep.dnd.file.0', 'C:\\tmp\\tray.albertbricks');
    fireEvent.dragEnd(rowOf('Zoom Punch'));
    expect(fn.finishTrayBricksDrop.mock.calls[0][0]).toMatchObject({ tempBricksPath: 'C:\\tmp\\tray.albertbricks', droppedInsideAlbert: false });
  });

  it('removes the temporary tray file when the panel closes in the middle of a drag', () => {
    useAlbertStore.setState({ traysItems: [tray] } as never);
    const { unmount } = render(<EffectsPanel />);
    openTraysFolder();
    dragStart(rowOf('Zoom Punch'));
    unmount();
    expect(fn.finishTrayBricksDrop).toHaveBeenCalledTimes(1);
    expect(fn.finishTrayBricksDrop.mock.calls[0][0]).toMatchObject({ droppedInsideAlbert: true, tempBricksPath: 'C:\\tmp\\tray.albertbricks' });
  });

  it('refuses a tray drag when Bricks is off or the file could not be prepared', () => {
    useAlbertStore.setState({ traysItems: [tray] } as never);
    fn.prepareTrayBricksDrag.mockReturnValue(null);
    render(<EffectsPanel />);
    openTraysFolder();
    expect(dragStart(rowOf('Zoom Punch')).prevented).toBe(true);
    fireEvent.dragEnd(rowOf('Zoom Punch'));
    expect(fn.finishTrayBricksDrop).not.toHaveBeenCalled();
  });

  it('reloads effects, clip state, presets and trays together from the reload button', async () => {
    render(<EffectsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Reload effects/ }));
    await vi.waitFor(() => expect(fn.refreshTrays.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(fn.refreshEffectsCatalog).toHaveBeenCalledTimes(1);
    expect(fn.refreshClipEffects).toHaveBeenCalledTimes(1);
    expect(fn.refreshEffectPresets).toHaveBeenCalled();
  });
});

