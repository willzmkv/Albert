import { describe, expect, it, vi } from 'vitest';
import { MogrtControlType, type MogrtDefinition, type RawSelectionState } from '../src/shared/types';
import { buildEnrichedPropertyTree } from '../src/client/state/selectionEnricher';
import * as cepBridge from '../src/client/cepBridge';
import * as fsBridge from '../src/node/fsBridge';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

describe('selectionEnricher', () => {
  it('enriches raw MGT properties with cached definition.json groups, slider bounds, dropdown options, and duration', () => {
    const def: MogrtDefinition = {
      key: 'cap-hero',
      capsuleId: 'cap-hero',
      capsuleName: 'Hero Title',
      sourcePath: 'D:\\MH_Export_mogrt\\Hero Title.mogrt',
      width: 1920,
      height: 1080,
      durationSeconds: 4,
      frameRate: 30,
      hasAudio: false,
      usedFonts: ['Montserrat'],
      hasThumbPng: true,
      hasThumbMp4: true,
      controls: [
        {
          id: 'g1',
          index: 0,
          type: MogrtControlType.Group,
          name: 'Typography',
          defaultValue: null,
          childrenIds: ['t1'],
        },
        {
          id: 't1',
          index: 1,
          type: MogrtControlType.Text,
          name: 'Headline',
          defaultValue: { text: 'DEFAULT' },
          canEditFont: true,
          canEditFontSize: true,
          canEditFontStyle: true,
        },
        {
          id: 's1',
          index: 2,
          type: MogrtControlType.Slider,
          name: 'Speed',
          defaultValue: 50,
          sliderMin: 0,
          sliderMax: 200,
        },
        {
          id: 'c1',
          index: 3,
          type: MogrtControlType.Color,
          name: 'Accent',
          defaultValue: [1, 0, 0],
        },
        {
          id: 'd1',
          index: 4,
          type: MogrtControlType.Dropdown,
          name: 'Align',
          defaultValue: 1,
          options: ['Left', 'Center', 'Right'],
        },
      ],
    };

    const raw: RawSelectionState = {
      hasSequence: true,
      sequenceId: 'seq-1',
      sequenceName: 'Main',
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      frameRate: 30,
      totalSelectedClips: 1,
      truncatedCount: 0,
      editableClips: [
        {
          clipNodeId: 'clip-1',
          clipName: 'Hero Title',
          mediaPath: 'C:\\Temp\\Hero Title.aegraphic',
          projectItemName: 'Hero Title.aegraphic',
          startSeconds: 0,
          endSeconds: 4,
          durationSeconds: 4,
          trackIndex: 0,
          clipIndex: 0,
          params: [
            { index: 0, displayName: 'Typography', value: null, isColor: false, isTextJson: false },
            {
              index: 1,
              displayName: 'Headline',
              value: JSON.stringify({
                textEditValue: 'CUSTOM TEXT',
                fonteditinfo: {
                  capPropFontEdit: true,
                  capPropFontSizeEdit: true,
                  capPropFontFauxStyleEdit: true,
                  fontEditValue: 'Inter',
                  fontSizeEditValue: 72,
                  fontFSBoldValue: true,
                  fontFSItalicValue: false,
                  fontFSAllCapsValue: false,
                  fontFSSmallCapsValue: false,
                },
              }),
              isColor: false,
              isTextJson: true,
            },
            { index: 2, displayName: 'Speed', value: 125, isColor: false, isTextJson: false },
            {
              index: 3,
              displayName: 'Accent',
              value: 0,
              colorValue: [255, 0, 128, 255],
              isColor: true,
              isTextJson: false,
            },
            { index: 4, displayName: 'Align', value: 1, isColor: false, isTextJson: false },
          ],
        },
      ],
    };

    const tree = buildEnrichedPropertyTree(raw, () => def);
    expect(tree).toHaveLength(1); // Group Typography + ungrouped params inside root sections
    expect(tree[0].name).toBe('Template Controls');
    const group = tree[0].children.find((n) => n.kind === 'group' && n.name === 'Typography');
    expect(group).toBeTruthy();
    expect(group!.children[0].controlType).toBe(MogrtControlType.Text);
    expect((group!.children[0].value as { text: string }).text).toBe('CUSTOM TEXT');

    const speed = tree[0].children.find((n) => n.name === 'Speed')!;
    expect(speed.sliderMin).toBe(0);
    expect(speed.sliderMax).toBe(200);
    expect(speed.value).toBe(125);

    const align = tree[0].children.find((n) => n.name === 'Align')!;
    expect(align.options).toEqual(['Left', 'Center', 'Right']);
    expect(align.value).toBe(2); // 0-based 1 -> 1-based 2
  });

  it('computes intersection across multiple selected MOGRTs without definition cache fallback', () => {
    const raw: RawSelectionState = {
      hasSequence: true,
      sequenceId: 'seq-1',
      sequenceName: 'Main',
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      frameRate: 30,
      totalSelectedClips: 2,
      truncatedCount: 0,
      editableClips: [
        {
          clipNodeId: 'c1',
          clipName: 'A',
          mediaPath: 'A.aegraphic',
          projectItemName: 'A',
          startSeconds: 0,
          endSeconds: 3,
          durationSeconds: 3,
          trackIndex: 0,
          clipIndex: 0,
          params: [
            { index: 0, displayName: 'Opacity', value: 80, isColor: false, isTextJson: false },
            { index: 1, displayName: 'OnlyA', value: 1, isColor: false, isTextJson: false },
          ],
        },
        {
          clipNodeId: 'c2',
          clipName: 'B',
          mediaPath: 'B.aegraphic',
          projectItemName: 'B',
          startSeconds: 4,
          endSeconds: 7,
          durationSeconds: 3,
          trackIndex: 0,
          clipIndex: 1,
          params: [
            { index: 0, displayName: 'Opacity', value: 80, isColor: false, isTextJson: false },
            { index: 1, displayName: 'OnlyB', value: 2, isColor: false, isTextJson: false },
          ],
        },
      ],
    };

    const tree = buildEnrichedPropertyTree(raw, () => null);
    expect(tree[0].children.map((n) => n.name)).toEqual(['Opacity']);
  });
});

describe('useAlbertStore curves integration', () => {
  it('bakes samples, stores backup, sets readout, and resets exact original keys', async () => {
    const tpf = 8467200000; // 30fps ticks/frame
    const originalKeys = [
      { ticks: '0', value: 0, interp: 5 },
      { ticks: String(tpf * 30), value: 100, interp: 5 },
    ];

    const applySpy = vi.spyOn(cepBridge.hostApi, 'applyBakedCurve').mockResolvedValue({
      ok: true,
      bakedCount: 23,
      totalKeys: 25,
      originalKeys,
    });
    const resetSpy = vi.spyOn(cepBridge.hostApi, 'resetCurveSegment').mockResolvedValue({
      ok: true,
      totalKeys: 2,
    });

    useAlbertStore.setState({
      animatedPropsState: {
        hasSequence: true,
        clipNodeId: 'clip-1',
        clipName: 'Sample Clip',
        fps: 30,
        ticksPerFrame: tpf,
        properties: [
          {
            componentIndex: 1,
            componentName: 'Opacity',
            paramIndex: 0,
            displayName: 'Opacity',
            keyCount: 2,
            keys: originalKeys,
            segments: [
              {
                index: 0,
                startTicks: '0',
                endTicks: String(tpf * 30),
                startTimecode: '00:00:00:00',
                endTimecode: '00:00:01:00',
              },
            ],
          },
        ],
      },
      curveBackups: {},
      curveStatusReadout: null,
    });

    await useAlbertStore.getState().applyCurveToProperty({
      componentIndex: 1,
      paramIndex: 0,
      segmentIndex: null,
      curve: [0.34, 1.56, 0.64, 1],
      samples: 24,
    });

    expect(applySpy).toHaveBeenCalledTimes(1);
    const callArg = applySpy.mock.calls[0][0];
    expect(callArg.clipNodeId).toBe('clip-1');
    expect(callArg.samples.length).toBeGreaterThan(10);
    // Overshoot curve exceeds 100 on intermediate frames
    expect(callArg.samples.some((s) => Number(s.value) > 100)).toBe(true);

    expect(useAlbertStore.getState().curveStatusReadout).toBe('baked / 25 keys');
    expect(useAlbertStore.getState().curveBackups['clip-1:1:0']?.originalKeys).toEqual(originalKeys);

    await useAlbertStore.getState().resetCurveProperty(1, 0);
    expect(resetSpy).toHaveBeenCalledWith({
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 0,
      rangeStartTicks: '0',
      rangeEndTicks: String(tpf * 30),
      originalKeys,
    });
    expect(useAlbertStore.getState().curveBackups['clip-1:1:0']).toBeUndefined();
    expect(useAlbertStore.getState().curveStatusReadout).toBe('reset / 2 keys');

    applySpy.mockRestore();
    resetSpy.mockRestore();
  });

  it('captures multiple applied clip effects into one Albert stack preset and reapplies it', async () => {
    const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    const captureSpy = vi.spyOn(cepBridge.hostApi, 'captureClipEffectsPreset').mockResolvedValue({
      components: [
        {
          displayName: 'S_Glow',
          matchName: 'AE.S_Glow',
          mediaType: 'video',
          params: [{ paramIndex: 0, displayName: 'Brightness', kind: 'number', value: 2.5 }],
        },
        {
          displayName: 'Gaussian Blur',
          matchName: 'AE.ADBE Gaussian Blur 2',
          mediaType: 'video',
          params: [{ paramIndex: 0, displayName: 'Blurriness', kind: 'number', value: 14 }],
        },
      ],
    });
    const applyStackSpy = vi.spyOn(cepBridge.hostApi, 'applyEffectStackPreset').mockResolvedValue({
      appliedComponents: 2,
      skippedComponents: [],
      updatedParams: 2,
    });

    useAlbertStore.setState({
      clipEffectsState: {
        hasSequence: true,
        clipNodeId: 'clip-fx-1',
        clipName: 'Scene.mp4',
        mediaType: 'video',
        durationSeconds: 3,
        fps: 30,
        components: [],
      },
      albertEffectPresets: [],
    });

    const saved = await useAlbertStore.getState().saveMultiEffectPreset('Cine Look Stack', [1, 2]);
    expect(saved).toBe(true);
    expect(captureSpy).toHaveBeenCalledWith({
      clipNodeId: 'clip-fx-1',
      componentIndices: [1, 2],
    });

    const list = useAlbertStore.getState().albertEffectPresets;
    expect(list.some((p) => p.name === 'Cine Look Stack' && p.components.length === 2)).toBe(true);

    const created = list.find((p) => p.name === 'Cine Look Stack')!;
    await useAlbertStore.getState().applyEffectStackPreset(created);
    expect(applyStackSpy).toHaveBeenCalledWith({ components: created.components });
    expect(useAlbertStore.getState().effectsStatusNote).toContain('2 efeito(s) aplicado(s)');

    captureSpy.mockRestore();
    applyStackSpy.mockRestore();
    nodeAvailSpy.mockRestore();
  });

  it('persists expanded/collapsed library folder state in store across tab switches', () => {
    const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);

    useAlbertStore.setState({ expandedFolders: { 'lib-1::': true } });
    useAlbertStore.getState().setFolderExpanded('lib-1::MOGRT', false);
    useAlbertStore.getState().setActiveTab('effects');
    useAlbertStore.getState().setActiveTab('browse');

    expect(useAlbertStore.getState().expandedFolders).toEqual({
      'lib-1::': true,
      'lib-1::MOGRT': false,
    });

    nodeAvailSpy.mockRestore();
  });

  it('preserves original keyframe backup across repeated applyCurveToProperty calls', async () => {
    const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const applyBakedSpy = vi
      .spyOn(cepBridge.hostApi, 'applyBakedCurve')
      .mockResolvedValueOnce({
        ok: true,
        bakedCount: 8,
        totalKeys: 10,
        originalKeys: [
          { ticks: '0', value: 100, interp: 0 },
          { ticks: '84672000000', value: 150, interp: 0 },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        bakedCount: 8,
        totalKeys: 10,
        originalKeys: [
          { ticks: '0', value: 999, interp: 1 },
          { ticks: '84672000000', value: 999, interp: 1 },
        ],
      });

    try {
      useAlbertStore.setState({
        animatedPropsState: {
          hasSequence: true,
          clipNodeId: 'clip-curve-1',
          clipName: 'Scene.mp4',
          fps: 30,
          ticksPerFrame: 8467200000,
          properties: [
            {
              componentIndex: 0,
              componentName: 'Motion',
              paramIndex: 1,
              displayName: 'Scale',
              keyCount: 2,
              keys: [
                { ticks: '0', value: 100, interp: 0 },
                { ticks: '84672000000', value: 150, interp: 0 },
              ],
              segments: [
                {
                  index: 0,
                  startTicks: '0',
                  endTicks: '84672000000',
                  startTimecode: '00:00:00:00',
                  endTimecode: '00:00:00:10',
                },
              ],
            },
          ],
        },
        curveBackups: {},
      });

      await useAlbertStore.getState().applyCurveToProperty({
        componentIndex: 0,
        paramIndex: 1,
        segmentIndex: 0,
        curve: [0.42, 0, 0.58, 1],
        samples: 10,
      });
      await useAlbertStore.getState().applyCurveToProperty({
        componentIndex: 0,
        paramIndex: 1,
        segmentIndex: 0,
        curve: [0.22, 1, 0.36, 1],
        samples: 10,
      });

      const backup = useAlbertStore.getState().curveBackups['clip-curve-1:0:1'];
      expect(backup).toBeDefined();
      expect(backup.originalKeys[0].value).toBe(100);
    } finally {
      applyBakedSpy.mockRestore();
      cepSpy.mockRestore();
      nodeAvailSpy.mockRestore();
    }
  });

  it('tracks effectsError separately from effectsStatusNote and clears it on success', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const catalogSpy = vi
      .spyOn(cepBridge.hostApi, 'getInstalledEffects')
      .mockRejectedValueOnce(new Error('Host script timeout'))
      .mockResolvedValueOnce({
        videoEffects: [],
        audioEffects: [],
        videoTransitions: [],
        audioTransitions: [],
      });

    try {
      useAlbertStore.setState({
        effectsStatusNote: 'Preset ativo',
        effectsError: null,
      });

      await useAlbertStore.getState().refreshEffectsCatalog();
      expect(useAlbertStore.getState().effectsError).toBe('Host script timeout');
      expect(useAlbertStore.getState().effectsStatusNote).toBe('Preset ativo');

      await useAlbertStore.getState().refreshEffectsCatalog();
      expect(useAlbertStore.getState().effectsError).toBeNull();
      expect(useAlbertStore.getState().effectsStatusNote).toBe('Preset ativo');
    } finally {
      catalogSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });

  it('optimistically updates MOGRT slider values and coalesces rapid drag updates in flight', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    let resolveFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      resolveFirst = r;
    });
    const sentValues: number[] = [];
    const setPropSpy = vi
      .spyOn(cepBridge.hostApi, 'setPropertyValue')
      .mockImplementation(async (payload) => {
        sentValues.push(Number(payload.value));
        if (sentValues.length === 1) {
          await firstGate;
        }
        return { ok: true };
      });
    const selSpy = vi.spyOn(cepBridge.hostApi, 'getSelectionState').mockResolvedValue({
      hasSequence: false,
      sequenceId: null,
      sequenceName: null,
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      frameRate: 30,
      totalSelectedClips: 0,
      editableClips: [],
      truncatedCount: 0,
    });

    try {
      const sliderNode = {
        id: 'prop-1-Opacity',
        name: 'BG Opacity',
        kind: 'property' as const,
        controlType: MogrtControlType.Slider,
        paramIndex: 1,
        rawDisplayName: 'BG Opacity',
        value: 0,
        children: [],
      };
      useAlbertStore.setState({ propertyTree: [sliderNode] });

      const p1 = useAlbertStore.getState().updatePropertyValue(sliderNode, 'plain', 15);
      // Optimistic tree update is synchronous before IPC resolves
      expect(useAlbertStore.getState().propertyTree[0].value).toBe(15);

      const p2 = useAlbertStore.getState().updatePropertyValue(sliderNode, 'plain', 45);
      const p3 = useAlbertStore.getState().updatePropertyValue(sliderNode, 'plain', 75);
      const p4 = useAlbertStore.getState().updatePropertyValue(sliderNode, 'plain', 100);
      expect(useAlbertStore.getState().propertyTree[0].value).toBe(100);
      expect(sentValues).toEqual([15]);

      resolveFirst();
      await Promise.all([p1, p2, p3, p4]);
      expect(sentValues).toEqual([15, 100]);
    } finally {
      setPropSpy.mockRestore();
      selSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });

  it('saves catalog effect selections directly as a preset and batch-applies selected catalog effects', async () => {
    const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    const batchSpy = vi.spyOn(cepBridge.hostApi, 'applyMultipleInstalledEffects').mockResolvedValue({
      appliedEffects: 2,
      appliedOperations: 2,
      skippedEffects: [],
    });
    const clipFxSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({
      hasSequence: true,
      clipNodeId: null,
      clipName: null,
      mediaType: null,
      durationSeconds: 0,
      fps: 30,
      components: [],
    });

    try {
      useAlbertStore.setState({
        albertEffectPresets: [],
        selectedCatalogKeys: ['videoEffect:S_Glow', 'videoEffect:Gaussian Blur'],
      });

      const entries = [
        { name: 'S_Glow', kind: 'videoEffect' as const },
        { name: 'Gaussian Blur', kind: 'videoEffect' as const },
      ];
      const saved = await useAlbertStore.getState().saveCatalogEffectsPreset('Quick Stack', entries);
      expect(saved).toBe(true);
      const preset = useAlbertStore.getState().albertEffectPresets[0];
      expect(preset.name).toBe('Quick Stack');
      expect(preset.components.map((c) => c.displayName)).toEqual(['S_Glow', 'Gaussian Blur']);

      await useAlbertStore.getState().applySelectedCatalogEffects(entries);
      expect(batchSpy).toHaveBeenCalledWith({
        effects: [
          { effectName: 'S_Glow', effectKind: 'videoEffect' },
          { effectName: 'Gaussian Blur', effectKind: 'videoEffect' },
        ],
      });
      expect(useAlbertStore.getState().effectsStatusNote).toContain('2 efeito(s) aplicado(s)');
    } finally {
      batchSpy.mockRestore();
      clipFxSpy.mockRestore();
      nodeAvailSpy.mockRestore();
    }
  });

  it('stacks multiple presets to apply together or save as a combined Stack, and removes clip effects', async () => {
    const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    const applyStackSpy = vi.spyOn(cepBridge.hostApi, 'applyEffectStackPreset').mockResolvedValue({
      appliedComponents: 2,
      skippedComponents: [],
      updatedParams: 4,
    });
    const removeSpy = vi.spyOn(cepBridge.hostApi, 'removeClipEffect').mockResolvedValue({
      ok: true,
      removedName: 'S_Glow',
    });

    try {
      const p1 = {
        id: 'pr-1',
        name: 'Zoom In',
        folderPath: 'Zoom',
        source: 'prfpset' as const,
        createdAt: '',
        components: [
          {
            displayName: 'Transform',
            matchName: 'AE.ADBE Geometry2',
            mediaType: 'video' as const,
            params: [],
          },
        ],
      };
      const p2 = {
        id: 'pr-2',
        name: 'Glow Look',
        folderPath: 'Glow',
        source: 'albert' as const,
        createdAt: '',
        components: [
          {
            displayName: 'S_Glow',
            matchName: 'AE.S_Glow',
            mediaType: 'video' as const,
            params: [],
          },
        ],
      };

      useAlbertStore.setState({
        albertEffectPresets: [],
        selectedPresetIds: ['pr-1', 'pr-2'],
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-1',
          clipName: 'Scene.mp4',
          mediaType: 'video',
          durationSeconds: 3,
          fps: 30,
          components: [],
        },
      });

      const saved = await useAlbertStore
        .getState()
        .saveCombinedPresetsAsStack('Zoom + Glow Stack', [p1, p2]);
      expect(saved).toBe(true);
      const created = useAlbertStore.getState().albertEffectPresets[0];
      expect(created.name).toBe('Zoom + Glow Stack');
      expect(created.components.map((c) => c.displayName)).toEqual(['Transform', 'S_Glow']);

      await useAlbertStore.getState().applySelectedEffectPresets([p1, p2]);
      expect(applyStackSpy).toHaveBeenCalledWith({
        components: [p1.components[0], p2.components[0]],
      });
      expect(useAlbertStore.getState().effectsStatusNote).toContain('2 preset(s):');

      await useAlbertStore.getState().removeClipEffect(1);
      expect(removeSpy).toHaveBeenCalledWith({ clipNodeId: 'clip-1', componentIndex: 1 });
      expect(useAlbertStore.getState().effectsStatusNote).toContain('S_Glow');
    } finally {
      applyStackSpy.mockRestore();
      removeSpy.mockRestore();
      nodeAvailSpy.mockRestore();
    }
  });

  it('applies and resets curves across multiple selected animated properties simultaneously', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const applyBakedSpy = vi.spyOn(cepBridge.hostApi, 'applyBakedCurve').mockResolvedValue({
      ok: true,
      bakedCount: 8,
      totalKeys: 10,
      originalKeys: [
        { ticks: '0', value: 100, interp: 0 },
        { ticks: '84672000000', value: 150, interp: 0 },
      ],
    });
    const resetSpy = vi.spyOn(cepBridge.hostApi, 'resetCurveSegment').mockResolvedValue({
      ok: true,
      totalKeys: 2,
    });

    try {
      useAlbertStore.setState({
        animatedPropsState: {
          hasSequence: true,
          clipNodeId: 'clip-multi-curve',
          clipName: 'Clip.mp4',
          fps: 30,
          ticksPerFrame: 8467200000,
          properties: [
            {
              componentIndex: 1,
              componentName: 'Transform',
              paramIndex: 0,
              displayName: 'Position',
              keyCount: 2,
              keys: [
                { ticks: '0', value: [0.5, 0.5], interp: 0 },
                { ticks: '84672000000', value: [0.6, 0.5], interp: 0 },
              ],
              segments: [
                {
                  index: 0,
                  startTicks: '0',
                  endTicks: '84672000000',
                  startTimecode: '00:00:00:00',
                  endTimecode: '00:00:00:10',
                },
              ],
            },
            {
              componentIndex: 1,
              componentName: 'Transform',
              paramIndex: 1,
              displayName: 'Scale',
              keyCount: 2,
              keys: [
                { ticks: '0', value: 100, interp: 0 },
                { ticks: '84672000000', value: 130, interp: 0 },
              ],
              segments: [
                {
                  index: 0,
                  startTicks: '0',
                  endTicks: '84672000000',
                  startTimecode: '00:00:00:00',
                  endTimecode: '00:00:00:10',
                },
              ],
            },
          ],
        },
        curveBackups: {},
      });

      const targets = [
        { componentIndex: 1, paramIndex: 0 },
        { componentIndex: 1, paramIndex: 1 },
      ];
      await useAlbertStore.getState().applyCurveToProperties({
        targets,
        segmentIndex: null,
        curve: [0.42, 0, 0.58, 1],
        samples: 10,
      });

      expect(applyBakedSpy).toHaveBeenCalledTimes(2);
      expect(useAlbertStore.getState().curveStatusReadout).toBe('baked / 2 props');
      expect(useAlbertStore.getState().curveBackups['clip-multi-curve:1:0']).toBeDefined();
      expect(useAlbertStore.getState().curveBackups['clip-multi-curve:1:1']).toBeDefined();

      await useAlbertStore.getState().resetCurveProperties(targets);
      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(useAlbertStore.getState().curveStatusReadout).toBe('reset / 2 props');
    } finally {
      applyBakedSpy.mockRestore();
      resetSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });

  it('prevents concurrent duplicate effect applications and forwards playhead keyframe toggles', async () => {
    let resolveApply!: (val: { appliedCount: number }) => void;
    const applySpy = vi.spyOn(cepBridge.hostApi, 'applyInstalledEffect').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveApply = resolve;
        }),
    );
    const paramSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockResolvedValue({
      ok: true,
    });
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);

    try {
      useAlbertStore.setState({ applyingEffects: false });

      const p1 = useAlbertStore.getState().applyInstalledEffect('Rounded Crop', 'videoEffect');
      const p2 = useAlbertStore.getState().applyInstalledEffect('Rounded Crop', 'videoEffect');
      const p3 = useAlbertStore.getState().applyInstalledEffect('Rounded Crop', 'videoEffect');

      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().applyingEffects).toBe(true);

      resolveApply({ appliedCount: 1 });
      await Promise.all([p1, p2, p3]);

      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().applyingEffects).toBe(false);

      await useAlbertStore.getState().setClipEffectParam({
        clipNodeId: 'clip-kf-1',
        componentIndex: 0,
        paramIndex: 0,
        kind: 'point2d',
        toggleKeyframeAtPlayhead: true,
      });
      expect(paramSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-kf-1',
        componentIndex: 0,
        paramIndex: 0,
        kind: 'point2d',
        toggleKeyframeAtPlayhead: true,
      });
    } finally {
      applySpy.mockRestore();
      paramSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });

  it('reorders clip effects via hostApi.reorderClipEffects under applyingEffects lock', async () => {
    const reorderSpy = vi.spyOn(cepBridge.hostApi, 'reorderClipEffects').mockResolvedValue({
      ok: true,
      reorderedCount: 2,
    });
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);

    try {
      useAlbertStore.setState({
        applyingEffects: false,
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-ro-1',
          clipName: 'Clip.mp4',
          mediaType: 'video',
          durationSeconds: 3,
          fps: 30,
          components: [],
        },
      });

      await useAlbertStore.getState().reorderClipEffects([2]);
      expect(reorderSpy).not.toHaveBeenCalled();

      await useAlbertStore.getState().reorderClipEffects([3, 2]);
      expect(reorderSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-ro-1',
        orderedComponentIndices: [3, 2],
      });
      expect(useAlbertStore.getState().effectsStatusNote).toContain('2 efeito(s)');
      expect(useAlbertStore.getState().applyingEffects).toBe(false);
    } finally {
      reorderSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });

  it('forwards non-auto transitionEdge on apply actions and manages .albertbricks temp files for effect DnD', async () => {
    const nodeFs = await import('node:fs');
    const applyCatSpy = vi.spyOn(cepBridge.hostApi, 'applyInstalledEffect').mockResolvedValue({
      appliedCount: 1,
    });
    const applyPresetSpy = vi.spyOn(cepBridge.hostApi, 'applyEffectStackPreset').mockResolvedValue({
      appliedComponents: 1,
      updatedParams: 0,
      skippedComponents: [],
    });
    const dropFxSpy = vi.spyOn(cepBridge.hostApi, 'dropBricksEffect').mockResolvedValue({
      dropped: true,
      clipNodeId: 'clip-dnd-1',
      clipName: 'ClipDnd.mp4',
      appliedCount: 1,
      updatedParams: 0,
      skipped: [],
    });
    const refreshClipSpy = vi
      .spyOn(useAlbertStore.getState(), 'refreshClipEffects')
      .mockResolvedValue();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);

    const prevConfig = useAlbertStore.getState().config;
    try {
      // 1. Default 'auto' omits transitionEdge, explicit 'end' forwards it
      useAlbertStore.getState().setTransitionEdge('auto');
      await useAlbertStore.getState().applyInstalledEffect('Push', 'videoTransition');
      expect(applyCatSpy).toHaveBeenLastCalledWith({
        effectName: 'Push',
        effectKind: 'videoTransition',
      });

      useAlbertStore.getState().setTransitionEdge('end');
      await useAlbertStore.getState().applyInstalledEffect('Push', 'videoTransition');
      expect(applyCatSpy).toHaveBeenLastCalledWith({
        effectName: 'Push',
        effectKind: 'videoTransition',
        transitionEdge: 'end',
      });

      await useAlbertStore.getState().applyEffectStackPreset({
        id: 'preset-tr-1',
        name: 'Push UP',
        folderPath: 'Premiere Presets',
        source: 'prfpset',
        createdAt: '2026-12-03',
        components: [
          {
            displayName: 'Push',
            matchName: 'AE.AE_Impact_Push',
            mediaType: 'video',
            effectKind: 'videoTransition',
            transitionDurationTicks: 144086346948,
            params: [],
          },
        ],
      });
      expect(applyPresetSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          transitionEdge: 'end',
        }),
      );

      // 2. prepareEffectBricksDrag respects bricksEnabled flag, writes audio-only .albertbricks, and cleans temp file on finishEffectBricksDrop
      useAlbertStore.setState({ config: { ...prevConfig, bricksEnabled: false } });
      expect(
        useAlbertStore.getState().prepareEffectBricksDrag({
          label: 'Disabled',
          hasVideo: true,
          hasAudio: false,
        }),
      ).toBeNull();

      useAlbertStore.setState({ config: { ...prevConfig, bricksEnabled: true } });
      const bricksPath = useAlbertStore.getState().prepareEffectBricksDrag({
        label: 'Constant Power',
        hasVideo: false,
        hasAudio: true,
      });
      expect(bricksPath).toBeTruthy();
      expect(nodeFs.existsSync(bricksPath!)).toBe(true);
      const parsed = JSON.parse(nodeFs.readFileSync(bricksPath!, 'utf8'));
      expect(parsed.streams[0]).toMatchObject({ hasVideo: false, hasAudio: true });

      refreshClipSpy.mockClear();
      await useAlbertStore.getState().finishEffectBricksDrop({
        payloadKind: 'catalog',
        label: 'Constant Power',
        effects: [{ effectName: 'Constant Power', effectKind: 'audioTransition' }],
        tempBricksPath: bricksPath,
      });
      expect(dropFxSpy).toHaveBeenCalledWith({
        payloadKind: 'catalog',
        effects: [{ effectName: 'Constant Power', effectKind: 'audioTransition' }],
        components: undefined,
      });
      expect(refreshClipSpy).toHaveBeenCalledTimes(1);
      expect(nodeFs.existsSync(bricksPath!)).toBe(false);
    } finally {
      applyCatSpy.mockRestore();
      applyPresetSpy.mockRestore();
      dropFxSpy.mockRestore();
      refreshClipSpy.mockRestore();
      cepSpy.mockRestore();
      useAlbertStore.setState({ config: prevConfig });
      useAlbertStore.getState().setTransitionEdge('auto');
    }
  });
});
