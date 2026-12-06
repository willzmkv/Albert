import type {
  AnimatedKeyframeSnapshot,
  AnimatedPropertiesState,
  ClipEffectsSelectionState,
  EffectPresetComponentSnapshot,
  EffectStackPreset,
  EtiquetteHostState,
  EtiquettePlacementSpan,
  EtiquetteRenderTarget,
  EtiquetteScope,
  FolioPlayheadInfo,
  FolioProjectState,
  FolioSequenceInfo,
  InsertMediaPayload,
  InsertMogrtPayload,
  InstalledEffectCategory,
  InstalledEffectsCatalog,
  RawSelectionState,
  TransitionPlacement,
  TrayClipEntry,
  TrayInsertOptions,
  TrayItem,
  ValetInsertPlacement,
  ValetToolId,
} from '../shared/types';
import { getNodeModule, isNodeAvailable } from '../node/fsBridge';

interface CepRuntime {
  evalScript: (script: string, cb: (result: string) => void) => void;
  addEventListener?: (type: string, handler: (ev: { data?: string }) => void) => void;
  removeEventListener?: (type: string, handler: (ev: { data?: string }) => void) => void;
  getSystemPath?: (type: string) => string;
}

interface CepNamespace {
  fs?: {
    showOpenDialogEx?: (
      allowMulti: boolean,
      chooseDir: boolean,
      title: string,
      initialPath: string,
    ) => { err: number; data: string[] };
  };
}

function getCep(): CepRuntime | null {
  const g = globalThis as unknown as { __adobe_cep__?: CepRuntime };
  return g.__adobe_cep__ ?? null;
}

export function isRunningInCep(): boolean {
  return getCep() !== null;
}

export function filePathToUrl(filePath: string): string {
  if (/^(?:data:|blob:|file:|https?:)/i.test(filePath)) {
    return filePath;
  }
  const normalized = filePath.replace(/\\/g, '/');
  if (/^[A-Za-z]:\//.test(normalized)) {
    return encodeURI(`file:///${normalized}`).replace(/#/g, '%23');
  }
  return encodeURI(`file://${normalized}`).replace(/#/g, '%23');
}

export const EXPECTED_HOST_VERSION = '2026-12-05-v26';

export interface SequenceSnapshotInfo {
  hasProject: boolean;
  hasSequence: boolean;
  sequenceID: string | null;
  sequenceName: string | null;
  width: number;
  height: number;
  frameRate: number;
  pixelAspectNum: number;
  pixelAspectDen: number;
  projectPath: string | null;
  playheadTicks: string;
  playheadSeconds: number;
  hasSelection: boolean;
  selectedCount: number;
}

export interface ValetToolExecResult {
  ok: boolean;
  toolId: ValetToolId | string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
}

export interface TrayCaptureHostResult {
  ok: boolean;
  code?: string;
  message?: string;
  capture?: Omit<TrayItem, 'createdAt' | 'updatedAt'> & {
    createdAt?: string;
    updatedAt?: string;
  };
  outputFilePath?: string;
  clipCount?: number;
  videoClipCount?: number;
  audioClipCount?: number;
  totalDurationTicks?: string;
  savedStartTicks?: string;
}

export interface TrayInsertHostResult {
  ok: boolean;
  mode?: 'insert' | 'apply';
  code?: string;
  message?: string;
  insertedCount?: number;
  skippedClips?: string[];
  warnings?: string[];
  appliedClips?: number;
  skippedComponents?: string[];
}

export interface HostSessionInfo {
  ok: boolean;
  hostVersion: string;
  jsxStamp: string;
}

let jsxReloadPromise: Promise<string | null> | null = null;
let hostInitPromise: Promise<HostSessionInfo | null> | null = null;
let verifiedCepRef: CepRuntime | null = null;
let verifiedHostVersion: string | null = null;
let verifiedHostStamp = '';
let activeHostInfo: HostSessionInfo | null = null;

export function getActiveHostInfo(): {
  expectedHostVersion: string;
  activeHostVersion: string | null;
  jsxStamp: string | null;
  verified: boolean;
} {
  return {
    expectedHostVersion: EXPECTED_HOST_VERSION,
    activeHostVersion: activeHostInfo?.hostVersion ?? null,
    jsxStamp: activeHostInfo?.jsxStamp ?? null,
    verified: verifiedHostVersion === EXPECTED_HOST_VERSION && verifiedCepRef !== null,
  };
}

function clearHostVerification(): void {
  verifiedCepRef = null;
  verifiedHostVersion = null;
  verifiedHostStamp = '';
  activeHostInfo = null;
}

function markHostVerified(cep: CepRuntime, hostVersion: string, resolvedStamp: string, diskStamp: string): HostSessionInfo {
  verifiedCepRef = cep;
  verifiedHostVersion = hostVersion;
  verifiedHostStamp = diskStamp;
  activeHostInfo = { ok: true, hostVersion, jsxStamp: resolvedStamp };
  return activeHostInfo;
}

function getDeployedJsxStamp(cep: CepRuntime): string {
  if (!isNodeAvailable()) return '';
  try {
    const fs = getNodeModule('fs');
    const jsxFile = resolveExtensionJsxFile(cep);
    if (!fs.existsSync(jsxFile)) return '';
    const st = fs.statSync(jsxFile);
    return `${st.size}:${Math.round(st.mtimeMs)}`;
  } catch {
    return '';
  }
}

function evalRawScript(cep: CepRuntime, script: string): Promise<string> {
  return new Promise((resolve) => {
    cep.evalScript(script, (res) => resolve(res ?? ''));
  });
}

function resolveExtensionJsxFile(cep: CepRuntime): string {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  let extDir = cep.getSystemPath?.('extension') ?? '';
  if (/^file:\/\//i.test(extDir)) {
    try {
      extDir = decodeURI(extDir);
    } catch {}
    extDir = extDir.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^\/([A-Za-z]:)/, '$1');
  }
  const primary = extDir ? path.join(extDir, 'jsx', 'albert-ppro.jsx').replace(/\\/g, '/') : '';
  if (primary && fs.existsSync(primary)) {
    return primary;
  }
  if (typeof location !== 'undefined' && location.pathname) {
    let htmlPath = location.pathname;
    try {
      htmlPath = decodeURI(htmlPath);
    } catch {}
    htmlPath = htmlPath.replace(/^\/([A-Za-z]:)/, '$1');
    const locDir = path.resolve(path.dirname(htmlPath), '..');
    const locCandidate = path.join(locDir, 'jsx', 'albert-ppro.jsx').replace(/\\/g, '/');
    if (fs.existsSync(locCandidate) || !primary) {
      return locCandidate;
    }
  }
  return primary || path.join(extDir, 'jsx', 'albert-ppro.jsx').replace(/\\/g, '/');
}

async function forceReloadHostJsx(): Promise<{ ok: boolean; error?: string }> {
  if (!jsxReloadPromise) {
    jsxReloadPromise = (async (): Promise<string | null> => {
      const cep = getCep();
      if (!cep || !isNodeAvailable()) return 'CEP runtime ou Node indisponível';
      const fs = getNodeModule('fs');
      const jsxFile = resolveExtensionJsxFile(cep);
      if (!fs.existsSync(jsxFile)) {
        return `Arquivo JSX ausente: ${jsxFile}`;
      }

      const fileStamp = getDeployedJsxStamp(cep);
      const stampLit = JSON.stringify(fileStamp);
      const encPath = encodeURIComponent(jsxFile);
      const evalFileScript = `(function () { try { if (typeof($) !== "object") return "ERR:$ unavailable (" + typeof($) + ")"; if (typeof($.evalFile) !== "function") return "ERR:$.evalFile unavailable (" + typeof($.evalFile) + ")"; var __p = decodeURIComponent(${JSON.stringify(encPath)}); var __f = new File(__p); if (!__f.exists) return "ERR:Missing " + __f.fsName; $.evalFile(__f); $.__albertJsxStamp = ${stampLit}; return typeof($.albert) === "object" ? "OK" : "ERR:albert undefined after evalFile"; } catch (__e) { return "ERR:L" + (__e && __e.line ? __e.line : "?") + " " + String(__e); } })()`;

      const firstRes = await evalRawScript(cep, evalFileScript);
      if (firstRes === 'OK') return null;

      // Fallback matching Frame.io ScriptLoader: decode full JSX via Node fs and eval in ExtendScript
      try {
        const jsxSource = fs.readFileSync(jsxFile, 'utf8');
        const encSource = encodeURIComponent(jsxSource);
        const inlineScript = `(function () { try { if (typeof($) !== "object") return "ERR:$ unavailable (" + typeof($) + ")"; eval(decodeURIComponent(${JSON.stringify(encSource)})); $.__albertJsxStamp = ${stampLit}; return typeof($.albert) === "object" ? "OK" : "ERR:albert undefined after inline eval"; } catch (__e) { return "ERR:Inline L" + (__e && __e.line ? __e.line : "?") + " " + String(__e); } })()`;
        const secondRes = await evalRawScript(cep, inlineScript);
        if (secondRes === 'OK') return null;
        const probeRes = await evalRawScript(cep, '(function(){ return "PROBE:" + typeof($) + "/" + typeof($.evalFile); })()');
        return `${secondRes || 'EvalScript error'} [first=${firstRes || 'empty'}; probe=${probeRes || 'empty'}]`;
      } catch (readErr) {
        return `${firstRes || 'EvalScript error loading albert-ppro.jsx'} (${String(readErr)})`;
      }
    })().finally(() => {
      jsxReloadPromise = null;
    });
  }
  const err = await jsxReloadPromise;
  return err ? { ok: false, error: err } : { ok: true };
}

function evalJsxOnce<T = unknown>(method: string, params?: unknown): Promise<{ raw: string; value?: T; evalError?: boolean }> {
  const cep = getCep();
  if (!cep) {
    return Promise.reject(new Error('Fora do Adobe Premiere Pro (modo browser standalone)'));
  }
  const argJson = params !== undefined ? JSON.stringify(JSON.stringify(params)) : '';
  const script = `$.albert.${method}(${argJson})`;

  return new Promise((resolve, reject) => {
    cep.evalScript(script, (raw) => {
      if (!raw || raw === 'EvalScript error.') {
        resolve({ raw: raw || 'EvalScript error.', evalError: true });
        return;
      }
      try {
        const parsed = JSON.parse(raw) as { result?: T; error?: string };
        if (parsed.error) {
          reject(new Error(parsed.error));
          return;
        }
        resolve({ raw, value: parsed.result as T });
      } catch (err) {
        reject(new Error(`Resposta inválida de $.albert.${method}: ${String(err)}`));
      }
    });
  });
}

export async function callJsx<T = unknown>(method: string, params?: unknown): Promise<T> {
  const cep = getCep();
  if (!cep) {
    return Promise.reject(new Error('Fora do Adobe Premiere Pro (modo browser standalone)'));
  }

  if (method !== 'initialize') {
    if (hostInitPromise) {
      await hostInitPromise.catch(() => {});
    }
    const currentStamp = getDeployedJsxStamp(cep);
    const needsVerify =
      verifiedCepRef !== cep ||
      verifiedHostVersion !== EXPECTED_HOST_VERSION ||
      (Boolean(currentStamp) && verifiedHostStamp !== currentStamp);
    if (needsVerify) {
      await ensureHostInitialized();
    }
  }

  const first = await evalJsxOnce<T>(method, params);
  if (!first.evalError) {
    return first.value as T;
  }

  // Host script stale or missing: reload JSX once with exact error reporting & retry
  const reload = await forceReloadHostJsx();
  if (reload.ok) {
    if (method !== 'initialize') {
      const afterInit = await evalJsxOnce<{
        ok: boolean;
        hostVersion?: string;
        jsxStamp?: string;
      }>('initialize');
      if (
        afterInit.evalError ||
        !afterInit.value ||
        afterInit.value.hostVersion !== EXPECTED_HOST_VERSION
      ) {
        clearHostVerification();
        throw new Error(
          `Versão incompatível do host ExtendScript (${afterInit.value?.hostVersion ?? 'indefinida'}, esperado ${EXPECTED_HOST_VERSION})`,
        );
      }
      const diskStamp = getDeployedJsxStamp(cep);
      markHostVerified(
        cep,
        afterInit.value.hostVersion,
        afterInit.value.jsxStamp || diskStamp,
        diskStamp,
      );
    }
    const second = await evalJsxOnce<T>(method, params);
    if (!second.evalError) {
      return second.value as T;
    }
  }
  clearHostVerification();
  throw new Error(
    reload.error
      ? `ExtendScript error em $.albert.${method} (${reload.error})`
      : `ExtendScript error em $.albert.${method}`,
  );
}

export async function ensureHostInitialized(): Promise<HostSessionInfo | null> {
  const cep = getCep();
  if (!cep) return null;
  if (!hostInitPromise) {
    hostInitPromise = (async (): Promise<HostSessionInfo> => {
      const currentStamp = getDeployedJsxStamp(cep);
      let needsReload = false;
      let resolvedStamp = currentStamp;
      try {
        const info = await evalJsxOnce<{
          ok: boolean;
          hostVersion?: string;
          jsxStamp?: string;
        }>('initialize');
        const loadedStamp = info.value?.jsxStamp ?? '';
        const stampMismatch =
          Boolean(currentStamp) && loadedStamp !== '' && loadedStamp !== currentStamp;
        if (
          info.evalError ||
          !info.value ||
          info.value.hostVersion !== EXPECTED_HOST_VERSION ||
          stampMismatch
        ) {
          needsReload = true;
        } else if (currentStamp && loadedStamp === '') {
          // Stamp the already-current host once so subsequent deploys auto-detect changes
          await evalRawScript(cep, `$.__albertJsxStamp = ${JSON.stringify(currentStamp)};`);
          resolvedStamp = currentStamp;
        } else {
          resolvedStamp = loadedStamp || currentStamp;
        }
      } catch {
        needsReload = true;
      }

      if (!needsReload) {
        return markHostVerified(cep, EXPECTED_HOST_VERSION, resolvedStamp, currentStamp);
      }

      const reload = await forceReloadHostJsx();
      if (!reload.ok) {
        clearHostVerification();
        throw new Error(`Falha ao carregar ExtendScript do Albert: ${reload.error ?? 'erro desconhecido'}`);
      }
      const afterInit = await evalJsxOnce<{
        ok: boolean;
        hostVersion?: string;
        jsxStamp?: string;
      }>('initialize');
      if (afterInit.evalError || !afterInit.value || afterInit.value.hostVersion !== EXPECTED_HOST_VERSION) {
        clearHostVerification();
        throw new Error(
          `Versão incompatível do host ExtendScript (${afterInit.value?.hostVersion ?? 'indefinida'}, esperado ${EXPECTED_HOST_VERSION})`,
        );
      }
      return markHostVerified(
        cep,
        afterInit.value.hostVersion,
        afterInit.value.jsxStamp || currentStamp,
        currentStamp,
      );
    })().finally(() => {
      hostInitPromise = null;
    });
  }
  return hostInitPromise;
}

export function subscribeHostEvent(type: string, handler: () => void): () => void {
  const cep = getCep();
  if (!cep?.addEventListener) return () => {};
  const wrapped = () => handler();
  cep.addEventListener(type, wrapped);
  return () => {
    cep.removeEventListener?.(type, wrapped);
  };
}

export async function pickFolderDialog(initialPath = 'D:\\'): Promise<string | null> {
  const g = globalThis as unknown as { cep?: CepNamespace };
  if (g.cep?.fs?.showOpenDialogEx) {
    const res = g.cep.fs.showOpenDialogEx(false, true, 'Selecionar pasta de assets', initialPath);
    if (res.err === 0 && res.data && res.data.length > 0) {
      return res.data[0];
    }
    return null;
  }
  if (isRunningInCep()) {
    try {
      const res = await callJsx<{ path: string | null }>('pickFolderDialog', { initialPath });
      return res?.path ?? null;
    } catch {
      return null;
    }
  }
  const typed = window.prompt('Digite o caminho completo da pasta (ex.: D:\\MeusAssets):', initialPath);
  return typed?.trim() || null;
}

export async function pickPrfpsetFileDialog(): Promise<string | null> {
  const g = globalThis as unknown as {
    cep?: {
      fs?: {
        showOpenDialogEx?: (
          allowMulti: boolean,
          chooseDir: boolean,
          title: string,
          initialPath: string,
          fileTypes?: string[],
        ) => { err: number; data: string[] };
      };
    };
  };
  if (g.cep?.fs?.showOpenDialogEx) {
    const res = g.cep.fs.showOpenDialogEx(
      false,
      false,
      'Importar arquivo .prfpset do Premiere',
      'C:\\',
      ['prfpset'],
    );
    if (res.err === 0 && res.data && res.data.length > 0) {
      return res.data[0];
    }
    return null;
  }
  if (isRunningInCep()) {
    try {
      const res = await callJsx<{ path: string | null }>('pickFileDialog', {
        title: 'Selecionar preset .prfpset',
        filter: 'Premiere Preset:*.prfpset',
      });
      return res?.path ?? null;
    } catch {
      return null;
    }
  }
  const typed = window.prompt('Caminho completo do arquivo .prfpset:', '');
  return typed?.trim() || null;
}

export function pickLocalFilesDialog(
  title: string,
  fileTypes?: string[],
  allowMulti = false,
): string[] {
  const g = globalThis as unknown as {
    cep?: {
      fs?: {
        showOpenDialogEx?: (
          allowMultiSelect: boolean,
          chooseDir: boolean,
          dlgTitle: string,
          initialPath: string,
          types?: string[],
        ) => { err: number; data: string[] };
      };
    };
  };
  if (g.cep?.fs?.showOpenDialogEx) {
    const res = g.cep.fs.showOpenDialogEx(allowMulti, false, title, 'C:\\', fileTypes);
    if (res.err === 0 && Array.isArray(res.data)) {
      return res.data.filter(Boolean);
    }
    return [];
  }
  return [];
}

export function openDirectoryInExplorer(dirPath: string): boolean {
  if (!dirPath || !isNodeAvailable()) return false;
  try {
    const cp = getNodeModule('child_process');
    const fs = getNodeModule('fs');
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    cp.spawn('explorer.exe', [dirPath], { detached: true, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes an oversized JSON payload to a temporary file in `os.tmpdir()`, invokes
 * `run(tmpFile)` so ExtendScript can read it without hitting CEP evalScript limits,
 * and deletes the temp file afterward if still present.
 */
async function withTempJsonPayloadFile<T>(
  prefix: string,
  serializedJson: string,
  run: (tmpFile: string) => Promise<T>,
): Promise<T> {
  const fs = getNodeModule('fs');
  const os = getNodeModule('os');
  const path = getNodeModule('path');
  const tmpFile = path.join(
    os.tmpdir(),
    `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );
  fs.writeFileSync(tmpFile, serializedJson, 'utf8');
  try {
    return await run(tmpFile);
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export interface TrayInsertHostPayload {
  trayFilePath?: string;
  deleteTempFile?: boolean;
  tray?:
    | TrayItem
    | {
        clips: TrayClipEntry[];
        savedStartTicks?: string;
        defaultInsertOptions?: TrayInsertOptions;
      };
  options?: Partial<TrayInsertOptions>;
  profileName?: string;
  syntheticPathsByKey?: Record<string, string>;
  packagedMogrtPathsByKey?: Record<string, string>;
  exactCurve?: boolean;
}

async function callTrayHostWithTempFallback<T extends TrayInsertHostResult>(
  method: 'insertTraySelection' | 'dropBricksTray',
  payload: TrayInsertHostPayload,
): Promise<T> {
  if (payload.tray && !payload.trayFilePath && isNodeAvailable()) {
    const serializedTray = JSON.stringify(payload.tray);
    if (serializedTray.length > 32768) {
      return withTempJsonPayloadFile('albert-tray', serializedTray, (tmpFile) =>
        callJsx<T>(method, {
          trayFilePath: tmpFile,
          deleteTempFile: true,
          options: payload.options,
          profileName: payload.profileName,
          syntheticPathsByKey: payload.syntheticPathsByKey,
          packagedMogrtPathsByKey: payload.packagedMogrtPathsByKey,
          exactCurve: payload.exactCurve,
        }),
      );
    }
  }
  return callJsx<T>(method, payload);
}

export const hostApi = {
  getSelectionState: () => callJsx<RawSelectionState>('getSelectionState'),
  setPropertyValue: (payload: {
    paramIndex: number;
    paramName?: string;
    kind: 'plain' | 'color' | 'point2d' | 'dropdown' | 'text' | 'duration';
    value: unknown;
    graphicWidth?: number;
    graphicHeight?: number;
  }) => callJsx<{ ok: boolean }>('setPropertyValue', payload),
  applyPreset: (payload: {
    valuesByParamName: Record<string, unknown>;
    dropdownParamNames?: string[];
  }) => callJsx<{ ok: boolean }>('applyPreset', payload),
  applyPalette: (payload: { colors: number[][] }) => callJsx<{ ok: boolean }>('applyPalette', payload),
  insertMogrt: (payload: InsertMogrtPayload & { durationSeconds?: number }) =>
    callJsx<{ ok: boolean; clipNodeId: string | null }>('insertMogrt', payload),
  replaceMogrt: (payload: InsertMogrtPayload) => callJsx<{ ok: boolean }>('replaceMogrt', payload),
  insertMedia: (payload: InsertMediaPayload) => callJsx<{ ok: boolean }>('insertMedia', payload),
  dropBricks: (payload: { mogrtPath: string; withAudio: boolean }) =>
    callJsx<{ ok: boolean; clipNodeId?: string | null }>('dropBricks', payload),
  captureClipPreviewFrame: (payload: {
    clipNodeId?: string;
    outputPath: string;
    sampleRatio?: number;
  }) => callJsx<{ ok: boolean; outputPath: string }>('captureClipPreviewFrame', payload),
  captureMogrtPreview: (payload: {
    mogrtPath: string;
    outputPath: string;
    durationSeconds?: number;
    sampleRatio?: number;
    outputPaths?: string[];
    sampleRatios?: number[];
  }) => callJsx<{ ok: boolean; outputPath: string; outputPaths?: string[] }>('captureMogrtPreview', payload),
  undo: () => callJsx<{ ok: boolean }>('undo'),
  redo: () => callJsx<{ ok: boolean }>('redo'),
  getAnimatedProperties: () => callJsx<AnimatedPropertiesState>('getAnimatedProperties'),
  applyBakedCurve: (payload: {
    clipNodeId: string;
    componentIndex: number;
    paramIndex: number;
    rangeStartTicks: string;
    rangeEndTicks: string;
    samples: Array<{ ticks: string; value: unknown }>;
  }) =>
    callJsx<{
      ok: boolean;
      originalKeys: AnimatedKeyframeSnapshot[];
      bakedCount: number;
      totalKeys: number;
    }>('applyBakedCurve', payload),
  resetCurveSegment: (payload: {
    clipNodeId: string;
    componentIndex: number;
    paramIndex: number;
    rangeStartTicks: string;
    rangeEndTicks: string;
    originalKeys: AnimatedKeyframeSnapshot[];
  }) => callJsx<{ ok: boolean; totalKeys: number }>('resetCurveSegment', payload),
  getInstalledEffects: () => callJsx<InstalledEffectsCatalog>('getInstalledEffects'),
  getClipEffectsState: () => callJsx<ClipEffectsSelectionState>('getClipEffectsState'),
  applyInstalledEffect: (payload: {
    effectName: string;
    effectKind: InstalledEffectCategory;
    transitionEdge?: TransitionPlacement;
    usePlayheadFallback?: boolean;
  }) => callJsx<{ appliedCount: number }>('applyInstalledEffect', payload),
  applyMultipleInstalledEffects: (payload: {
    effects: Array<{ effectName: string; effectKind: InstalledEffectCategory }>;
    transitionEdge?: TransitionPlacement;
  }) =>
    callJsx<{
      appliedEffects: number;
      appliedOperations: number;
      skippedEffects: string[];
    }>('applyMultipleInstalledEffects', payload),
  setClipEffectParam: (payload: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    value?: unknown;
    colorValue?: number[];
    setTimeVarying?: boolean;
    toggleKeyframeAtPlayhead?: boolean;
  }) => callJsx<{ ok: boolean }>('setClipEffectParam', payload),
  setClipPlayheadRatio: (payload: { clipNodeId?: string; ratio: number }) =>
    callJsx<{ ok: boolean; playheadRatio: number; clipNodeId: string | null }>(
      'setClipPlayheadRatio',
      payload,
    ),
  moveClipEffectKeyframe: (payload: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    oldTicks: string;
    newOffsetRatio: number;
    newValue?: unknown;
  }) =>
    callJsx<{ ok: boolean; ticks: string; offsetRatio: number }>(
      'moveClipEffectKeyframe',
      payload,
    ),
  ensureTransformEffect: (payload?: {
    clipNodeId?: string;
    forceNew?: boolean;
    preferredComponentIndex?: number;
  }) =>
    callJsx<{
      ok: boolean;
      created: boolean;
      clipNodeId: string | null;
      componentIndex: number;
      transformIndices: number[];
    }>('ensureTransformEffect', payload),
  removeClipEffectKeyframe: (payload: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    ticks?: string;
    ticksList?: string[];
    clearRangeStartTicks?: string;
    clearRangeEndTicks?: string;
    turnOffIfEmpty?: boolean;
  }) =>
    callJsx<{ ok: boolean; removedCount: number; remainingKeys: number }>(
      'removeClipEffectKeyframe',
      payload,
    ),
  resetClipEffectComponent: (payload: {
    clipNodeId?: string;
    componentIndex: number;
    params: Array<{
      paramIndex: number;
      kind: string;
      value?: unknown;
      colorValue?: number[];
    }>;
  }) =>
    callJsx<{ ok: boolean; resetCount: number }>('resetClipEffectComponent', payload),
  removeClipEffect: (payload: { clipNodeId?: string; componentIndex: number }) =>
    callJsx<{ ok: boolean; removedName: string }>('removeClipEffect', payload),
  reorderClipEffects: (payload: { clipNodeId?: string; orderedComponentIndices: number[] }) =>
    callJsx<{ ok: boolean; reorderedCount: number }>('reorderClipEffects', payload),
  captureClipEffectsPreset: (payload: { clipNodeId?: string; componentIndices: number[] }) =>
    callJsx<{ components: EffectPresetComponentSnapshot[] }>('captureClipEffectsPreset', payload),
  applyEffectStackPreset: async (payload: {
    components: EffectStackPreset['components'];
    transitionEdge?: TransitionPlacement;
    usePlayheadFallback?: boolean;
    exactCurve?: boolean;
  }): Promise<{
    appliedComponents: number;
    skippedComponents: string[];
    updatedParams: number;
  }> => {
    const serialized = JSON.stringify({ action: 'applyEffectStackPreset', opts: payload });
    if (serialized.length > 32768 && isNodeAvailable()) {
      return withTempJsonPayloadFile('albert-payload', serialized, (tmpFile) =>
        callJsx<{
          appliedComponents: number;
          skippedComponents: string[];
          updatedParams: number;
        }>('applyEffectPayloadFile', { filePath: tmpFile }),
      );
    }
    return callJsx<{
      appliedComponents: number;
      skippedComponents: string[];
      updatedParams: number;
    }>('applyEffectStackPreset', payload);
  },
  applyEffectPayloadFile: (filePath: string) =>
    callJsx<Record<string, unknown>>('applyEffectPayloadFile', { filePath }),
  getConciergeTargetState: () =>
    callJsx<{
      hasSequence: boolean;
      selectedCount: number;
      playheadCount: number;
      hasTargetedTrack: boolean;
      mode: 'selection' | 'playhead' | 'none';
    }>('getConciergeTargetState'),
  dropBricksEffect: (payload: {
    payloadKind: 'catalog' | 'preset';
    effects?: Array<{ effectName: string; effectKind: InstalledEffectCategory }>;
    components?: EffectStackPreset['components'];
  }) =>
    callJsx<{
      dropped: boolean;
      clipNodeId: string | null;
      clipName: string | null;
      appliedCount: number;
      updatedParams: number;
      skipped: string[];
    }>('dropBricksEffect', payload),
  getEtiquetteState: () => callJsx<EtiquetteHostState>('getEtiquetteState'),
  planEtiquetteTargets: (payload: { scope: EtiquetteScope; trackIndices?: number[] }) =>
    callJsx<{ ok: boolean; scope: EtiquetteScope; targets: EtiquetteRenderTarget[] }>(
      'planEtiquetteTargets',
      payload,
    ),
  renderEtiquetteTracks: (payload: { targets: EtiquetteRenderTarget[]; presetPath: string }) =>
    callJsx<{ ok: boolean; renderedCount: number; notRestored: string[] }>(
      'renderEtiquetteTracks',
      payload,
    ),
  placeEtiquetteLeveled: (payload: {
    placements: EtiquettePlacementSpan[];
    mode: 'safe' | 'replace' | 'track';
    destIndex?: number | null;
    merge?: 'separate' | 'merge';
    binName?: string;
  }) =>
    callJsx<{
      ok: boolean;
      placedCount: number;
      skippedForeignCount: number;
      destTrackIndex: number;
      destTrackName: string;
      placements: EtiquettePlacementSpan[];
      notRestored: string[];
    }>('placeEtiquetteLeveled', payload),
  getFolioProjectState: () => callJsx<FolioProjectState>('getFolioProjectState'),
  getFolioPlayhead: () => callJsx<FolioPlayheadInfo>('getFolioPlayhead'),
  listFolioSequences: () => callJsx<FolioSequenceInfo[]>('listFolioSequences'),
  goToFolioLocation: (payload: { sequenceID?: string; name?: string; ticks?: string }) =>
    callJsx<{ ok: boolean; sequenceID: string; name: string; relinked: boolean }>(
      'goToFolioLocation',
      payload,
    ),
  getSequenceSnapshotInfo: () => callJsx<SequenceSnapshotInfo>('getSequenceSnapshotInfo'),
  executeValetTool: (payload: {
    toolId: ValetToolId;
    variant?: 'default' | 'alt' | 'shift';
    placement?: ValetInsertPlacement;
    syntheticPrprojPath?: string;
    mogrtPath?: string;
    pngPath?: string;
    outputPath?: string;
    colorHex?: string;
    frames?: number;
    markerColorIndex?: number;
    colorIndex?: number;
    markerName?: string;
    comments?: string;
    name?: string;
    itemName?: string;
    durationSeconds?: number;
    presetPath?: string;
    anchorCorner?: string;
    anchorPoint?: [number, number];
    anchorType?: string;
    usePlayheadFallback?: boolean;
  }) => callJsx<ValetToolExecResult>('executeValetTool', payload),
  captureTraySelection: (payload?: {
    outputFilePath?: string;
    name?: string;
    folder?: string;
    includeEffects?: boolean;
    defaultInsertOptions?: Partial<TrayInsertOptions>;
  }) => callJsx<TrayCaptureHostResult>('captureTraySelection', payload),
  exportTrayPayloadToFile: (payload: {
    outputFilePath: string;
    name?: string;
    folder?: string;
    includeEffects?: boolean;
    defaultInsertOptions?: Partial<TrayInsertOptions>;
  }) => callJsx<TrayCaptureHostResult>('exportTrayPayloadToFile', payload),
  insertTraySelection: async (payload: TrayInsertHostPayload): Promise<TrayInsertHostResult> =>
    callTrayHostWithTempFallback<TrayInsertHostResult>('insertTraySelection', payload),
  dropBricksTray: async (
    payload: TrayInsertHostPayload,
  ): Promise<TrayInsertHostResult & { dropped?: boolean }> =>
    callTrayHostWithTempFallback<TrayInsertHostResult & { dropped?: boolean }>(
      'dropBricksTray',
      payload,
    ),
};
