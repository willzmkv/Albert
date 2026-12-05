import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDefaultDataDir } from '../src/node/configStore';
import {
  resolveTrayDirectory,
  sanitizeTrayFileStem,
  sanitizeTrayInsertOptions,
  sanitizeTrayItem,
  sanitizeTrayProfile,
  TrayStore,
} from '../src/node/trayStore';
import type { TrayClipEntry, TrayItem } from '../src/shared/types';

function makeClip(overrides: Partial<TrayClipEntry> = {}): TrayClipEntry {
  return {
    id: 'clip-v1',
    clipName: 'Intro.mp4',
    kind: 'video',
    isAudio: false,
    startOffsetTicks: '0',
    durationTicks: '254016000000',
    inPointTicks: '0',
    outPointTicks: '254016000000',
    videoTrackOffset: 0,
    audioTrackOffset: 0,
    effects: [],
    ...overrides,
  };
}

function makeTrayItem(overrides: Partial<TrayItem> = {}): TrayItem {
  return {
    id: 'tray-intro',
    name: 'Intro Pack',
    folder: 'Intros',
    host: 'PPRO',
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
    totalDurationTicks: '254016000000',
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
    clips: [makeClip()],
    ...overrides,
  };
}

describe('trayStore', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-traystore-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('sanitizes Windows-safe file stems and resolves general & project tray directories', () => {
    expect(sanitizeTrayFileStem('CON')).toBe('_CON');
    expect(sanitizeTrayFileStem('prn')).toBe('_prn');
    expect(sanitizeTrayFileStem('AUX')).toBe('_AUX');
    expect(sanitizeTrayFileStem('nul')).toBe('_nul');
    expect(sanitizeTrayFileStem('COM1')).toBe('_COM1');
    expect(sanitizeTrayFileStem('LPT9')).toBe('_LPT9');
    expect(sanitizeTrayFileStem('Cut: Ep*01?.prproj')).toBe('Cut_ Ep_01_');
    expect(sanitizeTrayFileStem('   ...   ')).toBe('Projeto');

    const generalDir = path.join(tmpDir, 'AlbertData');
    expect(resolveTrayDirectory('general', null, null, generalDir)).toBe(
      path.join(generalDir, 'Trays'),
    );
    expect(resolveTrayDirectory('general')).toBe(path.join(getDefaultDataDir(), 'Trays'));

    const projFile = path.join(tmpDir, 'DocFilm', 'Cut.prproj');
    expect(resolveTrayDirectory('project', projFile, null, generalDir)).toBe(
      path.join(tmpDir, 'DocFilm', 'Trays', 'Cut'),
    );
    expect(resolveTrayDirectory('project', projFile, 'CON', generalDir)).toBe(
      path.join(tmpDir, 'DocFilm', 'Trays', '_CON'),
    );

    // Unsaved / invalid project paths return null
    expect(resolveTrayDirectory('project', '', null, generalDir)).toBeNull();
    expect(resolveTrayDirectory('project', '   ', 'Demo', generalDir)).toBeNull();
    expect(resolveTrayDirectory('project', null, 'Demo', generalDir)).toBeNull();
    expect(resolveTrayDirectory('project', 'relative/Cut.prproj', null, generalDir)).toBeNull();
    expect(resolveTrayDirectory('project', path.parse(tmpDir).root, null, generalDir)).toBeNull();
  });

  it('sanitizes insert options, tray items, and tray profiles while rejecting unsafe keys and paths', () => {
    expect(sanitizeTrayInsertOptions(null)).toEqual({
      action: 'insert',
      alignAt: 'playhead',
      durationMode: 'saved',
      trackPlacement: 'relative',
      collisionMode: 'stack-up',
    });
    expect(
      sanitizeTrayInsertOptions({
        action: 'apply',
        alignAt: 'selection-center',
        durationMode: 'trim-to-selection',
        trackPlacement: 'first-free',
        collisionMode: 'overwrite',
      }),
    ).toEqual({
      action: 'apply',
      alignAt: 'selection-center',
      durationMode: 'trim-to-selection',
      trackPlacement: 'first-free',
      collisionMode: 'overwrite',
    });
    expect(
      sanitizeTrayInsertOptions({
        action: 'invalid',
        alignAt: 'nope',
        durationMode: 'bad',
        trackPlacement: 'bad',
        collisionMode: 'bad',
      }),
    ).toEqual({
      action: 'insert',
      alignAt: 'playhead',
      durationMode: 'saved',
      trackPlacement: 'relative',
      collisionMode: 'stack-up',
    });

    // Item sanitization: folder cleanup, linked clip deduplication, and count recomputation
    const sanitizedItem = sanitizeTrayItem({
      id: 'item-1',
      name: '  Lower Third  ',
      folder: '  /Motion\\../Titles/  ',
      host: 'AEFT',
      totalDurationTicks: '508032000000',
      savedStartTicks: '-100',
      videoClipCount: 99,
      audioClipCount: -4,
      clips: [
        makeClip({ id: 'v1', linkGroupId: 'grp1', isAudio: false }),
        makeClip({ id: 'a1', linkGroupId: 'grp1', kind: 'audio', isAudio: true, clipName: 'Swoosh.wav' }),
        makeClip({ id: 'v1-dup', linkGroupId: 'grp1', isAudio: false }), // duplicate video in same linkGroupId
      ],
    });
    expect(sanitizedItem).not.toBeNull();
    expect(sanitizedItem?.name).toBe('Lower Third');
    expect(sanitizedItem?.folder).toBe('Motion/Titles');
    expect(sanitizedItem?.host).toBe('AEFT');
    expect(sanitizedItem?.savedStartTicks).toBe('0');
    expect(sanitizedItem?.clips).toHaveLength(2);
    expect(sanitizedItem?.videoClipCount).toBe(1);
    expect(sanitizedItem?.audioClipCount).toBe(1);

    expect(sanitizeTrayItem({ id: '__proto__', name: 'Evil', clips: [] })).toBeNull();
    expect(sanitizeTrayItem({ id: 't1', name: '   ', clips: [] })).toBeNull();
    expect(sanitizeTrayItem({ id: 't1', name: 'T', host: 'BAD', clips: [] })).toBeNull();

    // Profile sanitization rejects traversal, Windows reserved names, invalid host, and non-array items
    expect(sanitizeTrayProfile({ id: '../evil', name: 'X', host: 'PPRO', items: [] })).toBeNull();
    expect(sanitizeTrayProfile({ id: 'CON', name: 'X', host: 'PPRO', items: [] })).toBeNull();
    expect(sanitizeTrayProfile({ id: '__proto__', name: 'X', host: 'PPRO', items: [] })).toBeNull();
    expect(sanitizeTrayProfile({ id: 'ok', name: 'OK', host: 'BAD', items: [] })).toBeNull();
    expect(sanitizeTrayProfile({ id: 'ok', name: 'OK', host: 'PPRO', items: 'not-array' })).toBeNull();
  });

  it('seeds general and project profiles, handles unsaved projects, and recovers from corrupt JSON', () => {
    const generalDataDir = path.join(tmpDir, 'GeneralData');
    const store = new TrayStore({ generalDataDir });

    const generalProfiles = store.listProfiles('general');
    expect(generalProfiles).toHaveLength(1);
    expect(generalProfiles[0].id).toBe('default-trays');
    expect(generalProfiles[0].name).toBe('Padrão');
    expect(generalProfiles[0].host).toBe('PPRO');
    expect(generalProfiles[0].items).toEqual([]);
    expect(fs.existsSync(path.join(generalDataDir, 'Trays', 'default-trays.json'))).toBe(true);

    // Unsaved project: listProfiles returns [] without error, loadActiveProfile throws
    expect(store.listProfiles('project', '')).toEqual([]);
    expect(() => store.loadActiveProfile('project', '')).toThrow();

    // Saved project seeds project-trays in <projDir>/Trays/<projName>/project-trays.json
    const projPath = path.join(tmpDir, 'ClientProj', 'Sequence.prproj');
    const projProfiles = store.listProfiles('project', projPath, 'Client Spot');
    expect(projProfiles).toHaveLength(1);
    expect(projProfiles[0].id).toBe('project-trays');
    expect(projProfiles[0].name).toBe('Projeto');
    expect(
      fs.existsSync(path.join(tmpDir, 'ClientProj', 'Trays', 'Client Spot', 'project-trays.json')),
    ).toBe(true);

    // Corrupt JSON file is ignored and seeds cleanly when no valid profiles remain
    const defaultFile = path.join(generalDataDir, 'Trays', 'default-trays.json');
    fs.writeFileSync(defaultFile, '{corrupt json', 'utf8');
    const recovered = store.listProfiles('general');
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).toBe('default-trays');

    // Deterministic ordering across extra profile files (default first, then sorted)
    store.createProfile('general', null, null, 'Zeta');
    store.createProfile('general', null, null, 'Alpha');
    const sorted = store.listProfiles('general');
    expect(sorted.map((p) => p.id)).toEqual(['default-trays', 'alpha', 'zeta']);
    expect(store.loadActiveProfile('general', null, null, 'zeta').name).toBe('Zeta');
    expect(store.loadActiveProfile('general', null, null).id).toBe('default-trays');
  });

  it('supports profile CRUD, item upsert/duplicate/remove/search, and persistence across fresh instances', () => {
    const generalDataDir = path.join(tmpDir, 'GeneralData');
    const store = new TrayStore({ generalDataDir });

    // Guard against deleting missing or last remaining profile
    expect(() => store.deleteProfile('general', null, null, 'missing-id')).toThrow();
    expect(() => store.deleteProfile('general', null, null, 'default-trays')).toThrow();
    expect(() => store.deleteProfile('general', null, null, '../escape')).toThrow();

    const item1 = makeTrayItem({
      id: 'tray-whoosh',
      name: 'Whoosh Transition',
      folder: 'Transitions/Zoom',
      clips: [
        makeClip({ id: 'c1', clipName: 'Adj Zoom', kind: 'adjustment', isAudio: false }),
        makeClip({ id: 'c2', clipName: 'SFX_Whoosh_01.wav', kind: 'audio', isAudio: true }),
      ],
    });
    const item2 = makeTrayItem({
      id: 'tray-lower',
      name: 'Lower Third Clean',
      folder: 'Titles',
      clips: [makeClip({ id: 'c3', clipName: 'NamePlate.mogrt', kind: 'mogrt', isAudio: false })],
    });

    store.upsertTrayItem('general', null, null, 'default-trays', item1);
    store.upsertTrayItem('general', null, null, 'default-trays', item2);

    // Update existing item in place
    store.upsertTrayItem('general', null, null, 'default-trays', {
      ...item2,
      name: 'Lower Third Modern',
    });

    // Duplicate item (both default name and custom name)
    const afterDupDefault = store.duplicateTrayItem('general', null, null, 'default-trays', 'tray-lower');
    expect(afterDupDefault.items).toHaveLength(3);
    const afterDupCustom = store.duplicateTrayItem(
      'general',
      null,
      null,
      'default-trays',
      'tray-lower',
      'Lower Third Alt',
    );
    expect(afterDupCustom.items).toHaveLength(4);
    expect(afterDupCustom.items.some((it) => it.name === 'Lower Third Alt')).toBe(true);

    // Search by name, folder, and clip name (case-insensitive) + folder filter + profileId filter
    expect(store.searchTrayItems('general', null, null, 'whoosh').map((it) => it.id)).toEqual([
      'tray-whoosh',
    ]);
    expect(store.searchTrayItems('general', null, null, 'sfx_whoosh_01').map((it) => it.id)).toEqual([
      'tray-whoosh',
    ]);
    expect(store.searchTrayItems('general', null, null, 'zoom', 'Transitions')).toHaveLength(1);
    expect(store.searchTrayItems('general', null, null, 'zoom', 'Titles')).toHaveLength(0);
    expect(store.searchTrayItems('general', null, null, '', 'Titles')).toHaveLength(3);
    expect(store.searchTrayItems('general', null, null, 'whoosh', undefined, 'missing-prof')).toEqual([]);
    expect(store.searchTrayItems('project', '', null, 'whoosh')).toEqual([]);

    // Duplicating twice produces unique copy IDs
    const afterDupTwice = store.duplicateTrayItem('general', null, null, 'default-trays', 'tray-lower');
    expect(afterDupTwice.items.map((it) => it.id)).toContain('tray-lower-copy');
    expect(afterDupTwice.items.map((it) => it.id)).toContain('tray-lower-copy-2');

    // Remove item & verify persistence via fresh TrayStore instance
    store.removeTrayItem('general', null, null, 'default-trays', 'tray-lower');
    const freshStore = new TrayStore({ generalDataDir });
    const reloaded = freshStore.loadActiveProfile('general', null, null, 'default-trays');
    expect(reloaded.items).toHaveLength(4);
    expect(reloaded.items.find((it) => it.id === 'tray-lower')).toBeUndefined();
    expect(reloaded.items.find((it) => it.id === 'tray-whoosh')?.videoClipCount).toBe(1);
    expect(reloaded.items.find((it) => it.id === 'tray-whoosh')?.audioClipCount).toBe(1);

    // Create extra profile, delete default-trays, and verify default-trays is NOT resurrected on reload
    const extra = freshStore.createProfile('general', null, null, 'Edição Rápida', {
      copyFromProfileId: 'default-trays',
      host: 'AEFT',
    });
    expect(extra.id).toBe('edicao-rapida');
    expect(extra.host).toBe('AEFT');
    expect(extra.items).toHaveLength(4);

    const remaining = freshStore.deleteProfile('general', null, null, 'default-trays');
    expect(remaining.map((p) => p.id)).toEqual(['edicao-rapida']);
    expect(new TrayStore({ generalDataDir }).listProfiles('general').map((p) => p.id)).toEqual([
      'edicao-rapida',
    ]);
  });

  it('exports and imports tray profile JSON with schema validation, prototype-pollution checks, and targetProfileId guards', () => {
    const generalDataDir = path.join(tmpDir, 'GeneralData');
    const store = new TrayStore({ generalDataDir });
    const richItem = makeTrayItem({
      clips: [
        makeClip({
          id: 'adj-1',
          clipName: 'Adjustment Layer',
          kind: 'adjustment',
          syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
          effects: [
            {
              effectName: 'Lumetri Color',
              matchName: 'AE.ADBE Lumetri',
              isAudio: false,
              enabled: true,
              properties: [
                {
                  paramIndex: 0,
                  displayName: 'Exposure',
                  kind: 'number',
                  value: 1.2,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: 0, relSeconds: 0, value: 0, interp: 1 },
                    { offsetRatio: 1, relSeconds: 1, value: 1.2, interp: 1 },
                  ],
                },
                {
                  paramIndex: 1,
                  displayName: 'Tint',
                  kind: 'color',
                  value: [255, 128, 64, 255],
                  colorValue: [255, 128, 64, 255],
                },
              ],
            },
          ],
        }),
      ],
    });
    store.upsertTrayItem('general', null, null, 'default-trays', richItem);

    const exportedRaw = store.exportTrayProfileJson('general', null, null, 'default-trays');
    const envelope = JSON.parse(exportedRaw) as {
      kind: string;
      version: number;
      profile: { id: string; items: TrayItem[] };
    };
    expect(envelope.kind).toBe('albert-tray-profile');
    expect(envelope.version).toBe(1);
    expect(envelope.profile.id).toBe('default-trays');
    expect(envelope.profile.items).toHaveLength(1);

    // Import generates unique ID automatically
    const imported = store.importTrayProfileJson('general', null, null, exportedRaw, {
      name: 'Importado Studio',
    });
    expect(imported.id).toBe('importado-studio');
    expect(imported.name).toBe('Importado Studio');
    expect(imported.items).toHaveLength(1);
    expect(imported.items[0].clips[0].syntheticSpec).toEqual({
      kind: 'adjustment',
      width: 1920,
      height: 1080,
    });
    expect(imported.items[0].clips[0].effects[0].properties[0].keyframes).toHaveLength(2);
    expect(imported.items[0].clips[0].effects[0].properties[1].colorValue).toEqual([255, 128, 64, 255]);

    // Collision generates -2 suffix
    const importedAgain = store.importTrayProfileJson('general', null, null, exportedRaw, {
      name: 'Importado Studio',
    });
    expect(importedAgain.id).toBe('importado-studio-2');

    // Explicit targetProfileId overwrites that profile cleanly
    const overwritten = store.importTrayProfileJson('general', null, null, exportedRaw, {
      targetProfileId: 'importado-studio',
      name: 'Studio Atualizado',
    });
    expect(overwritten.id).toBe('importado-studio');
    expect(overwritten.name).toBe('Studio Atualizado');

    // Reject invalid targetProfileId (prototype pollution, blank, whitespace, path traversal, Windows reserved)
    for (const badId of ['__proto__', 'constructor', '   ', 'has space', '../evil', 'sub/dir', 'CON']) {
      expect(() =>
        store.importTrayProfileJson('general', null, null, exportedRaw, { targetProfileId: badId }),
      ).toThrow();
    }

    // Reject malformed JSON, wrong schema version/kind, and deep prototype pollution payloads
    expect(() => store.importTrayProfileJson('general', null, null, 'not-json')).toThrow();
    expect(() =>
      store.importTrayProfileJson(
        'general',
        null,
        null,
        JSON.stringify({ kind: 'albert-tray-profile', version: 2, profile: {} }),
      ),
    ).toThrow();
    expect(() =>
      store.importTrayProfileJson(
        'general',
        null,
        null,
        JSON.stringify({ kind: 'wrong-kind', version: 1, profile: {} }),
      ),
    ).toThrow();
    expect(() =>
      store.importTrayProfileJson(
        'general',
        null,
        null,
        '{"kind":"albert-tray-profile","version":1,"__proto__":{"polluted":true},"profile":{"id":"x","name":"Evil","host":"PPRO","items":[]}}',
      ),
    ).toThrow();
    expect(() =>
      store.importTrayProfileJson(
        'general',
        null,
        null,
        '{"kind":"albert-tray-profile","version":1,"profile":{"id":"x","name":"Evil","host":"PPRO","items":[{"id":"t1","name":"T","folder":"","host":"PPRO","clips":[],"constructor":{"bad":true}}]}}',
      ),
    ).toThrow();
  });
});
