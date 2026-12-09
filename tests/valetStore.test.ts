import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isPlainObject,
  isSafeRecordKey,
  readJsonSafe,
  sleepSyncMs,
  writeAtomicJson,
  writeAtomicUtf8,
} from '../src/node/atomicFs';
import {
  createDefaultValetProfiles,
  sanitizeValetButtonDef,
  sanitizeValetButtonSlot,
  sanitizeValetProfile,
  sanitizeValetSlotAction,
  ValetStore,
} from '../src/node/valetStore';
import { getDefaultDataDir } from '../src/node/configStore';
import type { ValetButtonDef, ValetToolId } from '../src/shared/types';

const ALL_14_TOOL_IDS: ValetToolId[] = [
  'new-seq',
  'adj-layer',
  'solid',
  'text-mogrt',
  'nest',
  'freeze-frame',
  'paste-image',
  'flip',
  'remove-ease',
  'fill-frame',
  'close-gaps',
  'marker',
  'anchor-center',
  'stagger-clips',
];

describe('atomicFs', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-atomicfs-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('guards plain objects and safe record keys against prototype pollution', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(true);
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject('str')).toBe(false);
    expect(isPlainObject(new Date())).toBe(false);

    expect(isSafeRecordKey('default-albert')).toBe(true);
    expect(isSafeRecordKey('__proto__')).toBe(false);
    expect(isSafeRecordKey('constructor')).toBe(false);
    expect(isSafeRecordKey('prototype')).toBe(false);
    expect(isSafeRecordKey('')).toBe(false);
    expect(isSafeRecordKey(123)).toBe(false);
  });

  it('writes UTF-8 and JSON atomically creating parent dirs and reads safely', () => {
    const target = path.join(tmpDir, 'nested', 'dir', 'state.json');
    writeAtomicJson(target, { ok: true, count: 2 });

    expect(fs.existsSync(target)).toBe(true);
    expect(fs.readdirSync(path.dirname(target))).toEqual(['state.json']);
    expect(readJsonSafe(target)).toEqual({ ok: true, count: 2 });

    // Overwrite atomically
    writeAtomicUtf8(target, '{"ok":false,"items":[1,2,3]}');
    expect(readJsonSafe(target)).toEqual({ ok: false, items: [1, 2, 3] });
    expect(fs.readdirSync(path.dirname(target))).toEqual(['state.json']);

    // Missing & corrupt JSON return undefined safely
    expect(readJsonSafe(path.join(tmpDir, 'does-not-exist.json'))).toBeUndefined();
    const corrupt = path.join(tmpDir, 'corrupt.json');
    fs.writeFileSync(corrupt, '{bad json', 'utf8');
    expect(readJsonSafe(corrupt)).toBeUndefined();

    // sleepSyncMs returns safely for <= 0 and tiny positive waits
    expect(() => sleepSyncMs(0)).not.toThrow();
    expect(() => sleepSyncMs(-5)).not.toThrow();
    expect(() => sleepSyncMs(2)).not.toThrow();

    // Failed write cleans up temporary file without leaving *.tmp behind
    const blockingDir = path.join(tmpDir, 'blocking-dir');
    fs.mkdirSync(path.join(blockingDir, 'inner'), { recursive: true });
    expect(() => writeAtomicUtf8(blockingDir, 'content')).toThrow();
    expect(fs.readdirSync(tmpDir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('ValetStore', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-valetstore-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('seeds default-albert profile with all 14 tools, modifier slots, and atomic persistence', () => {
    const seeded = createDefaultValetProfiles();
    expect(seeded).toHaveLength(1);
    const def = seeded[0];
    expect(def.id).toBe('default-albert');
    expect(def.name).toBe('Padrão Albert');
    expect(def.host).toBe('PPRO');
    expect(def.columns).toBe(0);
    expect(def.buttons).toHaveLength(14);
    expect(def.buttons.map((b) => b.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);

    const toolIds = def.buttons.map((b) =>
      b.normal.action.kind === 'tool' ? b.normal.action.toolId : null,
    );
    expect(new Set(toolIds)).toEqual(new Set(ALL_14_TOOL_IDS));

    const findToolBtn = (toolId: ValetToolId) =>
      def.buttons.find((b) => b.normal.action.kind === 'tool' && b.normal.action.toolId === toolId)!;

    expect(findToolBtn('new-seq').alt?.action).toEqual({
      kind: 'tool',
      toolId: 'new-seq',
      variant: 'alt',
    });
    expect(findToolBtn('solid').alt?.action).toEqual({
      kind: 'tool',
      toolId: 'solid',
      variant: 'alt',
      colorHex: '#FFFFFF',
    });
    expect(findToolBtn('freeze-frame').alt?.action).toEqual({
      kind: 'tool',
      toolId: 'freeze-frame',
      variant: 'alt',
    });
    expect(findToolBtn('freeze-frame').shift?.action).toEqual({
      kind: 'tool',
      toolId: 'freeze-frame',
      variant: 'shift',
    });
    expect(findToolBtn('flip').alt?.action).toEqual({
      kind: 'tool',
      toolId: 'flip',
      variant: 'alt',
    });
    expect(findToolBtn('fill-frame').alt?.action).toEqual({
      kind: 'tool',
      toolId: 'fill-frame',
      variant: 'alt',
    });
    expect(findToolBtn('close-gaps').alt?.action).toEqual({
      kind: 'tool',
      toolId: 'close-gaps',
      variant: 'alt',
    });
    expect(findToolBtn('marker').alt?.action).toEqual({
      kind: 'tool',
      toolId: 'marker',
      variant: 'alt',
    });

    const dataDir = path.join(tmpDir, 'data');
    const store = new ValetStore({ dataDir });
    const loaded = store.loadProfiles();
    const jsonPath = path.join(dataDir, 'valet-profiles.json');
    expect(fs.existsSync(jsonPath)).toBe(true);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].buttons).toHaveLength(14);

    // Returning cloned objects must not mutate stored defaults on subsequent loads
    loaded[0].name = 'Mutated In Memory';
    loaded[0].buttons.pop();
    const reloaded = store.loadProfiles();
    expect(reloaded[0].name).toBe('Padrão Albert');
    expect(reloaded[0].buttons).toHaveLength(14);

    // Recovers cleanly when valet-profiles.json is corrupt or empty, backing up corrupt file
    fs.writeFileSync(jsonPath, '{corrupted', 'utf8');
    expect(store.loadProfiles()[0].id).toBe('default-albert');
    expect(fs.readdirSync(dataDir).some((f) => f.startsWith('valet-profiles.json.corrupt.'))).toBe(true);
    fs.writeFileSync(jsonPath, '[]', 'utf8');
    expect(store.loadProfiles()[0].buttons).toHaveLength(14);

    // saveProfiles([]) falls back to seeded default profiles, and default dataDir uses getDefaultDataDir()
    expect(store.saveProfiles([])[0].id).toBe('default-albert');
    const prevLocalAppData = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = tmpDir;
    try {
      expect(new ValetStore().dataDir).toBe(getDefaultDataDir());
    } finally {
      if (prevLocalAppData === undefined) {
        delete process.env.LOCALAPPDATA;
      } else {
        process.env.LOCALAPPDATA = prevLocalAppData;
      }
    }
  });

  it('pins prfpset, plate, mogrt, tray, and effect buttons and persists across reloads', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ValetStore({ dataDir });
    store.loadProfiles();

    const prfpsetBtn: ValetButtonDef = {
      id: 'pin-prfpset-1',
      order: 14,
      normal: {
        label: 'Zoom In Bounce',
        iconType: 'badge',
        iconValue: 'ZOOM',
        accentColor: '#3D8BFF',
        action: {
          kind: 'prfpset',
          presetId: 'preset-zoom-in',
          presetPath: 'D:\\Presets\\ZoomIn.prfpset',
          presetName: 'Zoom In Bounce',
          anchorType: 'in',
          curveMode: 'exact',
        },
      },
      alt: {
        label: 'Zoom Out',
        iconType: 'badge',
        iconValue: 'ZOUT',
        action: {
          kind: 'plate',
          plateId: 'plate-zoom-out',
        },
      },
    };

    const mogrtBtn: ValetButtonDef = {
      id: 'pin-mogrt-1',
      order: 15,
      normal: {
        label: 'Lower Third',
        iconType: 'lucide',
        iconValue: 'Type',
        action: {
          kind: 'mogrt',
          assetPath: 'D:\\MOGRTs\\LowerThird.mogrt',
          durationSec: 4.5,
        },
      },
    };

    const trayBtn: ValetButtonDef = {
      id: 'pin-tray-1',
      order: 16,
      normal: {
        label: 'SFX Whoosh',
        iconType: 'lucide',
        iconValue: 'Layers',
        action: {
          kind: 'tray',
          trayId: 'tray-sfx-whoosh',
          mode: 'apply',
        },
      },
    };

    const effectBtn: ValetButtonDef = {
      id: 'pin-effect-1',
      order: 17,
      normal: {
        label: 'DeEsser',
        iconType: 'badge',
        iconValue: 'FX',
        action: {
          kind: 'effect',
          effectName: 'DeEsser',
          isAudio: true,
        },
      },
    };

    store.upsertButton('default-albert', prfpsetBtn);
    store.upsertButton('default-albert', mogrtBtn);
    store.upsertButton('default-albert', trayBtn);
    const afterAdd = store.upsertButton('default-albert', effectBtn);
    expect(afterAdd.buttons).toHaveLength(18);

    // Update existing pinned button in place
    store.upsertButton('default-albert', {
      ...prfpsetBtn,
      normal: { ...prfpsetBtn.normal, label: 'Zoom Fast' },
    });

    // Reload from fresh store instance
    const reloaded = new ValetStore({ dataDir }).loadProfiles()[0];
    expect(reloaded.buttons).toHaveLength(18);
    expect(reloaded.buttons.find((b) => b.id === 'pin-prfpset-1')?.normal.label).toBe('Zoom Fast');
    expect(reloaded.buttons.find((b) => b.id === 'pin-prfpset-1')?.normal.action).toEqual({
      kind: 'prfpset',
      presetId: 'preset-zoom-in',
      presetPath: 'D:\\Presets\\ZoomIn.prfpset',
      presetName: 'Zoom In Bounce',
      anchorType: 'in',
      curveMode: 'exact',
    });
    expect(reloaded.buttons.find((b) => b.id === 'pin-mogrt-1')?.normal.action).toEqual({
      kind: 'mogrt',
      assetPath: 'D:\\MOGRTs\\LowerThird.mogrt',
      durationSec: 4.5,
    });
    expect(reloaded.buttons.find((b) => b.id === 'pin-tray-1')?.normal.action).toEqual({
      kind: 'tray',
      trayId: 'tray-sfx-whoosh',
      mode: 'apply',
    });

    // Remove button & verify dense order compaction
    const afterRemove = new ValetStore({ dataDir }).removeButton('default-albert', 'pin-mogrt-1');
    expect(afterRemove.buttons).toHaveLength(17);
    expect(afterRemove.buttons.map((b) => b.order)).toEqual(
      Array.from({ length: 17 }, (_, i) => i),
    );

    // Reject invalid button
    expect(() =>
      store.upsertButton('default-albert', {
        id: 'bad-btn',
        order: 0,
        normal: {
          iconType: 'lucide',
          iconValue: 'Film',
          action: { kind: 'tool', toolId: 'does-not-exist' as ValetToolId },
        },
      }),
    ).toThrow();
  });

  it('reorders buttons cleanly and preserves unlisted buttons when orderedIds is partial or has extra IDs', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ValetStore({ dataDir });
    const initial = store.loadProfiles()[0];
    const firstThreeIds = initial.buttons.slice(0, 3).map((b) => b.id);
    const restIds = initial.buttons.slice(3).map((b) => b.id);

    const reordered = store.reorderButtons('default-albert', [
      firstThreeIds[2],
      'non-existent-id',
      firstThreeIds[0],
      firstThreeIds[2], // duplicate
    ]);

    expect(reordered.buttons).toHaveLength(14);
    expect(reordered.buttons.map((b) => b.id)).toEqual([
      firstThreeIds[2],
      firstThreeIds[0],
      firstThreeIds[1],
      ...restIds,
    ]);
    expect(reordered.buttons.map((b) => b.order)).toEqual(
      Array.from({ length: 14 }, (_, i) => i),
    );

    // Persisted on disk
    const reloaded = new ValetStore({ dataDir }).loadProfiles()[0];
    expect(reloaded.buttons.map((b) => b.id)).toEqual(reordered.buttons.map((b) => b.id));
  });

  it('supports profile CRUD, cloning, unique slug generation, and prevents deleting last profile', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ValetStore({ dataDir });

    // Cannot delete the last remaining profile
    expect(() => store.deleteProfile('default-albert')).toThrow(
      'Nao e possivel excluir o ultimo perfil do Valet.',
    );
    expect(() => store.deleteProfile('missing-profile')).toThrow();

    // Create empty profile with accents in name -> unique slug
    const emptyProj = store.createProfile('Edição Rápida');
    expect(emptyProj.id).toBe('edicao-rapida');
    expect(emptyProj.name).toBe('Edição Rápida');
    expect(emptyProj.buttons).toEqual([]);

    // Duplicate name gets unique suffix
    const duplicateProj = store.createProfile('Edição Rápida');
    expect(duplicateProj.id).toBe('edicao-rapida-2');

    // Clone from existing profile
    const cloned = store.createProfile('Motion Cut', { copyFromProfileId: 'default-albert' });
    expect(cloned.id).toBe('motion-cut');
    expect(cloned.buttons).toHaveLength(14);

    // Upsert profile compacts out-of-order buttons
    const upserted = store.upsertProfile({
      ...cloned,
      buttons: [
        { ...cloned.buttons[2], order: 50 },
        { ...cloned.buttons[0], order: 10 },
      ],
    });
    expect(upserted.buttons.map((b) => b.id)).toEqual([cloned.buttons[0].id, cloned.buttons[2].id]);
    expect(upserted.buttons.map((b) => b.order)).toEqual([0, 1]);

    // Delete profiles down to 1, then block last delete
    store.deleteProfile(emptyProj.id);
    store.deleteProfile(duplicateProj.id);
    store.deleteProfile(cloned.id);
    expect(store.loadProfiles()).toHaveLength(1);
    expect(() => store.deleteProfile('default-albert')).toThrow(
      'Nao e possivel excluir o ultimo perfil do Valet.',
    );
  });

  it('round-trips exportProfileJson/importProfileJson and rejects invalid schemas or prototype pollution', () => {
    const dataDir = path.join(tmpDir, 'data');
    const store = new ValetStore({ dataDir });
    store.loadProfiles();

    const exportedRaw = store.exportProfileJson('default-albert');
    const parsedExport = JSON.parse(exportedRaw) as {
      version: number;
      kind: string;
      profile: { id: string; name: string };
    };
    expect(parsedExport.version).toBe(1);
    expect(parsedExport.kind).toBe('albert-valet-profile');
    expect(parsedExport.profile.id).toBe('default-albert');

    const imported = store.importProfileJson(exportedRaw, { name: 'Importado Studio' });
    expect(imported.id).not.toBe('default-albert');
    expect(imported.id).toBe('importado-studio');
    expect(imported.name).toBe('Importado Studio');
    expect(imported.buttons).toHaveLength(14);

    // Target explicit profile ID updates/writes to that ID
    const overwritten = store.importProfileJson(exportedRaw, {
      targetProfileId: 'importado-studio',
      name: 'Studio v2',
    });
    expect(overwritten.id).toBe('importado-studio');
    expect(overwritten.name).toBe('Studio v2');
    expect(store.loadProfiles().filter((p) => p.id === 'importado-studio')).toHaveLength(1);

    // Reject explicit invalid targetProfileId (prototype pollution, blank, whitespace)
    expect(() =>
      store.importProfileJson(exportedRaw, { targetProfileId: '__proto__' }),
    ).toThrow();
    expect(() =>
      store.importProfileJson(exportedRaw, { targetProfileId: '   ' }),
    ).toThrow();
    expect(() =>
      store.importProfileJson(exportedRaw, { targetProfileId: 'has space' }),
    ).toThrow();

    // Reject malformed / wrong schema / prototype-pollution payloads
    expect(() => store.importProfileJson('not-json')).toThrow();
    expect(() => store.importProfileJson('[]')).toThrow();
    expect(() =>
      store.importProfileJson(JSON.stringify({ version: 2, kind: 'albert-valet-profile', profile: {} })),
    ).toThrow();
    expect(() =>
      store.importProfileJson(JSON.stringify({ version: 1, kind: 'wrong-kind', profile: {} })),
    ).toThrow();
    expect(() =>
      store.importProfileJson(
        JSON.stringify({
          version: 1,
          kind: 'albert-valet-profile',
          profile: { id: 'x', name: '   ', host: 'PPRO', buttons: [] },
        }),
      ),
    ).toThrow();
    expect(() =>
      store.importProfileJson(
        JSON.stringify({
          version: 1,
          kind: 'albert-valet-profile',
          profile: { id: 'x', name: 'Bad', host: 'PPRO', buttons: 'not-array' },
        }),
      ),
    ).toThrow();
    expect(() =>
      store.importProfileJson(
        '{"version":1,"kind":"albert-valet-profile","__proto__":{"polluted":true},"profile":{"id":"x","name":"Evil","host":"PPRO","buttons":[]}}',
      ),
    ).toThrow();
    expect(() =>
      store.importProfileJson(
        '{"version":1,"kind":"albert-valet-profile","profile":{"id":"x","name":"Evil","host":"PPRO","buttons":[{"id":"b1","order":0,"normal":{"iconType":"badge","iconValue":"OK","action":{"kind":"tool","toolId":"flip"}},"constructor":{"bad":true}}]}}',
      ),
    ).toThrow();
  });

  it('sanitizes slots and buttons: truncates badge <= 5 chars, clamps frames [1..120], and filters invalid hex/toolId', () => {
    const longLabel = 'A'.repeat(60);
    const slotBadge = sanitizeValetButtonSlot({
      label: `  ${longLabel}  `,
      iconType: 'badge',
      iconValue: '  SUPERLONG  ',
      accentColor: 'not-a-hex',
      action: {
        kind: 'tool',
        toolId: 'stagger-clips',
        frames: 999,
        colorHex: '#123',
      },
    });
    expect(slotBadge).not.toBeNull();
    expect(slotBadge?.label).toHaveLength(40);
    expect(slotBadge?.iconValue).toBe('SUPER');
    expect(slotBadge?.iconValue.length).toBeLessThanOrEqual(5);
    expect(slotBadge?.accentColor).toBeUndefined();
    expect(slotBadge?.action).toEqual({
      kind: 'tool',
      toolId: 'stagger-clips',
      frames: 120,
    });

    const blankBadge = sanitizeValetButtonSlot({
      iconType: 'badge',
      iconValue: '   ',
      accentColor: ' #3d8bff ',
      action: { kind: 'tool', toolId: 'solid', colorHex: ' #ffffff ', frames: 0 },
    });
    expect(blankBadge?.iconValue).toBe('FX');
    expect(blankBadge?.accentColor).toBe('#3d8bff');
    expect(blankBadge?.action).toEqual({
      kind: 'tool',
      toolId: 'solid',
      colorHex: '#ffffff',
      frames: 1,
    });

    // Reject invalid toolId & invalid action fields
    expect(sanitizeValetSlotAction({ kind: 'tool', toolId: 'bogus-tool' })).toBeNull();
    expect(sanitizeValetSlotAction({ kind: 'effect', effectName: '   ' })).toBeNull();
    expect(
      sanitizeValetSlotAction({
        kind: 'prfpset',
        presetId: 'p1',
        presetPath: '',
        presetName: 'P',
      }),
    ).toBeNull();
    expect(sanitizeValetSlotAction({ kind: 'plate', plateId: '' })).toBeNull();
    expect(sanitizeValetSlotAction({ kind: 'mogrt', assetPath: '' })).toBeNull();
    expect(sanitizeValetSlotAction({ kind: 'tray', trayId: '__proto__' })).toBeNull();

    // Non-positive mogrt durationSec gets stripped while valid durationSec is preserved
    expect(
      sanitizeValetSlotAction({ kind: 'mogrt', assetPath: 'D:\\Title.mogrt', durationSec: -2 }),
    ).toEqual({ kind: 'mogrt', assetPath: 'D:\\Title.mogrt' });

    // Invalid toolId button filtered out during import & sanitizeValetProfile
    const store = new ValetStore({ dataDir: path.join(tmpDir, 'data') });
    const importPayload = JSON.stringify({
      version: 1,
      kind: 'albert-valet-profile',
      profile: {
        id: 'custom-filter',
        name: 'Filtered Profile',
        host: 'PPRO',
        buttons: [
          {
            id: 'bad-tool-btn',
            order: 0,
            normal: {
              iconType: 'lucide',
              iconValue: 'Film',
              action: { kind: 'tool', toolId: 'invalid-tool-id' },
            },
          },
          {
            id: 'good-btn',
            order: 1,
            normal: {
              label: 'Sólido',
              iconType: 'badge',
              iconValue: '1234567',
              accentColor: 'rgb(0,0,0)',
              action: { kind: 'tool', toolId: 'solid', colorHex: 'badhex' },
            },
            alt: {
              iconType: 'lucide',
              iconValue: 'Film',
              action: { kind: 'tool', toolId: 'invalid-alt-tool' },
            },
          },
        ],
      },
    });

    const imported = store.importProfileJson(importPayload);
    expect(imported.buttons).toHaveLength(1);
    expect(imported.buttons[0].id).toBe('good-btn');
    expect(imported.buttons[0].order).toBe(0);
    expect(imported.buttons[0].normal.iconValue).toBe('12345');
    expect(imported.buttons[0].normal.accentColor).toBeUndefined();
    expect(imported.buttons[0].normal.action).toEqual({ kind: 'tool', toolId: 'solid' });
    expect(imported.buttons[0].alt).toBeUndefined();

    // Direct sanitizeValetButtonDef / sanitizeValetProfile / unknown field stripping checks
    expect(
      sanitizeValetSlotAction({
        kind: 'prfpset',
        presetId: 'p1',
        presetPath: 'D:\\p.prfpset',
        presetName: 'P',
        anchorType: 'out',
        curveMode: 'baked',
        unknownField: 'should-be-stripped',
      }),
    ).toEqual({
      kind: 'prfpset',
      presetId: 'p1',
      presetPath: 'D:\\p.prfpset',
      presetName: 'P',
      anchorType: 'out',
      curveMode: 'baked',
    });
    expect(
      sanitizeValetButtonDef({
        id: 'b1',
        order: 0,
        normal: { iconType: 'lucide', iconValue: '', action: { kind: 'tool', toolId: 'nest' } },
      }),
    ).toBeNull();
    expect(sanitizeValetProfile({ id: 'p', name: 'P', host: 'INVALID', buttons: [] })).toBeNull();
    expect(sanitizeValetProfile({ id: 'p', name: 'AE', host: 'AEFT', columns: 4, buttons: [] })?.host).toBe('AEFT');
    expect(sanitizeValetProfile({ id: 'p', name: 'CMax', host: 'PPRO', columns: 99, buttons: [] })?.columns).toBe(16);
    expect(sanitizeValetProfile({ id: 'p', name: 'CMin', host: 'PPRO', columns: -3, buttons: [] })?.columns).toBe(0);
    expect(store.createProfile('Clamped Columns', { columns: 99 }).columns).toBe(16);
    expect(store.createProfile('Clamped Min', { columns: -3 }).columns).toBe(0);
  });

  it('strips BOM, supports direct ValetProfile import, case-insensitive lookup, and rejects all-invalid non-empty buttons', () => {
    const store = new ValetStore({ dataDir: path.join(tmpDir, 'data-bom') });

    // Direct ValetProfile JSON with UTF-8 BOM (no envelope)
    const directPayload =
      '\uFEFF' +
      JSON.stringify({
        name: 'Direct Valet',
        host: 'PPRO',
        buttons: [
          {
            id: 'btn-1',
            order: 0,
            normal: {
              label: 'Corte',
              iconType: 'lucide',
              iconValue: 'Scissors',
              action: { kind: 'tool', toolId: 'close-gaps' },
            },
          },
        ],
      });
    const imported = store.importProfileJson(directPayload, { targetProfileId: 'CaseTest' });
    expect(imported.id).toBe('CaseTest');
    expect(imported.buttons).toHaveLength(1);

    // Case-insensitive lookup and delete support
    const updated = store.removeButton('casetest', 'btn-1');
    expect(updated.id).toBe('CaseTest');
    expect(updated.buttons).toHaveLength(0);

    // Reject non-empty buttons array when all entries are invalid
    expect(() =>
      store.importProfileJson(
        JSON.stringify({
          name: 'All Invalid Buttons',
          buttons: [{ id: 'bad', order: 0, normal: { iconType: 'lucide', iconValue: 'Film', action: { kind: 'tool', toolId: 'bogus' } } }],
        }),
      ),
    ).toThrow(/Nenhum botao valido/i);
  });

  it('preserves valet-profiles.json on transient EBUSY read error and backs up invalid non-empty arrays before recovery (A-04)', () => {
    const dataDir = path.join(tmpDir, 'data-valet-ebusy');
    const store = new ValetStore({ dataDir });
    store.createProfile('Custom Valet');
    const jsonPath = path.join(dataDir, 'valet-profiles.json');
    const beforeRaw = fs.readFileSync(jsonPath, 'utf8');

    const realReadFileSync = fs.readFileSync.bind(fs);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args) => {
      if (String(args[0]) === jsonPath) {
        const err = new Error('EBUSY: locked') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return realReadFileSync(...args);
    });

    try {
      const duringLock = store.loadProfiles();
      expect(duringLock.some((p) => p.name === 'Custom Valet')).toBe(true);
      expect(() => store.createProfile('Should Fail Safely')).toThrow();
      expect(fs.readdirSync(dataDir).some((f) => f.includes('.corrupt.'))).toBe(false);
    } finally {
      readSpy.mockRestore();
    }

    expect(fs.readFileSync(jsonPath, 'utf8')).toBe(beforeRaw);

    // Non-empty array with invalid profile objects must be backed up before restoring defaults
    fs.writeFileSync(jsonPath, JSON.stringify([{ invalid: true }]), 'utf8');
    const recovered = store.loadProfiles();
    expect(recovered[0].id).toBe('default-albert');
    expect(fs.readdirSync(dataDir).some((f) => f.startsWith('valet-profiles.json.corrupt.'))).toBe(true);
  });
});
