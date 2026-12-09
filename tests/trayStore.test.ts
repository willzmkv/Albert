import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

    // Ticks edge cases: invalid strings, decimals, huge BigInt, 1e21 number, negative totalDurationTicks fallback
    const ticksEdgeItem = sanitizeTrayItem({
      id: 'ticks-edge',
      name: 'Ticks Edge',
      totalDurationTicks: '-100',
      savedStartTicks: '12.3',
      clips: [
        makeClip({
          id: 'c-huge',
          startOffsetTicks: 'abc',
          durationTicks: '999999999999999999999999',
          inPointTicks: '',
          outPointTicks: 1e21 as unknown as string,
        }),
      ],
    });
    expect(ticksEdgeItem).not.toBeNull();
    expect(ticksEdgeItem?.savedStartTicks).toBe('0');
    expect(ticksEdgeItem?.clips[0].startOffsetTicks).toBe('0');
    expect(ticksEdgeItem?.clips[0].durationTicks).toBe('999999999999999999999999');
    expect(ticksEdgeItem?.clips[0].inPointTicks).toBe('0');
    expect(ticksEdgeItem?.clips[0].outPointTicks).toBe('1000000000000000000000');
    expect(ticksEdgeItem?.totalDurationTicks).toBe('999999999999999999999999');

    // Profile sanitization rejects traversal, whitespace around id, Windows reserved names, invalid host, and non-array items
    expect(sanitizeTrayProfile({ id: '../evil', name: 'X', host: 'PPRO', items: [] })).toBeNull();
    expect(sanitizeTrayProfile({ id: ' ok ', name: 'X', host: 'PPRO', items: [] })).toBeNull();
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

    // Corrupt JSON file is backed up (.corrupt.*) and seeds cleanly when no valid profiles remain
    const defaultFile = path.join(generalDataDir, 'Trays', 'default-trays.json');
    fs.writeFileSync(defaultFile, '{corrupt json', 'utf8');
    const recovered = store.listProfiles('general');
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).toBe('default-trays');
    expect(
      fs.readdirSync(path.join(generalDataDir, 'Trays')).some((f) => f.startsWith('default-trays.json.corrupt.')),
    ).toBe(true);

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
    expect(store.searchTrayItems('general', null, null, 'whoosh', 'TransitionsExtra')).toHaveLength(0);
    expect(store.searchTrayItems('general', null, null, 'whoosh', undefined, 'missing-prof')).toEqual([]);
    expect(store.searchTrayItems('project', '', null, 'whoosh')).toEqual([]);
    expect(() =>
      store.duplicateTrayItem('general', null, null, 'default-trays', 'does-not-exist'),
    ).toThrow();
    expect(() =>
      store.exportTrayProfileJson('general', null, null, 'does-not-exist'),
    ).toThrow();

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

    // Invalid import in an empty data dir MUST NOT seed default-trays.json on disk
    const freshEmptyDir = path.join(tmpDir, 'FreshEmptyData');
    const emptyStore = new TrayStore({ generalDataDir: freshEmptyDir });
    expect(() =>
      emptyStore.importTrayProfileJson('general', null, null, exportedRaw, {
        targetProfileId: '../escape',
      }),
    ).toThrow();
    expect(() =>
      emptyStore.importTrayProfileJson(
        'general',
        null,
        null,
        JSON.stringify({
          kind: 'albert-tray-profile',
          version: 1,
          profile: { id: 'bad-host', name: 'Bad Host', host: 'INVALID', items: [] },
        }),
      ),
    ).toThrow();
    expect(fs.existsSync(path.join(freshEmptyDir, 'Trays', 'default-trays.json'))).toBe(false);

    // Windows case-insensitive ID collision handling on createProfile & importTrayProfileJson
    const caseCol = store.importTrayProfileJson('general', null, null, exportedRaw, {
      targetProfileId: 'AlphaCase',
      name: 'Alpha Case',
    });
    expect(caseCol.id).toBe('AlphaCase');
    const caseAuto = store.importTrayProfileJson('general', null, null, exportedRaw, {
      name: 'alphacase',
    });
    expect(caseAuto.id).toBe('alphacase-2');
    const caseOverwrite = store.importTrayProfileJson('general', null, null, exportedRaw, {
      targetProfileId: 'alphacase',
      name: 'Alpha Lower',
    });
    expect(caseOverwrite.id).toBe('alphacase');
    expect(
      store.listProfiles('general').filter((p) => p.id.toLowerCase() === 'alphacase'),
    ).toHaveLength(1);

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

  it('isolates returned clones and DAG shared plain objects inside effect values', () => {
    const generalDataDir = path.join(tmpDir, 'CloneIsolationData');
    const store = new TrayStore({ generalDataDir });

    const sharedObj = { weight: 0.75 };
    const inputItem = makeTrayItem({
      id: 'dag-item',
      clips: [
        makeClip({
          id: 'c1',
          kind: 'solid',
          syntheticSpec: { kind: 'solid', colorHex: '#336699', width: 1280, height: 720 },
          effects: [
            {
              effectName: 'Custom',
              matchName: 'AE.Custom',
              properties: [
                {
                  paramIndex: 0,
                  displayName: 'DAG',
                  kind: 'opaque',
                  value: { a: sharedObj, b: sharedObj },
                  keyframes: [{ offsetRatio: 0, relSeconds: 0, value: { ref: sharedObj }, interp: 1 }],
                },
              ],
            },
          ],
        }),
      ],
    });

    const afterUpsert = store.upsertTrayItem('general', null, null, 'default-trays', inputItem);
    // Both branches of DAG value must be preserved
    const storedVal = afterUpsert.items[0].clips[0].effects[0].properties[0].value as {
      a: { weight: number };
      b: { weight: number };
    };
    expect(storedVal).toEqual({ a: { weight: 0.75 }, b: { weight: 0.75 } });

    // Mutate input object and returned object aggressively -> stored disk state must remain isolated
    inputItem.name = 'Mutated Input';
    inputItem.clips[0].syntheticSpec!.colorHex = '#000000';
    sharedObj.weight = 999;
    afterUpsert.items[0].clips[0].effects[0].properties[0].keyframes![0].relSeconds = 999;
    afterUpsert.items[0].clips.pop();

    const reloaded = new TrayStore({ generalDataDir }).loadActiveProfile(
      'general',
      null,
      null,
      'default-trays',
    );
    expect(reloaded.items[0].name).toBe('Intro Pack');
    expect(reloaded.items[0].clips).toHaveLength(1);
    expect(reloaded.items[0].clips[0].syntheticSpec?.colorHex).toBe('#336699');
    expect(reloaded.items[0].clips[0].effects[0].properties[0].value).toEqual({
      a: { weight: 0.75 },
      b: { weight: 0.75 },
    });
    expect(reloaded.items[0].clips[0].effects[0].properties[0].keyframes?.[0].relSeconds).toBe(0);

    // Mutating source after copyFromProfileId does not mutate copy
    const copied = store.createProfile('general', null, null, 'Copied', {
      copyFromProfileId: 'default-trays',
    });
    store.removeTrayItem('general', null, null, 'default-trays', 'dag-item');
    expect(store.loadActiveProfile('general', null, null, copied.id).items).toHaveLength(1);
  });

  it('preserves transition-cut alignAt, isAdjustmentLayer on mogrt clips, and clamps transitionCutOffsetTicks while staying compatible with legacy items', () => {
    expect(sanitizeTrayInsertOptions({ alignAt: 'transition-cut' })).toEqual({
      action: 'insert',
      alignAt: 'transition-cut',
      durationMode: 'saved',
      trackPlacement: 'relative',
      collisionMode: 'stack-up',
    });

    // Legacy item without transitionCutOffsetTicks or isAdjustmentLayer omits both fields
    const legacy = sanitizeTrayItem({
      id: 'legacy-item',
      name: 'Legacy',
      totalDurationTicks: '254016000000',
      clips: [makeClip({ id: 'leg-1' })],
    });
    expect(legacy).not.toBeNull();
    expect('transitionCutOffsetTicks' in legacy!).toBe(false);
    expect('isAdjustmentLayer' in legacy!.clips[0]).toBe(false);

    // Clamping high transitionCutOffsetTicks to BigInt(totalDurationTicks), preserving signed negative offsets, and rejecting invalid strings
    const clampedHigh = sanitizeTrayItem({
      id: 'clamp-high',
      name: 'High Cut',
      totalDurationTicks: '254016000000',
      transitionCutOffsetTicks: '999999999999',
      clips: [makeClip({ id: 'ch-1' })],
    });
    expect(clampedHigh?.transitionCutOffsetTicks).toBe('254016000000');

    const signedNegative = sanitizeTrayItem({
      id: 'signed-neg',
      name: 'Negative Cut',
      totalDurationTicks: '254016000000',
      transitionCutOffsetTicks: '-5000',
      clips: [makeClip({ id: 'cl-1' })],
    });
    expect(signedNegative?.transitionCutOffsetTicks).toBe('-5000');

    const signedNegativeNum = sanitizeTrayItem({
      id: 'signed-neg-num',
      name: 'Negative Numeric Cut',
      totalDurationTicks: '254016000000',
      transitionCutOffsetTicks: -25427001600 as unknown as string,
      clips: [makeClip({ id: 'cl-2' })],
    });
    expect(signedNegativeNum?.transitionCutOffsetTicks).toBe('-25427001600');

    const invalidCut = sanitizeTrayItem({
      id: 'invalid-cut',
      name: 'Bad Cut',
      totalDurationTicks: '254016000000',
      transitionCutOffsetTicks: 'not-a-tick',
      clips: [makeClip({ id: 'ic-1' })],
    });
    expect(invalidCut?.transitionCutOffsetTicks).toBeUndefined();

    // Full roundtrip: upsert -> loadActiveProfile -> exportTrayProfileJson -> importTrayProfileJson
    const generalDataDir = path.join(tmpDir, 'TransitionCutRoundtrip');
    const store = new TrayStore({ generalDataDir });
    const transitionItem = makeTrayItem({
      id: 'tray-ac-trans',
      name: 'Random Rotating Stripes',
      totalDurationTicks: '254016000000',
      transitionCutOffsetTicks: '127008000000',
      defaultInsertOptions: {
        action: 'insert',
        alignAt: 'transition-cut',
        durationMode: 'saved',
        trackPlacement: 'relative',
        collisionMode: 'stack-up',
      },
      clips: [
        makeClip({
          id: 'ac-map',
          clipName: 'Map - Random Rotating Stripes (ae64f693)',
          kind: 'mogrt',
          mogrtPath: 'G:\\Assets\\Map.aegraphic',
          isAdjustmentLayer: true,
          syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
        }),
        makeClip({
          id: 'ac-shape',
          clipName: 'Simple Shapes 1 (4004ab0a)',
          kind: 'mogrt',
          mogrtPath: 'G:\\Assets\\SimpleShapes.aegraphic',
          isAdjustmentLayer: false,
        }),
      ],
    });

    store.upsertTrayItem('general', null, null, 'default-trays', transitionItem);
    const reloaded = new TrayStore({ generalDataDir }).loadActiveProfile(
      'general',
      null,
      null,
      'default-trays',
    );
    expect(reloaded.items[0].defaultInsertOptions.alignAt).toBe('transition-cut');
    expect(reloaded.items[0].transitionCutOffsetTicks).toBe('127008000000');
    expect(reloaded.items[0].clips[0].kind).toBe('mogrt');
    expect(reloaded.items[0].clips[0].isAdjustmentLayer).toBe(true);
    expect(reloaded.items[0].clips[1].isAdjustmentLayer).toBe(false);

    const numericCut = sanitizeTrayItem({
      id: 'num-cut',
      name: 'Numeric Cut',
      totalDurationTicks: '0',
      transitionCutOffsetTicks: 50000 as unknown as string,
      clips: [makeClip({ id: 'nc-1', durationTicks: '254016000000' })],
    });
    expect(numericCut?.transitionCutOffsetTicks).toBe('50000');

    const exported = store.exportTrayProfileJson('general', null, null, 'default-trays');
    const imported = store.importTrayProfileJson('general', null, null, exported, {
      name: 'AC Imported',
    });
    expect(imported.items[0].defaultInsertOptions.alignAt).toBe('transition-cut');
    expect(imported.items[0].transitionCutOffsetTicks).toBe('127008000000');
    expect(imported.items[0].clips[0].isAdjustmentLayer).toBe(true);
    expect(imported.items[0].clips[1].isAdjustmentLayer).toBe(false);

    const duplicated = store.duplicateTrayItem(
      'general',
      null,
      null,
      'default-trays',
      'tray-ac-trans',
      'AC Copy',
    );
    const dupItem = duplicated.items.find((it) => it.name === 'AC Copy');
    expect(dupItem?.defaultInsertOptions.alignAt).toBe('transition-cut');
    expect(dupItem?.transitionCutOffsetTicks).toBe('127008000000');
    expect(dupItem?.clips[0].isAdjustmentLayer).toBe(true);
    expect(dupItem?.clips[1].isAdjustmentLayer).toBe(false);
  });

  it('handles UTF-8 BOM, flexible import formats, case-insensitive lookup, safe case-collision overwrite, and rejects all-invalid items', () => {
    const generalDataDir = path.join(tmpDir, 'FlexibleImport');
    const store = new TrayStore({ generalDataDir });

    // Direct TrayProfile with UTF-8 BOM
    const directProfile = store.importTrayProfileJson(
      'general',
      null,
      null,
      '\uFEFF' +
        JSON.stringify({
          name: 'Direct Profile',
          items: [makeTrayItem({ id: 'dp-1', name: 'Item One' })],
        }),
      { targetProfileId: 'AlphaCase' },
    );
    expect(directProfile.id).toBe('AlphaCase');
    expect(store.loadActiveProfile('general', null, null, 'alphacase').name).toBe('Direct Profile');

    // Single TrayItem JSON
    const singleItemImported = store.importTrayProfileJson(
      'general',
      null,
      null,
      JSON.stringify(makeTrayItem({ id: 'single-1', name: 'Solo Clip' })),
    );
    expect(singleItemImported.items).toHaveLength(1);
    expect(singleItemImported.items[0].name).toBe('Solo Clip');

    // Safe case-collision overwrite does not lose data even before rename normalization
    const caseOverwritten = store.importTrayProfileJson(
      'general',
      null,
      null,
      JSON.stringify({ name: 'Lower Case Overwrite', items: [] }),
      { targetProfileId: 'alphacase' },
    );
    expect(caseOverwritten.id).toBe('alphacase');
    expect(store.loadActiveProfile('general', null, null, 'alphacase').name).toBe('Lower Case Overwrite');

    // Non-empty items where all entries fail sanitization throws explicitly
    expect(() =>
      store.importTrayProfileJson(
        'general',
        null,
        null,
        JSON.stringify({ name: 'Bad Items', items: [{ id: '', name: '', clips: [] }] }),
      ),
    ).toThrow(/Nenhum item v[aá]lido/i);

    // Signed negative transitionCutOffsetTicks survives upsert -> reload -> export -> import -> duplicate
    const negItem = makeTrayItem({
      id: 'neg-cut-roundtrip',
      name: 'After Cut Transition',
      totalDurationTicks: '254016000000',
      transitionCutOffsetTicks: '-25427001600',
      defaultInsertOptions: {
        action: 'insert',
        alignAt: 'transition-cut',
        durationMode: 'saved',
        trackPlacement: 'relative',
        collisionMode: 'stack-up',
      },
    });
    store.upsertTrayItem('general', null, null, 'alphacase', negItem);
    const reloadedNeg = store.loadActiveProfile('general', null, null, 'alphacase');
    expect(reloadedNeg.items.find((it) => it.id === 'neg-cut-roundtrip')?.transitionCutOffsetTicks).toBe(
      '-25427001600',
    );
    const exportedNeg = store.exportTrayProfileJson('general', null, null, 'alphacase');
    const reimportedNeg = store.importTrayProfileJson('general', null, null, exportedNeg, {
      name: 'Neg Reimported',
    });
    expect(reimportedNeg.items.find((it) => it.id === 'neg-cut-roundtrip')?.transitionCutOffsetTicks).toBe(
      '-25427001600',
    );
    const dupNeg = store.duplicateTrayItem('general', null, null, 'alphacase', 'neg-cut-roundtrip', 'Neg Copy');
    expect(dupNeg.items.find((it) => it.name === 'Neg Copy')?.transitionCutOffsetTicks).toBe(
      '-25427001600',
    );
  });

  it('internalizes .aegraphic, .mogrt, and Animation Composer media into native Tray assets vault, migrates existing profiles, and safely prunes unreferenced copies', () => {
    const generalDataDir = path.join(tmpDir, 'AppDataAlbert');
    const acRoot = path.join(tmpDir, 'External', 'Animation Composer', 'Packs');
    const userProjMedia = path.join(tmpDir, 'External', 'ClientFootage');
    fs.mkdirSync(path.join(acRoot, 'Assets'), { recursive: true });
    fs.mkdirSync(path.join(acRoot, 'Audio'), { recursive: true });
    fs.mkdirSync(userProjMedia, { recursive: true });

    const aeFile = path.join(acRoot, 'Assets', 'Map - Rotating Stripes #9f22ad25.aegraphic');
    const mogrtFile = path.join(acRoot, 'Assets', 'Callout.mogrt');
    const acWavFile = path.join(acRoot, 'Audio', 'Whoosh 01.wav');
    const footageFile = path.join(userProjMedia, 'CameraA.mp4');
    fs.writeFileSync(aeFile, Buffer.from('FAKE-AEGRAPHIC-ZIP-BYTES-0123456789'));
    fs.writeFileSync(mogrtFile, Buffer.from('FAKE-MOGRT-ZIP-BYTES-0123456789'));
    fs.writeFileSync(acWavFile, Buffer.from('RIFF0000WAVEfmt-sfx-bytes'));
    fs.writeFileSync(footageFile, Buffer.from('CAMERA-MP4-BYTES'));

    const store = new TrayStore({ generalDataDir });
    const trayAssetsDir = path.join(generalDataDir, 'Trays', 'assets');

    // 1. Capture/upsert internalizes .aegraphic + AC SFX while keeping unrelated project footage path untouched
    const saved = store.upsertTrayItem(
      'general',
      null,
      null,
      'default-trays',
      makeTrayItem({
        id: 'native-ac-1',
        name: 'Map + SFX',
        clips: [
          makeClip({
            id: 'c-ae',
            clipName: 'Map',
            kind: 'mogrt',
            mogrtPath: aeFile,
            isAdjustmentLayer: true,
          }),
          makeClip({
            id: 'c-wav',
            clipName: 'Whoosh 01.wav',
            kind: 'audio',
            isAudio: true,
            mediaPath: acWavFile,
          }),
          makeClip({
            id: 'c-cam',
            clipName: 'CameraA.mp4',
            kind: 'video',
            mediaPath: footageFile,
          }),
        ],
      }),
    );

    const savedClips = saved.items.find((it) => it.id === 'native-ac-1')?.clips ?? [];
    const vaultedAe = savedClips[0].mogrtPath ?? '';
    const vaultedWav = savedClips[1].mediaPath ?? '';
    expect(vaultedAe.startsWith(trayAssetsDir)).toBe(true);
    expect(vaultedAe.endsWith('.aegraphic')).toBe(true);
    expect(vaultedWav.startsWith(trayAssetsDir)).toBe(true);
    expect(vaultedWav.endsWith('.wav')).toBe(true);
    expect(savedClips[2].mediaPath).toBe(footageFile);

    // 2. Delete original Animation Composer folder completely -> vaulted native copies remain intact!
    fs.rmSync(acRoot, { recursive: true, force: true });
    expect(fs.existsSync(aeFile)).toBe(false);
    expect(fs.existsSync(acWavFile)).toBe(false);
    expect(fs.existsSync(vaultedAe)).toBe(true);
    expect(fs.readFileSync(vaultedAe, 'utf8')).toBe('FAKE-AEGRAPHIC-ZIP-BYTES-0123456789');
    expect(fs.existsSync(vaultedWav)).toBe(true);
    expect(fs.readFileSync(vaultedWav, 'utf8')).toBe('RIFF0000WAVEfmt-sfx-bytes');

    // 3. Shared vaulted asset across a second Tray deduplicates cleanly and survives deleting one Tray
    const altFolder = path.join(tmpDir, 'External', 'OtherPack');
    fs.mkdirSync(altFolder, { recursive: true });
    const dupAe = path.join(altFolder, 'Map - Rotating Stripes Copy.aegraphic');
    fs.writeFileSync(dupAe, Buffer.from('FAKE-AEGRAPHIC-ZIP-BYTES-0123456789'));
    const mogrtOther = path.join(altFolder, 'StandaloneTitle.mogrt');
    fs.writeFileSync(mogrtOther, Buffer.from('STANDALONE-MOGRT-BYTES'));

    // Write pre-migration JSON directly to disk to test listProfiles lazy migration
    const migratedProfilePath = path.join(generalDataDir, 'Trays', 'legacy-pack.json');
    fs.writeFileSync(
      migratedProfilePath,
      JSON.stringify({
        id: 'legacy-pack',
        name: 'Legacy Pack',
        host: 'PPRO',
        updatedAt: '2026-12-06T00:00:00.000Z',
        items: [
          makeTrayItem({
            id: 'legacy-item-1',
            name: 'Legacy Title',
            clips: [
              makeClip({
                id: 'c-leg-mgt',
                clipName: 'StandaloneTitle',
                kind: 'mogrt',
                mogrtPath: mogrtOther,
              }),
            ],
          }),
        ],
      }),
      'utf8',
    );
    const loadedProfiles = store.listProfiles('general');
    const migratedLegacy = loadedProfiles.find((p) => p.id === 'legacy-pack');
    const vaultedStandaloneMogrt = migratedLegacy?.items[0].clips[0].mogrtPath ?? '';
    expect(vaultedStandaloneMogrt.startsWith(trayAssetsDir)).toBe(true);
    expect(vaultedStandaloneMogrt.endsWith('.mogrt')).toBe(true);
    fs.rmSync(altFolder, { recursive: true, force: true });
    expect(fs.existsSync(vaultedStandaloneMogrt)).toBe(true);

    // 4. Duplicate share test + safe pruning after removeTrayItem / deleteProfile
    store.duplicateTrayItem('general', null, null, 'default-trays', 'native-ac-1', 'Map Copy');
    store.removeTrayItem('general', null, null, 'default-trays', 'native-ac-1');
    // Copies are still referenced by 'Map Copy', so files stay in assets/
    expect(fs.existsSync(vaultedAe)).toBe(true);
    expect(fs.existsSync(vaultedWav)).toBe(true);

    // Delete legacy-pack -> unreferenced StandaloneTitle.mogrt gets pruned from assets/
    store.deleteProfile('general', null, null, 'legacy-pack');
    expect(fs.existsSync(vaultedStandaloneMogrt)).toBe(false);
    // Remaining Map Copy assets still intact
    expect(fs.existsSync(vaultedAe)).toBe(true);
  });

  it('never prunes vault assets while a profile file on disk did not load (its assets would be lost for good)', () => {
    const generalDataDir = path.join(tmpDir, 'TrayUnloadedProfile');
    const store = new TrayStore({ generalDataDir });
    const trayDir = path.join(generalDataDir, 'Trays');
    store.upsertTrayItem('general', null, null, 'default-trays', makeTrayItem({ id: 'plain', name: 'Plain' }));

    const assetsDir = path.join(trayDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const orphanAsset = path.join(assetsDir, 'Held-123456789abc.mogrt');
    fs.writeFileSync(orphanAsset, 'MOGRT');
    // id does not match the file name: the profile is skipped on load, but the file is still the user's
    fs.writeFileSync(
      path.join(trayDir, 'held-pack.json'),
      JSON.stringify({
        id: 'other-id',
        name: 'Held',
        host: 'PPRO',
        updatedAt: '2026-12-06T00:00:00.000Z',
        items: [makeTrayItem({ id: 'h1', name: 'Held', clips: [makeClip({ id: 'c1', clipName: 'Held', kind: 'mogrt', mogrtPath: orphanAsset })] })],
      }),
      'utf8',
    );

    store.removeTrayItem('general', null, null, 'default-trays', 'plain');
    expect(fs.existsSync(orphanAsset)).toBe(true);
  });

  it('preserves Tray profiles and vault assets on transient EBUSY io-error without seeding empty defaults or creating .corrupt backups (A-04)', () => {
    const generalDataDir = path.join(tmpDir, 'TrayEbusyData');
    const store = new TrayStore({ generalDataDir });
    const trayDir = path.join(generalDataDir, 'Trays');
    const defaultProfilePath = path.join(trayDir, 'default-trays.json');
    const customTray = makeTrayItem({ id: 'keep-me', name: 'Critical Transition' });
    store.upsertTrayItem('general', null, null, 'default-trays', customTray);
    const beforeRaw = fs.readFileSync(defaultProfilePath, 'utf8');

    const realReadFileSync = fs.readFileSync.bind(fs);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args) => {
      if (String(args[0]) === defaultProfilePath) {
        const err = new Error('EBUSY: resource busy') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return realReadFileSync(...args);
    });

    try {
      const duringRead = store.listProfiles('general');
      expect(duringRead[0].items.map((i) => i.id)).toContain('keep-me');
      expect(fs.readdirSync(trayDir).some((f) => f.includes('.corrupt.'))).toBe(false);
    } finally {
      readSpy.mockRestore();
    }

    expect(fs.readFileSync(defaultProfilePath, 'utf8')).toBe(beforeRaw);
    const reloaded = new TrayStore({ generalDataDir }).loadActiveProfile('general', null, null, 'default-trays');
    expect(reloaded.items.map((i) => i.id)).toEqual(['keep-me']);
  });
});
