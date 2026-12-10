// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { PlatesPanel } from '../src/client/components/PlatesPanel';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

const comp = (displayName: string, matchName = displayName, params = 2) => ({
  displayName,
  matchName,
  mediaType: 'video' as const,
  anchorType: 1,
  params: Array.from({ length: params }, (_, i) => ({ paramIndex: i, displayName: `P${i}`, kind: 'number' as const, value: i, isTimeVarying: false })),
});

const plate = (id: string, name: string, folderPath: string, components: ReturnType<typeof comp>[]) => ({
  id,
  name,
  folderPath,
  source: 'albert' as const,
  createdAt: '2026-01-01T00:00:00.000Z',
  components,
});

const clipState = (over: Record<string, unknown> = {}) => ({
  hasSequence: true,
  clipNodeId: 'clip-1',
  clipName: 'Interview.mp4',
  mediaType: 'video',
  durationSeconds: 3,
  fps: 30,
  components: [
    { componentIndex: 0, displayName: 'Motion', matchName: 'AE.ADBE Motion', mediaType: 'video', isIntrinsic: true, properties: [{}, {}] },
    { componentIndex: 1, displayName: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2', mediaType: 'video', isIntrinsic: false, properties: [{}, {}, {}] },
    { componentIndex: 2, displayName: 'Drop Shadow', matchName: 'AE.ADBE Drop Shadow', mediaType: 'video', isIntrinsic: false, properties: [{}] },
    { componentIndex: 3, displayName: 'Fill', matchName: 'AE.ADBE Fill', mediaType: 'video', isIntrinsic: false, properties: [{}] },
  ],
  ...over,
});

describe('PlatesPanel', () => {
  let fn: Record<string, ReturnType<typeof vi.fn>>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
    fn = {
      registerClipEffectsSync: vi.fn(() => () => undefined),
      refreshClipEffects: vi.fn(async () => undefined),
      refreshEffectPresets: vi.fn(),
      saveMultiEffectPreset: vi.fn(async () => true),
      updateEffectPreset: vi.fn(() => true),
      deleteEffectPreset: vi.fn(),
      applyEffectStackPreset: vi.fn(async () => undefined),
      openValetSlotEditor: vi.fn(),
      prepareEffectBricksDrag: vi.fn(() => 'C:\\tmp\\plate.albertbricks'),
      refreshTrays: vi.fn(async () => undefined),
      addPlateFromComponents: vi.fn(() => true),
      setTrayEffectFolder: vi.fn(),
      finishEffectBricksDrop: vi.fn(async () => undefined),
      clearEffectsError: vi.fn(),
    };
    const s = useAlbertStore.getState() as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {
      ...fn,
      clipEffectsState: clipState(),
      albertEffectPresets: [
        plate('p1', 'Fundo Insert', 'Plates', [comp('Motion'), comp('Gaussian Blur'), comp('Drop Shadow')]),
        plate('p2', 'Glow Suave', 'Brilhos', [comp('S_Glow')]),
        { ...plate('p3', 'Premiere preset', 'Presets', [comp('Blur')]), source: 'prfpset' },
      ],
      traysItems: [],
      applyingEffects: false,
      effectsError: null,
      effectsStatusNote: null,
      config: { ...(s.config as object), bricksEnabled: true, language: 'en' },
    };
    prev = {};
    for (const k of Object.keys(patch)) prev[k] = s[k];
    useAlbertStore.setState(patch as never);
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
  });
  afterEach(() => {
    cleanup();
    useAlbertStore.setState(prev as never);
  });

  const row = (name: string) => screen.getByText(name, { selector: '.plates-row-name' }).closest('.plates-row-wrap') as HTMLElement;

  it('shows only Albert plates, grouped by folder, with their effect count', () => {
    render(<PlatesPanel />);
    expect(screen.getByText('Fundo Insert')).toBeTruthy();
    expect(screen.getByText('Glow Suave')).toBeTruthy();
    expect(screen.queryByText('Premiere preset')).toBeNull();
    expect(screen.getByText('Plates (2)')).toBeTruthy();
    expect(within(row('Fundo Insert')).getByText(/3 fx/)).toBeTruthy();
    expect(document.querySelectorAll('.plates-folder-name')).toHaveLength(2);
  });

  it('keeps the selected clip effects fresh while visible', () => {
    render(<PlatesPanel isVisibleInWorkspace />);
    expect(fn.registerClipEffectsSync).toHaveBeenCalledTimes(1);
    expect(fn.refreshClipEffects).toHaveBeenCalled();
    cleanup();
    fn.registerClipEffectsSync.mockClear();
    render(<PlatesPanel isVisibleInWorkspace={false} />);
    expect(fn.registerClipEffectsSync).not.toHaveBeenCalled();
  });

  describe('creating a plate from the clip effects', () => {
    const effectBox = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`Include ${name} in the plate`) }) as HTMLInputElement;
    const nameInput = () => screen.getByLabelText('Plate name') as HTMLInputElement;
    const saveButton = () => screen.getByRole('button', { name: /Save plate/ }) as HTMLButtonElement;

    it('starts with the added effects ticked and the built-in ones off', () => {
      render(<PlatesPanel />);
      expect(effectBox('Motion').checked).toBe(false);
      expect(effectBox('Gaussian Blur').checked).toBe(true);
      expect(effectBox('Drop Shadow').checked).toBe(true);
      expect(effectBox('Fill').checked).toBe(true);
      expect(saveButton().textContent).toContain('(3)');
    });

    it('saves exactly the ticked effects, in the clip order, under the chosen name and folder', async () => {
      render(<PlatesPanel />);
      fireEvent.click(effectBox('Motion')); // add the built-in one
      fireEvent.click(effectBox('Drop Shadow')); // drop this one
      expect(saveButton().textContent).toContain('(3)');
      fireEvent.change(nameInput(), { target: { value: 'Meu Plate' } });
      fireEvent.change(screen.getByLabelText('Plate folder'), { target: { value: 'Sombras' } });
      await act(async () => {
        fireEvent.click(saveButton());
      });
      expect(fn.saveMultiEffectPreset).toHaveBeenCalledWith('Meu Plate', [0, 1, 3], 'Sombras');
      expect(nameInput().value).toBe(''); // ready for the next one
    });

    it('needs a name and at least one effect, and keeps the name when saving fails', async () => {
      render(<PlatesPanel />);
      expect(saveButton().disabled).toBe(true); // no name yet
      fireEvent.change(nameInput(), { target: { value: 'X' } });
      expect(saveButton().disabled).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'None' }));
      expect(saveButton().disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      expect(saveButton().textContent).toContain('(4)');
      fn.saveMultiEffectPreset.mockResolvedValueOnce(false);
      await act(async () => {
        fireEvent.click(saveButton());
      });
      expect(nameInput().value).toBe('X');
    });

    it('explains what to do with no clip selected or with a clip that has no effects, and starts over for a new clip', () => {
      useAlbertStore.setState({ clipEffectsState: null } as never);
      const first = render(<PlatesPanel />);
      expect(first.container.textContent).toMatch(/Select a clip on the timeline/);
      expect(screen.queryByRole('button', { name: /Save plate/ })).toBeNull();
      first.unmount();
      useAlbertStore.setState({ clipEffectsState: clipState({ components: [] }) } as never);
      const second = render(<PlatesPanel />);
      expect(second.container.textContent).toMatch(/no effects yet/);
      act(() => useAlbertStore.setState({ clipEffectsState: clipState({ clipNodeId: 'clip-2' }) } as never));
      expect(effectBox('Fill').checked).toBe(true);
    });

    it('resets the choice when the clip gets a different effect stack', () => {
      render(<PlatesPanel />);
      fireEvent.click(effectBox('Fill'));
      expect(effectBox('Fill').checked).toBe(false);
      const state = clipState();
      act(() =>
        useAlbertStore.setState({
          clipEffectsState: { ...state, components: [...state.components, { componentIndex: 4, displayName: 'Mirror', matchName: 'AE.Mirror', mediaType: 'video', isIntrinsic: false, properties: [] }] },
        } as never),
      );
      expect(effectBox('Fill').checked).toBe(true);
      expect(effectBox('Mirror').checked).toBe(true);
    });
  });

  describe('using plates', () => {
    it('applies on double click and from the play button, but not while another apply runs', () => {
      render(<PlatesPanel />);
      fireEvent.doubleClick(within(row('Fundo Insert')).getByText('Fundo Insert').closest('.plates-row') as HTMLElement);
      expect(fn.applyEffectStackPreset).toHaveBeenCalledTimes(1);
      expect(fn.applyEffectStackPreset.mock.calls[0][0]).toMatchObject({ id: 'p1' });
      fireEvent.click(screen.getByRole('button', { name: 'Apply Glow Suave' }));
      expect(fn.applyEffectStackPreset).toHaveBeenCalledTimes(2);
      cleanup();
      fn.applyEffectStackPreset.mockClear();
      useAlbertStore.setState({ applyingEffects: true });
      render(<PlatesPanel />);
      expect((screen.getByRole('button', { name: 'Apply Glow Suave' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.doubleClick(within(row('Glow Suave')).getByText('Glow Suave').closest('.plates-row') as HTMLElement);
      expect(fn.applyEffectStackPreset).not.toHaveBeenCalled();
    });

    it('pins a plate to the Valet as a plate button', () => {
      render(<PlatesPanel />);
      fireEvent.click(screen.getByRole('button', { name: 'Pin Fundo Insert to Valet' }));
      expect(fn.openValetSlotEditor.mock.calls[0][0].prefillSlot).toMatchObject({
        label: 'Fundo Insert',
        action: { kind: 'plate', plateId: 'p1' },
      });
    });

    it('filters by plate name, folder or effect and says how many of how many', () => {
      render(<PlatesPanel />);
      const search = screen.getByLabelText('Search plates and Trays');
      fireEvent.change(search, { target: { value: 's_glow' } });
      expect(screen.queryByText('Fundo Insert')).toBeNull();
      expect(screen.getByText('Glow Suave')).toBeTruthy();
      expect(screen.getByText('Plates (1/2)')).toBeTruthy();
      fireEvent.change(search, { target: { value: 'nada disso' } });
      expect(screen.getByText(/No plate matches/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
      expect(screen.getByText('Plates (2)')).toBeTruthy();
    });

    it('collapses a folder', () => {
      render(<PlatesPanel />);
      fireEvent.click(screen.getByText('Brilhos').closest('button')!);
      expect(screen.queryByText('Glow Suave')).toBeNull();
      fireEvent.click(screen.getByText('Brilhos').closest('button')!);
      expect(screen.getByText('Glow Suave')).toBeTruthy();
    });

    it('drags a plate with the Albert payload and a bricks file, and lets the host place it when dropped outside', () => {
      render(<PlatesPanel />);
      const el = row('Fundo Insert').querySelector('.plates-row') as HTMLElement;
      const data = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
      fireEvent(el, createEvent.dragStart(el, { dataTransfer: data }));
      const mime = data.setData.mock.calls.find(([k]) => k !== 'com.adobe.cep.dnd.file.0')!;
      expect(JSON.parse(mime[1])).toMatchObject({ payloadKind: 'preset', label: 'Fundo Insert', hasVideo: true });
      expect(data.setData).toHaveBeenCalledWith('com.adobe.cep.dnd.file.0', 'C:\\tmp\\plate.albertbricks');
      fireEvent.dragEnd(el);
      expect(fn.finishEffectBricksDrop.mock.calls[0][0]).toMatchObject({ label: 'Fundo Insert', droppedInsideAlbert: false, tempBricksPath: 'C:\\tmp\\plate.albertbricks' });
    });

    it('shows the plate name as the drag image', () => {
      render(<PlatesPanel />);
      const el = row('Fundo Insert').querySelector('.plates-row') as HTMLElement;
      const data = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' };
      fireEvent(el, createEvent.dragStart(el, { dataTransfer: data }));
      expect(data.setDragImage).toHaveBeenCalledTimes(1);
      const ghost = data.setDragImage.mock.calls[0][0] as HTMLElement;
      expect(ghost.textContent).toBe('Fundo Insert');
    });

    it('is not draggable, and says why, while Bricks is off', () => {
      const s = useAlbertStore.getState();
      useAlbertStore.setState({ config: { ...s.config, bricksEnabled: false } } as never);
      render(<PlatesPanel />);
      const el = row('Fundo Insert').querySelector('.plates-row') as HTMLElement;
      expect(el.getAttribute('draggable')).toBe('false');
      expect(el.getAttribute('title')).toMatch(/Bricks on in Settings/);
    });

    it('does not start a drag while effects are being applied', () => {
      useAlbertStore.setState({ applyingEffects: true });
      render(<PlatesPanel />);
      const el = row('Fundo Insert').querySelector('.plates-row') as HTMLElement;
      const ev = createEvent.dragStart(el, { dataTransfer: { setData: vi.fn() } });
      fireEvent(el, ev);
      expect(ev.defaultPrevented).toBe(true);
    });
  });

  describe('effects captured in Trays', () => {
    const trayFx = (effectName: string, matchName = effectName) => ({ effectName, matchName, isAudio: false, properties: [] });
    const trayWith = (id: string, name: string, folder: string, clips: Array<{ id: string; clipName: string; effects: ReturnType<typeof trayFx>[] }>) =>
      ({ id, name, folder, clips }) as never;
    const withTrays = () =>
      useAlbertStore.setState({
        traysItems: [
          trayWith('t1', 'Glow pop', 'AC - Overlays', [{ id: 'c1', clipName: 'Titulo', effects: [trayFx('Motion', 'AE.ADBE Motion'), trayFx('S_Glow'), trayFx('Text')] }]),
          trayWith('t2', 'Sem efeitos', 'AC - Overlays', [{ id: 'c2', clipName: 'Nada', effects: [trayFx('Graphic Parameters')] }]),
        ],
      } as never);
    const openFolder = () => fireEvent.click(screen.getByText('AC - Overlays', { selector: '.plates-folder-name' }).closest('button')!);
    const searchBox = () => screen.getByLabelText('Search plates and Trays');

    it('loads the Trays on its own and keeps the plates listed beside them', () => {
      withTrays();
      render(<PlatesPanel />);
      expect(fn.refreshTrays).toHaveBeenCalled();
      expect(screen.getByText('Fundo Insert', { selector: '.plates-row-name' })).toBeTruthy();
      expect(screen.getByText('Glow Suave', { selector: '.plates-row-name' })).toBeTruthy();
      expect(screen.getByText('From Trays (1)')).toBeTruthy();
      expect(screen.getByText('AC - Overlays', { selector: '.plates-folder-name' })).toBeTruthy();
    });

    it('starts with the Tray folders closed, and opens one on click', () => {
      withTrays();
      render(<PlatesPanel />);
      expect(screen.queryByText('Glow pop', { selector: '.plates-card-name' })).toBeNull();
      openFolder();
      expect(screen.getByText('Glow pop', { selector: '.plates-card-name' })).toBeTruthy();
      expect(screen.queryByText('Sem efeitos')).toBeNull(); // only internals of a MOGRT: not an effect
      openFolder(); // panel state outlives the render
    });

    it('shows no Trays section, and still the plates, when no Tray carries effects', () => {
      render(<PlatesPanel />);
      expect(screen.queryByText(/From Trays/)).toBeNull();
      expect(screen.getByText('Fundo Insert', { selector: '.plates-row-name' })).toBeTruthy();
    });

    it('lists the Tray effects even when there are no plates yet', () => {
      withTrays();
      useAlbertStore.setState({ albertEffectPresets: [] } as never);
      render(<PlatesPanel />);
      expect(screen.getByText(/No plates yet/)).toBeTruthy();
      expect(screen.getByText('From Trays (1)')).toBeTruthy();
    });

    it('applies a Tray clip effects (without the built-in ones) to the selected clip', () => {
      withTrays();
      render(<PlatesPanel />);
      openFolder();
      fireEvent.click(screen.getByRole('button', { name: 'Apply effects of Glow pop' }));
      const applied = fn.applyEffectStackPreset.mock.calls[0][0];
      expect(applied.components.map((c: { displayName: string }) => c.displayName)).toEqual(['S_Glow']);
      expect(applied.id).toBe('tray:t1:c1');
      openFolder();
    });

    it('saves a Tray clip effects as a plate named after the Tray', () => {
      withTrays();
      render(<PlatesPanel />);
      openFolder();
      fireEvent.click(screen.getByRole('button', { name: 'Save effects of Glow pop as a plate' }));
      expect(fn.addPlateFromComponents).toHaveBeenCalledTimes(1);
      const [name, components] = fn.addPlateFromComponents.mock.calls[0];
      expect(name).toBe('Glow pop');
      expect(components.map((c: { displayName: string }) => c.displayName)).toEqual(['S_Glow']);
      openFolder();
    });

    it('searches plates and Tray effects together, opening the Tray folders, and counts the shown ones', () => {
      withTrays();
      render(<PlatesPanel />);
      fireEvent.change(searchBox(), { target: { value: 's_glow' } });
      expect(screen.getByText('Glow Suave', { selector: '.plates-row-name' })).toBeTruthy();
      expect(screen.getByText('Glow pop', { selector: '.plates-card-name' })).toBeTruthy();
      expect(screen.queryByText('Fundo Insert')).toBeNull();
      fireEvent.change(searchBox(), { target: { value: 'zzz' } });
      expect(screen.getByText('No Tray effects match this search.')).toBeTruthy();
      fireEvent.change(searchBox(), { target: { value: '' } }); // panel state outlives the render
    });

    it('shows the Tray preview as a thumbnail, still at rest and animated while the row is hovered', () => {
      vi.useFakeTimers();
      try {
        useAlbertStore.setState({
          traysItems: [
            { ...(trayWith('t1', 'Glow pop', 'AC - Overlays', [{ id: 'c1', clipName: 'Titulo', effects: [trayFx('S_Glow')] }]) as object), preview: { frames: ['C:/p/f0.png', 'C:/p/f1.png', 'C:/p/f2.png'], fps: 10 } },
            trayWith('t2', 'Sem preview', 'AC - Overlays', [{ id: 'c2', clipName: 'X', effects: [trayFx('Tint')] }]),
          ],
        } as never);
        render(<PlatesPanel />);
        openFolder();
        const rowOf = (name: string) => screen.getByText(name, { selector: '.plates-card-name' }).closest('.plates-card') as HTMLElement;
        const thumb = () => rowOf('Glow pop').querySelector('img.plates-card-img') as HTMLImageElement;
        expect(thumb().getAttribute('src')).toMatch(/f1.png$/); // the middle frame
        expect(rowOf('Sem preview').querySelector('img')).toBeNull(); // no preview: a placeholder, not an image
        fireEvent.mouseEnter(rowOf('Glow pop'));
        act(() => {
          vi.advanceTimersByTime(110);
        });
        expect(thumb().getAttribute('src')).toMatch(/f1.png$/);
        act(() => {
          vi.advanceTimersByTime(100);
        });
        expect(thumb().getAttribute('src')).toMatch(/f2.png$/);
        fireEvent.mouseLeave(rowOf('Glow pop'));
        expect(thumb().getAttribute('src')).toMatch(/f1.png$/);
        openFolder();
      } finally {
        vi.useRealTimers();
      }
    });

    describe('organising into folders', () => {
      const twoFolders = () =>
        useAlbertStore.setState({
          traysItems: [
            trayWith('t1', 'Glow pop', 'AC - Overlays', [{ id: 'c1', clipName: 'A', effects: [trayFx('S_Glow')] }]),
            trayWith('t2', 'Film 2', 'AC - Overlays', [{ id: 'c2', clipName: 'B', effects: [trayFx('Tint')] }]),
            trayWith('t3', 'Zoom', 'Geral', [{ id: 'c3', clipName: 'C', effects: [trayFx('Mirror')] }]),
          ],
        } as never);
      const check = (name: string) => screen.getByRole('checkbox', { name: `Select ${name}` });
      const moveBox = () => screen.getByLabelText('Folder to move the selected Trays to') as HTMLInputElement;

      it('selects Trays with the checkbox or a click, and offers to move them', () => {
        twoFolders();
        render(<PlatesPanel />);
        openFolder();
        expect(screen.queryByLabelText('Folder to move the selected Trays to')).toBeNull();
        fireEvent.click(check('Glow pop'));
        expect(screen.getByText('1 selected')).toBeTruthy();
        fireEvent.click(screen.getByText('Film 2', { selector: '.plates-card-name' }).closest('.plates-card') as HTMLElement);
        expect(screen.getByText('2 selected')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
        expect(screen.queryByText(/selected$/)).toBeNull();
        openFolder();
      });

      it('moves the selected Trays to the folder you type', () => {
        twoFolders();
        render(<PlatesPanel />);
        openFolder();
        fireEvent.click(check('Glow pop'));
        fireEvent.click(check('Film 2'));
        expect((screen.getByRole('button', { name: 'Move' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(moveBox(), { target: { value: '  Filmes ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Move' }));
        expect(fn.setTrayEffectFolder).toHaveBeenCalledWith(['t1', 't2'], 'Filmes');
        expect(screen.queryByText(/selected$/)).toBeNull(); // the selection is done with
        openFolder();
      });

      it('sends the selected Trays back to their own folder', () => {
        twoFolders();
        render(<PlatesPanel />);
        openFolder();
        fireEvent.click(check('Glow pop'));
        fireEvent.click(screen.getByRole('button', { name: 'Original folder' }));
        expect(fn.setTrayEffectFolder).toHaveBeenCalledWith(['t1'], null);
        openFolder();
      });

      it('marks every Tray of a folder at once, and unmarks them', () => {
        twoFolders();
        render(<PlatesPanel />);
        openFolder();
        fireEvent.click(screen.getAllByRole('button', { name: 'Select all' })[0]);
        expect(screen.getByText('2 selected')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Deselect' }));
        expect(screen.queryByText(/selected$/)).toBeNull();
        openFolder();
      });

      it('lists the Trays under the folders you made, offering them when moving', () => {
        twoFolders();
        useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, trayEffectFolders: { t1: 'Filmes', t2: 'Filmes' } } } as never);
        render(<PlatesPanel />);
        expect(screen.getByText('Filmes', { selector: '.plates-folder-name' })).toBeTruthy();
        expect(screen.getByText('Geral', { selector: '.plates-folder-name' })).toBeTruthy();
        expect(screen.queryByText('AC - Overlays', { selector: '.plates-folder-name' })).toBeNull(); // emptied by the move
        const options = [...document.querySelectorAll('#plates-tray-folder-options option')].map((o) => o.getAttribute('value'));
        expect(options).toEqual(['Filmes', 'Geral']);
      });
    });

    it('drags a Tray clip effects like a plate', () => {
      withTrays();
      render(<PlatesPanel />);
      openFolder();
      const row = screen.getByText('Glow pop', { selector: '.plates-card-name' }).closest('.plates-card') as HTMLElement;
      const data = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
      fireEvent(row, createEvent.dragStart(row, { dataTransfer: data }));
      const mime = data.setData.mock.calls.find(([k]) => k !== 'com.adobe.cep.dnd.file.0')!;
      expect(JSON.parse(mime[1])).toMatchObject({ payloadKind: 'preset', label: 'Glow pop' });
      openFolder();
    });
  });

  describe('deleting', () => {
    it('needs a second click, and the confirmation lapses on its own', () => {
      vi.useFakeTimers();
      try {
        render(<PlatesPanel />);
        fireEvent.click(screen.getByRole('button', { name: 'Delete Fundo Insert' }));
        expect(fn.deleteEffectPreset).not.toHaveBeenCalled();
        act(() => void vi.advanceTimersByTime(4500));
        expect(screen.getByRole('button', { name: 'Delete Fundo Insert' })).toBeTruthy(); // back to the first step
        fireEvent.click(screen.getByRole('button', { name: 'Delete Fundo Insert' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirm deleting Fundo Insert' }));
        expect(fn.deleteEffectPreset).toHaveBeenCalledWith('p1');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('editing a plate', () => {
    const open = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }));
      return screen.getByRole('form', { name: 'Edit plate' }) as HTMLFormElement;
    };
    const effectNames = (form: HTMLElement) => [...form.querySelectorAll('.plates-effect-name')].map((n) => n.textContent);
    const saveChanges = () => screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;

    it('shows the effects in apply order and leaves Save disabled until something changes', () => {
      render(<PlatesPanel />);
      const form = open('Fundo Insert');
      expect(effectNames(form)).toEqual(['Motion', 'Gaussian Blur', 'Drop Shadow']);
      expect(saveChanges().disabled).toBe(true);
    });

    it('reorders effects and saves the new order in place', () => {
      render(<PlatesPanel />);
      const form = open('Fundo Insert');
      fireEvent.click(within(form).getByRole('button', { name: 'Move Drop Shadow up' }));
      fireEvent.click(within(form).getByRole('button', { name: 'Move Motion down' }));
      expect(effectNames(form)).toEqual(['Drop Shadow', 'Motion', 'Gaussian Blur']);
      expect(saveChanges().disabled).toBe(false);
      fireEvent.click(saveChanges());
      const saved = fn.updateEffectPreset.mock.calls[0][0];
      expect(saved).toMatchObject({ id: 'p1', name: 'Fundo Insert', folderPath: 'Plates' });
      expect(saved.components.map((c: { displayName: string }) => c.displayName)).toEqual(['Drop Shadow', 'Motion', 'Gaussian Blur']);
      expect(screen.queryByRole('form', { name: 'Edit plate' })).toBeNull(); // closes after a successful save
    });

    it('cannot move the first effect up or the last one down', () => {
      render(<PlatesPanel />);
      const form = open('Fundo Insert');
      expect((within(form).getByRole('button', { name: 'Move Motion up' }) as HTMLButtonElement).disabled).toBe(true);
      expect((within(form).getByRole('button', { name: 'Move Drop Shadow down' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('removes an effect, renames and moves the plate to another folder', () => {
      render(<PlatesPanel />);
      const form = open('Fundo Insert');
      fireEvent.click(within(form).getByRole('button', { name: 'Remove Motion from the plate' }));
      expect(effectNames(form)).toEqual(['Gaussian Blur', 'Drop Shadow']);
      fireEvent.change(within(form).getByLabelText('Plate name'), { target: { value: '  Fundo 2  ' } });
      fireEvent.change(within(form).getByLabelText('Plate folder'), { target: { value: 'Novos' } });
      fireEvent.click(saveChanges());
      expect(fn.updateEffectPreset.mock.calls[0][0]).toMatchObject({ id: 'p1', name: '  Fundo 2  ', folderPath: 'Novos' });
      expect(fn.updateEffectPreset.mock.calls[0][0].components).toHaveLength(2);
    });

    it('keeps at least one effect and refuses an empty name', () => {
      render(<PlatesPanel />);
      const form = open('Glow Suave');
      expect((within(form).getByRole('button', { name: 'Remove S_Glow from the plate' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(within(form).getByLabelText('Plate name'), { target: { value: '   ' } });
      expect(saveChanges().disabled).toBe(true);
    });

    it('stays open when the store refuses the edit, and Cancel discards it', () => {
      fn.updateEffectPreset.mockReturnValueOnce(false);
      render(<PlatesPanel />);
      const form = open('Fundo Insert');
      fireEvent.click(within(form).getByRole('button', { name: 'Remove Motion from the plate' }));
      fireEvent.click(saveChanges());
      expect(screen.getByRole('form', { name: 'Edit plate' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('form', { name: 'Edit plate' })).toBeNull();
      expect(fn.updateEffectPreset).toHaveBeenCalledTimes(1);
    });

    it('switching to another plate replaces the editor, and the pencil toggles it', () => {
      render(<PlatesPanel />);
      open('Fundo Insert');
      fireEvent.click(screen.getByRole('button', { name: 'Edit Glow Suave' }));
      expect(screen.getAllByRole('form', { name: 'Edit plate' })).toHaveLength(1);
      expect(effectNamesOf()).toEqual(['S_Glow']);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Glow Suave' }));
      expect(screen.queryByRole('form', { name: 'Edit plate' })).toBeNull();
    });
    const effectNamesOf = () => [...document.querySelectorAll('.plates-editor .plates-effect-name')].map((n) => n.textContent);
  });

  it('shows host errors and status messages, and lets the error be dismissed', () => {
    useAlbertStore.setState({ effectsError: 'Selecione um clipe', effectsStatusNote: 'Plate salvo' } as never);
    render(<PlatesPanel />);
    expect(screen.getByRole('alert').textContent).toContain('Selecione um clipe');
    expect(screen.getByRole('status').textContent).toBe('Plate salvo');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(fn.clearEffectsError).toHaveBeenCalled();
  });
});
