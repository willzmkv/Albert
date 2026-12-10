import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../src/node/configStore';
import type {
  CurveSegmentMetaRecord,
  EtiquettePrefs,
  MogrtDefinition,
  PaletteRecord,
  PresetRecord,
  SavedCurvePreset,
} from '../src/shared/types';
import {
  DEFAULT_UPDATER_ALLOWED_HOSTS,
  DEFAULT_UPDATER_MANIFEST_URL,
  MogrtControlType,
  type ValetInsertPlacement,
} from '../src/shared/types';

describe('ConfigStore', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-config-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates default config containing only existing candidate library folders', () => {
    const existingLib = path.join(tmpDir, 'MyMogrts');
    fs.mkdirSync(existingLib, { recursive: true });
    const missingLib = path.join(tmpDir, 'DoesNotExist');

    const store = new ConfigStore({
      dataDir: path.join(tmpDir, 'data'),
      defaultLibraryCandidates: [
        { id: 'my-mogrts', name: 'My Mogrts', path: existingLib },
        { id: 'missing', name: 'Missing', path: missingLib },
      ],
    });

    const cfg = store.loadConfig();
    expect(cfg.libraries).toHaveLength(1);
    expect(cfg.libraries[0].path).toBe(existingLib);
    expect(cfg.bricksEnabled).toBe(false);
    expect(cfg.transitionCutMode).toBe(false);
  });

  it('adds and removes custom folders without duplicating normalized paths', () => {
    const folderA = path.join(tmpDir, 'PackA');
    fs.mkdirSync(folderA, { recursive: true });

    const store = new ConfigStore({
      dataDir: path.join(tmpDir, 'data'),
      defaultLibraryCandidates: [],
    });

    store.addLibraryFolder(folderA, 'Pack A');
    store.addLibraryFolder(folderA + path.sep, 'Pack A Duplicate');

    let cfg = store.loadConfig();
    expect(cfg.libraries).toHaveLength(1);
    expect(cfg.libraries[0].name).toBe('Pack A');

    store.removeLibraryFolder(cfg.libraries[0].id);
    cfg = store.loadConfig();
    expect(cfg.libraries).toHaveLength(0);
  });

  it('persists favorites, presets, palettes, and mogrt definition cache', () => {
    const store = new ConfigStore({
      dataDir: path.join(tmpDir, 'data'),
      defaultLibraryCandidates: [],
    });

    const favs = store.toggleFavorite('item-123');
    expect(favs).toEqual(['item-123']);
    expect(store.toggleFavorite('item-123')).toEqual([]);

    const preset: PresetRecord = {
      id: 'p1',
      name: 'Brand Title',
      templateKey: 'tpl-abc',
      createdAt: '2026-12-03T00:00:00.000Z',
      valuesByParamName: { Title: 'Hello', Scale: 120 },
    };
    store.savePreset(preset);
    expect(store.getPresets('tpl-abc')).toHaveLength(1);
    store.deletePreset('p1');
    expect(store.getPresets('tpl-abc')).toHaveLength(0);

    const palette: PaletteRecord = {
      id: 'pal1',
      name: 'Neon',
      colors: [[1, 0, 0.5], [0.1, 0.9, 1]],
    };
    store.savePalette(palette);
    expect(store.getPalettes()).toEqual([palette]);
    store.deletePalette('pal1');
    expect(store.getPalettes()).toEqual([]);

    const def: MogrtDefinition = {
      key: 'cap-1',
      capsuleId: 'cap-1',
      capsuleName: 'Test Title',
      sourcePath: 'D:\\test.mogrt',
      width: 1920,
      height: 1080,
      durationSeconds: 3,
      frameRate: 30,
      hasAudio: false,
      controls: [
        {
          id: '0',
          index: 0,
          type: MogrtControlType.Slider,
          name: 'Speed',
          defaultValue: 50,
          sliderMin: 0,
          sliderMax: 100,
        },
      ],
      usedFonts: ['Arial'],
      hasThumbPng: true,
      hasThumbMp4: false,
    };
    store.cacheDefinitions([def]);
    expect(store.findDefinition('cap-1')).toMatchObject({ capsuleName: 'Test Title' });
    expect(store.findDefinitionByName('Test Title')).toMatchObject({ capsuleId: 'cap-1' });
  });

  it('replaces an effect preset where it is, without moving it to the end', () => {
    const store = new ConfigStore({ dataDir: tmpDir, defaultLibraryCandidates: [] });
    const mk = (id: string, name: string) => ({ id, name, folderPath: 'Plates', source: 'albert' as const, createdAt: 'x', components: [] });
    store.saveEffectPreset(mk('a', 'A'));
    store.saveEffectPreset(mk('b', 'B'));
    store.saveEffectPreset(mk('c', 'C'));
    const next = store.replaceEffectPreset({ ...mk('b', 'B edited'), folderPath: 'Novos' });
    expect(next.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(store.getEffectPresets().find((p) => p.id === 'b')).toMatchObject({ name: 'B edited', folderPath: 'Novos' });
    expect(store.replaceEffectPreset(mk('z', 'Z')).map((p) => p.id)).toEqual(['a', 'b', 'c', 'z']); // unknown id is added
  });

  describe('plates folder migration (legacy "Albert Stacks")', () => {
    const plate = (id: string, folderPath: string) => ({
      id,
      name: id,
      folderPath,
      source: 'albert' as const,
      createdAt: '2026-01-01T00:00:00.000Z',
      components: [],
    });

    it('moves plates saved under the old Albert Stacks folder into Plates and keeps a copy of the file as it was', () => {
      fs.writeFileSync(
        path.join(tmpDir, 'effect-presets.json'),
        JSON.stringify([plate('old-1', 'Albert Stacks'), plate('old-2', ' albert stacks '), plate('new-1', 'Plates'), plate('mine', 'My Folder')]),
      );
      const store = new ConfigStore({ dataDir: tmpDir, defaultLibraryCandidates: [] });
      const loaded = store.getEffectPresets();
      expect(loaded.map((p) => p.folderPath)).toEqual(['Plates', 'Plates', 'Plates', 'My Folder']);
      expect(loaded.map((p) => p.id)).toEqual(['old-1', 'old-2', 'new-1', 'mine']);
      // persisted, so the next load needs no migration
      const onDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'effect-presets.json'), 'utf8'));
      expect(onDisk.map((p: { folderPath: string }) => p.folderPath)).toEqual(['Plates', 'Plates', 'Plates', 'My Folder']);
      const backup = JSON.parse(fs.readFileSync(path.join(tmpDir, 'effect-presets.before-plates-folder.json'), 'utf8'));
      expect(backup.map((p: { folderPath: string }) => p.folderPath)).toEqual(['Albert Stacks', ' albert stacks ', 'Plates', 'My Folder']);
    });

    it('does not touch the file or overwrite the backup when nothing is in the old folder', () => {
      const original = JSON.stringify([plate('a', 'Plates'), plate('b', 'Other')]);
      fs.writeFileSync(path.join(tmpDir, 'effect-presets.json'), original);
      const store = new ConfigStore({ dataDir: tmpDir, defaultLibraryCandidates: [] });
      expect(store.getEffectPresets()).toHaveLength(2);
      expect(fs.readFileSync(path.join(tmpDir, 'effect-presets.json'), 'utf8')).toBe(original);
      expect(fs.existsSync(path.join(tmpDir, 'effect-presets.before-plates-folder.json'))).toBe(false);
    });

    it('keeps the first backup if a plate lands in the old folder again later', () => {
      fs.writeFileSync(path.join(tmpDir, 'effect-presets.json'), JSON.stringify([plate('a', 'Albert Stacks')]));
      const store = new ConfigStore({ dataDir: tmpDir, defaultLibraryCandidates: [] });
      store.getEffectPresets();
      const firstBackup = fs.readFileSync(path.join(tmpDir, 'effect-presets.before-plates-folder.json'), 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'effect-presets.json'), JSON.stringify([plate('a', 'Plates'), plate('b', 'Albert Stacks')]));
      expect(store.getEffectPresets().map((p) => p.folderPath)).toEqual(['Plates', 'Plates']);
      expect(fs.readFileSync(path.join(tmpDir, 'effect-presets.before-plates-folder.json'), 'utf8')).toBe(firstBackup);
    });
  });

  it('persists expanded folder tree state across reloads', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    expect(store.getExpandedFolders()).toEqual({});
    store.saveExpandedFolders({
      'lib-1::': true,
      'lib-1::MOGRT': false,
      'lib-1::MOGRT/Titles': true,
    });

    const reloaded = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });
    expect(reloaded.getExpandedFolders()).toEqual({
      'lib-1::': true,
      'lib-1::MOGRT': false,
      'lib-1::MOGRT/Titles': true,
    });
  });

  it('persists custom curve presets and curve segment metadata safely without touching effect-presets.json', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    const sentinelEffectPresets = [
      {
        id: 'fx-keep',
        name: 'Do Not Touch',
        folderPath: '',
        source: 'albert' as const,
        createdAt: '2026-12-01T00:00:00.000Z',
        components: [],
      },
    ];
    const effectPresetsFile = path.join(dataDir, 'effect-presets.json');
    fs.writeFileSync(effectPresetsFile, JSON.stringify(sentinelEffectPresets), 'utf8');
    const beforeEffectPresetsRaw = fs.readFileSync(effectPresetsFile, 'utf8');

    const curvePresetA: SavedCurvePreset = {
      id: 'cp-a',
      name: 'Whip Out',
      curve: [0.16, 1, 0.3, 1],
      createdAt: '2026-12-04T00:00:00.000Z',
    };
    const curvePresetB: SavedCurvePreset = {
      id: 'cp-b',
      name: 'Soft Bounce',
      curve: [0.34, 1.4, 0.64, 1],
      createdAt: '2026-12-04T00:01:00.000Z',
    };

    expect(store.getCurvePresets()).toEqual([]);
    store.saveCurvePreset(curvePresetA);
    store.saveCurvePreset(curvePresetB);
    // Upsert existing id
    store.saveCurvePreset({ ...curvePresetA, name: 'Whip Out v2' });
    expect(store.getCurvePresets()).toHaveLength(2);
    expect(store.getCurvePresets().find((p) => p.id === 'cp-a')?.name).toBe('Whip Out v2');

    store.deleteCurvePreset('cp-b');
    expect(store.getCurvePresets()).toHaveLength(1);
    expect(store.getCurvePresets()[0].id).toBe('cp-a');

    const metaRecord: CurveSegmentMetaRecord = {
      key: 'clip-1:1:3',
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: '0', value: 100, interp: 0 },
        { ticks: '254016000000', value: 140, interp: 0 },
      ],
      segments: {
        '0:254016000000': {
          startTicks: '0',
          endTicks: '254016000000',
          curve: [0.22, 1, 0.36, 1],
          samples: 24,
          startValue: 100,
          endValue: 140,
        },
      },
      updatedAt: '2026-12-04T00:02:00.000Z',
    };

    expect(store.getCurveSegmentMetaMap()).toEqual({});
    store.upsertCurveSegmentMeta(metaRecord);
    expect(store.getCurveSegmentMetaMap()[metaRecord.key]).toEqual(metaRecord);

    const reloaded = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });
    expect(reloaded.getCurveSegmentMetaMap()[metaRecord.key]).toEqual(metaRecord);

    reloaded.deleteCurveSegmentMeta(metaRecord.key);
    expect(reloaded.getCurveSegmentMetaMap()).toEqual({});

    reloaded.saveCurveSegmentMetaMap({ [metaRecord.key]: metaRecord });
    expect(reloaded.getCurveSegmentMetaMap()).toEqual({ [metaRecord.key]: metaRecord });

    // Validate malformed JSON guards on curve-presets.json & curve-meta.json
    fs.writeFileSync(path.join(dataDir, 'curve-presets.json'), '{"not":"an array"}', 'utf8');
    expect(reloaded.getCurvePresets()).toEqual([]);

    fs.writeFileSync(path.join(dataDir, 'curve-meta.json'), '["not","an","object"]', 'utf8');
    expect(reloaded.getCurveSegmentMetaMap()).toEqual({});

    fs.writeFileSync(path.join(dataDir, 'curve-meta.json'), '{broken json', 'utf8');
    expect(reloaded.getCurveSegmentMetaMap()).toEqual({});

    // Partially corrupted arrays/maps filter out invalid items while keeping valid ones
    fs.writeFileSync(
      path.join(dataDir, 'curve-presets.json'),
      JSON.stringify([curvePresetA, { id: '', name: 'Bad', curve: [1, 2] }, null]),
      'utf8',
    );
    expect(reloaded.getCurvePresets()).toEqual([curvePresetA]);

    fs.writeFileSync(
      path.join(dataDir, 'curve-meta.json'),
      JSON.stringify({
        [metaRecord.key]: metaRecord,
        broken: { key: 'broken', anchors: 'not-array', segments: {} },
      }),
      'utf8',
    );
    expect(reloaded.getCurveSegmentMetaMap()).toEqual({ [metaRecord.key]: metaRecord });

    // effect-presets.json remains byte-for-byte untouched
    expect(fs.readFileSync(effectPresetsFile, 'utf8')).toBe(beforeEffectPresetsRaw);
  });

  it('rejects invalid curve presets, prototype-pollution keys, and invalid meta records on write', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    const validPreset: SavedCurvePreset = {
      id: 'cp-valid',
      name: 'Valid Ease',
      curve: [0.42, 0, 0.58, 1],
      createdAt: '2026-12-04T00:00:00.000Z',
    };
    expect(store.saveCurvePreset(validPreset)).toEqual([validPreset]);

    // Blank name and non-finite/malformed curve tuples must not overwrite or persist
    const badPresets: unknown[] = [
      { ...validPreset, id: 'cp-blank', name: '   ' },
      { ...validPreset, id: 'cp-nan', curve: [Number.NaN, 0, 1, 1] },
      { ...validPreset, id: 'cp-inf', curve: [Number.POSITIVE_INFINITY, 0, 1, 1] },
      { ...validPreset, id: 'cp-null', curve: [null, 0, 1, 1] },
      { ...validPreset, id: '__proto__' },
    ];
    for (const bad of badPresets) {
      expect(store.saveCurvePreset(bad as SavedCurvePreset)).toEqual([validPreset]);
    }
    expect(store.getCurvePresets()).toEqual([validPreset]);

    const validRecord: CurveSegmentMetaRecord = {
      key: 'clip-1:1:3',
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [{ ticks: '0', value: 100, interp: 0 }],
      segments: {
        '0:8467200000': {
          startTicks: '0',
          endTicks: '8467200000',
          curve: [0.42, 0, 0.58, 1],
          samples: 12,
          startValue: 100,
          endValue: 120,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    const persistedMap = store.saveCurveSegmentMetaMap({
      [validRecord.key]: validRecord,
      invalidEntry: { key: '', anchors: [], segments: {} } as unknown as CurveSegmentMetaRecord,
    });
    expect(persistedMap).toEqual({ [validRecord.key]: validRecord });
    expect(store.getCurveSegmentMetaMap()).toEqual({ [validRecord.key]: validRecord });

    // Reject invalid upsertCurveSegmentMeta and prototype-pollution keys
    const protoBypass = JSON.parse(`{"__proto__": ${JSON.stringify({ ...validRecord, key: '__proto__' })}}`) as Record<string, CurveSegmentMetaRecord>;
    const afterBadMap = store.saveCurveSegmentMetaMap({
      ...protoBypass,
      [validRecord.key]: validRecord,
    });
    expect(Object.prototype.hasOwnProperty.call(afterBadMap, '__proto__')).toBe(false);
    expect(afterBadMap).toEqual({ [validRecord.key]: validRecord });

    expect(
      store.upsertCurveSegmentMeta({ ...validRecord, key: '__proto__' }),
    ).toEqual({ [validRecord.key]: validRecord });
    expect(
      store.upsertCurveSegmentMeta({
        ...validRecord,
        key: 'clip-bad',
        paramIndex: Number.NaN,
      }),
    ).toEqual({ [validRecord.key]: validRecord });
    expect(store.getCurveSegmentMetaMap()).toEqual({ [validRecord.key]: validRecord });
  });

  it('persists concierge config flags, usage history, and etiquette preferences safely', () => {
    const store = new ConfigStore({
      dataDir: path.join(tmpDir, 'data'),
      defaultLibraryCandidates: [],
    });

    const initialCfg = store.loadConfig();
    expect(initialCfg.conciergePlayheadFallback).toBe(true);
    expect(initialCfg.conciergeExactCurve).toBe(false);
    expect(initialCfg.conciergeShortcut).toBe('Ctrl+Alt+K');
    expect(initialCfg.conciergeCommandShortcut).toBe('Ctrl+Shift+P');

    store.saveConfig({
      ...initialCfg,
      conciergePlayheadFallback: false,
      conciergeExactCurve: true,
      conciergeShortcut: 'ctrl + shift + space',
      conciergeCommandShortcut: 'bad_shortcut',
    });
    const updatedCfg = store.loadConfig();
    expect(updatedCfg.conciergePlayheadFallback).toBe(false);
    expect(updatedCfg.conciergeExactCurve).toBe(true);
    expect(updatedCfg.conciergeShortcut).toBe('Ctrl+Shift+Space');
    expect(updatedCfg.conciergeCommandShortcut).toBe('Ctrl+Shift+P');

    expect(store.getConciergeUsage()).toEqual({});
    const afterInvalid = store.recordConciergeUsage('__proto__', 1000);
    expect(Object.prototype.hasOwnProperty.call(afterInvalid, '__proto__')).toBe(false);
    expect(afterInvalid).toEqual({});

    store.recordConciergeUsage('effect:Lumetri Color', 1_700_000_000_000);
    const usage = store.recordConciergeUsage('effect:Lumetri Color', 1_700_000_060_000);
    expect(usage['effect:Lumetri Color']).toEqual({
      count: 2,
      lastUsedMs: 1_700_000_060_000,
    });
    expect(store.getConciergeUsage()['effect:Lumetri Color'].count).toBe(2);

    const prefs: EtiquettePrefs = {
      scope: 'selection',
      mode: 'replace',
      merge: 'merge',
      destIndex: 2,
      targetDb: -16,
      peakDb: -1,
      noiseDb: -48,
      highpassHz: 90,
      gainLimitDb: 12,
      downDbPerSec: 6,
      riseSec: 0.7,
    };
    const savedPrefs = store.saveEtiquettePrefs(prefs);
    expect(savedPrefs).toEqual(prefs);
    expect(store.getEtiquettePrefs()).toEqual(prefs);
  });

  it('creates default Valet and Updater config values without mutating shared constants', () => {
    const store = new ConfigStore({
      dataDir: path.join(tmpDir, 'data'),
      defaultLibraryCandidates: [],
    });

    const cfg = store.loadConfig();
    expect(cfg.valetInsertPlacement).toBe('above-selection' satisfies ValetInsertPlacement);
    expect(cfg.valetStaggerFrames).toBe(3);
    expect(cfg.valetTextMogrtPath).toBeUndefined();
    expect(cfg.activeValetProfileId).toBeUndefined();
    expect(cfg.updater).toEqual({
      manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
      allowedHosts: ['github.com', '*.githubusercontent.com'],
      autoCheckOnStartup: true,
    });

    // Mutating returned allowedHosts must not mutate DEFAULT_UPDATER_ALLOWED_HOSTS
    cfg.updater?.allowedHosts.push('evil.example.com');
    expect(DEFAULT_UPDATER_ALLOWED_HOSTS).toEqual(['github.com', '*.githubusercontent.com']);
  });

  it('sanitizes corrupt Valet and Updater config fields to safe defaults on load', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      JSON.stringify({
        libraries: [],
        bricksEnabled: false,
        ffmpegPath: '',
        ffprobePath: '',
        transitionCutMode: false,
        includeAudioOnInsert: true,
        keepTextsOnReplace: true,
        keepColorsOnReplace: true,
        valetInsertPlacement: 'invalid-placement',
        valetStaggerFrames: 999,
        valetTextMogrtPath: '   ',
        activeValetProfileId: 123,
        updater: {
          manifestUrl: 42,
          allowedHosts: ['', '   ', 'https://bad/path', 'bad host', '*', 123],
          autoCheckOnStartup: 'nope',
          lastCheckedAt: '   ',
          lastSkippedVersion: null,
        },
      }),
      'utf8',
    );

    const loadedHigh = store.loadConfig();
    expect(loadedHigh.valetInsertPlacement).toBe('above-selection');
    expect(loadedHigh.valetStaggerFrames).toBe(120);
    expect(loadedHigh.valetTextMogrtPath).toBeUndefined();
    expect(loadedHigh.activeValetProfileId).toBeUndefined();
    expect(loadedHigh.updater).toEqual({
      manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
      allowedHosts: ['github.com', '*.githubusercontent.com'],
      autoCheckOnStartup: true,
    });

    // Lower clamp & non-finite fallback & non-object updater
    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      JSON.stringify({
        libraries: [],
        valetStaggerFrames: 0,
        updater: 'corrupted',
      }),
      'utf8',
    );
    expect(store.loadConfig().valetStaggerFrames).toBe(1);
    expect(store.loadConfig().updater).toEqual({
      manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
      allowedHosts: ['github.com', '*.githubusercontent.com'],
      autoCheckOnStartup: true,
    });

    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      JSON.stringify({
        libraries: [],
        valetStaggerFrames: 'not-a-number',
        updater: {
          allowedHosts: 'not-an-array',
        },
      }),
      'utf8',
    );
    expect(store.loadConfig().valetStaggerFrames).toBe(3);
    expect(store.loadConfig().updater?.allowedHosts).toEqual([
      'github.com',
      '*.githubusercontent.com',
    ]);
  });

  it('preserves intentional Valet and Updater config values including empty manifestUrl and custom hosts', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    const initial = store.loadConfig();
    store.saveConfig({
      ...initial,
      activeValetProfileId: '  custom-profile  ',
      valetInsertPlacement: 'first-free',
      valetTextMogrtPath: '  D:\\Assets\\Title.mogrt  ',
      valetStaggerFrames: 7.4,
      updater: {
        manifestUrl: '',
        allowedHosts: ['  GitHub.COM ', '*.Example.ORG  ', 'github.com', '   '],
        autoCheckOnStartup: false,
        lastCheckedAt: ' 2026-12-05T01:02:03.000Z ',
        lastSkippedVersion: ' 1.2.3 ',
      },
    });

    const reloaded = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    }).loadConfig();

    expect(reloaded.activeValetProfileId).toBe('custom-profile');
    expect(reloaded.valetInsertPlacement).toBe('first-free');
    expect(reloaded.valetTextMogrtPath).toBe('D:\\Assets\\Title.mogrt');
    expect(reloaded.valetStaggerFrames).toBe(7);
    expect(reloaded.updater).toEqual({
      manifestUrl: '',
      allowedHosts: ['github.com', '*.example.org'],
      autoCheckOnStartup: false,
      lastCheckedAt: '2026-12-05T01:02:03.000Z',
      lastSkippedVersion: '1.2.3',
    });

    // Also preserve 'top' placement
    store.saveConfig({
      ...reloaded,
      valetInsertPlacement: 'top',
    });
    expect(store.loadConfig().valetInsertPlacement).toBe('top');
  });

  it('strips UTF-8 BOM on config/readJson and backs up corrupt config.json before resetting defaults', () => {
    const dataDir = path.join(tmpDir, 'data-bom-backup');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      '\uFEFF' + JSON.stringify({ bricksEnabled: true }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(dataDir, 'curve-presets.json'),
      '\uFEFF' +
        JSON.stringify([
          {
            id: 'c1',
            name: 'Ease',
            curve: [0.25, 0.1, 0.25, 1],
            createdAt: '2026-12-05T00:00:00.000Z',
          },
        ]),
      'utf8',
    );

    const store = new ConfigStore({ dataDir, defaultLibraryCandidates: [] });
    expect(store.loadConfig().bricksEnabled).toBe(true);
    expect(store.getCurvePresets()).toHaveLength(1);

    // Malformed config.json gets backed up as config.json.corrupt.*
    fs.writeFileSync(path.join(dataDir, 'config.json'), '{broken-json', 'utf8');
    const resetCfg = store.loadConfig();
    expect(resetCfg.bricksEnabled).toBe(false);
    const files = fs.readdirSync(dataDir);
    expect(files.some((f) => f.startsWith('config.json.corrupt.'))).toBe(true);
  });

  it('defaults language to en, persists pt-BR, and falls back invalid language values to en', () => {
    const dataDir = path.join(tmpDir, 'data-language');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    const defaultCfg = store.loadConfig();
    expect(defaultCfg.language).toBe('en');

    store.saveConfig({
      ...defaultCfg,
      language: 'pt-BR',
    });
    const reloadedPt = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    }).loadConfig();
    expect(reloadedPt.language).toBe('pt-BR');

    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      JSON.stringify({
        libraries: [],
        language: 'fr-FR',
      }),
      'utf8',
    );
    const fallbackCfg = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    }).loadConfig();
    expect(fallbackCfg.language).toBe('en');
  });

  it('has the Valet fit the height of its buttons by default, and keeps it off once switched off', () => {
    const dataDir = path.join(tmpDir, 'data-valet-fit');
    const store = new ConfigStore({ dataDir, defaultLibraryCandidates: [] });
    const cfg = store.loadConfig();
    expect(cfg.valetFitHeight).toBe(true);
    store.saveConfig({ ...cfg, valetFitHeight: false });
    expect(new ConfigStore({ dataDir, defaultLibraryCandidates: [] }).loadConfig().valetFitHeight).toBe(false);
    store.saveConfig({ ...cfg, valetFitHeight: 'nope' as unknown as boolean });
    expect(new ConfigStore({ dataDir, defaultLibraryCandidates: [] }).loadConfig().valetFitHeight).toBe(true);
  });

  it('keeps the user folders for Tray effects, dropping unsafe keys, blanks and non-strings, and trimming long names', () => {
    const dataDir = path.join(tmpDir, 'data-tray-effect-folders');
    const store = new ConfigStore({ dataDir, defaultLibraryCandidates: [] });
    const defaultCfg = store.loadConfig();
    expect(defaultCfg.trayEffectFolders).toEqual({});

    store.saveConfig({
      ...defaultCfg,
      trayEffectFolders: {
        'tray-1': '  Filmes  ',
        'tray-2': '',
        'tray-3': 7 as unknown as string,
        'tray-4': 'x'.repeat(200),
        constructor: 'Nope',
        prototype: 'Nope',
      },
    });
    const reloaded = new ConfigStore({ dataDir, defaultLibraryCandidates: [] }).loadConfig();
    expect(Object.keys(reloaded.trayEffectFolders ?? {}).sort()).toEqual(['tray-1', 'tray-4']);
    expect(reloaded.trayEffectFolders?.['tray-1']).toBe('Filmes');
    expect(reloaded.trayEffectFolders?.['tray-4']).toHaveLength(80);
    expect(Object.getPrototypeOf(reloaded.trayEffectFolders ?? {})).toBe(Object.prototype);
  });

  it('defaults pinnedEffectFolders to empty array and sanitizes/deduplicates pinned folder paths', () => {
    const dataDir = path.join(tmpDir, 'data-pinned-effect-folders');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    const defaultCfg = store.loadConfig();
    expect(defaultCfg.pinnedEffectFolders).toEqual([]);

    store.saveConfig({
      ...defaultCfg,
      pinnedEffectFolders: [
        '  Video Effects/Distort  ',
        '',
        '__proto__',
        'constructor',
        'prototype',
        'Video Effects/Distort',
        'Video Effects/Sapphire',
        123 as unknown as string,
      ],
    });

    const reloaded = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    }).loadConfig();
    expect(reloaded.pinnedEffectFolders).toEqual([
      'Video Effects/Distort',
      'Video Effects/Sapphire',
    ]);
  });

  it('updateConfig atomically merges partial patches and nested updater fields without losing libraries', () => {
    const dataDir = path.join(tmpDir, 'data-update-config');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    const initial = store.loadConfig();
    store.saveConfig({
      ...initial,
      language: 'pt-BR',
      valetTextMogrtPath: 'D:\\Mogrts\\Basic Title.mogrt',
      libraries: [
        {
          id: 'lib-assets',
          name: 'Assets',
          path: 'D:\\Assets',
          enabled: true,
        },
      ],
    });

    const afterUpdater = store.updateConfig({
      updater: {
        manifestUrl: initial.updater?.manifestUrl ?? 'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json',
        allowedHosts: initial.updater?.allowedHosts ?? ['github.com', '*.githubusercontent.com'],
        autoCheckOnStartup: initial.updater?.autoCheckOnStartup ?? true,
        ...initial.updater,
        lastCheckedAt: '2026-12-07T15:00:00.000Z',
      },
    });
    expect(afterUpdater.language).toBe('pt-BR');
    expect(afterUpdater.valetTextMogrtPath).toBe('D:\\Mogrts\\Basic Title.mogrt');
    expect(afterUpdater.libraries).toHaveLength(1);
    expect(afterUpdater.updater?.lastCheckedAt).toBe('2026-12-07T15:00:00.000Z');

    const afterToggle = store.updateConfig({
      valetPinnedBottom: true,
    });
    expect(afterToggle.valetPinnedBottom).toBe(true);
    expect(afterToggle.language).toBe('pt-BR');
    expect(afterToggle.valetTextMogrtPath).toBe('D:\\Mogrts\\Basic Title.mogrt');
    expect(afterToggle.libraries.map((l) => l.path)).toEqual(['D:\\Assets']);
    expect(afterToggle.updater?.lastCheckedAt).toBe('2026-12-07T15:00:00.000Z');

    const reloaded = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    }).loadConfig();
    expect(reloaded.language).toBe('pt-BR');
    expect(reloaded.valetPinnedBottom).toBe(true);
    expect(reloaded.valetTextMogrtPath).toBe('D:\\Mogrts\\Basic Title.mogrt');
    expect(reloaded.libraries.map((l) => l.path)).toEqual(['D:\\Assets']);
    expect(reloaded.updater?.lastCheckedAt).toBe('2026-12-07T15:00:00.000Z');
  });

  it('preserves config.json on disk on transient EBUSY read errors while still backing up genuinely corrupt JSON', () => {
    const dataDir = path.join(tmpDir, 'data-ebusy-resilience');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    const seed = {
      ...store.loadConfig(),
      language: 'pt-BR' as const,
      valetTextMogrtPath: 'D:\\Title.mogrt',
    };
    store.saveConfig(seed);

    const cfgPath = path.join(dataDir, 'config.json');
    const beforeRaw = fs.readFileSync(cfgPath, 'utf8');

    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args) => {
      if (String(args[0]) === cfgPath) {
        const err = new Error('EBUSY: resource busy or locked') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return '';
    });

    try {
      // Cached lastGoodConfig stays intact without touching config.json or creating .corrupt.*
      const duringLock = store.loadConfig();
      expect(duringLock.language).toBe('pt-BR');
      expect(duringLock.valetTextMogrtPath).toBe('D:\\Title.mogrt');

      // Even a fresh ConfigStore instance encountering EBUSY does NOT overwrite or rename config.json
      const freshStore = new ConfigStore({
        dataDir,
        defaultLibraryCandidates: [],
      });
      freshStore.loadConfig();
      expect(fs.readdirSync(dataDir).some((f) => f.includes('.corrupt.'))).toBe(false);
    } finally {
      readSpy.mockRestore();
    }

    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(beforeRaw);
    expect(
      new ConfigStore({
        dataDir,
        defaultLibraryCandidates: [],
      }).loadConfig().language,
    ).toBe('pt-BR');

    // Genuine JSON corruption still backs up to .corrupt.* and recovers defaults
    fs.writeFileSync(cfgPath, '{invalid-json', 'utf8');
    const recovered = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    }).loadConfig();
    expect(recovered.language).toBe('en');
    expect(fs.readdirSync(dataDir).some((f) => f.startsWith('config.json.corrupt.'))).toBe(true);
  });

  it('persists UI state (workspace layout, presets, browse sidebars, curves layout) in ui-state.json', () => {
    const dataDir = path.join(tmpDir, 'data-ui-state');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    expect(store.getUiState()).toEqual({});

    const updated = store.updateUiState({
      workspaceLayout: { type: 'leaf', id: 'p1', tabs: ['browse'], activeTab: 'browse' },
      workspacePresets: [{ id: 'custom-1', name: 'My Layout', layout: { id: 'p1' } }],
      browseSidebarWidth: 340,
      browseSidebarHeight: 280,
      curvesLayoutPrefs: { showGrid: false, snapValue: 5 },
    });
    expect(updated.browseSidebarWidth).toBe(340);
    expect(updated.browseSidebarHeight).toBe(280);

    const partial = store.updateUiState({
      browseSidebarWidth: 420,
    });
    expect(partial.browseSidebarWidth).toBe(420);
    expect(partial.browseSidebarHeight).toBe(280);
    expect(partial.workspacePresets).toHaveLength(1);
    expect(partial.curvesLayoutPrefs).toEqual({ showGrid: false, snapValue: 5 });

    const reloaded = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    }).getUiState();
    expect(reloaded).toEqual(partial);
  });

  it('refuses mutating secondary stores on transient EBUSY io-error instead of overwriting user data (A-04)', () => {
    const dataDir = path.join(tmpDir, 'data-ebusy-mutators');
    const store = new ConfigStore({
      dataDir,
      defaultLibraryCandidates: [],
    });

    store.toggleFavorite('existing-fav');
    store.saveEffectPreset({
      id: 'fx-1',
      name: 'Look',
      folderPath: 'Custom',
      source: 'albert',
      components: [],
      createdAt: '2026-12-09T00:00:00.000Z',
    });
    store.updateUiState({ browseSidebarWidth: 360 });

    const favPath = path.join(dataDir, 'favorites.json');
    const fxPath = path.join(dataDir, 'effect-presets.json');
    const uiPath = path.join(dataDir, 'ui-state.json');
    const favBefore = fs.readFileSync(favPath, 'utf8');
    const fxBefore = fs.readFileSync(fxPath, 'utf8');
    const uiBefore = fs.readFileSync(uiPath, 'utf8');

    const realReadFileSync = fs.readFileSync.bind(fs);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args) => {
      const target = String(args[0]);
      if (target === favPath || target === fxPath || target === uiPath) {
        const err = new Error('EBUSY: resource busy or locked') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return realReadFileSync(...args);
    });

    try {
      expect(() => store.toggleFavorite('new-fav')).toThrow();
      expect(() => store.deleteEffectPreset('fx-1')).toThrow();
      expect(() => store.updateUiState({ browseSidebarHeight: 240 })).toThrow();
      expect(fs.readdirSync(dataDir).some((f) => f.includes('.corrupt.'))).toBe(false);
    } finally {
      readSpy.mockRestore();
    }

    expect(fs.readFileSync(favPath, 'utf8')).toBe(favBefore);
    expect(fs.readFileSync(fxPath, 'utf8')).toBe(fxBefore);
    expect(fs.readFileSync(uiPath, 'utf8')).toBe(uiBefore);
    expect(store.getFavorites()).toEqual(['existing-fav']);
    expect(store.getEffectPresets().map((p) => p.id)).toEqual(['fx-1']);
    expect(store.getUiState().browseSidebarWidth).toBe(360);
  });
});
