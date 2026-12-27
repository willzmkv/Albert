import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MogrtControlType,
  type ClipEffectComponentInfo,
  type ClipEffectsSelectionState,
  type CurveSegmentMetaRecord,
  type MogrtDefinition,
  type RawSelectionState,
  type SavedCurvePreset,
  type TrayItem,
} from '../src/shared/types';
import { bakeCurveSegment, CURVE_PRESETS, TICKS_PER_SECOND } from '../src/shared/curvesMath';
import * as clipboardImageBridge from '../src/node/clipboardImageBridge';
import * as mogrtPackager from '../src/node/mogrtPackager';
import * as valetPrprojBuilder from '../src/node/valetPrprojBuilder';
import * as controlSurfaceClient from '../src/node/controlSurfaceClient';
import * as updaterStore from '../src/node/updaterStore';
import { makeCurveSegmentKey, reconcileParamKeyframesWithCurveMeta } from '../src/shared/curvesTransform';
import { buildEnrichedPropertyTree } from '../src/client/state/selectionEnricher';
import * as cepBridge from '../src/client/cepBridge';
import * as fsBridge from '../src/node/fsBridge';
import * as uxpBridgeServer from '../src/node/uxpBridgeServer';
import { ConfigStore, getDefaultDataDir } from '../src/node/configStore';
import * as libraryScanner from '../src/node/libraryScanner';
import * as prfpsetParser from '../src/node/prfpsetParser';
import * as fontEnumerator from '../src/node/fontEnumerator';
import {
  makeCurveMetaKey,
  resolveTargetTransformComponent,
  trayForInsert,
  useAlbertStore,
} from '../src/client/state/useAlbertStore';
import { createSinglePaneWorkspace, getGroupOrder, getPaneTitleForTab } from '../src/client/workspace/workspaceTree';
import { getBuiltinWorkspaceCommands } from '../src/client/workspace/workspaceCommands';
import { buildConciergeCandidates } from '../src/client/workspace/conciergeItems';

vi.mock('../src/shared/features', () => import('./helpers/devFeatures').then((m) => m.devFeatures()));

// the Effects / Effect Controls panels are off by default (shared/features.ts); these tests cover them, so switch them on
beforeEach(() => {
  useAlbertStore.setState((s) => ({ config: { ...s.config, experimentalPanels: true } }));
});

const prevSuiteLocalAppData = process.env.LOCALAPPDATA;
let suiteLocalAppDataDir = '';

beforeAll(() => {
  suiteLocalAppDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-store-suite-appdata-'));
  process.env.LOCALAPPDATA = suiteLocalAppDataDir;
});

afterAll(() => {
  if (prevSuiteLocalAppData === undefined) {
    delete process.env.LOCALAPPDATA;
  } else {
    process.env.LOCALAPPDATA = prevSuiteLocalAppData;
  }
  if (suiteLocalAppDataDir) {
    fs.rmSync(suiteLocalAppDataDir, { recursive: true, force: true });
  }
});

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

  it('preserves Dropdown options and Groups even when Premiere omits Group items (length mismatch)', () => {
    const def: MogrtDefinition = {
      schemaVersion: 2,
      key: 'cap-diolinux-resp',
      capsuleId: 'cap-diolinux-resp',
      capsuleName: 'Diolinux Responde',
      sourcePath: 'G:\\MOGRT\\Diolinux Responde.mogrt',
      width: 1920,
      height: 1080,
      durationSeconds: 5,
      frameRate: 30,
      hasAudio: false,
      usedFonts: [],
      hasThumbPng: false,
      hasThumbMp4: false,
      controls: [
        {
          id: 'grp-badge',
          index: 0,
          type: MogrtControlType.Group,
          name: 'Grupo Badge',
          defaultValue: null,
          childrenIds: ['dd-badge'],
        },
        {
          id: 'dd-badge',
          index: 1,
          type: MogrtControlType.Dropdown,
          name: 'Badge do Membro',
          defaultValue: 1,
          options: ['Novo membro', '1 mês', '2 meses'],
        },
        {
          id: 'sl-max',
          index: 2,
          type: MogrtControlType.Slider,
          name: 'Fonte Maxima',
          defaultValue: 72,
          sliderMin: 10,
          sliderMax: 150,
        },
      ],
    };

    // Premiere omits Group container from mgt.properties -> length 2 vs def.controls length 3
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
          clipName: 'Diolinux Responde',
          mediaPath: 'C:\\Temp\\Diolinux Responde.aegraphic',
          projectItemName: 'Diolinux Responde.aegraphic',
          startSeconds: 0,
          endSeconds: 5,
          durationSeconds: 5,
          trackIndex: 0,
          clipIndex: 0,
          params: [
            { index: 0, displayName: 'Badge do Membro', value: 2, isColor: false, isTextJson: false },
            { index: 1, displayName: 'Fonte Maxima', value: 75, isColor: false, isTextJson: false },
          ],
        },
      ],
    };

    const tree = buildEnrichedPropertyTree(raw, () => def);
    const group = tree[0].children.find((n) => n.kind === 'group' && n.name === 'Grupo Badge');
    expect(group).toBeTruthy();
    expect(group!.children[0]).toMatchObject({
      name: 'Badge do Membro',
      controlType: MogrtControlType.Dropdown,
      paramIndex: 0,
      value: 3, // 0-based 2 -> 1-based 3 ('2 meses')
      options: ['Novo membro', '1 mês', '2 meses'],
    });
    const slider = tree[0].children.find((n) => n.name === 'Fonte Maxima');
    expect(slider).toMatchObject({
      controlType: MogrtControlType.Slider,
      paramIndex: 1,
      sliderMin: 10,
      sliderMax: 150,
      value: 75,
    });
  });

  it('binds Text control to isTextJson param instead of a Group sharing the exact displayName "Text"', () => {
    const def: MogrtDefinition = {
      schemaVersion: 2,
      key: 'universal-typewriter-01',
      capsuleId: 'universal-typewriter-01',
      capsuleName: 'Universal Typewriter 01',
      sourcePath: 'G:\\MOGRT\\Universal Typewriter 01.mogrt',
      width: 3840,
      height: 2160,
      durationSeconds: 60,
      frameRate: 30,
      hasAudio: false,
      usedFonts: [],
      hasThumbPng: false,
      hasThumbMp4: false,
      controls: [
        {
          id: 'grp-text',
          index: 0,
          name: 'Text',
          type: MogrtControlType.Group,
          defaultValue: undefined,
          childrenIds: ['ctrl-text'],
        },
        {
          id: 'ctrl-text',
          index: 1,
          name: 'Text',
          type: MogrtControlType.Text,
          defaultValue: 'Universal typewriter',
          canEditFont: true,
          canEditFontSize: true,
          canEditFontStyle: true,
        },
      ],
    };

    const textPayload = JSON.stringify({
      textEditValue: 'Universal typewriter',
      fonteditinfo: {
        capPropFontEdit: true,
        capPropFontSizeEdit: true,
        capPropFontFauxStyleEdit: true,
        fontEditValue: 'Poppir',
        fontSizeEditValue: 211,
        fontFSBoldValue: false,
        fontFSItalicValue: false,
        fontFSAllCapsValue: false,
        fontFSSmallCapsValue: false,
      },
    });

    // Simulate non-directAligned params where Group "Text" appears BEFORE Text "Text"
    // and returns non-JSON 'b' just like Premiere does for certain AE MOGRT group/comment params.
    const raw: RawSelectionState = {
      hasSequence: true,
      sequenceId: 'seq-1',
      sequenceName: 'Main',
      sequenceWidth: 3840,
      sequenceHeight: 2160,
      frameRate: 30,
      totalSelectedClips: 1,
      truncatedCount: 0,
      editableClips: [
        {
          clipNodeId: 'clip-ut-1',
          clipName: 'Universal Typewriter 01',
          mediaPath: 'Universal Typewriter 01.aegraphic',
          projectItemName: 'Universal Typewriter 01',
          startSeconds: 0,
          endSeconds: 60,
          durationSeconds: 60,
          trackIndex: 0,
          clipIndex: 0,
          params: [
            { index: 0, displayName: 'Text', value: 'b', isColor: false, isTextJson: false },
            { index: 1, displayName: 'Text', value: textPayload, isColor: false, isTextJson: true },
            { index: 2, displayName: 'Extra Slider', value: 12, isColor: false, isTextJson: false },
          ],
        },
      ],
    };

    const tree = buildEnrichedPropertyTree(raw, () => def);
    const grp = tree[0].children.find((n) => n.kind === 'group' && n.name === 'Text');
    expect(grp).toBeTruthy();
    expect(grp!.children[0]).toMatchObject({
      name: 'Text',
      controlType: MogrtControlType.Text,
      paramIndex: 1,
      rawDisplayName: 'Text',
    });
    expect((grp!.children[0].value as { text: string }).text).toBe('Universal typewriter');
  });
});

describe('useAlbertStore curves integration', () => {
  beforeEach(() => {
    useAlbertStore.setState((s) => ({
      config: { ...s.config, language: 'pt-BR' },
    }));
    cepBridge.setCepBridgeLanguage('pt-BR');
  });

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

  it('preserves host initialization error across refreshLibraries() instead of clearing errorMessage to null', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const ensureSpy = vi
      .spyOn(cepBridge, 'ensureHostInitialized')
      .mockRejectedValue(new Error('Falha ao carregar ExtendScript do Albert: ERR:Missing file'));
    const loadCfgSpy = vi.spyOn(ConfigStore.prototype, 'loadConfig').mockReturnValue({
      language: 'pt-BR',
      libraries: [],
      bricksEnabled: true,
      ffmpegPath: '',
      ffprobePath: '',
      transitionCutMode: false,
      includeAudioOnInsert: true,
      keepTextsOnReplace: true,
      keepColorsOnReplace: true,
    });
    const favSpy = vi.spyOn(ConfigStore.prototype, 'getFavorites').mockReturnValue([]);
    const defSpy = vi.spyOn(ConfigStore.prototype, 'getDefinitionsMap').mockReturnValue({});
    const presetsSpy = vi.spyOn(ConfigStore.prototype, 'getAllPresets').mockReturnValue([]);
    const palSpy = vi.spyOn(ConfigStore.prototype, 'getPalettes').mockReturnValue([]);
    const fxPresetsSpy = vi.spyOn(ConfigStore.prototype, 'getEffectPresets').mockReturnValue([]);
    const cacheIdxSpy = vi.spyOn(ConfigStore.prototype, 'getCachedLibraryIndex').mockReturnValue(null);
    const favFxSpy = vi.spyOn(ConfigStore.prototype, 'getFavoriteEffects').mockReturnValue([]);
    const expFoldersSpy = vi.spyOn(ConfigStore.prototype, 'getExpandedFolders').mockReturnValue({});
    const saveCacheSpy = vi.spyOn(ConfigStore.prototype, 'saveCachedLibraryIndex').mockImplementation(() => {});
    const fontsSpy = vi.spyOn(fontEnumerator, 'listSystemFonts').mockReturnValue([]);
    const prfpsetSpy = vi.spyOn(prfpsetParser, 'loadAllPremierePresets').mockReturnValue([]);
    const scanSpy = vi.spyOn(libraryScanner, 'scanLibraries').mockResolvedValue({
      tree: [],
      items: [],
      definitions: [],
      discoveredPrfpsets: [],
    });

    const prevInit = useAlbertStore.getState().initialized;
    const prevErr = useAlbertStore.getState().errorMessage;
    const prevConfig = useAlbertStore.getState().config;
    try {
      useAlbertStore.setState({ initialized: false, errorMessage: null });
      await useAlbertStore.getState().initialize();
      // Let background refreshLibraries() settle
      await new Promise((r) => setTimeout(r, 20));
      expect(useAlbertStore.getState().errorMessage).toContain('Falha ao carregar ExtendScript do Albert');
    } finally {
      cepSpy.mockRestore();
      ensureSpy.mockRestore();
      loadCfgSpy.mockRestore();
      favSpy.mockRestore();
      defSpy.mockRestore();
      presetsSpy.mockRestore();
      palSpy.mockRestore();
      fxPresetsSpy.mockRestore();
      cacheIdxSpy.mockRestore();
      favFxSpy.mockRestore();
      expFoldersSpy.mockRestore();
      saveCacheSpy.mockRestore();
      fontsSpy.mockRestore();
      prfpsetSpy.mockRestore();
      scanSpy.mockRestore();
      useAlbertStore.setState({ initialized: prevInit, errorMessage: prevErr, config: prevConfig });
    }
  });

  it('cepBridge callJsx verifies host version before executing and auto-reloads when disk jsxStamp changes', async () => {
    const tmpExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-cep-test-'));
    const jsxDir = path.join(tmpExtDir, 'jsx');
    fs.mkdirSync(jsxDir, { recursive: true });
    const jsxFile = path.join(jsxDir, 'albert-ppro.jsx');
    fs.writeFileSync(jsxFile, '// v16 initial', 'utf8');

    const g = globalThis as unknown as { __adobe_cep__?: unknown };
    const prevCep = g.__adobe_cep__;
    try {
      // 1. Stale host v14 left in Premiere $: callJsx must NOT silently invoke getInstalledEffects on v14
      const staleCalledMethods: string[] = [];
      g.__adobe_cep__ = {
        getSystemPath: () => path.join(tmpExtDir, 'nonexistent-ext'),
        evalScript: (script: string, cb: (res: string) => void) => {
          if (script.includes('$.albert.initialize')) {
            staleCalledMethods.push('initialize');
            cb(JSON.stringify({ result: { ok: true, hostVersion: '2026-12-03-v14', jsxStamp: '' } }));
            return;
          }
          if (script.includes('$.albert.getInstalledEffects')) {
            staleCalledMethods.push('getInstalledEffects');
            cb(JSON.stringify({ result: { videoEffects: ['STALE_V14'], audioEffects: [], videoTransitions: [], audioTransitions: [] } }));
            return;
          }
          cb('EvalScript error.');
        },
      };

      await expect(cepBridge.hostApi.getInstalledEffects()).rejects.toThrow(/Falha ao carregar ExtendScript/i);
      expect(staleCalledMethods).not.toContain('getInstalledEffects');

      // 2. Host v17 verified once, then disk jsxStamp changes -> next callJsx triggers reload automatically
      let activeStamp = '';
      let activeVersion = '2026-12-03-v15';
      let reloadCount = 0;
      const expectedVer = (cepBridge as unknown as { EXPECTED_HOST_VERSION?: string }).EXPECTED_HOST_VERSION ?? '2026-12-03-v17';

      g.__adobe_cep__ = {
        getSystemPath: () => tmpExtDir,
        evalScript: (script: string, cb: (res: string) => void) => {
          const stampAssign = script.match(/\$\.__albertJsxStamp\s*=\s*("[^"]*")/);
          if (stampAssign && !script.includes('$.evalFile') && !script.includes('decodeURIComponent')) {
            activeStamp = JSON.parse(stampAssign[1]);
            cb('');
            return;
          }
          if (script.includes('$.evalFile')) {
            reloadCount++;
            activeVersion = expectedVer;
            if (stampAssign) activeStamp = JSON.parse(stampAssign[1]);
            cb('OK');
            return;
          }
          if (script.includes('$.albert.initialize')) {
            cb(JSON.stringify({ result: { ok: true, hostVersion: activeVersion, jsxStamp: activeStamp } }));
            return;
          }
          if (script.includes('$.albert.getInstalledEffects')) {
            cb(JSON.stringify({ result: { videoEffects: ['Push'], audioEffects: [], videoTransitions: [], audioTransitions: [] } }));
            return;
          }
          cb('');
        },
      };

      const res1 = await cepBridge.hostApi.getInstalledEffects();
      expect(res1.videoEffects).toEqual(['Push']);
      expect(reloadCount).toBe(1);

      // Same stamp on disk -> no extra reload
      await cepBridge.hostApi.getInstalledEffects();
      expect(reloadCount).toBe(1);

      // Update file on disk (size & mtime change) -> next callJsx detects stamp change and reloads
      fs.writeFileSync(jsxFile, '// v16 redeployed with longer content to guarantee size+stamp change!', 'utf8');
      await cepBridge.hostApi.getInstalledEffects();
      expect(reloadCount).toBe(2);
    } finally {
      g.__adobe_cep__ = prevCep;
      fs.rmSync(tmpExtDir, { recursive: true, force: true });
    }
  });

  it('scrubs playhead and moves keyframes optimistically via hostApi while locking refreshClipEffects during active interaction', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const setPlayheadSpy = vi
      .spyOn(cepBridge.hostApi, 'setClipPlayheadRatio')
      .mockResolvedValue({ ok: true, playheadRatio: 0.65, clipNodeId: 'clip-ec-1' });
    const moveKfSpy = vi
      .spyOn(cepBridge.hostApi, 'moveClipEffectKeyframe')
      .mockResolvedValue({ ok: true, ticks: '42336000000', offsetRatio: 0.5 });

    let resolveClipState!: (val: any) => void;
    const getStateSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveClipState = resolve;
        }),
    );
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-ec-1',
      clipName: 'Clip.mp4',
      fps: 30,
      ticksPerFrame: 8467200000,
      properties: [],
    });

    try {
      useAlbertStore.setState({
        effectsInteractionDepth: 0,
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-ec-1',
          clipName: 'Clip.mp4',
          mediaType: 'video',
          durationSeconds: 2,
          fps: 30,
          playheadRatio: 0.1,
          components: [
            {
              componentIndex: 0,
              displayName: 'Motion',
              matchName: 'AE.ADBE Motion',
              mediaType: 'video',
              isIntrinsic: true,
              properties: [
                {
                  paramIndex: 0,
                  displayName: 'Opacity',
                  kind: 'number',
                  value: 100,
                  isTimeVarying: true,
                  keyCount: 2,
                  keyframes: [
                    { ticks: '0', offsetRatio: 0, relSeconds: 0, value: 0, interp: 0 },
                    { ticks: '508032000000', offsetRatio: 1, relSeconds: 2, value: 100, interp: 0 },
                  ],
                },
              ],
            },
          ],
        },
      });

      // 1. Lock interaction -> poll refreshClipEffects skips without calling host
      useAlbertStore.getState().beginEffectsInteraction();
      await useAlbertStore.getState().refreshClipEffects({ fromPoll: true });
      expect(getStateSpy).not.toHaveBeenCalled();

      // 2. Optimistic playhead scrub coalesces via enqueueLatestWins('ec:playhead')
      await useAlbertStore.getState().scrubClipPlayhead(0.65);
      expect(useAlbertStore.getState().clipEffectsState?.playheadRatio).toBe(0.65);
      expect(setPlayheadSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-ec-1',
        ratio: 0.65,
      });

      // Ending interaction triggers missed refresh; concurrent polls while in-flight do not overlap
      useAlbertStore.getState().endEffectsInteraction();
      await Promise.resolve();
      expect(getStateSpy).toHaveBeenCalledTimes(1);

      const overlapPoll = useAlbertStore.getState().refreshClipEffects({ fromPoll: true });
      expect(getStateSpy).toHaveBeenCalledTimes(1);

      resolveClipState({
        hasSequence: true,
        clipNodeId: 'clip-ec-1',
        clipName: 'Clip.mp4',
        mediaType: 'video',
        durationSeconds: 2,
        fps: 30,
        playheadRatio: 0.65,
        components: [],
      });
      await overlapPoll;

      // 3. Move keyframe updates state optimistically & calls hostApi.moveClipEffectKeyframe
      useAlbertStore.setState({
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-ec-1',
          clipName: 'Clip.mp4',
          mediaType: 'video',
          durationSeconds: 2,
          fps: 30,
          playheadRatio: 0.65,
          components: [
            {
              componentIndex: 0,
              displayName: 'Motion',
              matchName: 'AE.ADBE Motion',
              mediaType: 'video',
              isIntrinsic: true,
              properties: [
                {
                  paramIndex: 0,
                  displayName: 'Opacity',
                  kind: 'number',
                  value: 100,
                  isTimeVarying: true,
                  keyCount: 2,
                  keyframes: [
                    { ticks: '0', offsetRatio: 0, relSeconds: 0, value: 0, interp: 0 },
                    { ticks: '508032000000', offsetRatio: 1, relSeconds: 2, value: 100, interp: 0 },
                  ],
                },
              ],
            },
          ],
        },
      });
      getStateSpy.mockResolvedValue({
        hasSequence: true,
        clipNodeId: 'clip-ec-1',
        clipName: 'Clip.mp4',
        mediaType: 'video',
        durationSeconds: 2,
        fps: 30,
        playheadRatio: 0.65,
        components: [],
      });

      await useAlbertStore.getState().moveClipEffectKeyframe({
        clipNodeId: 'clip-ec-1',
        componentIndex: 0,
        paramIndex: 0,
        kind: 'number',
        oldTicks: '0',
        newOffsetRatio: 0.5,
        newValue: 40,
      });

      expect(moveKfSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-ec-1',
        componentIndex: 0,
        paramIndex: 0,
        kind: 'number',
        oldTicks: '0',
        newOffsetRatio: 0.5,
        newValue: 40,
      });
      expect(animSpy).toHaveBeenCalled();

      // Let enqueueLatestWins settled refresh timer fire cleanly while mocks are still active
      await new Promise((r) => setTimeout(r, 260));
    } finally {
      cepSpy.mockRestore();
      setPlayheadSpy.mockRestore();
      moveKfSpy.mockRestore();
      getStateSpy.mockRestore();
      animSpy.mockRestore();
    }
  });
});

describe('useAlbertStore Etapa 3 Transform, Curve Meta, Presets & Preview', () => {
  beforeEach(() => {
    useAlbertStore.setState((s) => ({
      config: { ...s.config, language: 'pt-BR' },
    }));
    cepBridge.setCepBridgeLanguage('pt-BR');
  });

  const TPF_30 = Math.round(TICKS_PER_SECOND / 30);

  function createTransformComponent(
    componentIndex: number,
    overrides?: {
      uniformScale?: boolean;
      scaleValue?: number;
      scaleKeyframes?: ClipEffectComponentInfo['properties'][number]['keyframes'];
      posKeyframes?: ClipEffectComponentInfo['properties'][number]['keyframes'];
      rotValue?: number;
      opacityValue?: number;
    },
  ): ClipEffectComponentInfo {
    const scaleKfs = overrides?.scaleKeyframes;
    const posKfs = overrides?.posKeyframes;
    return {
      componentIndex,
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        {
          paramIndex: 0,
          displayName: 'Anchor Point',
          kind: 'point2d',
          value: [0.5, 0.5],
          isTimeVarying: false,
          keyCount: 0,
        },
        {
          paramIndex: 1,
          displayName: 'Position',
          kind: 'point2d',
          value: [0.5, 0.5],
          isTimeVarying: Boolean(posKfs && posKfs.length > 0),
          keyCount: posKfs?.length ?? 0,
          ...(posKfs ? { keyframes: posKfs } : {}),
        },
        {
          paramIndex: 2,
          displayName: 'Uniform Scale',
          kind: 'boolean',
          value: overrides?.uniformScale ?? true,
          isTimeVarying: false,
          keyCount: 0,
        },
        {
          paramIndex: 3,
          displayName: 'Scale Height',
          kind: 'number',
          value: overrides?.scaleValue ?? 100,
          isTimeVarying: Boolean(scaleKfs && scaleKfs.length > 0),
          keyCount: scaleKfs?.length ?? 0,
          ...(scaleKfs ? { keyframes: scaleKfs } : {}),
        },
        {
          paramIndex: 4,
          displayName: 'Scale Width',
          kind: 'number',
          value: 100,
          isTimeVarying: false,
          keyCount: 0,
        },
        {
          paramIndex: 7,
          displayName: 'Rotation',
          kind: 'number',
          value: overrides?.rotValue ?? 0,
          isTimeVarying: false,
          keyCount: 0,
        },
        {
          paramIndex: 8,
          displayName: 'Opacity',
          kind: 'number',
          value: overrides?.opacityValue ?? 100,
          isTimeVarying: false,
          keyCount: 0,
        },
      ],
    };
  }

  function createTempConfigSpies() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-store-etapa3-'));
    const effectPresetsFile = path.join(tmpDir, 'effect-presets.json');
    const sentinel = [{ id: 'keep-me', name: 'Sentinel', folderPath: '', source: 'albert', createdAt: '', components: [] }];
    fs.writeFileSync(effectPresetsFile, JSON.stringify(sentinel), 'utf8');
    const rawCfg = new ConfigStore({ dataDir: tmpDir, defaultLibraryCandidates: [] });

    const orig = {
      loadConfig: ConfigStore.prototype.loadConfig,
      getCacheDir: ConfigStore.prototype.getCacheDir,
      getTempDir: ConfigStore.prototype.getTempDir,
      getFavorites: ConfigStore.prototype.getFavorites,
      getDefinitionsMap: ConfigStore.prototype.getDefinitionsMap,
      getAllPresets: ConfigStore.prototype.getAllPresets,
      getPalettes: ConfigStore.prototype.getPalettes,
      getEffectPresets: ConfigStore.prototype.getEffectPresets,
      getCachedLibraryIndex: ConfigStore.prototype.getCachedLibraryIndex,
      saveCachedLibraryIndex: ConfigStore.prototype.saveCachedLibraryIndex,
      getFavoriteEffects: ConfigStore.prototype.getFavoriteEffects,
      getExpandedFolders: ConfigStore.prototype.getExpandedFolders,
      getCurvePresets: ConfigStore.prototype.getCurvePresets,
      saveCurvePreset: ConfigStore.prototype.saveCurvePreset,
      deleteCurvePreset: ConfigStore.prototype.deleteCurvePreset,
      getCurveSegmentMetaMap: ConfigStore.prototype.getCurveSegmentMetaMap,
      saveCurveSegmentMetaMap: ConfigStore.prototype.saveCurveSegmentMetaMap,
      upsertCurveSegmentMeta: ConfigStore.prototype.upsertCurveSegmentMeta,
      deleteCurveSegmentMeta: ConfigStore.prototype.deleteCurveSegmentMeta,
    };

    const tmpCfg = {
      getCurvePresets: () => orig.getCurvePresets.call(rawCfg),
      saveCurvePreset: (p: SavedCurvePreset) => orig.saveCurvePreset.call(rawCfg, p),
      deleteCurvePreset: (id: string) => orig.deleteCurvePreset.call(rawCfg, id),
      getCurveSegmentMetaMap: () => orig.getCurveSegmentMetaMap.call(rawCfg),
      upsertCurveSegmentMeta: (r: CurveSegmentMetaRecord) => orig.upsertCurveSegmentMeta.call(rawCfg, r),
      deleteCurveSegmentMeta: (k: string) => orig.deleteCurveSegmentMeta.call(rawCfg, k),
    };

    const spies = [
      vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(true),
      vi.spyOn(ConfigStore.prototype, 'loadConfig').mockImplementation(() => orig.loadConfig.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getCacheDir').mockImplementation(() => orig.getCacheDir.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getTempDir').mockImplementation(() => orig.getTempDir.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getFavorites').mockImplementation(() => orig.getFavorites.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getDefinitionsMap').mockImplementation(() => orig.getDefinitionsMap.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getAllPresets').mockImplementation(() => orig.getAllPresets.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getPalettes').mockImplementation(() => orig.getPalettes.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getEffectPresets').mockImplementation(() => orig.getEffectPresets.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getCachedLibraryIndex').mockImplementation(() => orig.getCachedLibraryIndex.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'saveCachedLibraryIndex').mockImplementation((idx) => orig.saveCachedLibraryIndex.call(rawCfg, idx)),
      vi.spyOn(ConfigStore.prototype, 'getFavoriteEffects').mockImplementation(() => orig.getFavoriteEffects.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getExpandedFolders').mockImplementation(() => orig.getExpandedFolders.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'getCurvePresets').mockImplementation(() => orig.getCurvePresets.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'saveCurvePreset').mockImplementation((p) => orig.saveCurvePreset.call(rawCfg, p)),
      vi.spyOn(ConfigStore.prototype, 'deleteCurvePreset').mockImplementation((id) => orig.deleteCurvePreset.call(rawCfg, id)),
      vi.spyOn(ConfigStore.prototype, 'getCurveSegmentMetaMap').mockImplementation(() => orig.getCurveSegmentMetaMap.call(rawCfg)),
      vi.spyOn(ConfigStore.prototype, 'saveCurveSegmentMetaMap').mockImplementation((m) => orig.saveCurveSegmentMetaMap.call(rawCfg, m)),
      vi.spyOn(ConfigStore.prototype, 'upsertCurveSegmentMeta').mockImplementation((r) => orig.upsertCurveSegmentMeta.call(rawCfg, r)),
      vi.spyOn(ConfigStore.prototype, 'deleteCurveSegmentMeta').mockImplementation((k) => orig.deleteCurveSegmentMeta.call(rawCfg, k)),
    ];

    return {
      tmpDir,
      tmpCfg,
      effectPresetsFile,
      beforeEffectPresetsRaw: fs.readFileSync(effectPresetsFile, 'utf8'),
      cleanup: () => {
        for (const s of spies) s.mockRestore();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      },
    };
  }

  it('loads curvePresets and curveMetaByClip cleanly on initialize() without altering effect-presets.json', async () => {
    const env = createTempConfigSpies();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const fontsSpy = vi.spyOn(fontEnumerator, 'listSystemFonts').mockReturnValue([]);
    const prfSpy = vi.spyOn(prfpsetParser, 'loadAllPremierePresets').mockReturnValue([]);
    const scanSpy = vi.spyOn(libraryScanner, 'scanLibraries').mockResolvedValue({
      tree: [],
      items: [],
      definitions: [],
      discoveredPrfpsets: [],
    });

    const preset: SavedCurvePreset = {
      id: 'cp-init-1',
      name: 'Fast Pop',
      curve: [0.16, 1, 0.3, 1],
      createdAt: '2026-12-04T00:00:00.000Z',
    };
    const meta: CurveSegmentMetaRecord = {
      key: 'clip-init:1:3',
      clipNodeId: 'clip-init',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: '0', value: 100, interp: 0 },
        { ticks: String(TPF_30 * 30), value: 150, interp: 0 },
      ],
      segments: {
        [`0:${TPF_30 * 30}`]: {
          startTicks: '0',
          endTicks: String(TPF_30 * 30),
          curve: CURVE_PRESETS.snappy.curve,
          samples: 24,
          bakedSampleCount: 23,
          startValue: 100,
          endValue: 150,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };
    env.tmpCfg.saveCurvePreset(preset);
    env.tmpCfg.upsertCurveSegmentMeta(meta);

    const prevInit = useAlbertStore.getState().initialized;
    try {
      useAlbertStore.setState({
        initialized: false,
        curvePresets: [],
        curveMetaByClip: {},
      });
      await useAlbertStore.getState().initialize();
      await new Promise((r) => setTimeout(r, 15));

      expect(useAlbertStore.getState().curvePresets).toEqual([preset]);
      expect(useAlbertStore.getState().curveMetaByClip).toEqual({ [meta.key]: meta });
      expect(fs.readFileSync(env.effectPresetsFile, 'utf8')).toBe(env.beforeEffectPresetsRaw);
    } finally {
      useAlbertStore.setState({ initialized: prevInit });
      cepSpy.mockRestore();
      fontsSpy.mockRestore();
      prfSpy.mockRestore();
      scanSpy.mockRestore();
      env.cleanup();
    }
  });

  it('makeCurveMetaKey & resolveTargetTransformComponent resolve selected, fallback last, or null cleanly', () => {
    expect(makeCurveMetaKey('clip-a', 2, 3)).toBe('clip-a:2:3');
    expect(resolveTargetTransformComponent(null, {})).toEqual({
      component: null,
      transformComponents: [],
    });

    const motionOnly: ClipEffectsSelectionState = {
      hasSequence: true,
      clipNodeId: 'clip-a',
      clipName: 'A.mp4',
      mediaType: 'video',
      durationSeconds: 3,
      fps: 30,
      components: [
        {
          componentIndex: 0,
          displayName: 'Motion',
          matchName: 'AE.ADBE Motion',
          mediaType: 'video',
          isIntrinsic: true,
          properties: [],
        },
      ],
    };
    expect(resolveTargetTransformComponent(motionOnly, { 'clip-a': 0 })).toEqual({
      component: null,
      transformComponents: [],
    });

    const tr1 = createTransformComponent(1);
    const tr2 = createTransformComponent(3);
    const twoTransforms: ClipEffectsSelectionState = {
      ...motionOnly,
      components: [...motionOnly.components, tr1, tr2],
    };

    // Unselected -> last Transform
    expect(resolveTargetTransformComponent(twoTransforms, {})).toEqual({
      component: tr2,
      transformComponents: [tr1, tr2],
    });
    // Explicitly selected tr1 -> tr1
    expect(resolveTargetTransformComponent(twoTransforms, { 'clip-a': 1 })).toEqual({
      component: tr1,
      transformComponents: [tr1, tr2],
    });
    // Stale selection -> falls back to last Transform
    expect(resolveTargetTransformComponent(twoTransforms, { 'clip-a': 99 })).toEqual({
      component: tr2,
      transformComponents: [tr1, tr2],
    });
  });

  it('lazily creates 1 Transform once under concurrent drags, enforces Uniform Scale=true for scale, and supports + Novo Transform', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    let resolveEnsure!: (v: {
      ok: boolean;
      created: boolean;
      clipNodeId: string | null;
      componentIndex: number;
      transformIndices: number[];
    }) => void;
    const ensureSpy = vi.spyOn(cepBridge.hostApi, 'ensureTransformEffect').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveEnsure = resolve;
        }),
    );
    const setParamSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockResolvedValue({ ok: true });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-lazy-1',
      clipName: 'Scene.mp4',
      mediaType: 'video',
      durationSeconds: 3,
      fps: 30,
      components: [
        {
          componentIndex: 0,
          displayName: 'Motion',
          matchName: 'AE.ADBE Motion',
          mediaType: 'video',
          isIntrinsic: true,
          properties: [],
        },
        createTransformComponent(1, { uniformScale: false, scaleValue: 100 }),
      ],
    });
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-lazy-1',
      clipName: 'Scene.mp4',
      fps: 30,
      ticksPerFrame: TPF_30,
      properties: [],
    });

    try {
      useAlbertStore.setState({
        effectsInteractionDepth: 0,
        selectedTransformByClip: {},
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-lazy-1',
          clipName: 'Scene.mp4',
          mediaType: 'video',
          durationSeconds: 3,
          fps: 30,
          components: [
            {
              componentIndex: 0,
              displayName: 'Motion',
              matchName: 'AE.ADBE Motion',
              mediaType: 'video',
              isIntrinsic: true,
              properties: [],
            },
          ],
        },
      });

      // Fire 4 concurrent setCurvesTransformParam calls before Transform exists
      const p1 = useAlbertStore.getState().setCurvesTransformParam({ controlId: 'scale', value: 110 });
      const p2 = useAlbertStore.getState().setCurvesTransformParam({ controlId: 'scale', value: 120 });
      const p3 = useAlbertStore.getState().setCurvesTransformParam({ controlId: 'scale', value: 135 });
      const p4 = useAlbertStore.getState().setCurvesTransformParam({ controlId: 'rotation', value: 15 });

      expect(ensureSpy).toHaveBeenCalledTimes(1);

      resolveEnsure({
        ok: true,
        created: true,
        clipNodeId: 'clip-lazy-1',
        componentIndex: 1,
        transformIndices: [1],
      });
      await Promise.all([p1, p2, p3, p4]);

      expect(ensureSpy).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().selectedTransformByClip['clip-lazy-1']).toBe(1);

      // Uniform Scale [2] must have been forced to true BEFORE Scale Height [3]
      const uniformCallIdx = setParamSpy.mock.calls.findIndex(
        (c) => c[0].componentIndex === 1 && c[0].paramIndex === 2 && c[0].value === true,
      );
      const scaleCallIdx = setParamSpy.mock.calls.findIndex(
        (c) => c[0].componentIndex === 1 && c[0].paramIndex === 3,
      );
      expect(uniformCallIdx).toBeGreaterThanOrEqual(0);
      expect(scaleCallIdx).toBeGreaterThan(uniformCallIdx);
      expect(setParamSpy.mock.calls.some((c) => c[0].paramIndex === 7 && c[0].value === 15)).toBe(true);

      // Subsequent keyframe toggle reuses existing Transform without calling ensureTransformEffect
      await useAlbertStore.getState().setCurvesTransformParam({
        controlId: 'position',
        toggleKeyframeAtPlayhead: true,
      });
      expect(ensureSpy).toHaveBeenCalledTimes(1);

      // Explicit "+ Novo Transform" calls ensureTransformEffect with forceNew: true & selects it
      const tr2 = createTransformComponent(2);
      ensureSpy.mockResolvedValueOnce({
        ok: true,
        created: true,
        clipNodeId: 'clip-lazy-1',
        componentIndex: 2,
        transformIndices: [1, 2],
      });
      getEffectsSpy.mockResolvedValueOnce({
        hasSequence: true,
        clipNodeId: 'clip-lazy-1',
        clipName: 'Scene.mp4',
        mediaType: 'video',
        durationSeconds: 3,
        fps: 30,
        components: [
          {
            componentIndex: 0,
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            mediaType: 'video',
            isIntrinsic: true,
            properties: [],
          },
          createTransformComponent(1),
          tr2,
        ],
      });

      const createdIdx = await useAlbertStore.getState().createAdditionalTransformForClip('clip-lazy-1');
      expect(createdIdx).toBe(2);
      expect(ensureSpy).toHaveBeenLastCalledWith({ clipNodeId: 'clip-lazy-1', forceNew: true });
      expect(useAlbertStore.getState().selectedTransformByClip['clip-lazy-1']).toBe(2);

      // Switch back to Transform #1 via selectTransformForClip
      useAlbertStore.getState().selectTransformForClip('clip-lazy-1', 1);
      expect(useAlbertStore.getState().selectedTransformByClip['clip-lazy-1']).toBe(1);

      // Flush enqueueLatestWins settled refresh timers before restoring spies
      await new Promise((r) => setTimeout(r, 270));
    } finally {
      cepSpy.mockRestore();
      ensureSpy.mockRestore();
      setParamSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
    }
  });

  it('applyCurveToTransformSegment avoids duplicating Transform, preserves logical anchors across re-bakes (Ease -> Overshoot), and persists meta', async () => {
    const env = createTempConfigSpies();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const ensureSpy = vi.spyOn(cepBridge.hostApi, 'ensureTransformEffect').mockResolvedValue({
      ok: true,
      created: false,
      clipNodeId: 'clip-seg-1',
      componentIndex: 1,
      transformIndices: [1],
    });
    const t0 = 0;
    const t1 = TPF_30 * 20;
    const t2 = TPF_30 * 40;
    const easeCurve = CURVE_PRESETS.easeInOut.curve;
    const overshootCurve = CURVE_PRESETS.overshoot.curve;

    let currentScaleKeys = [
      { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
      { ticks: String(t1), offsetRatio: 0.5, relSeconds: 20 / 30, value: 150, interp: 0 },
      { ticks: String(t2), offsetRatio: 1, relSeconds: 40 / 30, value: 120, interp: 0 },
    ];

    const applyBakedSpy = vi.spyOn(cepBridge.hostApi, 'applyBakedCurve').mockImplementation(async (payload) => {
      const startNum = Number(payload.rangeStartTicks);
      const endNum = Number(payload.rangeEndTicks);
      const kept = currentScaleKeys.filter((k) => {
        const t = Number(k.ticks);
        return t <= startNum + 100 || t >= endNum - 100;
      });
      const inserted = payload.samples.map((s) => ({
        ticks: s.ticks,
        offsetRatio: Number(s.ticks) / t2,
        relSeconds: Number(s.ticks) / TICKS_PER_SECOND,
        value: s.value as number,
        interp: 0,
      }));
      currentScaleKeys = [...kept, ...inserted].sort((a, b) => Number(a.ticks) - Number(b.ticks));
      return {
        ok: true,
        originalKeys: [
          { ticks: payload.rangeStartTicks, value: 100, interp: 0 },
          { ticks: payload.rangeEndTicks, value: 150, interp: 0 },
        ],
        bakedCount: payload.samples.length,
        totalKeys: currentScaleKeys.length,
      };
    });

    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockImplementation(async () => ({
      hasSequence: true,
      clipNodeId: 'clip-seg-1',
      clipName: 'Clip.mp4',
      mediaType: 'video',
      durationSeconds: 40 / 30,
      fps: 30,
      components: [createTransformComponent(1, { scaleKeyframes: currentScaleKeys })],
    }));
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-seg-1',
      clipName: 'Clip.mp4',
      fps: 30,
      ticksPerFrame: TPF_30,
      properties: [],
    });

    try {
      useAlbertStore.setState({
        curveMetaByClip: {},
        curveBackups: {},
        selectedTransformByClip: { 'clip-seg-1': 1 },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-seg-1',
          clipName: 'Clip.mp4',
          mediaType: 'video',
          durationSeconds: 40 / 30,
          fps: 30,
          components: [createTransformComponent(1, { scaleKeyframes: currentScaleKeys })],
        },
        animatedPropsState: null,
      });

      // 1. Apply Ease to segment 0 ([t0..t1])
      await useAlbertStore.getState().applyCurveToTransformSegment({
        controlId: 'scale',
        segmentIndex: 0,
        curve: easeCurve,
        samples: 24,
      });
      expect(ensureSpy).not.toHaveBeenCalled(); // Reused existing Transform in clipEffectsState
      expect(applyBakedSpy).toHaveBeenCalledTimes(1);

      const metaKey = makeCurveMetaKey('clip-seg-1', 1, 3);
      const easeMeta = useAlbertStore.getState().curveMetaByClip[metaKey];
      expect(easeMeta).toBeDefined();
      expect(easeMeta.anchors.map((a) => a.ticks)).toEqual([String(t0), String(t1), String(t2)]);
      const seg0Key = makeCurveSegmentKey(t0, t1);
      expect(easeMeta.segments[seg0Key].curve).toEqual(easeCurve);
      expect(easeMeta.segments[seg0Key].bakedSampleCount).toBe(
        bakeCurveSegment({
          startTicks: t0,
          endTicks: t1,
          startValue: 100,
          endValue: 150,
          curve: easeCurve,
          samples: 24,
          ticksPerFrame: TPF_30,
        }).length,
      );

      // Reconciled keys MUST collapse back to exactly 3 logical anchors (never baking samples over samples!)
      const reconciledAfterEase = reconcileParamKeyframesWithCurveMeta(currentScaleKeys, easeMeta);
      expect(reconciledAfterEase.anchors.map((a) => a.ticks)).toEqual([String(t0), String(t1), String(t2)]);
      expect(reconciledAfterEase.segments[0].appliedCurve).toEqual(easeCurve);

      // 2. Re-apply Overshoot to segment 0 -> still 3 logical anchors, Overshoot replaces Ease cleanly
      await useAlbertStore.getState().applyCurveToTransformSegment({
        controlId: 'scale',
        segmentIndex: 0,
        curve: overshootCurve,
        samples: 24,
      });
      expect(applyBakedSpy).toHaveBeenCalledTimes(2);
      const secondCall = applyBakedSpy.mock.calls[1][0];
      expect(secondCall.rangeStartTicks).toBe(String(t0));
      expect(secondCall.rangeEndTicks).toBe(String(t1));
      expect(secondCall.samples.some((s) => Number(s.value) > 150)).toBe(true);

      const overshootMeta = useAlbertStore.getState().curveMetaByClip[metaKey];
      expect(overshootMeta.anchors.map((a) => a.ticks)).toEqual([String(t0), String(t1), String(t2)]);
      expect(overshootMeta.segments[seg0Key].curve).toEqual(overshootCurve);
      expect(env.tmpCfg.getCurveSegmentMetaMap()[metaKey]).toEqual(overshootMeta);
      expect(useAlbertStore.getState().curveBackups[metaKey]).toBeDefined();
      expect(useAlbertStore.getState().curveStatusReadout).toContain('baked /');

      // 3. Apply Snappy across ALL segments (segmentIndex: null) -> bakes per segment, preserves middle anchor t1
      const snappyCurve = CURVE_PRESETS.snappy.curve;
      await useAlbertStore.getState().applyCurveToTransformSegment({
        controlId: 'scale',
        segmentIndex: null,
        curve: snappyCurve,
        samples: 12,
      });
      expect(applyBakedSpy).toHaveBeenCalledTimes(4); // +2 calls (seg 0 and seg 1 separately)
      const allMeta = useAlbertStore.getState().curveMetaByClip[metaKey];
      const seg1Key = makeCurveSegmentKey(t1, t2);
      expect(allMeta.segments[seg0Key].curve).toEqual(snappyCurve);
      expect(allMeta.segments[seg1Key].curve).toEqual(snappyCurve);
      expect(allMeta.segments[seg0Key].bakedSampleCount).toBe(
        bakeCurveSegment({
          startTicks: t0,
          endTicks: t1,
          startValue: 100,
          endValue: 150,
          curve: snappyCurve,
          samples: 12,
          ticksPerFrame: TPF_30,
        }).length,
      );
      expect(allMeta.segments[seg1Key].bakedSampleCount).toBe(
        bakeCurveSegment({
          startTicks: t1,
          endTicks: t2,
          startValue: 150,
          endValue: 120,
          curve: snappyCurve,
          samples: 12,
          ticksPerFrame: TPF_30,
        }).length,
      );
      const reconciledAll = reconcileParamKeyframesWithCurveMeta(currentScaleKeys, allMeta);
      expect(reconciledAll.anchors.map((a) => a.ticks)).toEqual([String(t0), String(t1), String(t2)]);
      expect(reconciledAll.segments[0].appliedCurve).toEqual(snappyCurve);
      expect(reconciledAll.segments[1].appliedCurve).toEqual(snappyCurve);
    } finally {
      cepSpy.mockRestore();
      ensureSpy.mockRestore();
      applyBakedSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
      env.cleanup();
    }
  });

  it('moveCurvesTransformKeyframe, removeCurvesTransformKeyframe, and clearCurvesSegmentBaking clean interior baked samples and update ConfigStore', async () => {
    const env = createTempConfigSpies();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const t0 = 0;
    const t1 = TPF_30 * 15;
    const t2 = TPF_30 * 30;
    const c1 = CURVE_PRESETS.easeOut.curve;
    const c2 = CURVE_PRESETS.overshoot.curve;

    const s1 = bakeCurveSegment({
      startTicks: t0,
      endTicks: t1,
      startValue: 100,
      endValue: 140,
      curve: c1,
      samples: 12,
      ticksPerFrame: TPF_30,
    });
    const s2 = bakeCurveSegment({
      startTicks: t1,
      endTicks: t2,
      startValue: 140,
      endValue: 180,
      curve: c2,
      samples: 12,
      ticksPerFrame: TPF_30,
    });

    const fullKeys = [
      { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
      ...s1.map((s) => ({
        ticks: String(s.ticks),
        offsetRatio: s.ticks / t2,
        relSeconds: s.ticks / TICKS_PER_SECOND,
        value: s.value,
        interp: 0,
      })),
      { ticks: String(t1), offsetRatio: 0.5, relSeconds: t1 / TICKS_PER_SECOND, value: 140, interp: 0 },
      ...s2.map((s) => ({
        ticks: String(s.ticks),
        offsetRatio: s.ticks / t2,
        relSeconds: s.ticks / TICKS_PER_SECOND,
        value: s.value,
        interp: 0,
      })),
      { ticks: String(t2), offsetRatio: 1, relSeconds: t2 / TICKS_PER_SECOND, value: 180, interp: 0 },
    ];

    const metaKey = makeCurveMetaKey('clip-clean', 1, 3);
    const initialMeta: CurveSegmentMetaRecord = {
      key: metaKey,
      clipNodeId: 'clip-clean',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: String(t0), value: 100, interp: 0 },
        { ticks: String(t1), value: 140, interp: 0 },
        { ticks: String(t2), value: 180, interp: 0 },
      ],
      segments: {
        [makeCurveSegmentKey(t0, t1)]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve: c1,
          samples: 12,
          bakedSampleCount: s1.length,
          startValue: 100,
          endValue: 140,
        },
        [makeCurveSegmentKey(t1, t2)]: {
          startTicks: String(t1),
          endTicks: String(t2),
          curve: c2,
          samples: 12,
          bakedSampleCount: s2.length,
          startValue: 140,
          endValue: 180,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    const callOrder: string[] = [];
    const resetSpy = vi.spyOn(cepBridge.hostApi, 'resetCurveSegment').mockImplementation(async () => {
      callOrder.push('resetCurveSegment');
      return { ok: true, totalKeys: 2 };
    });
    const moveSpy = vi.spyOn(cepBridge.hostApi, 'moveClipEffectKeyframe').mockImplementation(async () => {
      callOrder.push('moveClipEffectKeyframe');
      return { ok: true, ticks: String(TPF_30 * 18), offsetRatio: 0.6 };
    });
    const removeSpy = vi.spyOn(cepBridge.hostApi, 'removeClipEffectKeyframe').mockResolvedValue({
      ok: true,
      removedCount: 1 + s1.length + s2.length,
      remainingKeys: 2,
    });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-clean',
      clipName: 'Clean.mp4',
      mediaType: 'video',
      durationSeconds: 1,
      fps: 30,
      components: [createTransformComponent(1, { scaleKeyframes: fullKeys })],
    });
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-clean',
      clipName: 'Clean.mp4',
      fps: 30,
      ticksPerFrame: TPF_30,
      properties: [],
    });

    try {
      // 1. clearCurvesSegmentBaking on segment 0 keeps segment 1 intact, then clearing remaining segment deletes meta record
      env.tmpCfg.upsertCurveSegmentMeta(initialMeta);
      useAlbertStore.setState({
        curveMetaByClip: { [metaKey]: initialMeta },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-clean',
          clipName: 'Clean.mp4',
          mediaType: 'video',
          durationSeconds: 1,
          fps: 30,
          components: [createTransformComponent(1, { scaleKeyframes: fullKeys })],
        },
      });

      await useAlbertStore.getState().clearCurvesSegmentBaking({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        segmentIndex: 0,
      });
      expect(resetSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        rangeStartTicks: String(t0),
        rangeEndTicks: String(t1),
        originalKeys: [
          { ticks: String(t0), value: 100, interp: 0 },
          { ticks: String(t1), value: 140, interp: 0 },
        ],
      });
      expect(Object.keys(useAlbertStore.getState().curveMetaByClip[metaKey].segments)).toEqual([
        makeCurveSegmentKey(t1, t2),
      ]);

      // Clear remaining segment -> deletes meta record completely
      useAlbertStore.setState({
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-clean',
          clipName: 'Clean.mp4',
          mediaType: 'video',
          durationSeconds: 1,
          fps: 30,
          components: [
            createTransformComponent(1, {
              scaleKeyframes: fullKeys.filter((k) => Number(k.ticks) === t0 || Number(k.ticks) >= t1),
            }),
          ],
        },
      });
      await useAlbertStore.getState().clearCurvesSegmentBaking({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        segmentIndex: 1,
      });
      expect(useAlbertStore.getState().curveMetaByClip[metaKey]).toBeUndefined();
      expect(env.tmpCfg.getCurveSegmentMetaMap()[metaKey]).toBeUndefined();

      // 2. removeCurvesTransformKeyframe on middle anchor t1 clears [t0..t2] covering both adjacent baked segments
      env.tmpCfg.upsertCurveSegmentMeta(initialMeta);
      useAlbertStore.setState({
        curveMetaByClip: { [metaKey]: initialMeta },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-clean',
          clipName: 'Clean.mp4',
          mediaType: 'video',
          durationSeconds: 1,
          fps: 30,
          components: [createTransformComponent(1, { scaleKeyframes: fullKeys })],
        },
      });

      await useAlbertStore.getState().removeCurvesTransformKeyframe({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        ticks: String(t1),
      });
      expect(removeSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        ticks: String(t1),
        clearRangeStartTicks: String(t0),
        clearRangeEndTicks: String(t2),
      });
      expect(useAlbertStore.getState().curveMetaByClip[metaKey]).toBeUndefined();
      expect(env.tmpCfg.getCurveSegmentMetaMap()[metaKey]).toBeUndefined();

      // 2b. Deleting t0 and t2 keeps t1: each curve is cleared by itself, up to the key that stays
      env.tmpCfg.upsertCurveSegmentMeta(initialMeta);
      useAlbertStore.setState({
        curveMetaByClip: { [metaKey]: initialMeta },
        clipEffectsState: {
          ...useAlbertStore.getState().clipEffectsState!,
          components: [createTransformComponent(1, { scaleKeyframes: fullKeys })],
        },
      });
      removeSpy.mockClear();
      await useAlbertStore.getState().removeCurvesTransformKeyframes(
        [t0, t2].map((t) => ({ clipNodeId: 'clip-clean', componentIndex: 1, paramIndex: 3, ticks: String(t) })),
      );
      expect(removeSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        ticksList: [String(t0), String(t2)],
        clearRanges: [
          { startTicks: String(t0), endTicks: String(t1) },
          { startTicks: String(t1), endTicks: String(t2) },
        ],
      });

      // 3. moveCurvesTransformKeyframe on middle anchor t1 cleans interior samples BEFORE moving, then prunes invalidated segments
      callOrder.length = 0;
      resetSpy.mockClear();
      moveSpy.mockClear();
      env.tmpCfg.upsertCurveSegmentMeta(initialMeta);
      useAlbertStore.setState({
        curveMetaByClip: { [metaKey]: initialMeta },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-clean',
          clipName: 'Clean.mp4',
          mediaType: 'video',
          durationSeconds: 1,
          fps: 30,
          components: [createTransformComponent(1, { scaleKeyframes: fullKeys })],
        },
      });

      await useAlbertStore.getState().moveCurvesTransformKeyframe({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        kind: 'number',
        oldTicks: String(t1),
        newOffsetRatio: 0.6,
      });

      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(moveSpy).toHaveBeenCalledTimes(1);
      expect(callOrder.slice(0, 2)).toEqual(['resetCurveSegment', 'resetCurveSegment']);
      expect(callOrder[2]).toBe('moveClipEffectKeyframe');
      expect(useAlbertStore.getState().curveMetaByClip[metaKey]).toBeUndefined();
      expect(env.tmpCfg.getCurveSegmentMetaMap()[metaKey]).toBeUndefined();

      // 4. removeCurvesTransformKeyframe on externally invalidated segment must NOT pass clearRangeStartTicks/EndTicks
      removeSpy.mockClear();
      const invalidatedKeys = fullKeys.map((k, idx) =>
        idx === 2 ? { ...k, interp: 5, value: 999 } : k,
      );
      const seg0OnlyMeta: CurveSegmentMetaRecord = {
        ...initialMeta,
        segments: {
          [makeCurveSegmentKey(t0, t1)]: initialMeta.segments[makeCurveSegmentKey(t0, t1)],
        },
      };
      env.tmpCfg.upsertCurveSegmentMeta(seg0OnlyMeta);
      useAlbertStore.setState({
        curveMetaByClip: { [metaKey]: seg0OnlyMeta },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-clean',
          clipName: 'Clean.mp4',
          mediaType: 'video',
          durationSeconds: 1,
          fps: 30,
          components: [createTransformComponent(1, { scaleKeyframes: invalidatedKeys })],
        },
      });
      await useAlbertStore.getState().removeCurvesTransformKeyframe({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        ticks: String(t1),
      });
      expect(removeSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        ticks: String(t1),
      });
      expect(useAlbertStore.getState().curveMetaByClip[metaKey]).toBeUndefined();

      // 5. moveCurvesTransformKeyframe on externally modified baked segment skips resetCurveSegment so manual keys stay intact, while still moving and pruning stale meta
      resetSpy.mockClear();
      moveSpy.mockClear();
      env.tmpCfg.upsertCurveSegmentMeta(seg0OnlyMeta);
      useAlbertStore.setState({
        curveMetaByClip: { [metaKey]: seg0OnlyMeta },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-clean',
          clipName: 'Clean.mp4',
          mediaType: 'video',
          durationSeconds: 1,
          fps: 30,
          components: [createTransformComponent(1, { scaleKeyframes: invalidatedKeys })],
        },
      });
      await useAlbertStore.getState().moveCurvesTransformKeyframe({
        clipNodeId: 'clip-clean',
        componentIndex: 1,
        paramIndex: 3,
        kind: 'number',
        oldTicks: String(t1),
        newOffsetRatio: 0.7,
      });
      expect(resetSpy).not.toHaveBeenCalled();
      expect(moveSpy).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().curveMetaByClip[metaKey]).toBeUndefined();
      expect(env.tmpCfg.getCurveSegmentMetaMap()[metaKey]).toBeUndefined();
    } finally {
      cepSpy.mockRestore();
      resetSpy.mockRestore();
      moveSpy.mockRestore();
      removeSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
      env.cleanup();
    }
  });

  it('saveCustomCurvePreset and deleteCustomCurvePreset validate inputs, persist via ConfigStore, and work in memory without backend', () => {
    // 1. With ConfigStore backend
    const env = createTempConfigSpies();
    try {
      useAlbertStore.setState({ curvePresets: [] });
      expect(useAlbertStore.getState().saveCustomCurvePreset('   ', [0.42, 0, 0.58, 1])).toBe(false);
      expect(
        useAlbertStore.getState().saveCustomCurvePreset('Bad', [Number.NaN, 0, 0.58, 1] as unknown as [number, number, number, number]),
      ).toBe(false);
      expect(useAlbertStore.getState().curvePresets).toEqual([]);

      expect(useAlbertStore.getState().saveCustomCurvePreset('  Whip Snap  ', [0.16, 1, 0.3, 1])).toBe(true);
      const saved = useAlbertStore.getState().curvePresets;
      expect(saved).toHaveLength(1);
      expect(saved[0].name).toBe('Whip Snap');
      expect(saved[0].curve).toEqual([0.16, 1, 0.3, 1]);
      expect(env.tmpCfg.getCurvePresets()).toHaveLength(1);

      useAlbertStore.getState().deleteCustomCurvePreset(saved[0].id);
      expect(useAlbertStore.getState().curvePresets).toEqual([]);
      expect(env.tmpCfg.getCurvePresets()).toEqual([]);
    } finally {
      env.cleanup();
    }

    // 2. Without Node backend (in-memory fallback)
    const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    try {
      useAlbertStore.setState({ curvePresets: [] });
      expect(useAlbertStore.getState().saveCustomCurvePreset('Browser Only', [0.22, 1, 0.36, 1])).toBe(true);
      const list = useAlbertStore.getState().curvePresets;
      expect(list).toHaveLength(1);
      expect(list[0].name).toBe('Browser Only');
      useAlbertStore.getState().deleteCustomCurvePreset(list[0].id);
      expect(useAlbertStore.getState().curvePresets).toEqual([]);
    } finally {
      nodeAvailSpy.mockRestore();
    }
  });

  it('previewSegmentOnPremiere scrubs without overlapping in-flight host calls and stops/restores cleanly on toggle, tab switch, undo, and clip switch', async () => {
    vi.useFakeTimers();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);

    let resolveStep0!: (v: { ok: boolean; playheadRatio: number; clipNodeId: string | null }) => void;
    const setPlayheadSpy = vi
      .spyOn(cepBridge.hostApi, 'setClipPlayheadRatio')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStep0 = resolve;
          }),
      )
      .mockImplementation(async (payload) => ({
        ok: true,
        playheadRatio: payload.ratio,
        clipNodeId: payload.clipNodeId ?? 'clip-prev-1',
      }));
    const undoSpy = vi.spyOn(cepBridge.hostApi, 'undo').mockResolvedValue({ ok: true });
    const redoSpy = vi.spyOn(cepBridge.hostApi, 'redo').mockResolvedValue({ ok: true });
    const selSpy = vi.spyOn(cepBridge.hostApi, 'getSelectionState').mockResolvedValue({
      hasSequence: true,
      sequenceId: 'seq-1',
      sequenceName: 'Main',
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      frameRate: 30,
      totalSelectedClips: 1,
      editableClips: [],
      truncatedCount: 0,
    });
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-prev-1',
      clipName: 'Clip.mp4',
      fps: 30,
      ticksPerFrame: TPF_30,
      properties: [],
    });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-prev-1',
      clipName: 'Clip.mp4',
      mediaType: 'video',
      durationSeconds: 2,
      fps: 30,
      playheadRatio: 0.15,
      components: [],
    });

    try {
      useAlbertStore.setState({
        activeTab: 'curves',
        previewingCurveSegment: false,
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-prev-1',
          clipName: 'Clip.mp4',
          mediaType: 'video',
          durationSeconds: 2,
          fps: 30,
          playheadRatio: 0.15,
          components: [],
        },
      });

      // 1. Start preview: step 0 fires; while step 0 is in flight, advancing timers must NOT pile up extra calls!
      await useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.2,
        endRatio: 0.8,
        durationSeconds: 0.4,
      });
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(true);
      expect(setPlayheadSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(500);
      expect(setPlayheadSpy).toHaveBeenCalledTimes(1); // Still 1 because step 0 is still in flight!

      // Resolve step 0 -> subsequent steps advance sequentially
      resolveStep0({ ok: true, playheadRatio: 0.2, clipNodeId: 'clip-prev-1' });
      await vi.advanceTimersByTimeAsync(120);
      expect(setPlayheadSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

      // 2. Calling previewSegmentOnPremiere again toggles off & restores starting playhead ratio (0.15)
      await useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.2,
        endRatio: 0.8,
      });
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(false);
      expect(setPlayheadSpy).toHaveBeenLastCalledWith({
        clipNodeId: 'clip-prev-1',
        ratio: 0.15,
      });
      const countAfterStop = setPlayheadSpy.mock.calls.length;
      await vi.advanceTimersByTimeAsync(300);
      expect(setPlayheadSpy).toHaveBeenCalledTimes(countAfterStop);

      // 3. Switching away from 'curves' tab stops preview and restores playhead ratio
      useAlbertStore.setState({
        clipEffectsState: {
          ...useAlbertStore.getState().clipEffectsState!,
          playheadRatio: 0.12,
        },
      });
      await useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.3,
        endRatio: 0.9,
      });
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(true);
      useAlbertStore.getState().setActiveTab('effects');
      await vi.advanceTimersByTimeAsync(0);
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(false);
      expect(setPlayheadSpy).toHaveBeenLastCalledWith({
        clipNodeId: 'clip-prev-1',
        ratio: 0.12,
      });

      // 4. Undo & Redo stop active preview and restore playhead before calling hostApi.undo / redo
      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: {
          ...useAlbertStore.getState().clipEffectsState!,
          playheadRatio: 0.25,
        },
      });
      await useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.4,
        endRatio: 0.7,
      });
      await useAlbertStore.getState().undo();
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(false);
      expect(undoSpy).toHaveBeenCalledTimes(1);
      expect(setPlayheadSpy).toHaveBeenLastCalledWith({
        clipNodeId: 'clip-prev-1',
        ratio: 0.25,
      });

      await useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.4,
        endRatio: 0.7,
      });
      await useAlbertStore.getState().redo();
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(false);
      expect(redoSpy).toHaveBeenCalledTimes(1);

      // 5. Clip switch during refreshClipEffects stops active preview cleanly
      await useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.1,
        endRatio: 0.5,
      });
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(true);
      getEffectsSpy.mockResolvedValueOnce({
        hasSequence: true,
        clipNodeId: 'clip-prev-2',
        clipName: 'Other.mp4',
        mediaType: 'video',
        durationSeconds: 3,
        fps: 30,
        playheadRatio: 0,
        components: [],
      });
      await useAlbertStore.getState().refreshClipEffects();
      await vi.advanceTimersByTimeAsync(0);
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(false);

      // 6. Zero/inverted/non-finite spans are clean no-ops without mutating previewingCurveSegment or calling setClipPlayheadRatio
      const beforeInvalidCalls = setPlayheadSpy.mock.calls.length;
      for (const badSpan of [
        { startRatio: 0.5, endRatio: 0.5 },
        { startRatio: 0.8, endRatio: 0.2 },
        { startRatio: Number.NaN, endRatio: 0.5 },
        { startRatio: -0.5, endRatio: -0.1 },
      ]) {
        await useAlbertStore.getState().previewSegmentOnPremiere({
          clipNodeId: 'clip-prev-1',
          ...badSpan,
        });
        expect(useAlbertStore.getState().previewingCurveSegment).toBe(false);
      }
      expect(setPlayheadSpy).toHaveBeenCalledTimes(beforeInvalidCalls);

      // 7. Restarting previewSegmentOnPremiere while stopPreviewOnPremiere() is awaiting an in-flight restore serializes cleanly without deadlock or overlap
      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: {
          ...useAlbertStore.getState().clipEffectsState!,
          clipNodeId: 'clip-prev-1',
          playheadRatio: 0.1,
        },
      });
      await useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.2,
        endRatio: 0.8,
        durationSeconds: 0.4,
      });
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(true);

      let resolveRestore!: (v: { ok: boolean; playheadRatio: number; clipNodeId: string | null }) => void;
      setPlayheadSpy.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRestore = resolve;
          }),
      );
      const countBeforeStopRace = setPlayheadSpy.mock.calls.length;
      const stopPromise = useAlbertStore.getState().stopPreviewOnPremiere();
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(false);
      // Restore call is now in flight (1 new call)
      expect(setPlayheadSpy).toHaveBeenCalledTimes(countBeforeStopRace + 1);

      // Immediately restart before restore resolves -> must wait for restore, NOT overlap a second setClipPlayheadRatio call
      const restartPromise = useAlbertStore.getState().previewSegmentOnPremiere({
        clipNodeId: 'clip-prev-1',
        startRatio: 0.3,
        endRatio: 0.9,
        durationSeconds: 0.4,
      });
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(setPlayheadSpy).toHaveBeenCalledTimes(countBeforeStopRace + 1);

      resolveRestore({ ok: true, playheadRatio: 0.1, clipNodeId: 'clip-prev-1' });
      await Promise.all([stopPromise, restartPromise]);
      expect(useAlbertStore.getState().previewingCurveSegment).toBe(true);
      expect(setPlayheadSpy).toHaveBeenCalledTimes(countBeforeStopRace + 2);
      expect(setPlayheadSpy).toHaveBeenLastCalledWith({
        clipNodeId: 'clip-prev-1',
        ratio: 0.3,
      });
      await vi.advanceTimersByTimeAsync(120);
      expect(setPlayheadSpy.mock.calls.length).toBeGreaterThan(countBeforeStopRace + 2);
    } finally {
      await useAlbertStore.getState().stopPreviewOnPremiere();
      vi.useRealTimers();
      cepSpy.mockRestore();
      setPlayheadSpy.mockRestore();
      undoSpy.mockRestore();
      redoSpy.mockRestore();
      selSpy.mockRestore();
      animSpy.mockRestore();
      getEffectsSpy.mockRestore();
      useAlbertStore.setState({ activeTab: 'browse', previewingCurveSegment: false });
    }
  });

  it('optimistically updates animated Scale/Position keyframes at playhead in setClipEffectParam and bakes Auto frame-by-frame (samples: 0) with clipEffectsState.ticksPerFrame', async () => {
    const TPF_2997 = Math.round((TICKS_PER_SECOND * 1001) / 30000);
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const setParamSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockResolvedValue({ ok: true });
    const applyBakedSpy = vi.spyOn(cepBridge.hostApi, 'applyBakedCurve').mockResolvedValue({
      ok: true,
      originalKeys: [
        { ticks: '0', value: 100, interp: 0 },
        { ticks: String(30 * TPF_2997), value: 160, interp: 0 },
      ],
      bakedCount: 29,
      totalKeys: 31,
    });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockImplementation(async () => {
      return useAlbertStore.getState().clipEffectsState!;
    });
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-opt-1',
      clipName: 'Clip.mp4',
      fps: 30000 / 1001,
      ticksPerFrame: TPF_2997,
      properties: [],
    });

    try {
      const t0 = 0;
      const t1 = 30 * TPF_2997;
      const scaleKfs = [
        { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
        { ticks: String(t1), offsetRatio: 1, relSeconds: (30 * TPF_2997) / TICKS_PER_SECOND, value: 160, interp: 0 },
      ];
      useAlbertStore.setState({
        selectedTransformByClip: { 'clip-opt-1': 1 },
        curveMetaByClip: {},
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-opt-1',
          clipName: 'Clip.mp4',
          mediaType: 'video',
          durationSeconds: (30 * TPF_2997) / TICKS_PER_SECOND,
          fps: 30000 / 1001,
          ticksPerFrame: TPF_2997,
          playheadRatio: 1,
          components: [createTransformComponent(1, { scaleValue: 160, scaleKeyframes: scaleKfs })],
        },
        animatedPropsState: null,
      });

      // 1. Optimistic update on existing keyframe at playheadRatio=1 updates both value AND matching keyframe[1] immediately
      await useAlbertStore.getState().setClipEffectParam({
        clipNodeId: 'clip-opt-1',
        componentIndex: 1,
        paramIndex: 3,
        kind: 'number',
        value: 185,
      });
      const afterExistingEdit = useAlbertStore.getState().clipEffectsState!.components[0].properties.find(
        (p) => p.paramIndex === 3,
      )!;
      expect(afterExistingEdit.value).toBe(185);
      expect(afterExistingEdit.keyframes![1].value).toBe(185);
      expect(afterExistingEdit.keyframes![0].value).toBe(100);

      // 2. Optimistic update between keyframes (playheadRatio=0.5) inserts sorted preview keyframe cleanly without duplicates on repeat edits
      useAlbertStore.setState({
        clipEffectsState: {
          ...useAlbertStore.getState().clipEffectsState!,
          playheadRatio: 0.5,
        },
      });
      await useAlbertStore.getState().setClipEffectParam({
        clipNodeId: 'clip-opt-1',
        componentIndex: 1,
        paramIndex: 3,
        kind: 'number',
        value: 140,
      });
      await useAlbertStore.getState().setClipEffectParam({
        clipNodeId: 'clip-opt-1',
        componentIndex: 1,
        paramIndex: 3,
        kind: 'number',
        value: 145,
      });
      const afterMidEdit = useAlbertStore.getState().clipEffectsState!.components[0].properties.find(
        (p) => p.paramIndex === 3,
      )!;
      expect(afterMidEdit.value).toBe(145);
      expect(afterMidEdit.keyframes).toHaveLength(3);
      expect(afterMidEdit.keyframes!.map((k) => k.value)).toEqual([100, 145, 185]);

      // 3. Auto frame-by-frame baking (samples: 0) uses clipEffectsState.ticksPerFrame (TPF_2997) -> 14 interior keys per 15-frame half-segment (29 total across 2 segments)
      await useAlbertStore.getState().applyCurveToTransformSegment({
        clipNodeId: 'clip-opt-1',
        controlId: 'scale',
        segmentIndex: 0,
        curve: CURVE_PRESETS.easeInOut.curve,
        samples: 0,
      });
      expect(applyBakedSpy).toHaveBeenCalledTimes(1);
      expect(applyBakedSpy.mock.calls[0][0].samples).toHaveLength(14);

      await new Promise((r) => setTimeout(r, 270));
    } finally {
      cepSpy.mockRestore();
      setParamSpy.mockRestore();
      applyBakedSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
    }
  });

  it('applies curves and clears applied curves down to 2 endpoints across multiple selected properties simultaneously', async () => {
    const TPF_30 = Math.round(TICKS_PER_SECOND / 30);
    const t0 = 0;
    const t1 = TPF_30 * 20;

    // Dense untracked Smoothify/external keys on Scale (to verify dense fallback) + clean 2-keyframe Position
    const denseScaleKeys = Array.from({ length: 21 }, (_, i) => ({
      ticks: String(t0 + TPF_30 * i),
      offsetRatio: i / 20,
      relSeconds: i / 30,
      value: 100 + i * 2,
      interp: 0,
    }));

    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const applyBakedSpy = vi.spyOn(cepBridge.hostApi, 'applyBakedCurve').mockImplementation(async (req) => ({
      ok: true,
      originalKeys: [
        { ticks: req.rangeStartTicks, value: req.paramIndex === 1 ? [0.5, 0.5] : 100, interp: 0 },
        { ticks: req.rangeEndTicks, value: req.paramIndex === 1 ? [0.7, 0.5] : 140, interp: 0 },
      ],
      bakedCount: 19,
      totalKeys: 21,
    }));
    const resetSegSpy = vi.spyOn(cepBridge.hostApi, 'resetCurveSegment').mockResolvedValue({
      ok: true,
      totalKeys: 2,
    });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-multi-1',
      clipName: 'Multi.mp4',
      trackLabel: 'V1',
      mediaType: 'video',
      durationSeconds: 2,
      fps: 30,
      ticksPerFrame: TPF_30,
      playheadRatio: 0.2,
      components: [
        {
          componentIndex: 1,
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          mediaType: 'video',
          isIntrinsic: false,
          properties: [
            {
              paramIndex: 1,
              displayName: 'Position',
              kind: 'point2d',
              value: [0.5, 0.5],
              isTimeVarying: true,
              keyCount: 2,
              keyframes: [
                { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
                { ticks: String(t1), offsetRatio: 1 / 3, relSeconds: 20 / 30, value: [0.7, 0.5], interp: 0 },
              ],
            },
            { paramIndex: 2, displayName: 'Uniform Scale', kind: 'boolean', value: true, isTimeVarying: false, keyCount: 0 },
            {
              paramIndex: 3,
              displayName: 'Scale Height',
              kind: 'number',
              value: 108,
              isTimeVarying: true,
              keyCount: denseScaleKeys.length,
              keyframes: denseScaleKeys,
            },
          ],
        },
      ],
    });
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-multi-1',
      clipName: 'Multi.mp4',
      fps: 30,
      ticksPerFrame: TPF_30,
      properties: [],
    });

    try {
      await useAlbertStore.getState().refreshClipEffects();

      // 1. Clear dense untracked Scale + unbaked Position via clearAppliedCurvesToEndpoints -> clears only Scale's 19 interior keys leaving strictly [t0, t1]
      await useAlbertStore.getState().clearAppliedCurvesToEndpoints({
        clipNodeId: 'clip-multi-1',
        targets: [
          { controlId: 'position', segmentIndex: 0 },
          { controlId: 'scale', segmentIndex: 0 },
        ],
      });
      expect(resetSegSpy).toHaveBeenCalledTimes(1);
      expect(resetSegSpy.mock.calls[0][0]).toMatchObject({
        clipNodeId: 'clip-multi-1',
        componentIndex: 1,
        paramIndex: 3,
        rangeStartTicks: String(t0),
        rangeEndTicks: String(t1),
        originalKeys: [
          { ticks: String(t0), value: 100, interp: 0 },
          { ticks: String(t1), value: 140, interp: 0 },
        ],
      });

      // 2. Replace Scale mock with 2 clean anchor keys, then apply curve to BOTH Position + Scale simultaneously
      const fx = useAlbertStore.getState().clipEffectsState!;
      fx.components[0].properties[2].keyframes = [
        { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
        { ticks: String(t1), offsetRatio: 1 / 3, relSeconds: 20 / 30, value: 140, interp: 0 },
      ];

      getEffectsSpy.mockResolvedValueOnce({
        ...fx,
        components: [
          {
            ...fx.components[0],
            properties: fx.components[0].properties,
          },
        ],
      });

      await useAlbertStore.getState().applyCurveToTransformTargets({
        clipNodeId: 'clip-multi-1',
        targets: [
          { controlId: 'position', segmentIndex: 0 },
          { controlId: 'scale', segmentIndex: 0 },
        ],
        curve: CURVE_PRESETS.snappy.curve,
        samples: 0,
      });

      expect(applyBakedSpy).toHaveBeenCalledTimes(2);
      expect(applyBakedSpy.mock.calls.map(([req]) => req.paramIndex)).toEqual([1, 3]);
      expect(useAlbertStore.getState().curveStatusReadout).toBe('baked / 2 props');
      expect(useAlbertStore.getState().curveMetaByClip['clip-multi-1:1:1']).toBeDefined();
      expect(useAlbertStore.getState().curveMetaByClip['clip-multi-1:1:3']).toBeDefined();

      // Note getEffectsSpy refreshed once at end (preserving anchors); now clear BOTH Position + Scale simultaneously via curveMeta
      resetSegSpy.mockClear();
      await useAlbertStore.getState().clearAppliedCurvesToEndpoints({
        clipNodeId: 'clip-multi-1',
        targets: [
          { controlId: 'position', segmentIndex: 0 },
          { controlId: 'scale', segmentIndex: 0 },
        ],
      });
      expect(resetSegSpy).toHaveBeenCalledTimes(2);
      expect(resetSegSpy.mock.calls.map(([req]) => req.paramIndex)).toEqual([1, 3]);
      expect(useAlbertStore.getState().curveStatusReadout).toBe('reset / 2 props');
      expect(useAlbertStore.getState().curveMetaByClip['clip-multi-1:1:1']).toBeUndefined();
      expect(useAlbertStore.getState().curveMetaByClip['clip-multi-1:1:3']).toBeUndefined();
    } finally {
      cepSpy.mockRestore();
      applyBakedSpy.mockRestore();
      resetSegSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
    }
  });

  it('erases sparse baked segment when segmentIndex points to an unbaked linear segment and refreshes after partial batch error', async () => {
    const TPF_30 = Math.round(TICKS_PER_SECOND / 30);
    const t0 = 0;
    const t1 = TPF_30 * 30;
    const tMid = TPF_30 * 60;
    const t2 = TPF_30 * 90;
    const seg1Key = makeCurveSegmentKey(String(t1), String(t2));
    const metaKeyPos = makeCurveMetaKey('clip-mixed-store', 1, 1);

    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const resetSegSpy = vi.spyOn(cepBridge.hostApi, 'resetCurveSegment').mockResolvedValue({
      ok: true,
      totalKeys: 3,
    });
    const applyBakedSpy = vi.spyOn(cepBridge.hostApi, 'applyBakedCurve');
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState');
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-mixed-store',
      clipName: 'MixedStore.mp4',
      fps: 30,
      ticksPerFrame: TPF_30,
      properties: [],
    });

    try {
      const mixedState = {
        hasSequence: true,
        clipNodeId: 'clip-mixed-store',
        clipName: 'MixedStore.mp4',
        trackLabel: 'V1',
        mediaType: 'video' as const,
        durationSeconds: 4,
        fps: 30,
        ticksPerFrame: TPF_30,
        playheadRatio: 0.1,
        components: [
          {
            componentIndex: 1,
            displayName: 'Transform',
            matchName: 'AE.ADBE Geometry2',
            mediaType: 'video' as const,
            isIntrinsic: false,
            properties: [
              {
                paramIndex: 1,
                displayName: 'Position',
                kind: 'point2d' as const,
                value: [0.5, 0.5],
                isTimeVarying: true,
                keyCount: 4,
                keyframes: [
                  { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
                  { ticks: String(t1), offsetRatio: 0.25, relSeconds: 1, value: [0.5, 0.5], interp: 0 },
                  { ticks: String(tMid), offsetRatio: 0.5, relSeconds: 2, value: [0.6, 0.5], interp: 0 },
                  { ticks: String(t2), offsetRatio: 0.75, relSeconds: 3, value: [0.7, 0.5], interp: 0 },
                ],
              },
              {
                paramIndex: 3,
                displayName: 'Scale Height',
                kind: 'number' as const,
                value: 100,
                isTimeVarying: true,
                keyCount: 2,
                keyframes: [
                  { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
                  { ticks: String(t1), offsetRatio: 0.25, relSeconds: 1, value: 140, interp: 0 },
                ],
              },
            ],
          },
        ],
      };

      getEffectsSpy.mockResolvedValue(mixedState);
      useAlbertStore.setState({
        selectedTransformByClip: { 'clip-mixed-store': 1 },
        errorMessage: null,
        clipEffectsState: mixedState,
        curveMetaByClip: {
          [metaKeyPos]: {
            key: metaKeyPos,
            clipNodeId: 'clip-mixed-store',
            componentIndex: 1,
            paramIndex: 1,
            anchors: [
              { ticks: String(t1), value: [0.5, 0.5], interp: 0 },
              { ticks: String(t2), value: [0.7, 0.5], interp: 0 },
            ],
            segments: {
              [seg1Key]: {
                startTicks: String(t1),
                endTicks: String(t2),
                curve: CURVE_PRESETS.easeInOut.curve,
                samples: 0,
                bakedSampleCount: 1,
                startValue: [0.5, 0.5],
                endValue: [0.7, 0.5],
              },
            },
            updatedAt: '2026-12-04T00:00:00.000Z',
          },
        },
      });

      // 1) Passing segmentIndex: 0 (unbaked seg 0) still finds and resets sparse-baked seg 1
      await useAlbertStore.getState().clearAppliedCurvesToEndpoints({
        clipNodeId: 'clip-mixed-store',
        targets: [{ controlId: 'position', segmentIndex: 0 }],
      });
      expect(resetSegSpy).toHaveBeenCalledTimes(1);
      expect(resetSegSpy.mock.calls[0][0]).toMatchObject({
        paramIndex: 1,
        rangeStartTicks: String(t1),
        rangeEndTicks: String(t2),
      });
      expect(useAlbertStore.getState().curveMetaByClip[metaKeyPos]).toBeUndefined();

      // 2) Partial batch error during applyCurveToTransformTargets refreshes clip state for target #1 while preserving target #2's errorMessage
      getEffectsSpy.mockClear();
      animSpy.mockClear();
      applyBakedSpy
        .mockResolvedValueOnce({
          ok: true,
          originalKeys: [
            { ticks: String(t0), value: [0.5, 0.5], interp: 0 },
            { ticks: String(t1), value: [0.5, 0.5], interp: 0 },
          ],
          bakedCount: 14,
          totalKeys: 16,
        })
        .mockRejectedValueOnce(new Error('Scale target busy'));

      await useAlbertStore.getState().applyCurveToTransformTargets({
        clipNodeId: 'clip-mixed-store',
        targets: [
          { controlId: 'position', segmentIndex: 0 },
          { controlId: 'scale', segmentIndex: 0 },
        ],
        curve: CURVE_PRESETS.easeInOut.curve,
        samples: 0,
      });

      expect(useAlbertStore.getState().errorMessage).toBe('Scale target busy');
      expect(useAlbertStore.getState().curveStatusReadout).toBe('baked / 16 keys');
      expect(getEffectsSpy).toHaveBeenCalled();
      expect(animSpy).toHaveBeenCalled();
    } finally {
      useAlbertStore.setState({ errorMessage: null });
      cepSpy.mockRestore();
      resetSegSpy.mockRestore();
      applyBakedSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
    }
  });

  it('resetCurvesTransformEffect resets all modified/animated Transform params, clears curveMetaByClip, and preserves Motion/other effects', async () => {
    const env = createTempConfigSpies();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const setParamSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockResolvedValue({ ok: true });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState');
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-reset-all',
      clipName: 'Reset.mp4',
      fps: 30,
      ticksPerFrame: TPF_30,
      properties: [],
    });

    try {
      const t0 = 0;
      const t1 = TPF_30 * 30;
      const metaKey = makeCurveMetaKey('clip-reset-all', 1, 3);
      const scaleMeta: CurveSegmentMetaRecord = {
        key: metaKey,
        clipNodeId: 'clip-reset-all',
        componentIndex: 1,
        paramIndex: 3,
        anchors: [
          { ticks: String(t0), value: 120, interp: 0 },
          { ticks: String(t1), value: 180, interp: 0 },
        ],
        segments: {
          [makeCurveSegmentKey(t0, t1)]: {
            startTicks: String(t0),
            endTicks: String(t1),
            curve: CURVE_PRESETS.snappy.curve,
            samples: 0,
            bakedSampleCount: 29,
            startValue: 120,
            endValue: 180,
          },
        },
        updatedAt: '2026-12-04T00:00:00.000Z',
      };
      env.tmpCfg.upsertCurveSegmentMeta(scaleMeta);

      const cleanTransform = createTransformComponent(1);
      const dirtyTransform = createTransformComponent(1, {
        uniformScale: false,
        scaleValue: 165,
        scaleKeyframes: [
          { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 120, interp: 0 },
          { ticks: String(t1), offsetRatio: 1, relSeconds: 1, value: 180, interp: 0 },
        ],
        posKeyframes: [
          { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: [0.3, 0.4], interp: 0 },
          { ticks: String(t1), offsetRatio: 1, relSeconds: 1, value: [0.7, 0.6], interp: 0 },
        ],
        rotValue: 25,
        opacityValue: 75,
      });

      const initialEffectsState: ClipEffectsSelectionState = {
        hasSequence: true,
        clipNodeId: 'clip-reset-all',
        clipName: 'Reset.mp4',
        trackLabel: 'V1',
        mediaType: 'video',
        durationSeconds: 2,
        fps: 30,
        playheadRatio: 0.5,
        components: [
          {
            componentIndex: 0,
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            mediaType: 'video',
            isIntrinsic: true,
            properties: [
              { paramIndex: 1, displayName: 'Scale', kind: 'number', value: 150, isTimeVarying: false, keyCount: 0 },
            ],
          },
          dirtyTransform,
        ],
      };

      const refreshedState: ClipEffectsSelectionState = {
        ...initialEffectsState,
        components: [initialEffectsState.components[0], cleanTransform],
      };
      getEffectsSpy.mockResolvedValue(refreshedState);

      useAlbertStore.setState({
        selectedTransformByClip: { 'clip-reset-all': 1 },
        curveMetaByClip: { [metaKey]: scaleMeta },
        clipEffectsState: initialEffectsState,
        errorMessage: null,
      });

      await useAlbertStore.getState().resetCurvesTransformEffect({
        clipNodeId: 'clip-reset-all',
        componentIndex: 1,
      });

      // Uniform Scale [2] must be reset BEFORE Scale Height [3], animated props clear timeVarying + value
      const uniformSetCallIdx = setParamSpy.mock.calls.findIndex(
        (c) => c[0].paramIndex === 2 && c[0].value === true,
      );
      const scaleClearTvIdx = setParamSpy.mock.calls.findIndex(
        (c) => c[0].paramIndex === 3 && c[0].setTimeVarying === false,
      );
      const scaleResetValIdx = setParamSpy.mock.calls.findIndex(
        (c) => c[0].paramIndex === 3 && c[0].value === 100,
      );
      expect(uniformSetCallIdx).toBeGreaterThanOrEqual(0);
      expect(scaleClearTvIdx).toBeGreaterThan(uniformSetCallIdx);
      expect(scaleResetValIdx).toBeGreaterThan(scaleClearTvIdx);

      expect(setParamSpy.mock.calls.some((c) => c[0].paramIndex === 1 && c[0].setTimeVarying === false)).toBe(true);
      expect(setParamSpy.mock.calls.some((c) => c[0].paramIndex === 1 && Array.isArray(c[0].value))).toBe(true);
      expect(setParamSpy.mock.calls.some((c) => c[0].paramIndex === 7 && c[0].value === 0)).toBe(true);
      expect(setParamSpy.mock.calls.some((c) => c[0].paramIndex === 8 && c[0].value === 100)).toBe(true);
      // Intrinsic Motion (componentIndex 0) must never be touched
      expect(setParamSpy.mock.calls.every((c) => c[0].componentIndex === 1)).toBe(true);

      expect(useAlbertStore.getState().curveMetaByClip[metaKey]).toBeUndefined();
      expect(env.tmpCfg.getCurveSegmentMetaMap()[metaKey]).toBeUndefined();
      expect(useAlbertStore.getState().curveStatusReadout).toBe('reset / Transform');
      expect(getEffectsSpy).toHaveBeenCalledTimes(1);
      expect(animSpy).toHaveBeenCalledTimes(1);

      // 2. When Uniform Scale is false and Scale Width [4] is dirty/animated, Scale Width resets BEFORE Uniform Scale = true
      setParamSpy.mockClear();
      const nonUniformDirty = createTransformComponent(1, {
        uniformScale: false,
        scaleValue: 150,
      });
      nonUniformDirty.properties = nonUniformDirty.properties.map((p) =>
        p.paramIndex === 4
          ? {
              ...p,
              value: 175,
              isTimeVarying: true,
              keyCount: 2,
              keyframes: [
                { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
                { ticks: String(t1), offsetRatio: 1, relSeconds: 1, value: 175, interp: 0 },
              ],
            }
          : p,
      );
      useAlbertStore.setState({
        clipEffectsState: {
          ...initialEffectsState,
          components: [initialEffectsState.components[0], nonUniformDirty],
        },
      });
      await useAlbertStore.getState().resetCurvesTransformEffect({
        clipNodeId: 'clip-reset-all',
        componentIndex: 1,
      });
      const swValIdx = setParamSpy.mock.calls.findIndex(
        (c) => c[0].paramIndex === 4 && c[0].value === 100,
      );
      const uniTrueIdx = setParamSpy.mock.calls.findIndex(
        (c) => c[0].paramIndex === 2 && c[0].value === true,
      );
      expect(swValIdx).toBeGreaterThanOrEqual(0);
      expect(uniTrueIdx).toBeGreaterThan(swValIdx);

      // 3. When Uniform Scale is true and Scale Width has no keyframes, locked Scale Width is skipped
      setParamSpy.mockClear();
      const lockedUniform = createTransformComponent(1, {
        uniformScale: true,
        scaleValue: 140,
      });
      lockedUniform.properties = lockedUniform.properties.map((p) =>
        p.paramIndex === 4 ? { ...p, value: 140 } : p,
      );
      useAlbertStore.setState({
        clipEffectsState: {
          ...initialEffectsState,
          components: [initialEffectsState.components[0], lockedUniform],
        },
      });
      await useAlbertStore.getState().resetCurvesTransformEffect({
        clipNodeId: 'clip-reset-all',
        componentIndex: 1,
      });
      expect(setParamSpy.mock.calls.some((c) => c[0].paramIndex === 4)).toBe(false);

      // 4. Host failure preserves curveMetaByClip for un-reset params, sets errorMessage, and refreshes host state
      env.tmpCfg.upsertCurveSegmentMeta(scaleMeta);
      useAlbertStore.setState({
        curveMetaByClip: { [metaKey]: scaleMeta },
        clipEffectsState: {
          ...initialEffectsState,
          components: [initialEffectsState.components[0], dirtyTransform],
        },
        errorMessage: null,
      });
      setParamSpy.mockRejectedValueOnce(new Error('Premiere host busy'));
      getEffectsSpy.mockResolvedValueOnce({
        ...initialEffectsState,
        components: [initialEffectsState.components[0], dirtyTransform],
      });

      await useAlbertStore.getState().resetCurvesTransformEffect({
        clipNodeId: 'clip-reset-all',
        componentIndex: 1,
      });
      expect(useAlbertStore.getState().errorMessage).toBe('Premiere host busy');
      expect(useAlbertStore.getState().curveMetaByClip[metaKey]).toEqual(scaleMeta);
      expect(env.tmpCfg.getCurveSegmentMetaMap()[metaKey]).toEqual(scaleMeta);
    } finally {
      useAlbertStore.setState({ errorMessage: null });
      cepSpy.mockRestore();
      setParamSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
      env.cleanup();
    }
  });

  it('applyCurveToTransformTargets re-bakes untracked 32-key dense Smoothify runs simultaneously across Position and Scale', async () => {
    const env = createTempConfigSpies();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);

    const tpf = Math.round(TICKS_PER_SECOND / 30);
    const makeDenseKeys = (isPoint: boolean) =>
      Array.from({ length: 32 }, (_, i) => ({
        ticks: String(tpf * i),
        offsetRatio: i / 120,
        relSeconds: i / 30,
        value: isPoint ? [0.5 + i * 0.005, 0.5] : 100 + i * 2,
        interp: 0,
      }));

    let posKeys = makeDenseKeys(true);
    let scaleKeys = makeDenseKeys(false);

    const buildEffectsState = (): ClipEffectsSelectionState => ({
      hasSequence: true,
      clipNodeId: 'clip-smooth-multi',
      clipName: 'Zoom',
      trackLabel: 'V2',
      mediaType: 'video',
      durationSeconds: 4,
      fps: 30,
      ticksPerFrame: tpf,
      playheadRatio: 0.05,
      components: [
        {
          componentIndex: 1,
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          mediaType: 'video',
          isIntrinsic: false,
          properties: [
            {
              paramIndex: 1,
              displayName: 'Position',
              kind: 'point2d',
              value: [0.58, 0.5],
              isTimeVarying: true,
              keyCount: posKeys.length,
              keyframes: posKeys,
            },
            {
              paramIndex: 3,
              displayName: 'Scale Height',
              kind: 'number',
              value: 132,
              isTimeVarying: true,
              keyCount: scaleKeys.length,
              keyframes: scaleKeys,
            },
          ],
        },
      ],
    });

    const applyBakedSpy = vi
      .spyOn(cepBridge.hostApi, 'applyBakedCurve')
      .mockImplementation(async (req) => {
        const updateFn = (keys: typeof posKeys) => {
          const first = keys[0];
          const last = keys[keys.length - 1];
          return [
            first,
            ...req.samples.map((s) => ({
              ticks: String(s.ticks),
              offsetRatio: Number(s.ticks) / (4 * TICKS_PER_SECOND),
              relSeconds: Number(s.ticks) / TICKS_PER_SECOND,
              value: s.value as number | number[],
              interp: 0,
            })),
            last,
          ];
        };
        if (req.paramIndex === 1) {
          posKeys = updateFn(posKeys);
        } else if (req.paramIndex === 3) {
          scaleKeys = updateFn(scaleKeys);
        }
        return {
          ok: true,
          originalKeys: [
            { ticks: req.rangeStartTicks, value: req.paramIndex === 1 ? [0.5, 0.5] : 100, interp: 0 },
            { ticks: req.rangeEndTicks, value: req.paramIndex === 1 ? [0.655, 0.5] : 162, interp: 0 },
          ],
          bakedCount: req.samples.length,
          totalKeys: req.samples.length + 2,
        };
      });
    const getEffectsSpy = vi
      .spyOn(cepBridge.hostApi, 'getClipEffectsState')
      .mockImplementation(async () => buildEffectsState());
    const animSpy = vi
      .spyOn(cepBridge.hostApi, 'getAnimatedProperties')
      .mockResolvedValue({
        hasSequence: true,
        clipNodeId: 'clip-smooth-multi',
        clipName: 'Zoom',
        fps: 30,
        ticksPerFrame: tpf,
        properties: [],
      });

    try {
      useAlbertStore.setState({
        clipEffectsState: buildEffectsState(),
        curveMetaByClip: {},
      });

      await useAlbertStore.getState().applyCurveToTransformTargets({
        clipNodeId: 'clip-smooth-multi',
        componentIndex: 1,
        targets: [
          { controlId: 'position', paramIndex: 1, kind: 'point2d', segmentIndex: 0 },
          { controlId: 'scale', paramIndex: 3, kind: 'number', segmentIndex: 0 },
        ],
        curve: CURVE_PRESETS.overshoot.curve,
        samples: 0,
      });

      expect(applyBakedSpy).toHaveBeenCalledTimes(2);
      expect(applyBakedSpy.mock.calls.map(([req]) => req.paramIndex)).toEqual([1, 3]);
      for (const [req] of applyBakedSpy.mock.calls) {
        expect(req.rangeStartTicks).toBe('0');
        expect(req.rangeEndTicks).toBe(String(tpf * 31));
        expect(req.samples.length).toBeGreaterThanOrEqual(25);
      }

      const metaMap = useAlbertStore.getState().curveMetaByClip;
      const segKey = makeCurveSegmentKey('0', String(tpf * 31));
      expect(metaMap['clip-smooth-multi:1:1']?.segments[segKey]?.curve).toEqual(
        CURVE_PRESETS.overshoot.curve,
      );
      expect(metaMap['clip-smooth-multi:1:3']?.segments[segKey]?.curve).toEqual(
        CURVE_PRESETS.overshoot.curve,
      );
      expect(useAlbertStore.getState().curveStatusReadout).toBe('baked / 2 props');
    } finally {
      useAlbertStore.setState({
        clipEffectsState: null,
        curveMetaByClip: {},
        curveStatusReadout: null,
        errorMessage: null,
      });
      cepSpy.mockRestore();
      applyBakedSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
      env.cleanup();
    }
  });

  it('preserves adjacent Albert-tracked curve when clearing an isExternalDense Smoothify segment, and cleans dense samples when moving or removing its endpoint', async () => {
    const env = createTempConfigSpies();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const tpf = Math.round(TICKS_PER_SECOND / 30);

    // Segment 0: Albert-tracked curve on frames 0..10
    const albertCurve = CURVE_PRESETS.easeOut.curve;
    const albertSegKey = makeCurveSegmentKey('0', String(tpf * 10));
    const albertSamples = bakeCurveSegment({
      startTicks: 0,
      endTicks: tpf * 10,
      startValue: 100,
      endValue: 130,
      curve: albertCurve,
      samples: 8,
      ticksPerFrame: tpf,
    }).map((s) => ({
      ticks: String(s.ticks),
      offsetRatio: Number(s.ticks) / (4 * TICKS_PER_SECOND),
      relSeconds: Number(s.ticks) / TICKS_PER_SECOND,
      value: s.value,
      interp: 0,
    }));
    const metaKey = makeCurveMetaKey('clip-mixed-dense', 1, 3);
    const existingMeta: CurveSegmentMetaRecord = {
      key: metaKey,
      clipNodeId: 'clip-mixed-dense',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: '0', value: 100, interp: 0 },
        { ticks: String(tpf * 10), value: 130, interp: 0 },
      ],
      segments: {
        [albertSegKey]: {
          startTicks: '0',
          endTicks: String(tpf * 10),
          curve: albertCurve,
          samples: 8,
          bakedSampleCount: albertSamples.length,
          startValue: 100,
          endValue: 130,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };
    env.tmpCfg.upsertCurveSegmentMeta(existingMeta);

    // Segment 1 (frames 10..60) is sparse unbaked; Segment 2 (frames 60..71) is untracked Smoothify dense (12 keys)
    const denseSmoothKeys = Array.from({ length: 12 }, (_, i) => ({
      ticks: String(tpf * (60 + i)),
      offsetRatio: (60 + i) / 120,
      relSeconds: (60 + i) / 30,
      value: 130 + i * 3,
      interp: 0,
    }));

    const mixedState: ClipEffectsSelectionState = {
      hasSequence: true,
      clipNodeId: 'clip-mixed-dense',
      clipName: 'MixedDense.mp4',
      trackLabel: 'V1',
      mediaType: 'video',
      durationSeconds: 4,
      fps: 30,
      ticksPerFrame: tpf,
      playheadRatio: 0.05,
      components: [
        {
          componentIndex: 1,
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          mediaType: 'video',
          isIntrinsic: false,
          properties: [
            {
              paramIndex: 3,
              displayName: 'Scale Height',
              kind: 'number',
              value: 163,
              isTimeVarying: true,
              keyCount: 2 + albertSamples.length + denseSmoothKeys.length,
              keyframes: [
                { ticks: '0', offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
                ...albertSamples,
                { ticks: String(tpf * 10), offsetRatio: 10 / 120, relSeconds: 10 / 30, value: 130, interp: 0 },
                ...denseSmoothKeys,
              ],
            },
          ],
        },
      ],
    };

    const resetSegSpy = vi.spyOn(cepBridge.hostApi, 'resetCurveSegment').mockResolvedValue({
      ok: true,
      totalKeys: 4,
    });
    const moveKfSpy = vi.spyOn(cepBridge.hostApi, 'moveClipEffectKeyframe').mockResolvedValue({
      ok: true,
      ticks: String(tpf * 75),
      offsetRatio: 0.65,
    });
    const removeKfSpy = vi.spyOn(cepBridge.hostApi, 'removeClipEffectKeyframe').mockResolvedValue({
      ok: true,
      removedCount: 11,
      remainingKeys: 2,
    });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue(mixedState);
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-mixed-dense',
      clipName: 'MixedDense.mp4',
      fps: 30,
      ticksPerFrame: tpf,
      properties: [],
    });

    try {
      useAlbertStore.setState({
        clipEffectsState: mixedState,
        curveMetaByClip: { [metaKey]: existingMeta },
      });

      // 1. Clearing segmentIndex 2 (Smoothify burst f60..f71 while playhead sits in segment 0) resets ONLY f60..f71 and keeps Albert seg 0!
      await useAlbertStore.getState().clearAppliedCurvesToEndpoints({
        clipNodeId: 'clip-mixed-dense',
        componentIndex: 1,
        targets: [{ controlId: 'scale', paramIndex: 3, segmentIndex: 2 }],
      });
      expect(resetSegSpy).toHaveBeenCalledTimes(1);
      expect(resetSegSpy.mock.calls[0][0]).toMatchObject({
        rangeStartTicks: String(tpf * 60),
        rangeEndTicks: String(tpf * 71),
      });
      expect(useAlbertStore.getState().curveMetaByClip[metaKey]?.segments[albertSegKey]).toBeDefined();

      // 2. Moving endpoint keyframe f71 of the Smoothify dense segment clears f60..f71 interior keys via resetCurveSegment first
      resetSegSpy.mockClear();
      await useAlbertStore.getState().moveCurvesTransformKeyframe({
        clipNodeId: 'clip-mixed-dense',
        componentIndex: 1,
        paramIndex: 3,
        kind: 'number',
        oldTicks: String(tpf * 71),
        newOffsetRatio: 0.65,
      });
      expect(resetSegSpy).toHaveBeenCalledTimes(1);
      expect(resetSegSpy.mock.calls[0][0]).toMatchObject({
        rangeStartTicks: String(tpf * 60),
        rangeEndTicks: String(tpf * 71),
      });
      expect(moveKfSpy).toHaveBeenCalledTimes(1);

      // 3. Removing endpoint keyframe f60 of the Smoothify dense segment passes clearRangeStartTicks/clearRangeEndTicks to avoid orphan samples
      await useAlbertStore.getState().removeCurvesTransformKeyframe({
        clipNodeId: 'clip-mixed-dense',
        componentIndex: 1,
        paramIndex: 3,
        ticks: String(tpf * 60),
      });
      expect(removeKfSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ticks: String(tpf * 60),
          clearRangeStartTicks: String(tpf * 60),
          clearRangeEndTicks: String(tpf * 71),
        }),
      );
    } finally {
      useAlbertStore.setState({
        clipEffectsState: null,
        curveMetaByClip: {},
        curveStatusReadout: null,
        errorMessage: null,
      });
      cepSpy.mockRestore();
      resetSegSpy.mockRestore();
      moveKfSpy.mockRestore();
      removeKfSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
      env.cleanup();
    }
  });

  it('coordinates single shared 600ms clip-effects host poll across multiple panes and executes workspace commands cleanly', async () => {
    vi.useFakeTimers();
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const getEffectsSpy = vi
      .spyOn(cepBridge.hostApi, 'getClipEffectsState')
      .mockResolvedValue({
        hasSequence: false,
        clipNodeId: null,
        clipName: null,
        mediaType: null,
        durationSeconds: 0,
        fps: 30,
        components: [],
      });

    try {
      // Mount Effects + Curves simultaneously -> only ONE immediate refresh and ONE 600ms poll timer
      const unsubEffects = useAlbertStore.getState().registerClipEffectsSync();
      const unsubCurves = useAlbertStore.getState().registerClipEffectsSync();
      expect(getEffectsSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(620);
      expect(getEffectsSpy).toHaveBeenCalledTimes(2);

      // Unmounting only one keeps shared timer alive
      unsubEffects();
      await vi.advanceTimersByTimeAsync(620);
      expect(getEffectsSpy).toHaveBeenCalledTimes(3);

      // Unmounting the final subscriber stops polling completely
      unsubCurves();
      await vi.advanceTimersByTimeAsync(1240);
      expect(getEffectsSpy).toHaveBeenCalledTimes(3);

      // Execute workspace commands cleanly via store
      useAlbertStore.getState().setWorkspace(createSinglePaneWorkspace('browse'));
      expect(useAlbertStore.getState().executeWorkspaceCommand({ type: 'split', direction: 'horizontal', placement: 'after', module: 'curves' })).toBe(true);
      expect(getGroupOrder(useAlbertStore.getState().workspace.root)).toHaveLength(2);
      expect(useAlbertStore.getState().activeTab).toBe('curves');

      useAlbertStore.getState().focusOrOpenModuleInWorkspace('browse');
      expect(useAlbertStore.getState().activeTab).toBe('browse');

      useAlbertStore.getState().applyBuiltinWorkspacePreset('effects-curves');
      const fxGroups = getGroupOrder(useAlbertStore.getState().workspace.root);
      expect(fxGroups.map((g) => useAlbertStore.getState().workspace.tabsById[g.activeTabId].module)).toEqual([
        'effects',
        'curves',
      ]);

      useAlbertStore.getState().applyBuiltinWorkspacePreset('controls-curves');
      expect(useAlbertStore.getState().activeTab).toBe('curves');
      useAlbertStore.getState().setActiveTab('controls');
      expect(useAlbertStore.getState().activeTab).toBe('controls');
      // Default split from effects opens controls side-by-side
      useAlbertStore.getState().setWorkspace(createSinglePaneWorkspace('effects'));
      expect(
        useAlbertStore.getState().executeWorkspaceCommand({
          type: 'split',
          direction: 'horizontal',
          placement: 'after',
        }),
      ).toBe(true);
      expect(useAlbertStore.getState().activeTab).toBe('controls');

      expect(useAlbertStore.getState().saveCustomWorkspacePreset('Meu FX+Curves')).toBe(true);
      expect(useAlbertStore.getState().workspacePresets[0].name).toBe('Meu FX+Curves');
    } finally {
      useAlbertStore.setState({
        workspace: createSinglePaneWorkspace('browse'),
        activeTab: 'browse',
        workspacePresets: [],
      });
      cepSpy.mockRestore();
      getEffectsSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('batch-removes Effect Controls & Curves keyframes and resets animated Motion / Effect parameters to original values', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const removeKfSpy = vi.spyOn(cepBridge.hostApi, 'removeClipEffectKeyframe').mockResolvedValue({
      ok: true,
      removedCount: 2,
      remainingKeys: 0,
    });
    const setParamSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockResolvedValue({ ok: true });
    const resetCompSpy = vi.spyOn(cepBridge.hostApi, 'resetClipEffectComponent').mockResolvedValue({
      ok: true,
      resetCount: 2,
    });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-fix-1',
      clipName: 'Shot.mp4',
      trackLabel: 'V1',
      mediaType: 'video',
      durationSeconds: 3,
      fps: 30,
      playheadRatio: 0.25,
      components: [],
    });
    const animSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-fix-1',
      clipName: 'Shot.mp4',
      fps: 30,
      ticksPerFrame: Math.round(TICKS_PER_SECOND / 30),
      properties: [],
    });

    try {
      const sampleState: ClipEffectsSelectionState = {
        hasSequence: true,
        clipNodeId: 'clip-fix-1',
        clipName: 'Shot.mp4',
        trackLabel: 'V1',
        mediaType: 'video',
        durationSeconds: 3,
        fps: 30,
        playheadRatio: 0.25,
        components: [
          {
            componentIndex: 0,
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            mediaType: 'video',
            isIntrinsic: true,
            properties: [
              {
                paramIndex: 0,
                displayName: 'Position',
                kind: 'point2d',
                value: [0.75, 0.2],
                isTimeVarying: true,
                keyCount: 2,
                keyframes: [
                  { ticks: '0', offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
                  { ticks: '254016000000', offsetRatio: 0.33, relSeconds: 1, value: [0.75, 0.2], interp: 0 },
                ],
              },
              {
                paramIndex: 1,
                displayName: 'Scale',
                kind: 'number',
                value: 145,
                isTimeVarying: false,
                keyCount: 0,
              },
            ],
          },
          {
            componentIndex: 1,
            displayName: 'Transform',
            matchName: 'AE.ADBE Geometry2',
            mediaType: 'video',
            isIntrinsic: false,
            properties: [
              { paramIndex: 2, displayName: 'Uniform Scale', kind: 'boolean', value: false, isTimeVarying: false, keyCount: 0 },
              {
                paramIndex: 3,
                displayName: 'Scale Height',
                kind: 'number',
                value: 160,
                isTimeVarying: true,
                keyCount: 2,
                keyframes: [
                  { ticks: '0', offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
                  { ticks: '254016000000', offsetRatio: 0.33, relSeconds: 1, value: 160, interp: 0 },
                ],
              },
              { paramIndex: 4, displayName: 'Scale Width', kind: 'number', value: 80, isTimeVarying: false, keyCount: 0 },
            ],
          },
        ],
      };

      useAlbertStore.setState({
        clipEffectsState: sampleState,
        selectedTransformByClip: { 'clip-fix-1': 1 },
        errorMessage: null,
      });

      // 1. Batch keyframe deletion sends ONE ticksList call per (componentIndex, paramIndex)
      await useAlbertStore.getState().removeClipEffectKeyframes([
        { clipNodeId: 'clip-fix-1', componentIndex: 0, paramIndex: 0, ticks: '0' },
        { clipNodeId: 'clip-fix-1', componentIndex: 0, paramIndex: 0, ticks: '254016000000' },
      ]);
      expect(removeKfSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-fix-1',
        componentIndex: 0,
        paramIndex: 0,
        ticksList: ['0', '254016000000'],
      });

      // 2. Single-param reset on animated Motion Position clears keyframes AND restores [0.5, 0.5]
      useAlbertStore.setState({ clipEffectsState: sampleState });
      await useAlbertStore.getState().resetClipEffectParam({
        clipNodeId: 'clip-fix-1',
        componentIndex: 0,
        paramIndex: 0,
      });
      expect(setParamSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-fix-1',
        componentIndex: 0,
        paramIndex: 0,
        kind: 'point2d',
        setTimeVarying: false,
        value: [0.5, 0.5],
      });

      // 3. Component reset on Motion passes clean Motion defaults atomically
      useAlbertStore.setState({ clipEffectsState: sampleState });
      await useAlbertStore.getState().resetClipEffectComponent({
        clipNodeId: 'clip-fix-1',
        componentIndex: 0,
      });
      expect(resetCompSpy).toHaveBeenCalledWith({
        clipNodeId: 'clip-fix-1',
        componentIndex: 0,
        params: [
          { paramIndex: 0, kind: 'point2d', value: [0.5, 0.5] },
          { paramIndex: 1, kind: 'number', value: 100 },
        ],
      });

      // 4. Curves row reset on animated Scale (while Uniform Scale is false) resets Scale Width -> Uniform Scale -> Scale Height
      useAlbertStore.setState({ clipEffectsState: sampleState });
      setParamSpy.mockClear();
      await useAlbertStore.getState().setCurvesTransformParam({
        clipNodeId: 'clip-fix-1',
        controlId: 'scale',
        setTimeVarying: false,
        value: 100,
      });
      const callParams = setParamSpy.mock.calls.map((c) => c[0]);
      expect(callParams[0]).toMatchObject({ paramIndex: 4, value: 100 });
      expect(callParams[1]).toMatchObject({ paramIndex: 2, value: true });
      expect(callParams[2]).toMatchObject({ paramIndex: 3, setTimeVarying: false, value: 100 });
    } finally {
      useAlbertStore.setState({ clipEffectsState: null, selectedTransformByClip: {}, errorMessage: null });
      cepSpy.mockRestore();
      removeKfSpy.mockRestore();
      setParamSpy.mockRestore();
      resetCompSpy.mockRestore();
      getEffectsSpy.mockRestore();
      animSpy.mockRestore();
    }
  });

  it('saves Plates with Plates folder default and manages Folio notebook notes, trash undo, and Etiquette prefs', async () => {
    const os = await import('node:os');
    const fs = await import('node:fs');
    const path = await import('node:path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-store-efp-'));

    try {
      // 1. Catalog preset defaults to Plates folderPath
      const savedPlate = await useAlbertStore
        .getState()
        .saveCatalogEffectsPreset('Glow Plate', [{ name: 'S_Glow', kind: 'videoEffect' }]);
      expect(savedPlate).toBe(true);
      const latestPlate = useAlbertStore
        .getState()
        .albertEffectPresets.find((p) => p.name === 'Glow Plate');
      expect(latestPlate?.folderPath).toBe('Plates');

      // 2. Folio store integration: set project dir via folioProjectState -> create, save, toggle task, trash & undo
      const prprojPath = path.join(tmpDir, 'Film', 'Cut.prproj');
      fs.mkdirSync(path.dirname(prprojPath), { recursive: true });
      useAlbertStore.setState({
        folioScope: 'project',
        folioProjectState: {
          hasProject: true,
          projectPath: prprojPath,
          projectName: 'Cut',
          activeSequence: { id: 's1', name: 'Main Cut' },
        },
      });
      await useAlbertStore.getState().refreshFolioWorkspace({ preserveActive: false });
      expect(useAlbertStore.getState().folioUnsavedProject).toBe(false);
      expect(useAlbertStore.getState().folioNotebookDir).toBe(
        path.join(tmpDir, 'Film', 'Folio', 'Cut'),
      );

      const createdNote = useAlbertStore.getState().createFolioNote('Checklist Audio');
      expect(createdNote).toBeTruthy();
      useAlbertStore.getState().saveFolioActiveNote('# Checklist Audio\n- [ ] Etiquette nas falas\n');
      expect(useAlbertStore.getState().folioActiveNote?.todoOpenCount).toBe(1);

      useAlbertStore.getState().toggleFolioTask(createdNote!.file, 1, true);
      expect(useAlbertStore.getState().folioActiveNote?.todoDoneCount).toBe(1);

      useAlbertStore.getState().trashFolioNote(createdNote!.file);
      expect(useAlbertStore.getState().folioNotes).toHaveLength(0);
      expect(useAlbertStore.getState().folioTrashToast?.originalFile).toBe(createdNote!.file);

      useAlbertStore.getState().undoFolioTrash();
      expect(useAlbertStore.getState().folioNotes).toHaveLength(1);

      // 3. Etiquette prefs update cleanly in-memory/config
      useAlbertStore.getState().updateEtiquettePrefs({ targetDb: -16, mode: 'replace' });
      expect(useAlbertStore.getState().etiquettePrefs.targetDb).toBe(-16);
      expect(useAlbertStore.getState().etiquettePrefs.mode).toBe('replace');
    } finally {
      useAlbertStore.setState({
        albertEffectPresets: [],
        folioNotebookDir: null,
        folioNotes: [],
        folioActiveNote: null,
        folioTrashToast: null,
        folioProjectState: null,
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('refreshes stale Dropdown definitions with empty options and resolves .aegraphic fallback when unindexed', async () => {
    const os = await import('node:os');
    const fs = await import('node:fs');
    const path = await import('node:path');
    const JSZip = (await import('jszip')).default;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-dd-'));

    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    const prevAppData = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = tmpDir;

    try {
      // Write a real .mogrt with menucontent
      const mogrtPath = path.join(tmpDir, 'BadgeTest.mogrt');
      const mZip = new JSZip();
      mZip.file(
        'definition.json',
        JSON.stringify({
          capsuleID: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
          capsuleName: 'BadgeTest',
          clientControls: [
            {
              id: 'dd1',
              type: 13,
              uiName: { strDB: [{ localeString: 'en_US', str: 'Badge do Membro' }] },
              value: 2,
              menucontent: [
                { strDB: [{ localeString: 'en_US', str: 'Novo membro' }] },
                { strDB: [{ localeString: 'en_US', str: '1 mês' }] },
                { strDB: [{ localeString: 'en_US', str: '2 meses' }] },
              ],
            },
          ],
        }),
      );
      fs.writeFileSync(mogrtPath, await mZip.generateAsync({ type: 'nodebuffer' }));

      // Stale v1 cached definition with options: []
      const staleDef: MogrtDefinition = {
        key: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        capsuleId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        capsuleName: 'BadgeTest',
        sourcePath: mogrtPath,
        width: 1920,
        height: 1080,
        durationSeconds: 4,
        frameRate: 30,
        hasAudio: false,
        usedFonts: [],
        hasThumbPng: false,
        hasThumbMp4: false,
        controls: [
          {
            id: 'dd1',
            index: 0,
            type: MogrtControlType.Dropdown,
            name: 'Badge do Membro',
            defaultValue: 1,
            options: [],
          },
        ],
      };

      const selSpy = vi.spyOn(cepBridge.hostApi, 'getSelectionState').mockResolvedValue({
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
            clipNodeId: 'clip-dd',
            clipName: 'Renamed Timeline Clip',
            mediaPath: path.join(
              tmpDir,
              'Motion Graphics Template Media',
              'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
              'BadgeTest (Copy).aegraphic',
            ),
            projectItemName: 'BadgeTest (Copy).aegraphic',
            startSeconds: 0,
            endSeconds: 4,
            durationSeconds: 4,
            trackIndex: 0,
            clipIndex: 0,
            params: [
              { index: 0, displayName: 'Badge do Membro', value: 2, isColor: false, isTextJson: false },
            ],
          },
        ],
      });

      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      useAlbertStore.setState({
        definitions: { [staleDef.capsuleId]: staleDef },
        items: [],
      });

      await useAlbertStore.getState().refreshSelection();
      const ddNode = useAlbertStore
        .getState()
        .propertyTree[0]?.children.find((c) => c.name === 'Badge do Membro');
      expect(ddNode?.controlType).toBe(MogrtControlType.Dropdown);
      expect(ddNode?.options).toEqual(['Novo membro', '1 mês', '2 meses']);
      expect(ddNode?.value).toBe(3);

      // 2. Completely unindexed MOGRT whose .aegraphic exists on disk: fallback parses CCtl dropdowns directly
      const aeDir = path.join(
        tmpDir,
        'Motion Graphics Template Media',
        'bbbbbbbb-cccc-dddd-eeee-ffffffffffff',
      );
      fs.mkdirSync(aeDir, { recursive: true });
      const aePath = path.join(aeDir, 'UnindexedBadge.aegraphic');
      const outerSample =
        'G:\\(a)Premiere - MOGRT - Organizados (06-04)\\MOGRT\\YouTube Comments\\Pergunta de Membro - Diolinux.mogrt';
      if (fs.existsSync(outerSample)) {
        const outerZip = await JSZip.loadAsync(fs.readFileSync(outerSample));
        fs.writeFileSync(aePath, await outerZip.file('project.aegraphic')!.async('nodebuffer'));
        selSpy.mockResolvedValueOnce({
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
              clipNodeId: 'clip-unindexed',
              clipName: 'Custom Renamed',
              mediaPath: aePath,
              projectItemName: 'UnindexedBadge.aegraphic',
              startSeconds: 0,
              endSeconds: 4,
              durationSeconds: 4,
              trackIndex: 0,
              clipIndex: 0,
              params: [
                { index: 0, displayName: 'Badge do Membro', value: 2, isColor: false, isTextJson: false },
              ],
            },
          ],
        });
        useAlbertStore.setState({ definitions: {}, items: [] });
        await useAlbertStore.getState().refreshSelection();
        const unindexedNode = useAlbertStore
          .getState()
          .propertyTree[0]?.children.find((c) => c.name === 'Badge do Membro');
        expect(unindexedNode?.controlType).toBe(MogrtControlType.Dropdown);
        expect(unindexedNode?.options?.slice(0, 3)).toEqual(['Novo membro', '1 mês', '2 meses']);
        expect(unindexedNode?.value).toBe(3);
      }

      selSpy.mockRestore();
    } finally {
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      process.env.LOCALAPPDATA = prevAppData;
      useAlbertStore.setState({ definitions: {}, propertyTree: [], selectionRaw: null });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('forwards dropdownParamNames from enriched propertyTree when applying Edit presets', async () => {
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    const applyPresetSpy = vi.spyOn(cepBridge.hostApi, 'applyPreset').mockResolvedValue({ ok: true });
    const refreshSelSpy = vi
      .spyOn(useAlbertStore.getState(), 'refreshSelection')
      .mockResolvedValue();

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      useAlbertStore.setState({
        propertyTree: [
          {
            id: 'node-badge',
            kind: 'property',
            name: 'Badge do Membro',
            rawDisplayName: 'Badge do Membro',
            paramIndex: 0,
            controlType: MogrtControlType.Dropdown,
            options: ['Novo membro', '1 mês', '2 meses'],
            value: 3,
            children: [],
          },
          {
            id: 'node-size',
            kind: 'property',
            name: 'Fonte Max',
            paramIndex: 1,
            controlType: MogrtControlType.Slider,
            value: 72,
            children: [],
          },
        ],
      });

      await useAlbertStore.getState().applyPreset({
        id: 'preset-dd-1',
        name: 'Membro 2 meses',
        templateKey: 'cap-diolinux',
        createdAt: new Date().toISOString(),
        valuesByParamName: { 'Badge do Membro': 2, 'Fonte Max': 64 },
      });

      expect(applyPresetSpy).toHaveBeenCalledTimes(1);
      expect(applyPresetSpy).toHaveBeenCalledWith({
        valuesByParamName: { 'Badge do Membro': 2, 'Fonte Max': 64 },
        dropdownParamNames: ['Badge do Membro'],
      });
    } finally {
      applyPresetSpy.mockRestore();
      refreshSelSpy.mockRestore();
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      useAlbertStore.setState({ propertyTree: [] });
    }
  });
});

describe('useAlbertStore Etapa 4 Valet, Trays & Updater Actions', () => {
  beforeEach(() => {
    useAlbertStore.setState((s) => ({
      config: { ...s.config, language: 'pt-BR' },
    }));
    cepBridge.setCepBridgeLanguage('pt-BR');
  });

  it('loads/creates/edits Valet profiles and runs adj-layer, freeze-frame shift, and tray actions', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-valet-store-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    process.env.LOCALAPPDATA = tmpDir;

    const snapSpy = vi.spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo').mockResolvedValue({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-valet-1',
      sequenceName: 'Main 1080p',
      width: 1920,
      height: 1080,
      frameRate: 30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: true,
      selectedCount: 1,
      projectPath: path.join(tmpDir, 'ProjetoTeste.prproj'),
    });
    const execToolSpy = vi.spyOn(cepBridge.hostApi, 'executeValetTool').mockResolvedValue({
      ok: true,
      toolId: 'adj-layer',
      data: { trackIndex: 1 },
    });
    const ensureSynthSpy = vi.spyOn(valetPrprojBuilder, 'ensureSyntheticMediaPrprojFile');
    const copyClipSpy = vi
      .spyOn(clipboardImageBridge, 'copyPngToClipboard')
      .mockResolvedValue({ ok: true });
    const insertTraySpy = vi.spyOn(cepBridge.hostApi, 'insertTraySelection').mockResolvedValue({
      ok: true,
      mode: 'insert',
      insertedCount: 1,
    });

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();
      st.loadValetProfiles();
      expect(useAlbertStore.getState().valetProfiles.length).toBeGreaterThan(0);

      const customProfile = st.createValetProfile('Youtube Cut');
      expect(customProfile?.name).toBe('Youtube Cut');

      st.upsertValetButton({
        id: 'btn-custom-1',
        order: 0,
        normal: {
          label: 'Ajuste',
          iconType: 'lucide',
          iconValue: 'Layers',
          action: { kind: 'tool', toolId: 'adj-layer' },
        },
        shift: {
          label: 'Congelar Clip',
          iconType: 'badge',
          iconValue: 'FRZ',
          action: { kind: 'tool', toolId: 'freeze-frame', variant: 'shift' },
        },
      });
      expect(
        useAlbertStore
          .getState()
          .valetProfiles.find((p) => p.id === customProfile!.id)
          ?.buttons.some((b) => b.id === 'btn-custom-1'),
      ).toBe(true);

      await st.runValetSlotAction({ kind: 'tool', toolId: 'adj-layer' }, 'Ajuste');
      expect(ensureSynthSpy).toHaveBeenCalledTimes(1);
      expect(execToolSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          toolId: 'adj-layer',
          syntheticPrprojPath: expect.stringContaining('.prproj'),
        }),
      );

      const exportedPng = path.join(tmpDir, 'freeze.png');
      fs.writeFileSync(exportedPng, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      execToolSpy.mockResolvedValueOnce({
        ok: true,
        toolId: 'freeze-frame',
        data: { pngPath: exportedPng, clipboardOnly: true },
      });
      await st.runValetSlotAction({ kind: 'tool', toolId: 'freeze-frame', variant: 'shift' });
      expect(copyClipSpy).toHaveBeenCalledWith(exportedPng);

      // Trays capture + insert + duplicate + delete
      const captureSpy = vi.spyOn(cepBridge.hostApi, 'captureTraySelection').mockResolvedValue({
        ok: true,
        capture: {
          id: 'tray-intro-1',
          name: 'Tray Intro',
          folder: 'Intros',
          host: 'PPRO',
          totalDurationTicks: String(TICKS_PER_SECOND * 2),
          videoClipCount: 1,
          audioClipCount: 0,
          savedStartTicks: '0',
          defaultInsertOptions: {
            action: 'insert',
            alignAt: 'playhead',
            durationMode: 'saved',
            trackPlacement: 'relative',
            collisionMode: 'stack-up',
          },
          clips: [
            {
              id: 'clip-1',
              clipName: 'Ajuste',
              kind: 'adjustment',
              isAudio: false,
              startOffsetTicks: '0',
              durationTicks: String(TICKS_PER_SECOND * 2),
              inPointTicks: '0',
              outPointTicks: String(TICKS_PER_SECOND * 2),
              videoTrackOffset: 0,
              audioTrackOffset: 0,
              syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
              effects: [],
            },
          ],
        },
      });

      const captured = await st.captureTrayFromTimeline({ name: 'Tray Intro', folder: 'Intros' });
      expect(captured?.id).toBe('tray-intro-1');
      expect(useAlbertStore.getState().traysItems.some((t) => t.id === 'tray-intro-1')).toBe(true);

      await st.runValetSlotAction({ kind: 'tray', trayId: 'tray-intro-1', mode: 'insert' });
      expect(insertTraySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          syntheticPathsByKey: expect.objectContaining({
            'clip-1': expect.stringContaining('.prproj'),
          }),
        }),
      );

      st.duplicateTrayItem('tray-intro-1');
      expect(useAlbertStore.getState().traysItems.length).toBeGreaterThanOrEqual(2);
      st.deleteTrayItem('tray-intro-1');
      expect(useAlbertStore.getState().traysItems.some((t) => t.id === 'tray-intro-1')).toBe(false);

      // Updater store state check
      const checkSpy = vi.spyOn(updaterStore, 'checkRemoteManifest').mockResolvedValue({
        hasUpdate: true,
        currentVersion: '1.0.0',
        manifest: {
          version: '1.1.0',
          releasedAt: '2026-12-05T12:00:00Z',
          notes: ['Novo Valet'],
          packageUrl: 'https://github.com/willzmkv/Albert/releases/download/v1.1.0/Albert-1.1.0.zip',
          sha256: 'a'.repeat(64),
        },
      });
      await st.checkForAlbertUpdates();
      expect(useAlbertStore.getState().updaterState.availableManifest?.version).toBe('1.1.0');
      st.dismissUpdaterBanner();
      expect(useAlbertStore.getState().updaterState.availableManifest).toBeNull();
      checkSpy.mockRestore();
      captureSpy.mockRestore();
    } finally {
      snapSpy.mockRestore();
      execToolSpy.mockRestore();
      ensureSynthSpy.mockRestore();
      copyClipSpy.mockRestore();
      insertTraySpy.mockRestore();
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('insertTrayItem pre-packages .aegraphic clips, passes aegraphicMediaPath, and surfaces traysError / traysWarning', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-trays-insert-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    process.env.LOCALAPPDATA = tmpDir;

    const simpleAePath = path.join(tmpDir, 'Simple Shapes 1 (4004ab0a).aegraphic');
    const mapAePath = path.join(tmpDir, 'Map - Random Rotating Stripes (ae64f693).aegraphic');
    const packagedSimplePath = path.join(tmpDir, 'cache', 'mogrts', 'simple.mogrt');
    const packagedMapPath = path.join(tmpDir, 'cache', 'mogrts', 'map.mogrt');

    const tray: TrayItem = {
      id: 'tray-ac-1',
      name: 'AC Transition',
      folder: 'Transições',
      host: 'PPRO',
      createdAt: '2026-12-05T12:00:00Z',
      updatedAt: '2026-12-05T12:00:00Z',
      totalDurationTicks: String(Math.round(TICKS_PER_SECOND * 0.5)),
      videoClipCount: 2,
      audioClipCount: 0,
      savedStartTicks: '0',
      transitionCutOffsetTicks: String(Math.round(TICKS_PER_SECOND * 0.25)),
      defaultInsertOptions: {
        action: 'insert',
        alignAt: 'transition-cut',
        durationMode: 'saved',
        trackPlacement: 'relative',
        collisionMode: 'stack-up',
      },
      clips: [
        {
          id: 'clip-simple',
          clipName: 'Simple Shapes 1 (4004ab0a)',
          kind: 'mogrt',
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(Math.round(TICKS_PER_SECOND * 0.5)),
          inPointTicks: '0',
          outPointTicks: String(Math.round(TICKS_PER_SECOND * 0.5)),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mogrtPath: simpleAePath,
          effects: [],
        },
        {
          id: 'clip-map',
          clipName: 'Map - Random Rotating Stripes (ae64f693)',
          kind: 'mogrt',
          isAudio: false,
          isAdjustmentLayer: true,
          startOffsetTicks: '0',
          durationTicks: String(Math.round(TICKS_PER_SECOND * 0.5)),
          inPointTicks: '0',
          outPointTicks: String(Math.round(TICKS_PER_SECOND * 0.5)),
          videoTrackOffset: 1,
          audioTrackOffset: 0,
          mogrtPath: mapAePath,
          syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
          effects: [],
        },
      ],
    };

    const snapSpy = vi.spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo').mockResolvedValue({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-ac-1',
      sequenceName: '4K Sequence',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: path.join(tmpDir, 'Proj.prproj'),
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    });
    const pkgSpy = vi
      .spyOn(mogrtPackager, 'ensurePackagedMogrtFromAegraphic')
      .mockImplementation(async (_cacheDir, opts) =>
        opts.aegraphicPath === simpleAePath ? packagedSimplePath : packagedMapPath,
      );
    const synthSpy = vi.spyOn(valetPrprojBuilder, 'ensureSyntheticMediaPrprojFile');
    const planSpy = vi
      .spyOn(cepBridge.hostApi, 'resolveTrayPlacementPlan')
      .mockResolvedValue({ ok: false });
    const csPingSpy = vi
      .spyOn(controlSurfaceClient, 'pingControlSurface')
      .mockResolvedValue({ ok: true, transportAvailable: true });
    const insertSpy = vi.spyOn(cepBridge.hostApi, 'insertTraySelection');

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();

      // 1. Zero inserted clips -> traysError with warnings/skippedClips details and no status success
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'insert',
        insertedCount: 0,
        skippedClips: ['Simple Shapes 1 (4004ab0a)'],
        warnings: ['Arquivo .aegraphic não aceito diretamente'],
      });
      await st.insertTrayItem(tray);

      expect(pkgSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          aegraphicPath: simpleAePath,
          clipName: 'Simple Shapes 1 (4004ab0a)',
          width: 3840,
          height: 2160,
          frameRate: 29.97,
          durationSeconds: expect.closeTo(0.5, 4),
        }),
      );
      expect(synthSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          kind: 'adjustment',
          width: 3840,
          height: 2160,
          aegraphicMediaPath: simpleAePath,
          isAdjustmentLayer: false,
        }),
      );
      expect(synthSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          kind: 'adjustment',
          width: 3840,
          height: 2160,
          aegraphicMediaPath: mapAePath,
          isAdjustmentLayer: true,
        }),
      );
      expect(synthSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          kind: 'adjustment',
          width: 3840,
          height: 2160,
          isAdjustmentLayer: true,
        }),
      );
      const mapFallbackCall = synthSpy.mock.calls.find(
        ([, specArg]) =>
          specArg.name === 'Map - Random Rotating Stripes (ae64f693)' &&
          specArg.aegraphicMediaPath === undefined,
      );
      expect(mapFallbackCall).toBeTruthy();
      expect(insertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          packagedMogrtPathsByKey: {
            'clip-simple': packagedSimplePath,
            'clip-map': packagedMapPath,
          },
          syntheticPathsByKey: {
            'clip-simple': expect.stringMatching(/[/\\]aegraphic-3840x2160-.*-adj0\.prproj$/),
            'clip-map': expect.stringMatching(/[/\\]aegraphic-3840x2160-.*-aeg[0-9a-f]{12}-adj1\.prproj$/),
            'adjfallback:clip-map': expect.stringMatching(/[/\\]adjustment-3840x2160-.*-adj.*\.prproj$/),
          },
        }),
      );
      expect(insertSpy.mock.calls[0][0].syntheticPathsByKey?.['adjfallback:clip-map']).not.toMatch(
        /-aeg[0-9a-f]{12}/,
      );
      expect(useAlbertStore.getState().traysStatus).toBeNull();
      expect(useAlbertStore.getState().traysWarning).toBeNull();
      expect(useAlbertStore.getState().traysError).toContain('Arquivo .aegraphic não aceito diretamente');
      expect(useAlbertStore.getState().traysError).toContain('Simple Shapes 1 (4004ab0a)');

      // 2. Partial success with warnings -> traysWarning populated and traysError null
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'insert',
        insertedCount: 1,
        skippedClips: ['Map - Random Rotating Stripes (ae64f693)'],
        warnings: ['Fallback parcial aplicado'],
      });
      await st.insertTrayItem(tray);
      expect(useAlbertStore.getState().traysError).toBeNull();
      expect(useAlbertStore.getState().traysWarning).toBe('Fallback parcial aplicado');
      expect(useAlbertStore.getState().traysStatus).toContain('1 clipe(s)');

      // 3. Zero applied clips in apply mode -> traysError populated
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'apply',
        appliedClips: 0,
        skippedClips: ['Clipe selecionado'],
        warnings: ['Nenhum efeito compatível'],
      });
      await st.insertTrayItem(tray, { action: 'apply' });
      expect(useAlbertStore.getState().traysStatus).toBeNull();
      expect(useAlbertStore.getState().traysError).toContain('Nenhum efeito compatível');

      st.clearTraysFeedback();
      expect(useAlbertStore.getState().traysError).toBeNull();
      expect(useAlbertStore.getState().traysWarning).toBeNull();
      expect(useAlbertStore.getState().traysStatus).toBeNull();

      // 4. Partial success with skippedClips and no host warnings -> Ignorados warning
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'insert',
        insertedCount: 1,
        skippedClips: ['Map - Random Rotating Stripes (ae64f693)'],
        warnings: [],
      });
      await st.insertTrayItem(tray);
      expect(useAlbertStore.getState().traysError).toBeNull();
      expect(useAlbertStore.getState().traysWarning).toBe(
        'Ignorados: Map - Random Rotating Stripes (ae64f693)',
      );

      // 5. Fallback to clip.syntheticSpec width/height when getSequenceSnapshotInfo fails or omits dimensions
      pkgSpy.mockClear();
      snapSpy.mockRejectedValueOnce(new Error('No active sequence'));
      insertSpy.mockResolvedValueOnce({ ok: true, mode: 'insert', insertedCount: 2, warnings: [] });
      await st.insertTrayItem(tray);
      expect(pkgSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          aegraphicPath: mapAePath,
          width: 3840,
          height: 2160,
        }),
      );

      pkgSpy.mockClear();
      snapSpy.mockResolvedValueOnce({
        hasProject: true,
        hasSequence: false,
        sequenceID: null,
        sequenceName: null,
        width: undefined as unknown as number,
        height: undefined as unknown as number,
        frameRate: 29.97,
        pixelAspectNum: 1,
        pixelAspectDen: 1,
        projectPath: null,
        playheadTicks: '0',
        playheadSeconds: 0,
        hasSelection: false,
        selectedCount: 0,
      });
      insertSpy.mockResolvedValueOnce({ ok: true, mode: 'insert', insertedCount: 2, warnings: [] });
      await st.insertTrayItem(tray);
      expect(pkgSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          aegraphicPath: mapAePath,
          width: 3840,
          height: 2160,
          frameRate: 29.97,
        }),
      );
    } finally {
      snapSpy.mockRestore();
      pkgSpy.mockRestore();
      synthSpy.mockRestore();
      planSpy.mockRestore();
      csPingSpy.mockRestore();
      insertSpy.mockRestore();
      useAlbertStore.setState({
        traysError: null,
        traysWarning: null,
        traysStatus: null,
        traysBusy: false,
      });
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('prepareTrayBricksDrag and finishTrayBricksDrop manage .albertbricks lifecycle, droppedInsideAlbert, dropped:false, and insertedCount:0', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-trays-dnd-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    const prevConfig = useAlbertStore.getState().config;
    process.env.LOCALAPPDATA = tmpDir;

    const aePath = path.join(tmpDir, 'Whoosh.aegraphic');
    const packagedPath = path.join(tmpDir, 'cache', 'mogrts', 'whoosh.mogrt');
    const tray: TrayItem = {
      id: 'tray-dnd-1',
      name: 'Whoosh Cut',
      folder: 'SFX',
      host: 'PPRO',
      createdAt: '2026-12-05T12:00:00Z',
      updatedAt: '2026-12-05T12:00:00Z',
      totalDurationTicks: String(TICKS_PER_SECOND),
      videoClipCount: 1,
      audioClipCount: 1,
      savedStartTicks: '0',
      defaultInsertOptions: {
        action: 'insert',
        alignAt: 'transition-cut',
        durationMode: 'saved',
        trackPlacement: 'relative',
        collisionMode: 'stack-up',
      },
      clips: [
        {
          id: 'c-vid',
          clipName: 'Whoosh Visual',
          kind: 'mogrt',
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(TICKS_PER_SECOND),
          inPointTicks: '0',
          outPointTicks: String(TICKS_PER_SECOND),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mogrtPath: aePath,
          effects: [],
        },
        {
          id: 'c-aud',
          clipName: 'Whoosh.wav',
          kind: 'audio',
          isAudio: true,
          startOffsetTicks: '0',
          durationTicks: String(TICKS_PER_SECOND),
          inPointTicks: '0',
          outPointTicks: String(TICKS_PER_SECOND),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mediaPath: path.join(tmpDir, 'Whoosh.wav'),
          effects: [],
        },
      ],
    };

    const snapSpy = vi.spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo').mockResolvedValue({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-dnd-1',
      sequenceName: 'Main',
      width: 1920,
      height: 1080,
      frameRate: 30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: path.join(tmpDir, 'Proj.prproj'),
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    });
    const pkgSpy = vi
      .spyOn(mogrtPackager, 'ensurePackagedMogrtFromAegraphic')
      .mockResolvedValue(packagedPath);
    const dropSpy = vi.spyOn(cepBridge.hostApi, 'dropBricksTray');

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();

      // Disabled when bricksEnabled is false
      useAlbertStore.setState({ config: { ...prevConfig, bricksEnabled: false } });
      expect(st.prepareTrayBricksDrag(tray)).toBeNull();

      // Enabled: creates an .albertbricks file as long as the Tray (1 s at 30 fps) with hasVideo/hasAudio
      useAlbertStore.setState({ config: { ...prevConfig, bricksEnabled: true, includeAudioOnInsert: true } });
      const bricks1 = st.prepareTrayBricksDrag(tray);
      expect(bricks1).toBeTruthy();
      expect(fs.existsSync(bricks1!)).toBe(true);
      const parsed1 = JSON.parse(fs.readFileSync(bricks1!, 'utf8')) as {
        streams: Array<{ hasVideo: boolean; hasAudio: boolean; videoFrameCount: number }>;
      };
      expect(parsed1.streams[0]).toMatchObject({
        hasVideo: true,
        hasAudio: true,
        videoFrameCount: 30,
      });

      // "With Audio" off: neither the placeholder nor the Tray that goes to Premiere has sound
      useAlbertStore.setState({ config: { ...prevConfig, bricksEnabled: true, includeAudioOnInsert: false } });
      const silent = st.prepareTrayBricksDrag(tray)!;
      expect(JSON.parse(fs.readFileSync(silent, 'utf8')).streams[0]).toMatchObject({ hasVideo: true, hasAudio: false });
      dropSpy.mockResolvedValueOnce({ ok: true, dropped: false, insertedCount: 0, skippedClips: [], warnings: [] });
      await st.finishTrayBricksDrop({ tray, tempBricksPath: silent, droppedInsideAlbert: false });
      const sent = dropSpy.mock.calls[0][0];
      expect(sent.tray!.clips.map((c) => c.id)).toEqual(['c-vid']);
      expect(sent.fullLengthBlock).toBe(true);
      expect(tray.clips).toHaveLength(2);
      const onlySound = { ...tray, clips: [tray.clips[1]] };
      expect(trayForInsert(onlySound, false)).toBe(onlySound);
      dropSpy.mockClear();
      useAlbertStore.setState({ config: { ...prevConfig, bricksEnabled: true, includeAudioOnInsert: true } });

      // 1. droppedInsideAlbert: skips hostApi.dropBricksTray and cleans temp file
      await st.finishTrayBricksDrop({
        tray,
        tempBricksPath: bricks1,
        droppedInsideAlbert: true,
      });
      expect(dropSpy).not.toHaveBeenCalled();
      expect(fs.existsSync(bricks1!)).toBe(false);

      // 2. dropped: false -> no error set, temp file cleaned
      const bricks2 = st.prepareTrayBricksDrag(tray)!;
      dropSpy.mockResolvedValueOnce({
        ok: true,
        dropped: false,
        insertedCount: 0,
        skippedClips: [],
        warnings: [],
      });
      await st.finishTrayBricksDrop({
        tray,
        tempBricksPath: bricks2,
        droppedInsideAlbert: false,
      });
      expect(dropSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          packagedMogrtPathsByKey: { 'c-vid': packagedPath },
        }),
      );
      expect(useAlbertStore.getState().traysError).toBeNull();
      expect(fs.existsSync(bricks2)).toBe(false);

      // 3. dropped: true, insertedCount: 0 -> traysError populated and temp file cleaned
      const bricks3 = st.prepareTrayBricksDrag(tray)!;
      dropSpy.mockResolvedValueOnce({
        ok: true,
        dropped: true,
        mode: 'insert',
        insertedCount: 0,
        skippedClips: ['Whoosh Visual'],
        warnings: ['Alvo bloqueado'],
      });
      await st.finishTrayBricksDrop({
        tray,
        tempBricksPath: bricks3,
        droppedInsideAlbert: false,
      });
      expect(useAlbertStore.getState().traysStatus).toBeNull();
      expect(useAlbertStore.getState().traysError).toContain('Alvo bloqueado');
      expect(useAlbertStore.getState().traysError).toContain('Whoosh Visual');
      expect(fs.existsSync(bricks3)).toBe(false);
    } finally {
      snapSpy.mockRestore();
      pkgSpy.mockRestore();
      dropSpy.mockRestore();
      useAlbertStore.setState({
        config: prevConfig,
        traysError: null,
        traysWarning: null,
        traysStatus: null,
        traysBusy: false,
      });
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('captureTrayFromTimeline preserves host-detected transition-cut alignAt without forcing defaultInsertOptions.alignAt', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-trays-cap-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    process.env.LOCALAPPDATA = tmpDir;

    const captureSpy = vi.spyOn(cepBridge.hostApi, 'captureTraySelection').mockResolvedValue({
      ok: true,
      capture: {
        id: 'tray-cap-cut',
        name: 'AC Cut Capture',
        folder: 'Transições',
        host: 'PPRO',
        totalDurationTicks: String(TICKS_PER_SECOND),
        transitionCutOffsetTicks: String(TICKS_PER_SECOND / 2),
        videoClipCount: 1,
        audioClipCount: 0,
        savedStartTicks: '0',
        defaultInsertOptions: {
          action: 'insert',
          alignAt: 'transition-cut',
          durationMode: 'saved',
          trackPlacement: 'relative',
          collisionMode: 'stack-up',
        },
        clips: [
          {
            id: 'clip-cap-1',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(TICKS_PER_SECOND),
            inPointTicks: '0',
            outPointTicks: String(TICKS_PER_SECOND),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: path.join(tmpDir, 'Map.aegraphic'),
            syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
            effects: [],
          },
        ],
      },
    });

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();
      const captured = await st.captureTrayFromTimeline({
        name: 'AC Cut Capture',
        folder: 'Transições',
        includeEffects: true,
      });

      expect(captureSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.stringMatching(/^tray-/),
          name: 'AC Cut Capture',
          folder: 'Transições',
          includeEffects: true,
        }),
      );
      expect(captureSpy.mock.calls[0][0]?.defaultInsertOptions).toBeUndefined();
      expect(captured?.defaultInsertOptions.alignAt).toBe('transition-cut');
      expect(captured?.transitionCutOffsetTicks).toBe(String(TICKS_PER_SECOND / 2));
      expect(
        useAlbertStore.getState().traysItems.find((t) => t.id === 'tray-cap-cut')?.clips[0]
          .isAdjustmentLayer,
      ).toBe(true);
    } finally {
      captureSpy.mockRestore();
      useAlbertStore.setState({
        traysError: null,
        traysWarning: null,
        traysStatus: null,
        traysBusy: false,
      });
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('guards null snapshots, unsafe clip IDs, mediaPath .aegraphic fallback, synthetic errors, empty bricks drag, and Valet tray error propagation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-trays-edges-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    const prevConfig = useAlbertStore.getState().config;
    const prevTraysItems = useAlbertStore.getState().traysItems;
    process.env.LOCALAPPDATA = tmpDir;

    const mediaAePath = path.join(tmpDir, 'FallbackMedia.aegraphic');
    const packagedMediaMogrt = path.join(tmpDir, 'cache', 'mogrts', 'fallback.mogrt');

    const tray: TrayItem = {
      id: 'tray-edge-1',
      name: 'Edge Tray',
      folder: 'Geral',
      host: 'PPRO',
      createdAt: '2026-12-05T12:00:00Z',
      updatedAt: '2026-12-05T12:00:00Z',
      totalDurationTicks: String(TICKS_PER_SECOND),
      videoClipCount: 2,
      audioClipCount: 0,
      savedStartTicks: '0',
      defaultInsertOptions: {
        action: 'insert',
        alignAt: 'playhead',
        durationMode: 'saved',
        trackPlacement: 'relative',
        collisionMode: 'stack-up',
      },
      clips: [
        {
          id: '__proto__',
          clipName: 'Unsafe Key',
          kind: 'mogrt',
          isAudio: false,
          isAdjustmentLayer: true,
          startOffsetTicks: '0',
          durationTicks: String(TICKS_PER_SECOND),
          inPointTicks: '0',
          outPointTicks: String(TICKS_PER_SECOND),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mogrtPath: path.join(tmpDir, 'Unsafe.aegraphic'),
          syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
          effects: [],
        },
        {
          id: 'safe-adj',
          clipName: 'Broken Synth',
          kind: 'adjustment',
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(TICKS_PER_SECOND),
          inPointTicks: '0',
          outPointTicks: String(TICKS_PER_SECOND),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          syntheticSpec: { kind: 'adjustment', width: 1280, height: 720 },
          effects: [],
        },
        {
          id: 'safe-media-ae',
          clipName: 'Media AE Clip',
          kind: 'mogrt',
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(TICKS_PER_SECOND),
          inPointTicks: '0',
          outPointTicks: String(TICKS_PER_SECOND),
          videoTrackOffset: 1,
          audioTrackOffset: 0,
          mogrtPath: '   ',
          mediaPath: mediaAePath,
          syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
          effects: [],
        },
      ],
    };

    const snapSpy = vi
      .spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo')
      .mockResolvedValue(null as unknown as cepBridge.SequenceSnapshotInfo);
    const synthSpy = vi
      .spyOn(valetPrprojBuilder, 'ensureSyntheticMediaPrprojFile')
      .mockImplementation(() => {
        throw new Error('disk full');
      });
    const pkgSpy = vi
      .spyOn(mogrtPackager, 'ensurePackagedMogrtFromAegraphic')
      .mockResolvedValue(packagedMediaMogrt);
    const planSpy = vi
      .spyOn(cepBridge.hostApi, 'resolveTrayPlacementPlan')
      .mockResolvedValue({ ok: false });
    const csPingSpy = vi
      .spyOn(controlSurfaceClient, 'pingControlSurface')
      .mockResolvedValue({ ok: true, transportAvailable: true });
    const insertSpy = vi.spyOn(cepBridge.hostApi, 'insertTraySelection');

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();

      // 1. Null snapshot + unsafe __proto__ filtered + mediaPath fallback + synthetic error caught & surfaced when !res.ok
      insertSpy.mockResolvedValueOnce({
        ok: false,
        insertedCount: 0,
        skippedClips: [],
        warnings: [],
      });
      await st.insertTrayItem(tray);

      expect(pkgSpy).toHaveBeenCalledTimes(1);
      expect(pkgSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          aegraphicPath: mediaAePath,
          width: 1920,
          height: 1080,
        }),
      );
      const sentPayload = insertSpy.mock.calls[0][0];
      expect(sentPayload.syntheticPathsByKey).toBeUndefined();
      expect(sentPayload.packagedMogrtPathsByKey).toEqual({
        'safe-media-ae': packagedMediaMogrt,
      });
      expect(Object.prototype.hasOwnProperty.call(sentPayload.packagedMogrtPathsByKey, '__proto__')).toBe(
        false,
      );
      expect(useAlbertStore.getState().traysError).toContain('Falha ao preparar mídia sintética');
      expect(useAlbertStore.getState().traysError).toContain('disk full');

      // 2. prepareTrayBricksDrag returns null when tray has 0V / 0A clips even with bricksEnabled
      useAlbertStore.setState({ config: { ...prevConfig, bricksEnabled: true } });
      expect(
        st.prepareTrayBricksDrag({
          ...tray,
          videoClipCount: 0,
          audioClipCount: 0,
          clips: [],
        }),
      ).toBeNull();

      // 3. runValetSlotAction (tray) propagates traysError to valetError and errorMessage
      useAlbertStore.setState({
        traysItems: [tray],
        valetStatus: null,
        valetError: null,
        errorMessage: null,
      });
      synthSpy.mockReturnValue(path.join(tmpDir, 'ok.prproj'));
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'insert',
        insertedCount: 0,
        skippedClips: ['Media AE Clip'],
        warnings: ['Sequência inativa'],
      });
      await st.runValetSlotAction({ kind: 'tray', trayId: 'tray-edge-1' }, 'Atalho Tray');

      expect(useAlbertStore.getState().valetStatus).toBeNull();
      expect(useAlbertStore.getState().valetError).toContain('Sequência inativa');
      expect(useAlbertStore.getState().errorMessage).toContain('Sequência inativa');
    } finally {
      snapSpy.mockRestore();
      synthSpy.mockRestore();
      pkgSpy.mockRestore();
      planSpy.mockRestore();
      csPingSpy.mockRestore();
      insertSpy.mockRestore();
      useAlbertStore.setState({
        config: prevConfig,
        traysItems: prevTraysItems,
        traysError: null,
        traysWarning: null,
        traysStatus: null,
        traysBusy: false,
        valetStatus: null,
        valetError: null,
        errorMessage: null,
      });
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('generates distinct IDs across Tray captures, exports/imports Valet profiles with BOM & active config persistence, validates .prfpset imports, and surfaces errors without Node', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-phase2-save-import-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    const prevConfig = useAlbertStore.getState().config;
    process.env.LOCALAPPDATA = tmpDir;

    const snapSpy = vi.spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo').mockResolvedValue({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-p2',
      sequenceName: 'Main',
      width: 1920,
      height: 1080,
      frameRate: 30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: path.join(tmpDir, 'Project.prproj'),
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    });
    const captureSpy = vi.spyOn(cepBridge.hostApi, 'captureTraySelection');
    const pickPrfSpy = vi.spyOn(cepBridge, 'pickPrfpsetFileDialog');

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();
      st.updateConfig({ language: 'pt-BR' });
      await st.refreshTrays();
      st.loadValetProfiles();

      // 1. Consecutive captures that receive legacy fixed id 'tray-capture' get distinct IDs instead of overwriting
      captureSpy
        .mockResolvedValueOnce({
          ok: true,
          capture: {
            id: 'tray-capture',
            name: 'First Capture',
            folder: 'Geral',
            host: 'PPRO',
            totalDurationTicks: String(TICKS_PER_SECOND),
            videoClipCount: 1,
            audioClipCount: 0,
            savedStartTicks: '0',
            defaultInsertOptions: {
              action: 'insert',
              alignAt: 'playhead',
              durationMode: 'saved',
              trackPlacement: 'relative',
              collisionMode: 'stack-up',
            },
            clips: [],
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          capture: {
            id: 'tray-capture',
            name: 'Second Capture',
            folder: 'Geral',
            host: 'PPRO',
            totalDurationTicks: String(TICKS_PER_SECOND),
            videoClipCount: 1,
            audioClipCount: 0,
            savedStartTicks: '0',
            defaultInsertOptions: {
              action: 'insert',
              alignAt: 'playhead',
              durationMode: 'saved',
              trackPlacement: 'relative',
              collisionMode: 'stack-up',
            },
            clips: [],
          },
        });

      const cap1 = await st.captureTrayFromTimeline({ name: 'First Capture' });
      const cap2 = await st.captureTrayFromTimeline({ name: 'Second Capture' });
      expect(cap1?.id).toBeTruthy();
      expect(cap2?.id).toBeTruthy();
      expect(cap1?.id).not.toBe('tray-capture');
      expect(cap2?.id).not.toBe('tray-capture');
      expect(cap1?.id).not.toBe(cap2?.id);
      expect(useAlbertStore.getState().traysItems.filter((t) => t.id === cap1?.id || t.id === cap2?.id)).toHaveLength(2);

      // 2. Valet atomic export + BOM-prefixed import updates activeValetProfileId in config.json
      const createdProf = st.createValetProfile('Export Me');
      expect(createdProf).toBeTruthy();
      const exportPath = path.join(tmpDir, 'nested', 'dir', 'exported.valet.json');
      const writtenPath = st.exportValetProfileToFile(createdProf!.id, exportPath);
      expect(writtenPath).toBe(exportPath);
      expect(fs.existsSync(exportPath)).toBe(true);

      const exportedRaw = fs.readFileSync(exportPath, 'utf8');
      const parsedEnvelope = JSON.parse(exportedRaw) as {
        version: number;
        kind: string;
        profile: { id: string; name: string };
      };
      parsedEnvelope.profile.name = 'Imported With BOM';
      const bomPath = path.join(tmpDir, 'bom-import.valet.json');
      fs.writeFileSync(bomPath, '\uFEFF' + JSON.stringify(parsedEnvelope), 'utf8');

      await st.importValetProfileFromFile(bomPath);
      expect(useAlbertStore.getState().valetError).toBeNull();
      const importedId = useAlbertStore.getState().activeValetProfileId;
      expect(useAlbertStore.getState().config.activeValetProfileId).toBe(importedId);
      const persistedCfg = new ConfigStore({ dataDir: path.join(tmpDir, 'Albert') }).loadConfig();
      expect(persistedCfg.activeValetProfileId).toBe(importedId);

      // 2b. Trays rename/folder update, atomic export, and BOM-prefixed import
      st.updateTrayItem({
        ...cap1!,
        name: 'Renamed Capture',
        folder: 'Transitions/Fast',
        updatedAt: new Date().toISOString(),
      });
      const updatedTray = useAlbertStore.getState().traysItems.find((t) => t.id === cap1!.id);
      expect(updatedTray?.name).toBe('Renamed Capture');
      expect(updatedTray?.folder).toBe('Transitions/Fast');

      const trayProfId = useAlbertStore.getState().activeTraysProfileId;
      const trayExportPath = path.join(tmpDir, 'nested', 'trays', 'exported.trays.json');
      const writtenTrayPath = st.exportTraysProfileToFile(trayProfId, trayExportPath);
      expect(writtenTrayPath).toBe(trayExportPath);
      expect(fs.existsSync(trayExportPath)).toBe(true);

      const trayEnvelope = JSON.parse(fs.readFileSync(trayExportPath, 'utf8')) as {
        kind: string;
        version: number;
        profile: { id: string; name: string };
      };
      trayEnvelope.profile.name = 'Imported Trays BOM';
      const trayBomPath = path.join(tmpDir, 'bom-trays.json');
      fs.writeFileSync(trayBomPath, '\uFEFF' + JSON.stringify(trayEnvelope), 'utf8');
      await st.importTraysProfileFromFile(trayBomPath);
      expect(useAlbertStore.getState().traysError).toBeNull();
      expect(
        useAlbertStore.getState().traysProfiles.some((p) => p.name === 'Imported Trays BOM'),
      ).toBe(true);

      // 3. Invalid/empty .prfpset is rejected BEFORE persisting to config.prfpsetPaths
      const emptyPrf = path.join(tmpDir, 'empty.prfpset');
      fs.writeFileSync(emptyPrf, '<PremiereData Version="3"></PremiereData>', 'utf8');
      pickPrfSpy.mockResolvedValueOnce(emptyPrf);
      await st.importPrfpsetFile();
      expect(useAlbertStore.getState().effectsError).toContain('Nenhum preset válido');
      expect(useAlbertStore.getState().config.prfpsetPaths ?? []).not.toContain(path.resolve(emptyPrf));

      // 3b. Unique preset IDs within same millisecond & disk write failure reporting
      useAlbertStore.setState({
        activeTemplateKey: 'tpl-uniq',
        presets: [],
        propertyTree: [
          {
            id: 'p-1',
            kind: 'property',
            name: 'Text',
            rawDisplayName: 'Text',
            controlType: MogrtControlType.Text,
            value: { text: 'Hi' },
            children: [],
          },
        ],
      });
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
      try {
        st.saveCurrentPreset('Preset A');
        st.saveCurrentPreset('Preset B');
        const createdPresets = useAlbertStore.getState().presets;
        expect(createdPresets).toHaveLength(2);
        expect(createdPresets[0].id).not.toBe(createdPresets[1].id);

        await st.saveCatalogEffectsPreset('Fx A', [{ name: 'Gaussian Blur', kind: 'videoEffect' }]);
        await st.saveCatalogEffectsPreset('Fx B', [{ name: 'Transform', kind: 'videoEffect' }]);
        const fxPresets = useAlbertStore.getState().albertEffectPresets;
        const lastTwoIds = fxPresets.slice(-2).map((p) => p.id);
        expect(lastTwoIds[0]).not.toBe(lastTwoIds[1]);
      } finally {
        nowSpy.mockRestore();
      }

      const saveErrSpy = vi
        .spyOn(ConfigStore.prototype, 'saveEffectPreset')
        .mockImplementation(() => {
          throw new Error('EPERM disk locked');
        });
      try {
        const failedSave = await st.saveCatalogEffectsPreset('Blocked FX', [
          { name: 'Glow', kind: 'videoEffect' },
        ]);
        expect(failedSave).toBe(false);
        expect(useAlbertStore.getState().effectsError).toContain('EPERM disk locked');
        expect(useAlbertStore.getState().errorMessage).toContain('EPERM disk locked');
      } finally {
        saveErrSpy.mockRestore();
      }

      // 4. Without Node available, Valet/Trays/addFolderPath report errors explicitly instead of silent return
      const nodeSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
      try {
        const savedOk = st.upsertValetButton({
          id: 'btn-no-node',
          order: 0,
          normal: {
            label: 'Test',
            iconType: 'lucide',
            iconValue: 'Sparkles',
            action: { kind: 'tool', toolId: 'adj-layer' },
          },
        });
        expect(savedOk).toBe(false);
        expect(useAlbertStore.getState().valetError).toBeTruthy();

        const capNoNode = await st.captureTrayFromTimeline({ name: 'Fail No Node' });
        expect(capNoNode).toBeNull();
        expect(useAlbertStore.getState().traysError).toBeTruthy();

        const folderNoNode = await st.addFolderPath('D:\\SomeFolder');
        expect(folderNoNode).toBe(false);
        expect(useAlbertStore.getState().errorMessage).toBeTruthy();
      } finally {
        nodeSpy.mockRestore();
      }
    } finally {
      snapSpy.mockRestore();
      captureSpy.mockRestore();
      pickPrfSpy.mockRestore();
      useAlbertStore.setState({
        config: prevConfig,
        traysError: null,
        traysWarning: null,
        traysStatus: null,
        traysBusy: false,
        valetStatus: null,
        valetWarning: null,
        valetError: null,
        effectsError: null,
        effectsStatusNote: null,
        errorMessage: null,
      });
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('passes exact SyntheticMediaPrprojSpec fields (including non-adjustment aegraphic), handles export dialog/no-Node safely, rejects empty/malformed disk imports, and decodes file:// .prfpset paths', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-phase3-crossreview-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCepRuntime = (globalThis as Record<string, unknown>).__adobe_cep__;
    const prevCepFs = (globalThis as Record<string, unknown>).cep;
    const prevConfig = useAlbertStore.getState().config;
    process.env.LOCALAPPDATA = tmpDir;

    const snapSpy = vi.spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo').mockResolvedValue({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-p3',
      sequenceName: 'Main',
      width: 1920,
      height: 1080,
      frameRate: 23.976,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: path.join(tmpDir, 'P3.prproj'),
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    });
    const capturedSpecs: valetPrprojBuilder.SyntheticMediaPrprojSpec[] = [];
    const synthSpy = vi
      .spyOn(valetPrprojBuilder, 'ensureSyntheticMediaPrprojFile')
      .mockImplementation((_dir, spec) => {
        capturedSpecs.push(spec);
        return path.join(tmpDir, `${spec.kind}-${spec.isAdjustmentLayer ? 'adj' : 'no'}.prproj`);
      });
    const pkgSpy = vi
      .spyOn(mogrtPackager, 'ensurePackagedMogrtFromAegraphic')
      .mockResolvedValue(path.join(tmpDir, 'pkg.mogrt'));
    const planSpy = vi
      .spyOn(cepBridge.hostApi, 'resolveTrayPlacementPlan')
      .mockResolvedValue({ ok: false });
    const csPingSpy = vi
      .spyOn(controlSurfaceClient, 'pingControlSurface')
      .mockResolvedValue({ ok: true, transportAvailable: true });
    const insertSpy = vi.spyOn(cepBridge.hostApi, 'insertTraySelection').mockResolvedValue({
      ok: true,
      mode: 'insert',
      insertedCount: 2,
      skippedClips: [],
      warnings: [],
    });
    const pickPrfSpy = vi.spyOn(cepBridge, 'pickPrfpsetFileDialog');

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();
      st.updateConfig({ language: 'pt-BR' });
      await st.refreshTrays();
      st.loadValetProfiles();

      // 1. Both non-adjustment .aegraphic (isAdjustmentLayer: false) and adjustment .aegraphic match SyntheticMediaPrprojSpec
      const nonAdjAe = path.join(tmpDir, 'Simple Shapes 1.aegraphic');
      const adjAe = path.join(tmpDir, 'Map Stripes.aegraphic');
      await st.insertTrayItem({
        id: 'tray-spec-check',
        name: 'Spec Check',
        folder: 'Geral',
        host: 'PPRO',
        createdAt: '2026-12-06T00:00:00Z',
        updatedAt: '2026-12-06T00:00:00Z',
        totalDurationTicks: String(TICKS_PER_SECOND),
        videoClipCount: 2,
        audioClipCount: 0,
        savedStartTicks: '0',
        defaultInsertOptions: {
          action: 'insert',
          alignAt: 'playhead',
          durationMode: 'saved',
          trackPlacement: 'relative',
          collisionMode: 'stack-up',
        },
        clips: [
          {
            id: 'c-non-adj',
            clipName: 'Simple Shapes 1',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: false,
            startOffsetTicks: '0',
            durationTicks: String(TICKS_PER_SECOND),
            inPointTicks: '0',
            outPointTicks: String(TICKS_PER_SECOND),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: nonAdjAe,
            syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
            effects: [],
          },
          {
            id: 'c-adj-ae',
            clipName: 'Map Stripes',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(TICKS_PER_SECOND),
            inPointTicks: '0',
            outPointTicks: String(TICKS_PER_SECOND),
            videoTrackOffset: 1,
            audioTrackOffset: 0,
            mogrtPath: adjAe,
            syntheticSpec: { kind: 'adjustment', width: 1280, height: 720 },
            effects: [],
          },
        ],
      });

      expect(capturedSpecs).toHaveLength(3);
      expect(capturedSpecs[0]).toMatchObject({
        kind: 'adjustment',
        width: 1920,
        height: 1080,
        frameRate: 23.976,
        pixelAspectRatio: { num: 1, den: 1 },
        aegraphicMediaPath: nonAdjAe,
        isAdjustmentLayer: false,
        name: 'Simple Shapes 1',
      });
      expect(capturedSpecs[1]).toMatchObject({
        kind: 'adjustment',
        width: 1280,
        height: 720,
        aegraphicMediaPath: adjAe,
        isAdjustmentLayer: true,
        name: 'Map Stripes',
      });
      expect(capturedSpecs[2]).toMatchObject({
        kind: 'adjustment',
        width: 1280,
        height: 720,
        isAdjustmentLayer: true,
        name: 'Map Stripes',
      });
      expect(capturedSpecs[2].aegraphicMediaPath).toBeUndefined();
      expect(insertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          syntheticPathsByKey: expect.objectContaining({
            'c-non-adj': expect.any(String),
            'c-adj-ae': expect.any(String),
            'adjfallback:c-adj-ae': expect.any(String),
          }),
        }),
      );

      // 2. On-disk BOM-empty & malformed JSON profile imports report errors consistently
      const emptyValetJson = path.join(tmpDir, 'empty-bom.valet.json');
      const badTrayJson = path.join(tmpDir, 'bad.trays.json');
      fs.writeFileSync(emptyValetJson, '\uFEFF   ', 'utf8');
      fs.writeFileSync(badTrayJson, '{not-valid-json', 'utf8');

      await st.importValetProfileFromFile(emptyValetJson);
      expect(useAlbertStore.getState().valetError).toContain('vazio');
      await st.importTraysProfileFromFile(badTrayJson);
      expect(useAlbertStore.getState().traysError).toContain('malformado');

      // 3. Whitespace-only .prfpset via file:///...%23... URI decodes path and rejects before persisting
      const hashPrfDir = path.join(tmpDir, 'Sub #1');
      fs.mkdirSync(hashPrfDir, { recursive: true });
      const hashPrfPath = path.join(hashPrfDir, 'blank.prfpset');
      fs.writeFileSync(hashPrfPath, '   \r\n  ', 'utf8');
      const hashPrfUrl =
        'file:///' + hashPrfPath.replace(/\\/g, '/').replace(/ /g, '%20').replace(/#/g, '%23');
      pickPrfSpy.mockResolvedValueOnce(hashPrfUrl);
      await st.importPrfpsetFile();
      expect(useAlbertStore.getState().effectsError).toContain('vazio');
      expect(useAlbertStore.getState().config.prfpsetPaths ?? []).toHaveLength(0);

      // 4. exportValetProfileToFile / exportTraysProfileToFile cancel (err:0), error fallback (err:1 -> exports dir), and no-Node safety
      const valetProfId = useAlbertStore.getState().valetProfiles[0]?.id ?? 'default';
      const traysProfId = useAlbertStore.getState().activeTraysProfileId;

      (globalThis as Record<string, unknown>).cep = {
        fs: { showSaveDialogEx: () => ({ err: 0, data: '' }) },
      };
      expect(st.exportValetProfileToFile(valetProfId)).toBeNull();
      expect(useAlbertStore.getState().valetError).toBeNull();

      (globalThis as Record<string, unknown>).cep = {
        fs: { showSaveDialogEx: () => ({ err: 1, data: '' }) },
      };
      const fbExport = st.exportTraysProfileToFile(traysProfId);
      expect(fbExport).toBeTruthy();
      expect(fbExport!).toContain(`${path.sep}exports${path.sep}`);
      expect(fs.existsSync(fbExport!)).toBe(true);

      const noNodeSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
      try {
        expect(st.exportValetProfileToFile(valetProfId)).toBeNull();
        expect(useAlbertStore.getState().valetError).toBeTruthy();
        expect(st.exportTraysProfileToFile(traysProfId)).toBeNull();
        expect(useAlbertStore.getState().traysError).toBeTruthy();
      } finally {
        noNodeSpy.mockRestore();
      }
    } finally {
      snapSpy.mockRestore();
      synthSpy.mockRestore();
      pkgSpy.mockRestore();
      planSpy.mockRestore();
      csPingSpy.mockRestore();
      insertSpy.mockRestore();
      pickPrfSpy.mockRestore();
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCepRuntime;
      (globalThis as Record<string, unknown>).cep = prevCepFs;
      useAlbertStore.setState({
        config: prevConfig,
        traysError: null,
        traysWarning: null,
        traysStatus: null,
        traysBusy: false,
        valetStatus: null,
        valetWarning: null,
        valetError: null,
        effectsError: null,
        effectsStatusNote: null,
        errorMessage: null,
      });
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('converts pending Adjustment Layer .aegraphic MOGRTs via ControlSurface on insert & Bricks drop without calling UXP importSequences', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-cs-store-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    const prevConfig = useAlbertStore.getState().config;
    process.env.LOCALAPPDATA = tmpDir;

    const mapAePath = path.join(tmpDir, 'Map - Random Rotating Stripes (ae64f693).aegraphic');
    fs.writeFileSync(mapAePath, Buffer.from('not-a-zip-still-valid-fallback'), 'utf8');

    const tray: TrayItem = {
      id: 'tray-cs-1',
      name: 'Simple Shapes Map',
      folder: '',
      host: 'PPRO',
      createdAt: '2026-12-06T00:00:00Z',
      updatedAt: '2026-12-06T00:00:00Z',
      totalDurationTicks: '67805337600',
      videoClipCount: 1,
      audioClipCount: 0,
      savedStartTicks: '0',
      defaultInsertOptions: {
        action: 'insert',
        alignAt: 'playhead',
        durationMode: 'saved',
        trackPlacement: 'relative',
        collisionMode: 'stack-up',
      },
      clips: [
        {
          id: 'clip-map',
          clipName: 'Map - Random Rotating Stripes (ae64f693)',
          kind: 'mogrt',
          isAudio: false,
          isAdjustmentLayer: true,
          startOffsetTicks: '0',
          durationTicks: '67805337600',
          inPointTicks: '8475667200',
          outPointTicks: '76281004800',
          videoTrackOffset: 1,
          audioTrackOffset: 0,
          mogrtPath: mapAePath,
          syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
          effects: [],
        },
      ],
    };

    const pingSpy = vi.spyOn(controlSurfaceClient, 'pingControlSurface');
    const execSpy = vi.spyOn(controlSurfaceClient, 'execControlSurfaceCommand');
    const installedSpy = vi.spyOn(controlSurfaceClient, 'isControlSurfacePluginInstalled');
    const ensureXmlSpy = vi
      .spyOn(controlSurfaceClient, 'ensureControlSurfaceSettingsXml')
      .mockReturnValue({ updatedFiles: [], unchangedFiles: [], errors: [] });
    const snapSpy = vi.spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo').mockResolvedValue({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-cs-1',
      sequenceName: '4K Seq',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: path.join(tmpDir, 'Proj.prproj'),
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    });
    const synthSpy = vi
      .spyOn(valetPrprojBuilder, 'ensureSyntheticMediaPrprojFile')
      .mockReturnValue(path.join(tmpDir, 'synth-fallback.prproj'));
    const pkgSpy = vi
      .spyOn(mogrtPackager, 'ensurePackagedMogrtFromAegraphic')
      .mockResolvedValue(path.join(tmpDir, 'packaged.mogrt'));
    const insertSpy = vi.spyOn(cepBridge.hostApi, 'insertTraySelection');
    const dropSpy = vi.spyOn(cepBridge.hostApi, 'dropBricksTray');
    const selectTargetSpy = vi.spyOn(cepBridge.hostApi, 'selectTrayAdjustmentTarget');
    const finalizeTargetSpy = vi.spyOn(cepBridge.hostApi, 'finalizeTrayAdjustmentTarget');

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (_script: string, cb?: (raw: string) => void) => {
          cb?.(JSON.stringify({ error: 'unmocked-eval' }));
        },
      };
      const st = useAlbertStore.getState();

      // 1. Online ControlSurface -> inserts with allowPendingAdjustmentLayer, isolates selection, runs cmd.clip.adjustmentlayer, finalizes & restores selection
      pingSpy.mockResolvedValueOnce({ ok: true, transportAvailable: true, commandCount: 900 });
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'insert',
        insertedCount: 2,
        skippedClips: [],
        warnings: [],
        pendingAdjustmentClips: [
          {
            clipId: 'clip-map',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            trackIndex: 2,
            startTicks: '254016000000',
            endTicks: '321821337600',
            nodeId: 'map-node-1',
          },
        ],
        placedClipLocators: [
          { trackType: 'video', trackIndex: 1, startTicks: '254016000000', nodeId: 'ss-node-1' },
          { trackType: 'video', trackIndex: 2, startTicks: '254016000000', nodeId: 'map-node-1' },
        ],
      });
      selectTargetSpy.mockResolvedValueOnce({
        ok: true,
        found: true,
        alreadyAdjustment: false,
        statusBefore: false,
      });
      execSpy.mockResolvedValueOnce({
        ok: true,
        transportAvailable: true,
        op: 'exec',
        commandId: 'cmd.clip.adjustmentlayer',
        contextId: 'Timeline',
        spErr: 0,
      });
      finalizeTargetSpy.mockResolvedValueOnce({
        ok: true,
        converted: true,
        removed: false,
        statusAfter: true,
      });

      await st.insertTrayItem(tray);

      expect(insertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          allowPendingAdjustmentLayer: true,
        }),
      );
      expect(selectTargetSpy).toHaveBeenCalledWith({
        trackType: 'video',
        trackIndex: 2,
        startTicks: '254016000000',
        nodeId: 'map-node-1',
        clipName: 'Map - Random Rotating Stripes (ae64f693)',
      });
      expect(execSpy).toHaveBeenCalledWith('cmd.clip.adjustmentlayer', { timeoutMs: 3500 });
      expect(finalizeTargetSpy).toHaveBeenCalledWith({
        trackType: 'video',
        trackIndex: 2,
        startTicks: '254016000000',
        nodeId: 'map-node-1',
        clipName: 'Map - Random Rotating Stripes (ae64f693)',
        commandOk: true,
        removeOnFailure: false,
        restoreClipLocators: [
          { trackType: 'video', trackIndex: 1, startTicks: '254016000000', nodeId: 'ss-node-1' },
          { trackType: 'video', trackIndex: 2, startTicks: '254016000000', nodeId: 'map-node-1' },
        ],
      });
      expect(useAlbertStore.getState().traysError).toBeNull();
      expect(useAlbertStore.getState().traysWarning).toBeNull();
      expect(useAlbertStore.getState().traysStatus).toContain('2 clipe(s)');

      // 2. Bricks drop executes dropBricksTray with allowPendingAdjustmentLayer and completes ControlSurface toggle
      pingSpy.mockResolvedValueOnce({ ok: true, transportAvailable: true });
      dropSpy.mockResolvedValueOnce({
        ok: true,
        dropped: true,
        mode: 'insert',
        insertedCount: 1,
        pendingAdjustmentClips: [
          {
            clipId: 'clip-map',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            trackIndex: 1,
            startTicks: '508032000000',
            endTicks: '575837337600',
          },
        ],
        placedClipLocators: [{ trackType: 'video', trackIndex: 1, startTicks: '508032000000' }],
      });
      selectTargetSpy.mockResolvedValueOnce({ ok: true, found: true, alreadyAdjustment: false });
      execSpy.mockResolvedValueOnce({ ok: true, transportAvailable: true, spErr: 0 });
      finalizeTargetSpy.mockResolvedValueOnce({ ok: true, converted: true, removed: false });

      const dummyDropFile = path.join(tmpDir, 'drop.bricks.mov');
      fs.writeFileSync(dummyDropFile, 'dummy', 'utf8');
      await st.finishTrayBricksDrop({
        tray,
        tempBricksPath: dummyDropFile,
        droppedInsideAlbert: false,
      });

      expect(dropSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          allowPendingAdjustmentLayer: true,
          isDropContext: true,
        }),
      );
      expect(execSpy).toHaveBeenCalledTimes(2);
      expect(useAlbertStore.getState().traysError).toBeNull();

      // 3. Offline ControlSurface (plugin NOT installed) -> fails fast without touching timeline
      pingSpy.mockResolvedValueOnce({ ok: false, transportAvailable: false, error: 'ENOENT' });
      installedSpy.mockReturnValueOnce(false);
      insertSpy.mockClear();
      await st.insertTrayItem(tray);
      expect(insertSpy).not.toHaveBeenCalled();
      expect(useAlbertStore.getState().traysError).toContain('install-control-surface.ps1');

      // 4. Offline ControlSurface (plugin IS installed) -> repairs XML and instructs restart
      pingSpy.mockResolvedValueOnce({ ok: false, transportAvailable: false, error: 'ENOENT' });
      installedSpy.mockReturnValueOnce(true);
      await st.insertTrayItem(tray);
      expect(ensureXmlSpy).toHaveBeenCalledTimes(1);
      expect(insertSpy).not.toHaveBeenCalled();
      expect(useAlbertStore.getState().traysError).toContain('Reinicie o Premiere Pro');

      // 5. Conversion rejection inside Premiere removes un-converted clip and decrements insertedCount cleanly
      pingSpy.mockResolvedValueOnce({ ok: true, transportAvailable: true });
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'insert',
        insertedCount: 1,
        pendingAdjustmentClips: [
          {
            clipId: 'clip-map',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            trackIndex: 1,
            startTicks: '0',
            endTicks: '67805337600',
          },
        ],
      });
      selectTargetSpy.mockResolvedValueOnce({ ok: true, found: true, alreadyAdjustment: false });
      execSpy.mockResolvedValueOnce({ ok: false, transportAvailable: true, error: 'SPErr=-1' });
      finalizeTargetSpy.mockResolvedValueOnce({
        ok: false,
        converted: false,
        removed: true,
        statusAfter: false,
        message: 'MOGRT colocado não preservou Adjustment Layer (SPErr=-1).',
      });
      await st.insertTrayItem(tray);
      expect(useAlbertStore.getState().traysStatus).toBeNull();
      expect(useAlbertStore.getState().traysError).toContain('Nenhum clipe');
      expect(useAlbertStore.getState().traysError).toContain('SPErr=-1');

      // 5b. CEP panel focus no-op triggers uif.window.Timelines focus retry and converts cleanly
      pingSpy.mockResolvedValueOnce({ ok: true, transportAvailable: true });
      insertSpy.mockResolvedValueOnce({
        ok: true,
        mode: 'insert',
        insertedCount: 1,
        pendingAdjustmentClips: [
          {
            clipId: 'clip-map',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            trackIndex: 2,
            startTicks: '254016000000',
            endTicks: '321821337600',
            nodeId: 'map-node-retry',
          },
        ],
        placedClipLocators: [
          { trackType: 'video', trackIndex: 2, startTicks: '254016000000', nodeId: 'map-node-retry' },
        ],
      });
      execSpy.mockClear();
      selectTargetSpy.mockResolvedValueOnce({ ok: true, found: true, alreadyAdjustment: false, statusBefore: false });
      selectTargetSpy.mockResolvedValueOnce({ ok: true, found: true, alreadyAdjustment: false, statusBefore: false });
      execSpy
        .mockResolvedValueOnce({ ok: true, transportAvailable: true, spErr: 0 })
        .mockResolvedValueOnce({ ok: true, transportAvailable: true, spErr: 0, commandId: 'uif.window.Timelines' })
        .mockResolvedValueOnce({ ok: true, transportAvailable: true, spErr: 0, commandId: 'cmd.clip.adjustmentlayer' });
      finalizeTargetSpy
        .mockResolvedValueOnce({ ok: false, converted: false, removed: false, statusAfter: false })
        .mockResolvedValueOnce({ ok: true, converted: true, removed: false, statusAfter: true });

      await st.insertTrayItem(tray);
      expect(execSpy).toHaveBeenNthCalledWith(2, 'uif.window.Timelines', {
        contextId: 'global',
        timeoutMs: 2500,
      });
      expect(execSpy).toHaveBeenNthCalledWith(3, 'cmd.clip.adjustmentlayer', {
        contextId: 'global',
        timeoutMs: 3500,
      });
      expect(useAlbertStore.getState().traysError).toBeNull();
      expect(useAlbertStore.getState().traysStatus).toContain('1 clipe(s)');

      // 6. captureTrayFromTimeline enriches ExtendScript Hold (0 -> 4) keyframes from UXP Bridge
      const uxpEnsureSpy = vi.spyOn(uxpBridgeServer, 'ensureUxpBridgeServer').mockResolvedValue({
        url: 'http://127.0.0.1:12345',
        port: 12345,
        token: 'tok-test',
        pid: process.pid,
        startedAt: '2026-12-07T00:00:00.000Z',
      });
      const capSpy = vi.spyOn(cepBridge, 'hostApi', 'get').mockReturnValue({
        ...cepBridge.hostApi,
        captureTraySelection: async () => ({
          ok: true,
          capture: {
            id: 'tray-hold-1',
            name: 'Hold Test',
            folder: '',
            host: 'PPRO',
            savedStartTicks: '3305510208000',
            totalDurationTicks: '67805337600',
            transitionCutOffsetTicks: '33902668800',
            videoClipCount: 1,
            audioClipCount: 0,
            defaultInsertOptions: {
              action: 'insert' as const,
              alignAt: 'playhead' as const,
              durationMode: 'saved' as const,
              trackPlacement: 'relative' as const,
              collisionMode: 'overwrite' as const,
            },
            clips: [
              {
                id: '000f42a7',
                clipName: 'Map - Random Rotating Stripes (ae64f693)',
                kind: 'mogrt',
                isAudio: false,
                startOffsetTicks: '0',
                durationTicks: '67805337600',
                inPointTicks: '8475667200',
                outPointTicks: '76281004800',
                videoTrackOffset: 0,
                audioTrackOffset: 0,
                isAdjustmentLayer: true,
                effects: [
                  {
                    effectName: 'Transform',
                    matchName: 'AE.ADBE Geometry2',
                    isAudio: false,
                    enabled: true,
                    properties: [
                      {
                        paramIndex: 3,
                        displayName: 'Scale Height',
                        kind: 'number' as const,
                        value: 120,
                        isTimeVarying: true,
                        keyframes: [
                          {
                            ticks: '8475667200',
                            offsetRatio: 0,
                            relSeconds: 0,
                            value: 120,
                            interp: 0,
                          },
                          {
                            ticks: '25427001600',
                            offsetRatio: 0.25,
                            relSeconds: 0.0667,
                            value: 130,
                            interp: 0,
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        }),
      });
      const uxpConnSpy = vi.spyOn(uxpBridgeServer, 'isUxpBridgeConnected').mockReturnValue(true);
      const uxpSendSpy = vi.spyOn(uxpBridgeServer, 'sendUxpBridgeCommand').mockResolvedValueOnce({
        id: 'uxp-inspect',
        ok: true,
        clips: [
          {
            trackType: 'video',
            trackIndex: 3,
            startTicks: '3305510208000',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            components: [
              {
                chainIndex: 2,
                displayName: 'Transform',
                matchName: 'AE.ADBE Geometry2',
                occurrence: 0,
                params: [
                  {
                    paramIndex: 3,
                    displayName: 'Scale Height',
                    keyframes: [
                      { ticks: '8475667200', interp: 4 },
                      { ticks: '25427001600', interp: 4 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
      try {
        const savedHoldTray = await st.captureTrayFromTimeline({ name: 'Hold Test' });
        expect(uxpEnsureSpy).toHaveBeenCalledTimes(1);
        expect(uxpSendSpy).toHaveBeenCalledWith(
          { type: 'inspectClipKeyframes', payload: {} },
          { timeoutMs: 2500 },
        );
        expect(savedHoldTray?.clips[0].effects?.[0].properties[0].keyframes?.map((k) => k.interp)).toEqual([
          4,
          4,
        ]);
      } finally {
        capSpy.mockRestore();
        uxpEnsureSpy.mockRestore();
        uxpConnSpy.mockRestore();
        uxpSendSpy.mockRestore();
      }
    } finally {
      pingSpy.mockRestore();
      execSpy.mockRestore();
      installedSpy.mockRestore();
      ensureXmlSpy.mockRestore();
      snapSpy.mockRestore();
      synthSpy.mockRestore();
      pkgSpy.mockRestore();
      insertSpy.mockRestore();
      dropSpy.mockRestore();
      selectTargetSpy.mockRestore();
      finalizeTargetSpy.mockRestore();
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
      useAlbertStore.setState({
        config: prevConfig,
        traysError: null,
        traysWarning: null,
        traysStatus: null,
        traysBusy: false,
        errorMessage: null,
      });
      process.env.LOCALAPPDATA = prevAppData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('useAlbertStore i18n localization', () => {
  it('defaults to English (en) for idle status, effects, trays, valet, and cepBridge, and switches to pt-BR on updateConfig', async () => {
    const prevConfig = useAlbertStore.getState().config;
    const prevStatus = useAlbertStore.getState().statusMessage;
    const prevEffectsNote = useAlbertStore.getState().effectsStatusNote;
    const prevTraysError = useAlbertStore.getState().traysError;
    const prevValetError = useAlbertStore.getState().valetError;
    const prevErr = useAlbertStore.getState().errorMessage;

    const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    const applyStackSpy = vi.spyOn(cepBridge.hostApi, 'applyEffectStackPreset').mockResolvedValue({
      appliedComponents: 2,
      skippedComponents: [],
      updatedParams: 3,
    });
    const insertTraySpy = vi.spyOn(cepBridge.hostApi, 'insertTraySelection').mockResolvedValue({
      ok: true,
      mode: 'insert',
      insertedCount: 0,
      skippedClips: ['Clip A'],
      warnings: ['No active sequence'],
    });
    const seqSnapSpy = vi.spyOn(cepBridge.hostApi, 'getSequenceSnapshotInfo').mockResolvedValue({
      hasProject: true,
      hasSequence: false,
      sequenceID: null,
      sequenceName: null,
      width: 1920,
      height: 1080,
      frameRate: 30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: null,
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    });

    try {
      // Reset to default English config and Ready state
      useAlbertStore.setState({
        statusMessage: 'Pronto',
        effectsStatusNote: null,
        traysError: null,
        valetError: null,
        errorMessage: null,
      });
      useAlbertStore.getState().updateConfig({ language: 'en' });
      expect(useAlbertStore.getState().config.language).toBe('en');
      expect(useAlbertStore.getState().statusMessage).toBe('Ready');

      // English effects status
      await useAlbertStore.getState().applyEffectStackPreset({
        id: 'en-preset',
        name: 'Clean Look',
        folderPath: '',
        source: 'albert',
        createdAt: '2026-12-06T00:00:00Z',
        components: [
          {
            displayName: 'Glow',
            matchName: 'AE.Glow',
            mediaType: 'video',
            params: [],
          },
        ],
      });
      expect(useAlbertStore.getState().effectsStatusNote).toBe(
        'Preset "Clean Look": 2 effect(s) applied, 3 param(s).',
      );

      // English tray error when 0 clips inserted
      await useAlbertStore.getState().insertTrayItem({
        id: 'tray-en-1',
        name: 'Intro Pack',
        folder: '',
        host: 'PPRO',
        createdAt: '2026-12-06T00:00:00Z',
        updatedAt: '2026-12-06T00:00:00Z',
        totalDurationTicks: '0',
        videoClipCount: 1,
        audioClipCount: 0,
        savedStartTicks: '0',
        defaultInsertOptions: {
          action: 'insert',
          alignAt: 'playhead',
          durationMode: 'saved',
          trackPlacement: 'relative',
          collisionMode: 'stack-up',
        },
        clips: [],
      });
      expect(useAlbertStore.getState().traysError).toContain('No clips from "Intro Pack" were inserted.');
      expect(useAlbertStore.getState().traysError).toContain('Skipped: Clip A');

      // English no-sequence error in Valet
      await useAlbertStore.getState().runValetSlotAction(
        { kind: 'tool', toolId: 'adj-layer' },
        'Adjustment Layer',
      );
      expect(useAlbertStore.getState().valetError).toBe('Open an active sequence in Premiere Pro.');

      // English cepBridge standalone error
      await expect(cepBridge.callJsx('getSelectionState')).rejects.toThrow(
        'Outside Adobe Premiere Pro (standalone browser mode)',
      );

      // English workspace commands, concierge items, and missing-tab pane title
      expect(getBuiltinWorkspaceCommands('en')[0].label).toBe('Auto-Tile BSP (Split largest pane)');
      expect(getPaneTitleForTab(createSinglePaneWorkspace('browse'), 'missing-tab', 'en')).toBe('Pane');
      const enCandidates = buildConciergeCandidates({
        language: 'en',
        effectsCatalog: {
          videoEffects: ['Gaussian Blur'],
          audioEffects: [],
          videoTransitions: [],
          audioTransitions: [],
        },
        albertEffectPresets: [],
        premiereEffectPresets: [],
        workspacePresets: [{ id: 'p1', name: 'My Layout' }],
        valetProfiles: [],
        activeValetProfileId: 'default',
        traysItems: [],
        traysScope: 'general',
      });
      expect(enCandidates.find((c) => c.id === 'videoEffect:Gaussian Blur')?.meta).toMatchObject({
        subtitle: 'Video Effect',
      });
      expect(enCandidates.find((c) => c.id === 'custom-p1')?.name).toBe('Saved Layout: My Layout');

      // Switch to pt-BR and verify idle statusMessage refreshes cleanly
      useAlbertStore.setState({ statusMessage: 'Ready' });
      useAlbertStore.getState().updateConfig({ language: 'pt-BR' });
      expect(useAlbertStore.getState().config.language).toBe('pt-BR');
      expect(useAlbertStore.getState().statusMessage).toBe('Pronto');

      await useAlbertStore.getState().applyEffectStackPreset({
        id: 'pt-preset',
        name: 'Clean Look',
        folderPath: '',
        source: 'albert',
        createdAt: '2026-12-06T00:00:00Z',
        components: [
          {
            displayName: 'Glow',
            matchName: 'AE.Glow',
            mediaType: 'video',
            params: [],
          },
        ],
      });
      expect(useAlbertStore.getState().effectsStatusNote).toBe(
        'Preset "Clean Look": 2 efeito(s) aplicado(s), 3 param(s).',
      );

      await useAlbertStore.getState().runValetSlotAction(
        { kind: 'tool', toolId: 'adj-layer' },
        'Camada de Ajuste',
      );
      expect(useAlbertStore.getState().valetError).toBe('Abra uma sequência ativa no Premiere Pro.');

      await expect(cepBridge.callJsx('getSelectionState')).rejects.toThrow(
        'Fora do Adobe Premiere Pro (modo browser standalone)',
      );

      expect(getBuiltinWorkspaceCommands('pt-BR')[0].label).toBe('Auto-Tile BSP (Divide maior painel)');
      expect(getPaneTitleForTab(createSinglePaneWorkspace('browse'), 'missing-tab', 'pt-BR')).toBe('Painel');
    } finally {
      nodeAvailSpy.mockRestore();
      applyStackSpy.mockRestore();
      insertTraySpy.mockRestore();
      seqSnapSpy.mockRestore();
      useAlbertStore.setState({
        config: prevConfig,
        statusMessage: prevStatus,
        effectsStatusNote: prevEffectsNote,
        traysError: prevTraysError,
        valetError: prevValetError,
        errorMessage: prevErr,
      });
      cepBridge.setCepBridgeLanguage(prevConfig.language);
    }
  });

  it('includes valetPinnedBottom/valetPinnedHeight defaults and resolves text-mogrt fallback path when valetTextMogrtPath is empty', async () => {
    const prevConfig = useAlbertStore.getState().config;
    const prevValetError = useAlbertStore.getState().valetError;
    expect(prevConfig.valetPinnedBottom).toBe(false);
    expect(prevConfig.valetPinnedHeight).toBe(96);

    const resolveMogrtSpy = vi
      .spyOn(valetPrprojBuilder, 'resolveDefaultTextMogrtPath')
      .mockReturnValue('C:\\Program Files\\Adobe\\Adobe Premiere Pro 2026\\Essential Graphics\\Basic Title.mogrt');
    const execValetSpy = vi.spyOn(cepBridge.hostApi, 'executeValetTool').mockResolvedValue({
      ok: true,
      toolId: 'text-mogrt',
      data: { trackIndex: 1 },
    });

    try {
      useAlbertStore.setState((s) => ({
        config: { ...s.config, valetTextMogrtPath: '' },
        valetError: null,
      }));
      await useAlbertStore.getState().runValetSlotAction({ kind: 'tool', toolId: 'text-mogrt' }, 'Texto');
      expect(resolveMogrtSpy).toHaveBeenCalledWith('');
      expect(execValetSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          toolId: 'text-mogrt',
          mogrtPath: 'C:\\Program Files\\Adobe\\Adobe Premiere Pro 2026\\Essential Graphics\\Basic Title.mogrt',
        }),
      );

      // Graceful fallback when Node is unavailable: passes configured valetTextMogrtPath directly
      const nodeAvailSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
      try {
        useAlbertStore.setState((s) => ({
          config: { ...s.config, valetTextMogrtPath: 'D:\\Custom\\Title.mogrt' },
        }));
        await useAlbertStore.getState().runValetSlotAction({ kind: 'tool', toolId: 'text-mogrt' }, 'Texto');
        expect(execValetSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({
            toolId: 'text-mogrt',
            mogrtPath: 'D:\\Custom\\Title.mogrt',
          }),
        );
      } finally {
        nodeAvailSpy.mockRestore();
      }
    } finally {
      resolveMogrtSpy.mockRestore();
      execValetSpy.mockRestore();
      useAlbertStore.setState({
        config: prevConfig,
        valetError: prevValetError,
      });
    }
  });

  it('persists config and UI layout/sidebar preferences across full close/reopen initialize() cycle', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-persist-cycle-'));
    const assetDir = path.join(tmpDir, 'StudioAssets');
    fs.mkdirSync(assetDir, { recursive: true });
    const prevAppData = process.env.LOCALAPPDATA;
    const prevState = useAlbertStore.getState();
    process.env.LOCALAPPDATA = tmpDir;

    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const fontsSpy = vi.spyOn(fontEnumerator, 'listSystemFonts').mockReturnValue([]);
    const prfSpy = vi.spyOn(prfpsetParser, 'loadAllPremierePresets').mockReturnValue([]);
    const scanSpy = vi.spyOn(libraryScanner, 'scanLibraries').mockResolvedValue({
      tree: [],
      items: [],
      definitions: [],
      discoveredPrfpsets: [],
    });

    try {
      useAlbertStore.setState({ initialized: false, errorMessage: null });
      await useAlbertStore.getState().initialize();
      await new Promise((r) => setTimeout(r, 20));

      const added = await useAlbertStore.getState().addFolderPath(assetDir);
      expect(added).toBe(true);

      useAlbertStore.getState().updateConfig({
        language: 'pt-BR',
        experimentalPanels: true,
        valetTextMogrtPath: 'D:\\Mogrts\\Custom Title.mogrt',
        valetPinnedBottom: true,
        ffmpegPath: 'C:\\Tools\\ffmpeg.exe',
      });
      useAlbertStore.getState().applyBuiltinWorkspacePreset('controls-curves');
      expect(useAlbertStore.getState().saveCustomWorkspacePreset('Edição Padrão')).toBe(true);
      useAlbertStore.getState().setBrowseSidebarSize({ width: 344, height: 266 });
      useAlbertStore.getState().setCurvesLayoutPrefs({ showGrid: false, snapValue: 8 });

      // Simulate full panel close & fresh reopen with wiped in-memory Zustand state
      useAlbertStore.setState({
        initialized: false,
        errorMessage: null,
        workspace: createSinglePaneWorkspace('browse'),
        workspacePresets: [],
        browseSidebarWidth: null,
        browseSidebarHeight: null,
        curvesLayoutPrefs: null,
        config: {
          ...prevState.config,
          language: 'en',
          libraries: [],
          valetTextMogrtPath: '',
          valetPinnedBottom: false,
          ffmpegPath: '',
        },
      });

      await useAlbertStore.getState().initialize();
      await new Promise((r) => setTimeout(r, 20));

      const restored = useAlbertStore.getState();
      expect(restored.config.language).toBe('pt-BR');
      expect(restored.config.valetTextMogrtPath).toBe('D:\\Mogrts\\Custom Title.mogrt');
      expect(restored.config.valetPinnedBottom).toBe(true);
      expect(restored.config.ffmpegPath).toBe('C:\\Tools\\ffmpeg.exe');
      expect(restored.config.libraries.some((lib) => lib.path === assetDir)).toBe(true);

      expect(restored.workspacePresets.some((p) => p.name === 'Edição Padrão')).toBe(true);
      expect(restored.browseSidebarWidth).toBe(344);
      expect(restored.browseSidebarHeight).toBe(266);
      expect(restored.curvesLayoutPrefs).toEqual({ showGrid: false, snapValue: 8 });
      const modules = Object.values(restored.workspace.tabsById).map((t) => t.module);
      expect(modules).toContain('controls');
      expect(modules).toContain('curves');
    } finally {
      cepSpy.mockRestore();
      fontsSpy.mockRestore();
      prfSpy.mockRestore();
      scanSpy.mockRestore();
      useAlbertStore.setState({
        initialized: prevState.initialized,
        errorMessage: prevState.errorMessage,
        config: prevState.config,
        workspace: prevState.workspace,
        workspacePresets: prevState.workspacePresets,
        browseSidebarWidth: prevState.browseSidebarWidth,
        browseSidebarHeight: prevState.browseSidebarHeight,
        curvesLayoutPrefs: prevState.curvesLayoutPrefs,
      });
      if (prevAppData === undefined) {
        delete process.env.LOCALAPPDATA;
      } else {
        process.env.LOCALAPPDATA = prevAppData;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('does not revert concurrent language, MOGRT path, or updater edits when refreshLibraries scan resolves', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-scan-race-'));
    const prevAppData = process.env.LOCALAPPDATA;
    const prevState = useAlbertStore.getState();
    process.env.LOCALAPPDATA = tmpDir;

    let resolveScan!: (val: {
      tree: [];
      items: [];
      definitions: [];
      discoveredPrfpsets: [];
    }) => void;
    const pendingScan = new Promise<{
      tree: [];
      items: [];
      definitions: [];
      discoveredPrfpsets: [];
    }>((resolve) => {
      resolveScan = resolve;
    });

    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const fontsSpy = vi.spyOn(fontEnumerator, 'listSystemFonts').mockReturnValue([]);
    const prfSpy = vi.spyOn(prfpsetParser, 'loadAllPremierePresets').mockReturnValue([]);
    const scanSpy = vi
      .spyOn(libraryScanner, 'scanLibraries')
      .mockResolvedValueOnce({
        tree: [],
        items: [],
        definitions: [],
        discoveredPrfpsets: [],
      })
      .mockReturnValueOnce(pendingScan);

    try {
      const cfgStore = new ConfigStore({
        dataDir: getDefaultDataDir(),
        defaultLibraryCandidates: [],
      });
      const initialCfg = cfgStore.loadConfig();
      cfgStore.saveConfig({
        ...initialCfg,
        language: 'en',
        libraries: [],
        valetTextMogrtPath: '',
        updater: {
          manifestUrl: initialCfg.updater?.manifestUrl ?? 'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json',
          allowedHosts: initialCfg.updater?.allowedHosts ?? ['github.com', '*.githubusercontent.com'],
          ...initialCfg.updater,
          autoCheckOnStartup: false,
        },
      });

      useAlbertStore.setState({ initialized: false, errorMessage: null });
      await useAlbertStore.getState().initialize();
      await new Promise((r) => setTimeout(r, 20));
      const refreshPromise = useAlbertStore.getState().refreshLibraries();
      await new Promise((r) => setTimeout(r, 10));

      // Apply user edits AND updater metadata patch while library scan is in flight
      useAlbertStore.getState().updateConfig({
        language: 'pt-BR',
        valetTextMogrtPath: 'D:\\Mogrts\\Race Safe.mogrt',
      });
      useAlbertStore.getState().updateUpdaterConfig({
        lastCheckedAt: '2026-12-07T16:30:00.000Z',
      });

      resolveScan({ tree: [], items: [], definitions: [], discoveredPrfpsets: [] });
      await refreshPromise;

      const currentCfg = useAlbertStore.getState().config;
      expect(currentCfg.language).toBe('pt-BR');
      expect(currentCfg.valetTextMogrtPath).toBe('D:\\Mogrts\\Race Safe.mogrt');
      expect(currentCfg.updater?.lastCheckedAt).toBe('2026-12-07T16:30:00.000Z');

      const persisted = new ConfigStore({
        dataDir: getDefaultDataDir(),
        defaultLibraryCandidates: [],
      }).loadConfig();
      expect(persisted.language).toBe('pt-BR');
      expect(persisted.valetTextMogrtPath).toBe('D:\\Mogrts\\Race Safe.mogrt');
      expect(persisted.updater?.lastCheckedAt).toBe('2026-12-07T16:30:00.000Z');
    } finally {
      cepSpy.mockRestore();
      fontsSpy.mockRestore();
      prfSpy.mockRestore();
      scanSpy.mockRestore();
      useAlbertStore.setState({
        initialized: prevState.initialized,
        errorMessage: prevState.errorMessage,
        config: prevState.config,
      });
      if (prevAppData === undefined) {
        delete process.env.LOCALAPPDATA;
      } else {
        process.env.LOCALAPPDATA = prevAppData;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists and restores config via localStorage fallback when Node is unavailable', async () => {
    const prevState = useAlbertStore.getState();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const storageMap = new Map<string, string>();
    const mockLocalStorage = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, String(v));
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => {
        storageMap.clear();
      },
      key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
      get length() {
        return storageMap.size;
      },
    };

    const nodeSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    (globalThis as { window?: unknown }).window = { localStorage: mockLocalStorage };

    try {
      useAlbertStore.getState().updateConfig({
        language: 'pt-BR',
        valetTextMogrtPath: 'D:\\Fallback\\Title.mogrt',
      });
      expect(storageMap.has('albert.config.v1')).toBe(true);

      useAlbertStore.setState({
        initialized: false,
        config: {
          ...prevState.config,
          language: 'en',
          valetTextMogrtPath: '',
        },
      });
      await useAlbertStore.getState().initialize();

      expect(useAlbertStore.getState().config.language).toBe('pt-BR');
      expect(useAlbertStore.getState().config.valetTextMogrtPath).toBe('D:\\Fallback\\Title.mogrt');
    } finally {
      nodeSpy.mockRestore();
      cepSpy.mockRestore();
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      useAlbertStore.setState({
        initialized: prevState.initialized,
        errorMessage: prevState.errorMessage,
        config: prevState.config,
      });
    }
  });
});

describe('useAlbertStore Curves Undo/Redo, Reset at Playhead & Drag Coalescing', () => {
  it('atomically undoes/redoes baked curves and per-keyframe resets without wiping remaining keyframes, falling back to hostApi.undo when empty', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const prev = useAlbertStore.getState();

    const tpf = Math.round(TICKS_PER_SECOND / 30);
    const t0 = 0;
    const t1 = tpf * 60;
    const baseClipState = (): ClipEffectsSelectionState => ({
      hasSequence: true,
      clipNodeId: 'clip-curves-undo-1',
      clipName: 'Undo Clip.mp4',
      trackLabel: 'V1',
      mediaType: 'video',
      durationSeconds: 4,
      fps: 30,
      ticksPerFrame: tpf,
      playheadRatio: 0.5,
      playheadSequenceTimecode: '00:00:02:00',
      components: [
        {
          componentIndex: 1,
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          mediaType: 'video',
          isIntrinsic: false,
          properties: [
            {
              paramIndex: 1,
              displayName: 'Position',
              kind: 'point2d',
              value: [0.75, 0.65],
              isTimeVarying: true,
              keyCount: 2,
              keyframes: [
                { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: [0.25, 0.25], interp: 0 },
                { ticks: String(t1), offsetRatio: 0.5, relSeconds: 2, value: [0.75, 0.65], interp: 0 },
              ],
            },
            { paramIndex: 2, displayName: 'Uniform Scale', kind: 'boolean', value: true, isTimeVarying: false, keyCount: 0 },
            {
              paramIndex: 3,
              displayName: 'Scale Height',
              kind: 'number',
              value: 160,
              isTimeVarying: true,
              keyCount: 2,
              keyframes: [
                { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
                { ticks: String(t1), offsetRatio: 0.5, relSeconds: 2, value: 160, interp: 0 },
              ],
            },
            { paramIndex: 4, displayName: 'Scale Width', kind: 'number', value: 100, isTimeVarying: false, keyCount: 0 },
            { paramIndex: 7, displayName: 'Rotation', kind: 'number', value: 0, isTimeVarying: false, keyCount: 0 },
            { paramIndex: 8, displayName: 'Opacity', kind: 'number', value: 100, isTimeVarying: false, keyCount: 0 },
          ],
        },
      ],
    });

    const easeCurve = CURVE_PRESETS.easeInOut.curve;
    const bakedSamples = bakeCurveSegment({
      startTicks: t0,
      endTicks: t1,
      startValue: 100,
      endValue: 160,
      curve: easeCurve,
      samples: 8,
      ticksPerFrame: tpf,
    });

    let hostClipState = baseClipState();

    const applySpy = vi.spyOn(cepBridge.hostApi, 'applyBakedCurve').mockImplementation(async (opts) => {
      const tr = hostClipState.components[0];
      const scaleProp = tr.properties.find((p) => p.paramIndex === opts.paramIndex)!;
      const orig = scaleProp.keyframes!.map((k) => ({ ticks: String(k.ticks), value: k.value, interp: k.interp }));
      scaleProp.keyframes = [
        scaleProp.keyframes![0],
        ...opts.samples.map((s) => ({
          ticks: s.ticks,
          offsetRatio: Number(s.ticks) / (4 * TICKS_PER_SECOND),
          relSeconds: Number(s.ticks) / TICKS_PER_SECOND,
          value: s.value,
          interp: 0,
        })),
        scaleProp.keyframes![scaleProp.keyframes!.length - 1],
      ];
      scaleProp.keyCount = scaleProp.keyframes.length;
      return { ok: true, originalKeys: orig, bakedCount: opts.samples.length, totalKeys: scaleProp.keyCount };
    });

    const setParamSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockImplementation(async (opts) => {
      const tr = hostClipState.components[0];
      const prop = tr.properties.find((p) => p.paramIndex === opts.paramIndex)!;
      if (opts.value !== undefined) {
        prop.value = opts.value;
        if (prop.isTimeVarying && prop.keyframes && prop.keyframes.length > 1) {
          prop.keyframes[1] = { ...prop.keyframes[1], value: opts.value };
        }
      }
      return { ok: true };
    });

    const restoreSpy = vi
      .spyOn(cepBridge.hostApi, 'restoreCurvesTransformSnapshot')
      .mockImplementation(async (opts) => {
        const tr = hostClipState.components.find((c) => c.componentIndex === opts.componentIndex)!;
        for (const snap of opts.params) {
          const p = tr.properties.find((x) => x.paramIndex === snap.paramIndex);
          if (!p) continue;
          p.value = snap.value;
          p.isTimeVarying = snap.isTimeVarying;
          p.keyframes = snap.keyframes.map((k) => ({
            ticks: k.ticks,
            offsetRatio: Number(k.ticks) / (4 * TICKS_PER_SECOND),
            relSeconds: Number(k.ticks) / TICKS_PER_SECOND,
            value: k.value,
            interp: k.interp,
          }));
          p.keyCount = p.keyframes.length;
        }
        return { ok: true, restoredCount: opts.params.length };
      });

    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockImplementation(async () =>
      structuredClone(hostClipState),
    );
    const getAnimSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-curves-undo-1',
      clipName: 'Undo Clip.mp4',
      fps: 30,
      ticksPerFrame: tpf,
      properties: [],
    });
    const hostUndoSpy = vi.spyOn(cepBridge.hostApi, 'undo').mockResolvedValue({ ok: true });
    const hostRedoSpy = vi.spyOn(cepBridge.hostApi, 'redo').mockResolvedValue({ ok: true });
    const selSpy = vi.spyOn(cepBridge.hostApi, 'getSelectionState').mockResolvedValue({
      hasSequence: true,
      sequenceId: 'seq-1',
      sequenceName: 'Seq 1',
      sequenceWidth: 3840,
      sequenceHeight: 2160,
      frameRate: 30,
      totalSelectedClips: 0,
      editableClips: [],
      truncatedCount: 0,
    });

    try {
      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: structuredClone(hostClipState),
        curveMetaByClip: {},
        curveBackups: {},
        curvesUndoByClip: {},
        curvesRedoByClip: {},
        selectedTransformByClip: { 'clip-curves-undo-1': 1 },
      });

      // Step 1: Bake Ease curve onto Scale -> creates 1 atomic Curves undo step + curveMetaByClip
      await useAlbertStore.getState().applyCurveToTransformTargets({
        clipNodeId: 'clip-curves-undo-1',
        componentIndex: 1,
        targets: [{ controlId: 'scale', segmentIndex: 0 }],
        curve: easeCurve,
        samples: 8,
      });

      expect(applySpy).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().curveMetaByClip['clip-curves-undo-1:1:3']).toBeTruthy();
      expect(useAlbertStore.getState().curvesUndoByClip['clip-curves-undo-1']).toHaveLength(1);

      // Step 2: Reset Position at playhead WITHOUT clearing keyframes (mirrors fixed per-row reset button)
      await useAlbertStore.getState().setCurvesTransformParam({
        clipNodeId: 'clip-curves-undo-1',
        controlId: 'position',
        value: [0.5, 0.5],
      });

      expect(setParamSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          componentIndex: 1,
          paramIndex: 1,
          value: [0.5, 0.5],
        }),
      );
      expect(setParamSpy.mock.calls[0][0].setTimeVarying).toBeUndefined();
      const posPropAfterReset = useAlbertStore
        .getState()
        .clipEffectsState!.components[0].properties.find((p) => p.paramIndex === 1)!;
      expect(posPropAfterReset.isTimeVarying).toBe(true);
      expect(posPropAfterReset.keyframes).toHaveLength(2);
      expect(posPropAfterReset.keyframes![0].value).toEqual([0.25, 0.25]);
      expect(posPropAfterReset.keyframes![1].value).toEqual([0.5, 0.5]);
      expect(useAlbertStore.getState().curvesUndoByClip['clip-curves-undo-1']).toHaveLength(2);

      // Undo Step 2 -> restores Position keyframe [0.75, 0.65] via restoreCurvesTransformSnapshot
      await useAlbertStore.getState().undo();
      expect(restoreSpy).toHaveBeenCalledTimes(1);
      expect(hostUndoSpy).not.toHaveBeenCalled();
      const posPropAfterUndo1 = useAlbertStore
        .getState()
        .clipEffectsState!.components[0].properties.find((p) => p.paramIndex === 1)!;
      expect(posPropAfterUndo1.keyframes![1].value).toEqual([0.75, 0.65]);
      expect(useAlbertStore.getState().curveMetaByClip['clip-curves-undo-1:1:3']).toBeTruthy();

      // Undo Step 1 -> atomically unbakes Scale back to 2 keys AND clears curveMetaByClip
      await useAlbertStore.getState().undo();
      expect(restoreSpy).toHaveBeenCalledTimes(2);
      expect(useAlbertStore.getState().curveMetaByClip['clip-curves-undo-1:1:3']).toBeUndefined();
      const scalePropAfterUndo2 = useAlbertStore
        .getState()
        .clipEffectsState!.components[0].properties.find((p) => p.paramIndex === 3)!;
      expect(scalePropAfterUndo2.keyframes).toHaveLength(2);

      // Redo Step 1 -> restores baked curve + curveMetaByClip!
      await useAlbertStore.getState().redo();
      expect(restoreSpy).toHaveBeenCalledTimes(3);
      expect(useAlbertStore.getState().curveMetaByClip['clip-curves-undo-1:1:3']).toBeTruthy();
      const scalePropAfterRedo = useAlbertStore
        .getState()
        .clipEffectsState!.components[0].properties.find((p) => p.paramIndex === 3)!;
      expect(scalePropAfterRedo.keyframes!.length).toBeGreaterThan(2);

      // Undo again to drain Curves stack, then next Undo falls back to Premiere hostApi.undo()
      await useAlbertStore.getState().undo();
      expect(useAlbertStore.getState().curvesUndoByClip['clip-curves-undo-1']).toHaveLength(0);
      await useAlbertStore.getState().undo();
      expect(hostUndoSpy).toHaveBeenCalledTimes(1);

      // Step 3: Continuous Scrub drag coalesces multiple param changes into ONE Undo step
      useAlbertStore.getState().beginEffectsInteraction();
      await useAlbertStore.getState().setCurvesTransformParam({ controlId: 'rotation', value: 12 });
      await useAlbertStore.getState().setCurvesTransformParam({ controlId: 'rotation', value: 28 });
      await useAlbertStore.getState().setCurvesTransformParam({ controlId: 'rotation', value: 45 });
      useAlbertStore.getState().endEffectsInteraction();

      expect(useAlbertStore.getState().curvesUndoByClip['clip-curves-undo-1']).toHaveLength(1);
      await useAlbertStore.getState().undo({ scope: 'curves' });
      const rotAfterDragUndo = useAlbertStore
        .getState()
        .clipEffectsState!.components[0].properties.find((p) => p.paramIndex === 7)!;
      expect(rotAfterDragUndo.value).toBe(0);
      expect(bakedSamples.length).toBeGreaterThan(0);
    } finally {
      applySpy.mockRestore();
      setParamSpy.mockRestore();
      restoreSpy.mockRestore();
      getEffectsSpy.mockRestore();
      getAnimSpy.mockRestore();
      hostUndoSpy.mockRestore();
      hostRedoSpy.mockRestore();
      selSpy.mockRestore();
      cepSpy.mockRestore();
      useAlbertStore.setState({
        activeTab: prev.activeTab,
        clipEffectsState: prev.clipEffectsState,
        curveMetaByClip: prev.curveMetaByClip,
        curveBackups: prev.curveBackups,
        curvesUndoByClip: prev.curvesUndoByClip,
        curvesRedoByClip: prev.curvesRedoByClip,
        selectedTransformByClip: prev.selectedTransformByClip,
      });
    }
  });

  it('undoes auto-created Transform component cleanly and re-creates on Redo', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const prev = useAlbertStore.getState();

    const baseClip = (): ClipEffectsSelectionState => ({
      hasSequence: true,
      clipNodeId: 'clip-autotr-undo',
      clipName: 'NoTR.mp4',
      trackLabel: 'V1',
      mediaType: 'video',
      durationSeconds: 3,
      fps: 30,
      playheadRatio: 0.5,
      components: [
        { componentIndex: 0, displayName: 'Motion', matchName: 'AE.ADBE Motion', mediaType: 'video', isIntrinsic: true, properties: [] },
      ],
    });
    let hostState = baseClip();

    const ensureSpy = vi.spyOn(cepBridge.hostApi, 'ensureTransformEffect').mockImplementation(async () => {
      hostState.components.push({
        componentIndex: 1,
        displayName: 'Transform',
        matchName: 'AE.ADBE Geometry2',
        mediaType: 'video',
        isIntrinsic: false,
        properties: [
          { paramIndex: 1, displayName: 'Position', kind: 'point2d', value: [0.5, 0.5], isTimeVarying: false, keyCount: 0 },
          { paramIndex: 2, displayName: 'Uniform Scale', kind: 'boolean', value: true, isTimeVarying: false, keyCount: 0 },
          { paramIndex: 3, displayName: 'Scale Height', kind: 'number', value: 100, isTimeVarying: false, keyCount: 0 },
          { paramIndex: 4, displayName: 'Scale Width', kind: 'number', value: 100, isTimeVarying: false, keyCount: 0 },
          { paramIndex: 7, displayName: 'Rotation', kind: 'number', value: 0, isTimeVarying: false, keyCount: 0 },
          { paramIndex: 8, displayName: 'Opacity', kind: 'number', value: 100, isTimeVarying: false, keyCount: 0 },
        ],
      });
      return { ok: true, created: true, clipNodeId: 'clip-autotr-undo', componentIndex: 1, transformIndices: [1] };
    });
    const setParamSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockImplementation(async (opts) => {
      const tr = hostState.components.find((c) => c.componentIndex === opts.componentIndex);
      const p = tr?.properties.find((x) => x.paramIndex === opts.paramIndex);
      if (p && opts.value !== undefined) p.value = opts.value;
      return { ok: true };
    });
    const removeSpy = vi.spyOn(cepBridge.hostApi, 'removeClipEffect').mockImplementation(async (opts) => {
      hostState.components = hostState.components.filter((c) => c.componentIndex !== opts.componentIndex);
      return { ok: true, removedName: 'Transform' };
    });
    const restoreSpy = vi.spyOn(cepBridge.hostApi, 'restoreCurvesTransformSnapshot').mockImplementation(async (opts) => {
      const tr = hostState.components.find((c) => c.componentIndex === opts.componentIndex);
      if (tr) {
        for (const s of opts.params) {
          const p = tr.properties.find((x) => x.paramIndex === s.paramIndex);
          if (p) p.value = s.value;
        }
      }
      return { ok: true, restoredCount: opts.params.length };
    });
    const getEffectsSpy = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockImplementation(async () =>
      structuredClone(hostState),
    );
    const getAnimSpy = vi.spyOn(cepBridge.hostApi, 'getAnimatedProperties').mockResolvedValue({
      hasSequence: true,
      clipNodeId: 'clip-autotr-undo',
      clipName: 'NoTR.mp4',
      fps: 30,
      ticksPerFrame: Math.round(TICKS_PER_SECOND / 30),
      properties: [],
    });

    try {
      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: structuredClone(hostState),
        curvesUndoByClip: {},
        curvesRedoByClip: {},
        selectedTransformByClip: {},
      });

      await useAlbertStore.getState().setCurvesTransformParam({ controlId: 'scale', value: 145 });
      expect(ensureSpy).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().clipEffectsState!.components).toHaveLength(2);

      // Undo removes auto-created Transform component
      await useAlbertStore.getState().undo({ scope: 'curves' });
      expect(removeSpy).toHaveBeenCalledWith({ clipNodeId: 'clip-autotr-undo', componentIndex: 1 });
      expect(useAlbertStore.getState().clipEffectsState!.components).toHaveLength(1);

      // Redo re-creates Transform and restores Scale = 145
      await useAlbertStore.getState().redo({ scope: 'curves' });
      expect(ensureSpy).toHaveBeenCalledTimes(2);
      expect(restoreSpy).toHaveBeenCalledTimes(1);
      const scaleAfterRedo = useAlbertStore
        .getState()
        .clipEffectsState!.components.find((c) => c.componentIndex === 1)!
        .properties.find((p) => p.paramIndex === 3)!;
      expect(scaleAfterRedo.value).toBe(145);
    } finally {
      ensureSpy.mockRestore();
      setParamSpy.mockRestore();
      removeSpy.mockRestore();
      restoreSpy.mockRestore();
      getEffectsSpy.mockRestore();
      getAnimSpy.mockRestore();
      cepSpy.mockRestore();
      useAlbertStore.setState({
        activeTab: prev.activeTab,
        clipEffectsState: prev.clipEffectsState,
        curvesUndoByClip: prev.curvesUndoByClip,
        curvesRedoByClip: prev.curvesRedoByClip,
        selectedTransformByClip: prev.selectedTransformByClip,
      });
    }
  });
});

describe('import watch start/stop races (B-06)', () => {
  it('stop during the initial host call keeps the watch off, and two quick starts create a single timer', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const gates: Array<() => void> = [];
    const listSpy = vi.spyOn(cepBridge.hostApi, 'listSequenceClips').mockImplementation(
      () =>
        new Promise((resolve) => {
          gates.push(() => resolve({ sequenceId: 's', clips: [] } as never));
        }),
    );
    const intervalSpy = vi.spyOn(globalThis, 'setInterval');
    try {
      const store = useAlbertStore.getState();
      const first = store.startAssetWatch({ removeAfter: false });
      store.stopAssetWatch();
      gates[0]();
      await first;
      expect(useAlbertStore.getState().assetWatch.active).toBe(false);
      expect(intervalSpy).not.toHaveBeenCalled();

      const a = store.startAssetWatch({ removeAfter: false });
      const b = store.startAssetWatch({ removeAfter: false });
      gates[1]();
      gates[2]();
      await Promise.all([a, b]);
      expect(intervalSpy).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().assetWatch.active).toBe(true);
    } finally {
      useAlbertStore.getState().stopAssetWatch();
      intervalSpy.mockRestore();
      listSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });
});

describe('MOGRT Bricks drag end (B-04)', () => {
  const item = { id: 'm1', kind: 'mogrt', name: 'Title', path: 'C:\t\Title.mogrt' } as never;

  const run = async (droppedInsideAlbert: boolean) => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const dropSpy = vi.spyOn(cepBridge.hostApi, 'dropBricks').mockResolvedValue({ clipNodeId: null } as never);
    const tmp = path.join(suiteLocalAppDataDir, `drag-${droppedInsideAlbert}.albertbricks`);
    fs.writeFileSync(tmp, 'x');
    try {
      await useAlbertStore.getState().finishBricksDrop(item, { tempBricksPath: tmp, droppedInsideAlbert });
      return { dropped: dropSpy.mock.calls.length, tempLeft: fs.existsSync(tmp) };
    } finally {
      dropSpy.mockRestore();
      cepSpy.mockRestore();
    }
  };

  it('places the MOGRT and removes the temp .albertbricks after a drop on the timeline', async () => {
    expect(await run(false)).toEqual({ dropped: 1, tempLeft: false });
  });

  it('places nothing but still removes the temp file when dropped back onto Albert', async () => {
    expect(await run(true)).toEqual({ dropped: 0, tempLeft: false });
  });
});

describe('Valet .prfpset slot (B-08)', () => {
  const preset = {
    id: 'p1',
    name: 'Soft glow',
    sourceFile: 'C:\p\glow.prfpset',
    components: [{ matchName: 'x' }],
  } as never;
  const action = { kind: 'prfpset', presetId: 'p1', presetName: 'Soft glow', presetPath: 'C:\p\glow.prfpset' } as never;

  const run = async (hostRes: unknown) => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    const applySpy = vi.spyOn(cepBridge.hostApi, 'applyEffectStackPreset').mockResolvedValue(hostRes as never);
    const prev = useAlbertStore.getState().premiereEffectPresets;
    useAlbertStore.setState({ premiereEffectPresets: [preset], valetError: null, errorMessage: null, valetStatus: null });
    try {
      await useAlbertStore.getState().runValetSlotAction(action, 'Slot');
      const s = useAlbertStore.getState();
      return { calls: applySpy.mock.calls.length, error: s.valetError, status: s.valetStatus, applying: s.applyingEffects };
    } finally {
      useAlbertStore.setState({ premiereEffectPresets: prev });
      applySpy.mockRestore();
      cepSpy.mockRestore();
    }
  };

  it('reports an error instead of "executed" when no effect was applied', async () => {
    const r = await run({ appliedComponents: 0, updatedParams: 0, skippedComponents: ['Lumetri'] });
    expect(r.calls).toBe(1);
    expect(r.error).toMatch(/Lumetri/);
    expect(r.status ?? '').not.toMatch(/executed|executado/);
    expect(r.applying).toBe(false);
  });

  it('applies through the guarded runner and reports success', async () => {
    const r = await run({ appliedComponents: 1, updatedParams: 3, skippedComponents: [] });
    expect(r.calls).toBe(1);
    expect(r.error).toBeNull();
    expect(r.applying).toBe(false);
  });
});

describe('Albert update download (B-09)', () => {
  it('drops a previously staged package when the new download fails, and reports success only when staged', async () => {
    const nodeSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(true);
    const dl = vi.spyOn(updaterStore, 'downloadAndStageUpdate');
    const before = useAlbertStore.getState().updaterState;
    useAlbertStore.setState({
      updaterStagedDir: 'C:\old',
      updaterStagedVersion: '1.0.0',
      updaterState: { ...before, availableManifest: { version: '9.9.9' } as never },
    });
    try {
      dl.mockRejectedValueOnce(new Error('checksum mismatch'));
      expect(await useAlbertStore.getState().downloadAndStageAlbertUpdate()).toBe(false);
      let s = useAlbertStore.getState();
      expect(s.updaterStagedDir).toBeNull();
      expect(s.updaterStagedVersion).toBeNull();
      expect(s.updaterState.lastError).toMatch(/checksum/);

      dl.mockResolvedValueOnce({ stagedDir: 'C:\new', version: '9.9.9' } as never);
      expect(await useAlbertStore.getState().downloadAndStageAlbertUpdate()).toBe(true);
      s = useAlbertStore.getState();
      expect(s.updaterStagedDir).toBe('C:\new');
    } finally {
      useAlbertStore.setState({ updaterStagedDir: null, updaterStagedVersion: null, updaterState: before });
      dl.mockRestore();
      nodeSpy.mockRestore();
    }
  });
});

describe('effect slider queue vs. removal/reset (B-05)', () => {
  it('a slider tick still queued behind an in-flight one is discarded when the effect is removed', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const sent: number[] = [];
    const paramSpy = vi.spyOn(cepBridge.hostApi, 'setClipEffectParam').mockImplementation(async (o) => {
      sent.push(Number(o.value));
      if (sent.length === 1) await gate;
      return { ok: true };
    });
    const removeSpy = vi.spyOn(cepBridge.hostApi, 'removeClipEffect').mockResolvedValue({ ok: true } as never);
    const setParam = (value: number) =>
      useAlbertStore
        .getState()
        .setClipEffectParam({ clipNodeId: 'clip:b05', componentIndex: 2, paramIndex: 0, kind: 'number', value });
    const getFx = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({ hasSequence: false } as never);
    try {
      const first = setParam(10);
      const second = setParam(20); // queued behind the in-flight tick
      await useAlbertStore.getState().removeClipEffect(2);
      release();
      await Promise.all([first, second]);
      expect(sent).toEqual([10]);
    } finally {
      getFx.mockRestore();
      paramSpy.mockRestore();
      removeSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });
});

describe('selection / animated property reads (B-07)', () => {
  it('a slower older read never overwrites the newer one', async () => {
    const cepSpy = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    const makeSel = (name: string) =>
      ({
        hasSequence: true,
        sequenceId: 's',
        sequenceName: name,
        sequenceWidth: 1920,
        sequenceHeight: 1080,
        frameRate: 30,
        totalSelectedClips: 0,
        editableClips: [],
        truncatedCount: 0,
      }) as never;
    const gates: Array<(v: never) => void> = [];
    const selSpy = vi.spyOn(cepBridge.hostApi, 'getSelectionState').mockImplementation(
      () => new Promise((resolve) => gates.push(resolve as (v: never) => void)),
    );
    try {
      const older = useAlbertStore.getState().refreshSelection();
      const newer = useAlbertStore.getState().refreshSelection();
      gates[1](makeSel('newer'));
      await newer;
      gates[0](makeSel('older'));
      await older;
      expect(useAlbertStore.getState().selectionRaw?.sequenceName).toBe('newer');
    } finally {
      selSpy.mockRestore();
      cepSpy.mockRestore();
    }
  });
});
