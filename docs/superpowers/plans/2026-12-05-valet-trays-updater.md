# Albert — Valet, Trays & Auto-Updater Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar na Fase 1 (100% Premiere Pro, código 100% autoral) o módulo acoplável **`Valet`** (grade configurável de botões com páginas `Normal` / `Alt` / `Shift`, 14 ferramentas de timeline, fixação de `.prfpset`, *Plates*, `.mogrt` e *Trays*), o sistema **`Trays`** (captura e colagem multi-clipe da timeline, ex-KBind) e o **`Albert Updater`** (manifesto público do repositório `https://github.com/willzmkv/Albert` + instalador offline `.zip`/`.zxp` + troca desanexada pós-fechamento do Premiere).

**Architecture:**
- **Shared Pure Engines (`src/shared/`):** tipos em `types.ts`, matemática pura de colisão/deduplicação/layout multi-clipe em `traysLayout.ts`, versionamento SemVer & validação de URL allowlist em `updaterRules.ts`.
- **Node Orchestration & Storage (`src/node/`):** `valetPrprojBuilder.ts` (XML+gzip sintético de Adjustment Layer e Solid sem templates externos), `clipboardImageBridge.ts` (helper PowerShell STA/.NET sem `.exe` externo), `valetStore.ts`, `trayStore.ts` (Geral + `<prproj>/Trays/`), `updaterStore.ts` e extensões em `configStore.ts`.
- **ExtendScript ES3 Hosts (`src/jsx/`):** `valetToolsHost.ts` e `traysHost.ts` integrados em `scripts/build-jsx.mjs` e `src/jsx/index.ts`, sincronizando `ALBERT_HOST_VERSION` e `EXPECTED_HOST_VERSION` (`'2026-12-05-v25'`).
- **Release & Swap Scripts (`scripts/`):** `scripts/albert-swap.ps1` (helper fail-closed com relançamento desanexado) e `scripts/pack-zxp.mjs` (`npm run pack`).
- **Client UI (`src/client/`):** `ValetPanel.tsx`, `TraysSubView.tsx`, `ValetSlotEditorModal.tsx`, integração no tiling workspace (`workspaceTree.ts`, `workspaceCommands.ts`, `TopBar.tsx`, `WorkspaceGroupPane.tsx`, `WorkspaceRenderer.tsx`), indexação no **Concierge** (`WorkspaceCommandBar.tsx`), atalhos *"Fixar no Valet"* (`EffectsPanel.tsx`, `EffectControlsPanel.tsx`) e aba/controles em `SettingsModal.tsx`.

**Tech Stack:** TypeScript 5.7, React 18, Zustand 5, Lucide React, Node.js (`fs`, `path`, `crypto`, `zlib`, `https`, `child_process`), Vitest 2.1, Adobe CEP 11 (ExtendScript ES3), Windows PowerShell 5.1.

---

## File Map

### Create
- `src/shared/traysLayout.ts` + `tests/traysLayout.test.ts`
- `src/shared/updaterRules.ts` + `tests/updaterRules.test.ts`
- `src/node/valetPrprojBuilder.ts` + `tests/valetPrprojBuilder.test.ts`
- `src/node/clipboardImageBridge.ts` + `tests/clipboardImageBridge.test.ts`
- `src/node/valetStore.ts` + `tests/valetStore.test.ts`
- `src/node/trayStore.ts` + `tests/trayStore.test.ts`
- `src/node/updaterStore.ts` + `tests/updaterStore.test.ts`
- `src/jsx/valetToolsHost.ts`
- `src/jsx/traysHost.ts`
- `tests/valetAndTraysHost.test.ts`
- `scripts/albert-swap.ps1` + `tests/swapScript.test.ts`
- `scripts/pack-zxp.mjs`
- `src/client/components/ValetPanel.tsx`
- `src/client/components/TraysSubView.tsx`
- `src/client/components/ValetSlotEditorModal.tsx`

### Modify
- `src/shared/types.ts` (tipos de `Valet`, `Trays`, `Updater`, `AlbertConfig` estendido)
- `src/node/configStore.ts` (defaults e sanitização de `valet`, `trays`, `updater`)
- `scripts/build-jsx.mjs` (incluir `'valetToolsHost'` e `'traysHost'` em `moduleNames`)
- `src/jsx/index.ts` & `src/client/cepBridge.ts` (expor ações Valet/Trays + `ALBERT_HOST_VERSION = '2026-12-05-v25'`)
- `tests/jsxEs3Build.test.ts` (garantir build ES3 sem erros com os novos módulos)
- `src/client/workspace/workspaceTree.ts` & `src/client/workspace/workspaceCommands.ts` (módulo `'valet'`, presets/comandos)
- `src/client/state/useAlbertStore.ts` (estado, ações e despacho Valet/Trays/Updater)
- `src/client/components/TopBar.tsx`, `WorkspaceGroupPane.tsx`, `WorkspaceRenderer.tsx` (registrar ícone e render do módulo `Valet`)
- `src/client/components/WorkspaceCommandBar.tsx` (indexar botões do Valet, 14 ferramentas rápidas e Trays no Concierge)
- `src/client/components/EffectsPanel.tsx` & `EffectControlsPanel.tsx` (ação *"Fixar no Valet"* em `.prfpset`, *Plates* e `.mogrt`)
- `src/client/components/SettingsModal.tsx` (preferências do Valet + seção **Atualizações**: checar GitHub público `willzmkv/Albert`, progresso/status e instalar `.zip`/`.zxp` local)
- `src/client/styles/theme.css` (estilos do grid responsivo do Valet, faixa fina, badge `Alt`/`Shift`, cards de Trays e painel de Atualizações)
- `package.json` (`"pack": "node scripts/pack-zxp.mjs"`)

---

## Wave 1 — Valet Core, Ferramentas Rápidas & Presets nos Botões

### Task 1: Shared Types & ConfigStore Defaults (`Valet`, `Trays`, `Updater`)

**Files:**
- Modify: `src/shared/types.ts:600-642`
- Modify: `src/node/configStore.ts:1-90` (e função `sanitizeConfig`)
- Test: `tests/sharedTypes.test.ts`

- [ ] **Step 1: Escrever teste de validação para defaults e novas interfaces**

Em `tests/sharedTypes.test.ts`, adicionar caso garantindo as constantes padrão do repositório GitHub público (`https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json` e `['github.com', '*.githubusercontent.com']`) e sanitização das novas propriedades no `ConfigStore`:

```ts
import {
  DEFAULT_UPDATER_ALLOWED_HOSTS,
  DEFAULT_UPDATER_MANIFEST_URL,
  type ValetInsertPlacement,
} from '../src/shared/types';
import { ConfigStore } from '../src/node/configStore';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

it('exposes GitHub public updater defaults and sanitizes valet/updater config', () => {
  expect(DEFAULT_UPDATER_MANIFEST_URL).toBe(
    'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json',
  );
  expect(DEFAULT_UPDATER_ALLOWED_HOSTS).toEqual(['github.com', '*.githubusercontent.com']);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-cfg-'));
  const store = new ConfigStore({ dataDir: tmpDir });
  const loaded = store.loadConfig();
  expect(loaded.valetInsertPlacement).toBe('above-selection' satisfies ValetInsertPlacement);
  expect(loaded.valetStaggerFrames).toBe(3);
  expect(loaded.updater?.manifestUrl).toBe(DEFAULT_UPDATER_MANIFEST_URL);
  expect(loaded.updater?.allowedHosts).toEqual(['github.com', '*.githubusercontent.com']);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
```

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `npx vitest run tests/sharedTypes.test.ts`
Expected: FAIL com símbolo `DEFAULT_UPDATER_MANIFEST_URL` não exportado.

- [ ] **Step 3: Implementar tipos e constantes em `src/shared/types.ts` + sanitização em `src/node/configStore.ts`**

Adicionar ao final de `src/shared/types.ts`:

```ts
export type AlbertHostKind = 'PPRO' | 'AEFT';

export type ValetModifierPage = 'normal' | 'alt' | 'shift';
export type ValetInsertPlacement = 'above-selection' | 'top' | 'first-free';

export type ValetToolId =
  | 'new-seq'
  | 'adj-layer'
  | 'solid'
  | 'text-mogrt'
  | 'nest'
  | 'freeze-frame'
  | 'paste-image'
  | 'flip'
  | 'remove-ease'
  | 'fill-frame'
  | 'close-gaps'
  | 'marker'
  | 'anchor-center'
  | 'stagger-clips';

export type ValetSlotAction =
  | { kind: 'tool'; toolId: ValetToolId; variant?: 'default' | 'alt' | 'shift'; colorHex?: string; frames?: number }
  | { kind: 'effect'; effectName: string; isAudio?: boolean }
  | {
      kind: 'prfpset';
      presetId: string;
      presetPath: string;
      presetName: string;
      anchorType?: 'in' | 'out' | 'scale';
      curveMode?: 'baked' | 'exact';
    }
  | { kind: 'plate'; plateId: string }
  | { kind: 'mogrt'; assetPath: string; durationSec?: number }
  | { kind: 'tray'; trayId: string; mode?: 'insert' | 'apply' };

export interface ValetButtonSlot {
  label?: string;
  iconType: 'lucide' | 'badge';
  iconValue: string;
  accentColor?: string;
  action: ValetSlotAction;
}

export interface ValetButtonDef {
  id: string;
  order: number;
  normal: ValetButtonSlot;
  alt?: ValetButtonSlot;
  shift?: ValetButtonSlot;
}

export interface ValetProfile {
  id: string;
  name: string;
  host: AlbertHostKind;
  columns?: number;
  buttons: ValetButtonDef[];
  updatedAt: string;
}

export type TrayClipKind = 'video' | 'audio' | 'nested' | 'adjustment' | 'mogrt' | 'still' | 'solid';

export interface TrayClipEffectSnapshot {
  effectName: string;
  matchName: string;
  isAudio?: boolean;
  enabled?: boolean;
  properties: EffectPresetComponentSnapshot['properties'];
}

export interface TrayClipEntry {
  id: string;
  linkGroupId?: string;
  clipName: string;
  kind: TrayClipKind;
  isAudio: boolean;
  startOffsetTicks: string;
  durationTicks: string;
  inPointTicks: string;
  outPointTicks: string;
  videoTrackOffset: number;
  audioTrackOffset: number;
  mediaPath?: string;
  mogrtPath?: string;
  syntheticSpec?: { kind: 'adjustment' | 'solid'; colorHex?: string; width?: number; height?: number };
  speed?: number;
  enabled?: boolean;
  effects: TrayClipEffectSnapshot[];
}

export interface TrayInsertOptions {
  action: 'insert' | 'apply';
  alignAt: 'playhead' | 'selection-start' | 'selection-center' | 'saved-time';
  durationMode: 'saved' | 'trim-to-selection';
  trackPlacement: 'relative' | 'top' | 'first-free';
  collisionMode: 'stack-up' | 'overwrite';
}

export interface TrayItem {
  id: string;
  name: string;
  folder: string;
  host: AlbertHostKind;
  createdAt: string;
  updatedAt: string;
  totalDurationTicks: string;
  videoClipCount: number;
  audioClipCount: number;
  savedStartTicks: string;
  defaultInsertOptions: TrayInsertOptions;
  clips: TrayClipEntry[];
}

export interface TrayProfile {
  id: string;
  name: string;
  host: AlbertHostKind;
  items: TrayItem[];
  updatedAt: string;
}

export interface UpdaterConfig {
  manifestUrl: string;
  allowedHosts: string[];
  autoCheckOnStartup: boolean;
  lastCheckedAt?: string;
  lastSkippedVersion?: string;
}

export interface UpdaterManifest {
  version: string;
  releasedAt: string;
  notes: string[];
  minHostVersion?: string;
  packageUrl: string;
  sha256: string;
}

export interface UpdaterStateSnapshot {
  currentVersion: string;
  checking: boolean;
  downloading: boolean;
  availableManifest: UpdaterManifest | null;
  pendingResult: { status: 'pending' | 'installed' | 'failed'; version?: string; message?: string } | null;
  lastError: string | null;
}

export const DEFAULT_UPDATER_MANIFEST_URL =
  'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json';
export const DEFAULT_UPDATER_ALLOWED_HOSTS: string[] = [
  'github.com',
  '*.githubusercontent.com',
];
```

Estender `AlbertConfig` em `src/shared/types.ts` com:
- `activeValetProfileId?: string;`
- `valetInsertPlacement?: ValetInsertPlacement;`
- `valetTextMogrtPath?: string;`
- `valetStaggerFrames?: number;`
- `updater?: UpdaterConfig;`

E atualizar `createDefaultConfig()` + `sanitizeConfig()` em `src/node/configStore.ts` para preencher e validar esses campos com defaults seguros (`'above-selection'`, `3`, `DEFAULT_UPDATER_MANIFEST_URL`, `[...DEFAULT_UPDATER_ALLOWED_HOSTS]`, `autoCheckOnStartup: true`).

- [ ] **Step 4: Rodar teste para verificar passagem**

Run: `npx vitest run tests/sharedTypes.test.ts tests/configStore.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/node/configStore.ts tests/sharedTypes.test.ts
git commit -m "feat: add Valet, Trays and Updater shared types and config defaults"
```

---

### Task 2: Gerador Sintético de `.prproj` (Adjustment Layer & Solid) em Pure Node

**Files:**
- Create: `src/node/valetPrprojBuilder.ts`
- Test: `tests/valetPrprojBuilder.test.ts`

- [ ] **Step 1: Escrever teste unitário validando XML + gzip gerados para Adjustment Layer e Solid**

```ts
import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildSyntheticMediaPrprojXml,
  ensureSyntheticMediaPrprojFile,
} from '../src/node/valetPrprojBuilder';

describe('valetPrprojBuilder', () => {
  it('generates Premiere adjustment layer XML matching dimensions and frame rate', () => {
    const xml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 1080,
      height: 1920,
      frameRate: 29.97,
      name: 'Albert Adjustment 1080x1920',
    });
    expect(xml).toContain('<PremiereData Version="3">');
    expect(xml).toContain('Albert Adjustment 1080x1920');
    expect(xml).toContain('<FrameRect>0,0,1080,1920</FrameRect>');
    expect(xml).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
  });

  it('writes valid gzipped .prproj file for RGB Solid matte', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-prproj-'));
    const outPath = ensureSyntheticMediaPrprojFile(dir, {
      kind: 'solid',
      width: 1920,
      height: 1080,
      frameRate: 24,
      colorHex: '#3D8BFF',
      name: 'Albert Solid #3D8BFF 1920x1080',
    });
    expect(fs.existsSync(outPath)).toBe(true);
    const unzipped = zlib.gunzipSync(fs.readFileSync(outPath)).toString('utf8');
    expect(unzipped).toContain('Albert Solid #3D8BFF 1920x1080');
    expect(unzipped).toContain('<FrameRect>0,0,1920,1080</FrameRect>');
    expect(unzipped).toContain('<ImporterPrefs');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
```

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `npx vitest run tests/valetPrprojBuilder.test.ts`
Expected: FAIL (módulo inexistente).

- [ ] **Step 3: Implementar `src/node/valetPrprojBuilder.ts`**

Usando apenas módulos nativos via `getNodeModule('zlib' / 'fs' / 'path' / 'crypto')`, construir um `<PremiereData Version="3">` enxuto e determinístico contendo:
- `Project`, `RootProjectItem`, `BinProjectItem` com nome `"Albert"`
- `ClipProjectItem` apontando para `VideoMediaSource` com `<Importer>ImporterColorMatte</Importer>` (ou Adjustment Layer flag `<IsAdjustmentLayer>true</IsAdjustmentLayer>`), `<FrameRect>0,0,W,H</FrameRect>`, `<VideoStream>` com `FrameRate` convertido para `TicksPerSecond / fps` e pixel aspect ratio quadrado/customizado, mais encode ARGB 32-bit hex/int para Solid RGB quando `kind === 'solid'`.
- Escrever o resultado compactado via `zlib.gzipSync(Buffer.from(xml, 'utf8'))` de forma idempotente em `<cacheDir>/synthetic/<slug>.prproj`.

- [ ] **Step 4: Rodar teste para confirmar passagem**

Run: `npx vitest run tests/valetPrprojBuilder.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/node/valetPrprojBuilder.ts tests/valetPrprojBuilder.test.ts
git commit -m "feat: add pure-Node synthetic Premiere adjustment and solid .prproj builder"
```

---

### Task 3: Windows Clipboard Image Bridge (Headless PowerShell + `.NET`)

**Files:**
- Create: `src/node/clipboardImageBridge.ts`
- Test: `tests/clipboardImageBridge.test.ts`

- [ ] **Step 1: Escrever teste unitário validando construção dos scripts PS1 e validação de caminhos**

```ts
import { describe, it, expect } from 'vitest';
import {
  buildCopyPngClipboardScript,
  buildReadClipboardImageScript,
  resolvePortableClipboardPngPath,
} from '../src/node/clipboardImageBridge';

describe('clipboardImageBridge', () => {
  it('resolves portable folder inside project dir or fallback dir', () => {
    const p1 = resolvePortableClipboardPngPath('D:\\Proj\\edit.prproj', 'C:\\Fallback', 1234);
    expect(p1).toMatch(/D:\\Proj\\Albert\\Clipboard\\clip-1234\.png$/);

    const p2 = resolvePortableClipboardPngPath('', 'C:\\Fallback', 1234);
    expect(p2).toMatch(/C:\\Fallback\\Clipboard\\clip-1234\.png$/);
  });

  it('builds safe single-quoted PowerShell .NET scripts using System.Windows.Forms', () => {
    const copyPs = buildCopyPngClipboardScript("C:\\dir\\a'b.png");
    expect(copyPs).toContain('System.Windows.Forms');
    expect(copyPs).toContain("'C:\\dir\\a''b.png'");

    const readPs = buildReadClipboardImageScript('C:\\out.png');
    expect(readPs).toContain('ContainsImage()');
    expect(readPs).toContain('ContainsFileDropList()');
  });
});
```

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `npx vitest run tests/clipboardImageBridge.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `src/node/clipboardImageBridge.ts`**

- Funções exportadas:
  - `resolvePortableClipboardPngPath(projectPath: string, fallbackDir: string, stamp?: number): string`
  - `resolvePortableFreezePngPath(projectPath: string, fallbackDir: string, stamp?: number): string`
  - `buildCopyPngClipboardScript(pngPath: string): string`
  - `buildReadClipboardImageScript(targetPngPath: string): string`
  - `copyPngToClipboard(pngPath: string): Promise<{ ok: boolean; error?: string }>` (executa `powershell.exe -NoProfile -NonInteractive -STA -Command ...` via `child_process.execFile`)
  - `readClipboardImageToPng(projectPath: string, fallbackDir: string): Promise<{ ok: boolean; pngPath?: string; error?: string }>`

- [ ] **Step 4: Rodar teste e confirmar passagem**

Run: `npx vitest run tests/clipboardImageBridge.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/node/clipboardImageBridge.ts tests/clipboardImageBridge.test.ts
git commit -m "feat: add PowerShell/.NET clipboard image bridge without binary deps"
```

---

### Task 4: `ValetStore` (Perfis, Modificadores, Botões e Seed Inicial)

**Files:**
- Create: `src/node/valetStore.ts`
- Test: `tests/valetStore.test.ts`

- [ ] **Step 1: Escrever testes TDD para `ValetStore` (perfil default, páginas `normal`/`alt`/`shift`, pin/reorder/export)**

```ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ValetStore, createDefaultValetProfiles } from '../src/node/valetStore';

describe('ValetStore', () => {
  it('seeds default Valet profile on first load with 14 tools and modifier pages', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-valet-'));
    const store = new ValetStore({ dataDir: dir });
    const profiles = store.loadProfiles();
    expect(profiles.length).toBeGreaterThan(0);
    const seqBtn = profiles[0].buttons.find((b) => b.normal.action.kind === 'tool' && b.normal.action.toolId === 'new-seq');
    expect(seqBtn?.alt?.action).toEqual({ kind: 'tool', toolId: 'new-seq', variant: 'alt' });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('pins a prfpset or plate into active profile and persists atomically', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-valet-'));
    const store = new ValetStore({ dataDir: dir });
    const base = createDefaultValetProfiles()[0];
    const next = store.upsertButton(base.id, {
      id: 'btn-pin-test',
      order: 99,
      normal: {
        label: 'Meu Preset',
        iconType: 'badge',
        iconValue: 'PRE',
        action: {
          kind: 'prfpset',
          presetId: 'preset-1',
          presetPath: 'C:\\presets\\meupreset.prfpset',
          presetName: 'Zoom Suave',
          anchorType: 'in',
        },
      },
    });
    expect(next.buttons.some((b) => b.id === 'btn-pin-test')).toBe(true);
    const reloaded = store.loadProfiles()[0];
    expect(reloaded.buttons.find((b) => b.id === 'btn-pin-test')?.normal.label).toBe('Meu Preset');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
```

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `npx vitest run tests/valetStore.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `src/node/valetStore.ts`**

- Seed default limpo (`Padrão Albert`) com os botões essenciais pré-configurados:
  - `new-seq` (`Alt`: vertical 9:16), `adj-layer`, `solid` (`Alt`: branco / hex), `text-mogrt`, `nest`, `freeze-frame` (`Alt`: até fim do clipe, `Shift`: só clipboard), `paste-image`, `flip` (`Alt`: vertical), `remove-ease`, `fill-frame` (`Alt`: fit), `close-gaps` (`Alt`: sequência inteira), `marker`, `anchor-center`, `stagger-clips`.
- Métodos com escrita atômica (`tmp + rename` com retry): `loadProfiles`, `saveProfiles`, `upsertProfile`, `deleteProfile`, `upsertButton`, `removeButton`, `reorderButtons`, `exportProfileJson`, `importProfileJson` (validando schema anti-prototype pollution idêntico ao `configStore.ts`).

- [ ] **Step 4: Rodar teste e confirmar passagem**

Run: `npx vitest run tests/valetStore.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/node/valetStore.ts tests/valetStore.test.ts
git commit -m "feat: implement ValetStore profiles, default tools, and preset pinning"
```

---

## Wave 2 — `Trays` (Captura & Colagem Multi-Clipe da Timeline) & Backend ExtendScript ES3

### Task 5: Lógica Pura de Deduplicação & Colisão (`traysLayout.ts`) + `TrayStore`

**Files:**
- Create: `src/shared/traysLayout.ts`
- Create: `src/node/trayStore.ts`
- Test: `tests/traysLayout.test.ts`
- Test: `tests/trayStore.test.ts`

- [ ] **Step 1: Escrever testes para deduplicação A/V linkado, cálculo de colisão `stack-up`, e persistência Geral vs Projeto**

```ts
// tests/traysLayout.test.ts
import { describe, it, expect } from 'vitest';
import { planTrayTrackPlacement } from '../src/shared/traysLayout';

describe('traysLayout', () => {
  it('stacks block upward preserving relative track offsets without overwriting busy intervals', () => {
    const plan = planTrayTrackPlacement({
      clips: [
        { id: 'c1', isAudio: false, startOffsetSec: 0, durationSec: 2, videoTrackOffset: 0, audioTrackOffset: 0 },
        { id: 'c2', isAudio: false, startOffsetSec: 0, durationSec: 2, videoTrackOffset: 1, audioTrackOffset: 0 },
      ],
      anchorTimeSec: 10,
      baseVideoTrack: 0,
      baseAudioTrack: 0,
      collisionMode: 'stack-up',
      existingVideoTracks: [
        [{ start: 9, end: 11 }], // V1 ocupada entre 9..11
        [],                     // V2 livre
        [],                     // V3 livre
      ],
      existingAudioTracks: [[]],
    });
    expect(plan.videoShift).toBe(1);
    expect(plan.resolvedVideoTracks['c1']).toBe(1);
    expect(plan.resolvedVideoTracks['c2']).toBe(2);
    expect(plan.neededExtraVideoTracks).toBe(0);
  });
});
```

```ts
// tests/trayStore.test.ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TrayStore, resolveTrayDirectory } from '../src/node/trayStore';

describe('TrayStore', () => {
  it('resolves portable Trays folder inside saved project directory and general fallback', () => {
    const gen = resolveTrayDirectory('general', '', 'Meu Projeto', 'C:\\AppData\\Albert');
    expect(gen).toBe(path.join('C:\\AppData\\Albert', 'Trays'));
    const proj = resolveTrayDirectory('project', 'D:\\Edits\\Job1\\filme.prproj', 'filme', 'C:\\AppData\\Albert');
    expect(proj).toBe(path.join('D:\\Edits\\Job1', 'Trays', 'filme'));
  });

  it('saves, searches, duplicates and exports Tray profiles cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-trays-'));
    const store = new TrayStore({ generalDataDir: dir });
    const prof = store.loadActiveProfile('general', '', '');
    const saved = store.upsertTrayItem('general', '', '', prof.id, {
      id: 'tray-intro',
      name: 'Intro Padrão',
      folder: 'Intros',
      host: 'PPRO',
      createdAt: '2026-12-05T00:00:00Z',
      updatedAt: '2026-12-05T00:00:00Z',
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
      clips: [],
    });
    expect(saved.items).toHaveLength(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
```

- [ ] **Step 2: Rodar testes e confirmar falha**

Run: `npx vitest run tests/traysLayout.test.ts tests/trayStore.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `src/shared/traysLayout.ts` e `src/node/trayStore.ts`**

- `src/shared/traysLayout.ts` (compatível também com import no JSX ES3 ou algoritmo espelhado simples): `planTrayTrackPlacement` calculando menor shift inteiro >= 0 nas trilhas de vídeo e áudio que evita colisão simultânea para todos os clipes da bandeja quando `collisionMode === 'stack-up'`, retornando `neededExtraVideoTracks` e `neededExtraAudioTracks`.
- `src/node/trayStore.ts`: espelhando padrão de `folioStore.ts` (`resolveTrayDirectory`, `ensureTrayDir`, perfis em `.json`, import/export portátil, sanitização).

- [ ] **Step 4: Rodar testes e confirmar passagem**

Run: `npx vitest run tests/traysLayout.test.ts tests/trayStore.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/shared/traysLayout.ts src/node/trayStore.ts tests/traysLayout.test.ts tests/trayStore.test.ts
git commit -m "feat: add Trays track collision planner and portable TrayStore"
```

---

### Task 6: Backend ExtendScript ES3 — `valetToolsHost.ts`

**Files:**
- Create: `src/jsx/valetToolsHost.ts`
- Modify: `scripts/build-jsx.mjs:10-21`
- Test: `tests/jsxEs3Build.test.ts`, `tests/valetAndTraysHost.test.ts`

- [ ] **Step 1: Escrever testes ES3 e unitários de planejamento de ação do `valetToolsHost.ts`**

Em `tests/valetAndTraysHost.test.ts`, testar helpers puros de cálculo de dimensões (aspect cover vs fit em `fill-frame`, swap 9:16 em `new-seq`, detecção de trilha conforme `ValetInsertPlacement`: `'above-selection'`, `'top'`, `'first-free'`, e compensação de `anchor-center`):

```ts
import { describe, it, expect } from 'vitest';
import {
  computeFillFrameScale,
  resolveValetVideoTrack,
} from '../src/jsx/valetToolsHost';

describe('valetToolsHost pure helpers', () => {
  it('computes cover and fit scales for clip in sequence frame', () => {
    expect(computeFillFrameScale(1920, 1080, 1080, 1920, false)).toBeCloseTo(177.78, 1);
    expect(computeFillFrameScale(1920, 1080, 1080, 1920, true)).toBeCloseTo(56.25, 1);
  });

  it('resolves video track index for above-selection, top, and first-free modes', () => {
    const busy = [[{ start: 0, end: 5 }], [{ start: 10, end: 15 }]];
    expect(resolveValetVideoTrack(busy, 1, 2, 'first-free', 0)).toBe(1);
    expect(resolveValetVideoTrack(busy, 1, 2, 'top', 0)).toBe(1);
    expect(resolveValetVideoTrack(busy, 1, 2, 'above-selection', 0)).toBe(1);
  });
});
```

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `npx vitest run tests/valetAndTraysHost.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `src/jsx/valetToolsHost.ts` (ES3 estrito)**

Implementar `executeValetToolAction(opts)` roteando os 14 IDs (`new-seq`, `adj-layer`, `solid`, `text-mogrt`, `nest`, `freeze-frame`, `paste-image`, `flip`, `remove-ease`, `fill-frame`, `close-gaps`, `marker`, `anchor-center`, `stagger-clips`) + `getSequenceSnapshotInfoAction()` (retorna `{ width, height, frameRate, pixelAspect, projectPath, playheadTicks, hasSelection }` para que a camada Node sintetize o `.prproj` exato antes da chamada de inserção quando precisar de `adj-layer` ou `solid`), e reutilizar `applyEffectPayloadFileAction` / `effectsHost` para botões de `.prfpset` com suporte a `anchorType`.
Regras ES3 obrigatórias: `var`, `for` loops clássicos, strings ASCII nas mensagens/erros de código JSX, zero arrow functions/const/let/spread.

- [ ] **Step 4: Adicionar `'valetToolsHost'` ao `moduleNames` em `scripts/build-jsx.mjs` e rodar testes + build JSX**

Run: `npx vitest run tests/valetAndTraysHost.test.ts tests/jsxEs3Build.test.ts`
Expected: PASS com zero avisos ES3.

- [ ] **Step 5: Commit**

```bash
git add src/jsx/valetToolsHost.ts scripts/build-jsx.mjs tests/valetAndTraysHost.test.ts
git commit -m "feat: add ES3 Premiere Valet quick timeline tools host"
```

---

### Task 7: Backend ExtendScript ES3 — `traysHost.ts`

**Files:**
- Create: `src/jsx/traysHost.ts`
- Modify: `scripts/build-jsx.mjs:10-21`
- Test: `tests/valetAndTraysHost.test.ts`, `tests/jsxEs3Build.test.ts`

- [ ] **Step 1: Adicionar casos de teste para `captureTraySelection` / deduplicação de áudio linkado no DOM mockado**

Em `tests/valetAndTraysHost.test.ts`, mockar sequência Premiere simples com 1 clipe V1 + 1 clipe A1 linkado (`nodeId` ou `getLinkedItems()`) e validar que `buildTrayCaptureFromSequence(seq)` gera `videoClipCount`, `audioClipCount`, offsets relativos em ticks (`startOffsetTicks = "0"`) e classificação correta (`'adjustment' | 'mogrt' | 'video' | 'audio'`).

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `npx vitest run tests/valetAndTraysHost.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `src/jsx/traysHost.ts` (ES3 estrito)**

- Exportar `captureTraySelectionAction()` (ou escrita direta do payload JSON em arquivo quando grande, evitando limite de retorno gigante de `evalScript`) e `insertTraySelectionAction(opts)` (aceitando `trayFilePath` ou objeto `tray` + `options: TrayInsertOptions`).
- Reaproveitar `findFreeTracks` / lógica de stack-up (`planTrayTrackPlacement` inline ES3-safe), reutilizar `ProjectItem` já existente no projeto por path normalizado antes de chamar `importFiles`, importar MOGRTs via `seq.importMGT`, e aplicar cadeia de efeitos + curvas reaproveitando as funções exportadas de `effectsHost.ts`.
- Registrar `'traysHost'` em `scripts/build-jsx.mjs`.

- [ ] **Step 4: Rodar testes ES3 e de unidade para confirmar passagem**

Run: `npx vitest run tests/valetAndTraysHost.test.ts tests/jsxEs3Build.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/jsx/traysHost.ts scripts/build-jsx.mjs tests/valetAndTraysHost.test.ts
git commit -m "feat: add ES3 Premiere Trays capture and multi-clip reinsertion host"
```

---

### Task 8: Expor Host Endpoints no `index.ts`, `cepBridge.ts` e Version Sync

**Files:**
- Modify: `src/jsx/index.ts:108,280-291`
- Modify: `src/client/cepBridge.ts:58` (e funções ponte tipadas no final do arquivo)

- [ ] **Step 1: Escrever check no teste `tests/jsxHostApi.test.ts` exigindo todas as novas entradas em `$.albert`**

Verificar presença de: `getSequenceSnapshotInfo`, `executeValetTool`, `captureTraySelection`, `insertTraySelection`, `exportTrayPayloadToFile` e sincronia `ALBERT_HOST_VERSION === EXPECTED_HOST_VERSION === '2026-12-05-v25'`.

- [ ] **Step 2: Rodar teste para confirmar falha**

Run: `npx vitest run tests/jsxHostApi.test.ts`
Expected: FAIL.

- [ ] **Step 3: Atualizar `src/jsx/index.ts` e `src/client/cepBridge.ts`**

- Expor os wrappers via `wrapCall` em `src/jsx/index.ts`.
- Atualizar ambos `ALBERT_HOST_VERSION` e `EXPECTED_HOST_VERSION` para `'2026-12-05-v25'`.
- Adicionar métodos tipados em `src/client/cepBridge.ts` (`getSequenceSnapshotInfo`, `executeValetTool`, `captureTraySelection`, `insertTraySelection`).

- [ ] **Step 4: Rodar testes + build completo**

Run: `npx vitest run tests/jsxHostApi.test.ts tests/jsxEs3Build.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/jsx/index.ts src/client/cepBridge.ts tests/jsxHostApi.test.ts
git commit -m "feat: expose Valet tools and Trays actions across CEP bridge (v25)"
```

---

## Wave 3 — Auto-Updater (`willzmkv/Albert` + Offline `.zip`/`.zxp` + `albert-swap.ps1`)

### Task 9: Regras Puras do Updater, `UpdaterStore`, `albert-swap.ps1` e `npm run pack`

**Files:**
- Create: `src/shared/updaterRules.ts` + `tests/updaterRules.test.ts`
- Create: `src/node/updaterStore.ts` + `tests/updaterStore.test.ts`
- Create: `scripts/albert-swap.ps1` + `tests/swapScript.test.ts`
- Create: `scripts/pack-zxp.mjs`
- Modify: `package.json:7-15`

- [ ] **Step 1: Escrever testes TDD para SemVer, Allowlist de Hosts e Fail-Closed SHA-256 / Staging**

```ts
// tests/updaterRules.test.ts
import { describe, it, expect } from 'vitest';
import { compareSemver, isAllowedUpdateUrl } from '../src/shared/updaterRules';

describe('updaterRules', () => {
  it('compares semver strings accurately', () => {
    expect(compareSemver('1.1.0', '1.0.9')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('v1.2.0', '1.2.1')).toBeLessThan(0);
  });

  it('enforces https and wildcards in allowedHosts', () => {
    const hosts = ['github.com', '*.githubusercontent.com'];
    expect(isAllowedUpdateUrl('https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json', hosts)).toBe(true);
    expect(isAllowedUpdateUrl('https://objects.githubusercontent.com/github-production-release-asset/123', hosts)).toBe(true);
    expect(isAllowedUpdateUrl('https://release-assets.githubusercontent.com/abc', hosts)).toBe(true);
    expect(isAllowedUpdateUrl('http://github.com/willzmkv/Albert/x.zip', hosts)).toBe(false);
    expect(isAllowedUpdateUrl('https://evil-github.com/x.zip', hosts)).toBe(false);
  });
});
```

Em `tests/updaterStore.test.ts`, testar validação de `.zip` offline via `jszip`:
- `.zip` válido com `CSXS/manifest.xml` contendo `ExtensionBundleId="com.albert.premiere"`, `client/index.html` e `jsx/albert-ppro.jsx` passa staging.
- `.zip` faltando `CSXS/manifest.xml` ou com outro `BundleId` ou SHA-256 inválido falha (*fail-closed*) e limpa staging.

Em `tests/swapScript.test.ts`, testar `scripts/albert-swap.ps1 -Relaunched -PostCloseDelaySeconds 0` contra pastas temporárias mockadas (`TargetDir`, `StagingDir`, `ResultFile`, `HostProcesses: @('NonExistentProcessNameForTest')`), confirmando substituição de arquivos, preservação de pasta `vendor/` e remoção limpa de `.bak` (e sem tocar nada em `%APPDATA%`!).

- [ ] **Step 2: Rodar testes para confirmar falha**

Run: `npx vitest run tests/updaterRules.test.ts tests/updaterStore.test.ts tests/swapScript.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `updaterRules.ts`, `updaterStore.ts`, `scripts/albert-swap.ps1` e `scripts/pack-zxp.mjs`**

Destaques de implementação:
- `src/node/updaterStore.ts`:
  - `checkRemoteManifest(config: UpdaterConfig, currentVersion: string)`: usa Node `https.get` seguindo até 5 redirects **somente** se todos os hops passarem `isAllowedUpdateUrl(...)`.
  - `stageUpdateFromPackage(zipPath: string, expectedSha256?: string)`: valida sha256 via `crypto.createHash('sha256')`, extrai com `jszip` para `%LOCALAPPDATA%/Albert/updates/staged/<version>/`, valida manifesto (`com.albert.premiere`), `client/index.html` (garantindo ausência de `http://`/`https://`) e `jsx/albert-ppro.jsx`.
  - `armDetachedSwap(...)`: escreve `%LOCALAPPDATA%/Albert/updates/swap-job.json` + dispara `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <extRoot>/scripts/albert-swap.ps1 -Job <jobPath>`.
  - Garantir que `scripts/deploy-cep.mjs` e `scripts/pack-zxp.mjs` incluam `scripts/albert-swap.ps1` (ou em `node/`/`scripts/` dentro do bundle CEP implantado) e `package.json` dentro do estágio CEP para leitura de versão local!
- `scripts/pack-zxp.mjs`: roda build, empacota `dist/release/Albert-<version>.zip`, gera `dist/release/albert-update.json` apontando para `https://github.com/willzmkv/Albert/releases/download/v<version>/Albert-<version>.zip` + hash SHA-256 real.

- [ ] **Step 4: Rodar os 3 arquivos de teste do Updater**

Run: `npx vitest run tests/updaterRules.test.ts tests/updaterStore.test.ts tests/swapScript.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/shared/updaterRules.ts src/node/updaterStore.ts scripts/albert-swap.ps1 scripts/pack-zxp.mjs package.json tests/updaterRules.test.ts tests/updaterStore.test.ts tests/swapScript.test.ts
git commit -m "feat: add GitHub public & offline auto-updater with detached PowerShell swapper"
```

---

## Wave 4 — Workspace UI, Painel `Valet` + `Trays`, Integração **Concierge** & **Configurações**

### Task 10: Workspace Integration, Store Actions & `ValetPanel` + `TraysSubView` + Slot Editor

**Files:**
- Modify: `src/client/workspace/workspaceTree.ts:1-60` (e preset list)
- Modify: `src/client/workspace/workspaceCommands.ts`
- Modify: `src/client/state/useAlbertStore.ts`
- Create: `src/client/components/ValetPanel.tsx`
- Create: `src/client/components/TraysSubView.tsx`
- Create: `src/client/components/ValetSlotEditorModal.tsx`
- Modify: `src/client/components/TopBar.tsx`, `WorkspaceGroupPane.tsx`, `WorkspaceRenderer.tsx`
- Modify: `src/client/styles/theme.css`

- [ ] **Step 1: Escrever teste em `tests/workspaceTree.test.ts` e `tests/useAlbertStore.test.ts` para módulo `'valet'` e ações Valet/Trays**

Garantir que `'valet'` seja aceito em `WorkspaceModuleId`, `WORKSPACE_PRESETS` permaneça válido e `useAlbertStore` carregue/salve perfis do Valet e Trays + dispare `runValetSlotAction`.

- [ ] **Step 2: Rodar testes para confirmar falha**

Run: `npx vitest run tests/workspaceTree.test.ts tests/useAlbertStore.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar store actions, layout e componentes UI do Valet + Trays**

Destaques de UX em `ValetPanel.tsx` / `TraysSubView.tsx` / `ValetSlotEditorModal.tsx`:
- Toggle superior discreto dentro do `ValetPanel`: **Botões** | **Trays** + dropdown de Perfil + botão **+ Botão** / **Modo Editar**.
- Ao segurar `Alt` ou `Shift`, listener no painel destaca um badge pequeno `ALT` / `SHIFT` no topo e mostra exatamente os ícones/rótulos configurados para aquela página nos botões que a possuem.
- `ValetSlotEditorModal.tsx`: abas **Normal** / **Alt** / **Shift**, escolha de tipo (`Ferramenta`, `Efeito`, `Preset .prfpset`, `Plate`, `MOGRT`, `Tray`), seletor com busca instantânea para `.prfpset` (mostrando `anchorType`: *Início*, *Fim* ou *Escalar*), *Plates*, *MOGRTs* e *Trays*, escolha de ícone Lucide ou sigla (até 5 caracteres) e cor de destaque opcional.
- Ao clicar em `adj-layer` ou `solid`, o store consulta `getSequenceSnapshotInfo()`, chama `ensureSyntheticMediaPrprojFile()` em Node e passa o caminho `.prproj` resultante ao `executeValetTool`.
- Ao clicar em `freeze-frame` (`Shift`) ou `paste-image`, orquestra `clipboardImageBridge.ts` + `executeValetTool`.
- `TraysSubView.tsx`: seletor `Projeto` | `Geral`, busca, pastas, botão **Capturar Seleção da Timeline**, cartões com resumo (`clipe(s) / trilhas / duração`), cliques **Inserir**, **Aplicar só efeitos**, opções padrão e **Fixar no Valet**.

- [ ] **Step 4: Rodar testes de workspace e store + typecheck**

Run: `npx vitest run tests/workspaceTree.test.ts tests/useAlbertStore.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/client/workspace/ src/client/state/useAlbertStore.ts src/client/components/ValetPanel.tsx src/client/components/TraysSubView.tsx src/client/components/ValetSlotEditorModal.tsx src/client/components/TopBar.tsx src/client/components/WorkspaceGroupPane.tsx src/client/components/WorkspaceRenderer.tsx src/client/styles/theme.css tests/workspaceTree.test.ts tests/useAlbertStore.test.ts
git commit -m "feat: add dockable Valet buttons panel, Trays manager and slot editor"
```

---

### Task 11: Concierge Indexing, *"Fixar no Valet"* e Seção de Atualizações em `SettingsModal`

**Files:**
- Modify: `src/client/components/WorkspaceCommandBar.tsx` (e `tests/conciergeSearch.test.ts`)
- Modify: `src/client/components/EffectsPanel.tsx` & `EffectControlsPanel.tsx`
- Modify: `src/client/components/SettingsModal.tsx`

- [ ] **Step 1: Escrever teste verificando indexação dos botões do Valet, ferramentas e Trays no Concierge**

Testar que buscar `"Freeze Frame"` ou `"Tray Intro"` retorna resultado executável no **Concierge** sem quebrar pontuações existentes de efeitos/presets/Plates/comandos.

- [ ] **Step 2: Rodar teste para confirmar falha**

Run: `npx vitest run tests/conciergeSearch.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar integração no Concierge, Menus de Fixação e `SettingsModal`**

- **Concierge (`WorkspaceCommandBar.tsx`):** adiciona itens de `Valet` (ferramentas rápidas + botões ativos + `Trays` do escopo ativo) na lista pesquisável, executando diretamente ao pressionar `Enter`.
- **`EffectsPanel.tsx` & `EffectControlsPanel.tsx`:** adicionar ação rápida *"Fixar no Valet"* nos cartões de `.prfpset`, *Plates* e `.mogrt` (abre rapidamente o `ValetSlotEditorModal` já preenchido com aquele item).
- **`SettingsModal.tsx`:**
  - Bloco **Valet & Trays**: posicionamento padrão de trilha (`Acima da seleção` / `Topo` / `Primeiro espaço livre`), `.mogrt` de texto padrão e passo padrão de `Stagger (frames)`.
  - Bloco **Atualizações**: URL do manifesto (pré-preenchida com `https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json`), toggle *"Verificar automaticamente ao abrir"*, botão **"Verificar agora"**, card de nova versão + botão **"Baixar e armar atualização"**, e botão **"Instalar pacote (.zip / .zxp) local..."**.

- [ ] **Step 4: Rodar testes completos e typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/client/components/WorkspaceCommandBar.tsx src/client/components/EffectsPanel.tsx src/client/components/EffectControlsPanel.tsx src/client/components/SettingsModal.tsx tests/conciergeSearch.test.ts
git commit -m "feat: integrate Valet/Trays into Concierge, pin actions, and Settings updater UI"
```

---

### Task 12: Verificação Final Completa, Empacotamento (`npm run pack`) & Deploy Live

**Files:**
- Modify (se necessário): `scripts/deploy-cep.mjs` (garantir cópia de `scripts/albert-swap.ps1` e `package.json` ao staging CEP sem quebrar invariante offline de `client/index.html`)

- [ ] **Step 1: Ajustar `scripts/deploy-cep.mjs` se faltar copiar `scripts/albert-swap.ps1` / `package.json`**

Garantir que o pacote implantado em `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere` inclua `scripts/albert-swap.ps1` e `package.json` (necessários para versão corrente e auto-update em runtime fora de `D:\Albert`), mantendo a regra estrita offline em `client/index.html`.

- [ ] **Step 2: Rodar suíte completa de testes, typecheck, `npm run pack` e `npm run deploy`**

```powershell
npx vitest run
npm run typecheck
npm run pack
npm run deploy
Get-FileHash "D:\Albert\dist\jsx\albert-ppro.jsx", "$env:APPDATA\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx" | Format-Table -AutoSize
```

Expected:
- Todos os arquivos/testes Vitest passando com 0 erros e 0 skips.
- `dist/release/Albert-<versao>.zip` + `dist/release/albert-update.json` gerados com SHA-256 exato.
- Paridade SHA-256 idêntica em `albert-ppro.jsx`.

- [ ] **Step 3: Commit final**

```bash
git add scripts/deploy-cep.mjs
git commit -m "chore: verify full Valet, Trays, and Updater release packaging and deploy"
```
