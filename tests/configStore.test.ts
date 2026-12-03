import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../src/node/configStore';
import type { MogrtDefinition, PaletteRecord, PresetRecord } from '../src/shared/types';
import { MogrtControlType } from '../src/shared/types';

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
});
