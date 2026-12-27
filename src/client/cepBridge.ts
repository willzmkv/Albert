import type {
  AlbertLanguage,
  AnimatedKeyframeSnapshot,
  AnimatedPropertiesState,
  ClipEffectsSelectionState,
  CurvesParamSnapshot,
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
  SequenceFramePreviewResult,
  TransitionPlacement,
  TrayClipEntry,
  TrayInsertOptions,
  TrayItem,
  ValetInsertPlacement,
  ValetToolId,
} from '../shared/types';
import { trackHostCall } from './hostActivity';
import { getNodeModule, isNodeAvailable } from '../node/fsBridge';
import { normalizeAlbertLanguage, pickLocale } from '../shared/i18n';
import { cepPathToFs } from '../shared/cepPaths';

let activeCepBridgeLanguage: AlbertLanguage = 'en';

export function setCepBridgeLanguage(language: AlbertLanguage | undefined): void {
  activeCepBridgeLanguage = normalizeAlbertLanguage(language);
}

interface CepRuntime {
  evalScript: (script: string, cb: (result: string) => void) => void;
  addEventListener?: (type: string, handler: (ev: { data?: string }) => void) => void;
  removeEventListener?: (type: string, handler: (ev: { data?: string }) => void) => void;
  getSystemPath?: (type: string) => string;
  requestOpenExtension?: (extensionId: string, params?: string) => void;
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

export const ALBERT_EXTENSION_ID = 'com.albert.premiere.panel';

export function focusAlbertExtensionPanel(): boolean {
  const cep = getCep();
  let requested = false;
  if (cep && typeof cep.requestOpenExtension === 'function') {
    try {
      cep.requestOpenExtension(ALBERT_EXTENSION_ID, '');
      requested = true;
    } catch {
      // Ignore if host panel focus API is unavailable
    }
  }
  if (typeof window !== 'undefined' && typeof window.focus === 'function') {
    try {
      window.focus();
    } catch {
      // Ignore focus errors in headless environments
    }
  }
  return requested;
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

export const EXPECTED_HOST_VERSION = '2026-12-09-v49';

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

export interface TrayPrePlacedClipInfo {
  trackIndex: number;
  startTicks: string;
  endTicks?: string;
  isAdjustmentLayer?: boolean;
  viaUxpBridge?: boolean;
}

export interface TrayPlacementPlanEntry {
  clipId: string;
  isAudio: boolean;
  isAdjustmentLayer: boolean;
  targetTrack: number;
  targetStartTicks: string;
  durationTicks: string;
  inPointTicks: string;
  outPointTicks: string;
}

export interface TrayPlacementPlanResult {
  ok: boolean;
  dropped?: boolean;
  mode?: 'insert' | 'apply';
  code?: string;
  message?: string;
  activeSequenceGuid?: string;
  seqDims?: {
    width: number;
    height: number;
    frameRate: number;
    frameRateTicks: number;
    pixelAspectNum: number;
    pixelAspectDen: number;
  };
  anchorTicks?: number;
  forcedAnchorTicks?: number;
  forcedDropTracks?: {
    videoTrack?: number;
    audioTrack?: number;
  };
  baseVideoTrack?: number;
  baseAudioTrack?: number;
  placements?: Record<string, TrayPlacementPlanEntry>;
}

export interface TrayPendingAdjustmentClipInfo {
  clipId: string;
  clipName: string;
  trackIndex: number;
  startTicks: string;
  endTicks: string;
  nodeId?: string;
}

export interface TrayPlacedClipLocator {
  trackType: 'video' | 'audio';
  trackIndex: number;
  startTicks: string;
  nodeId?: string;
}

export interface TrayInsertHostResult {
  ok: boolean;
  mode?: 'insert' | 'apply';
  code?: string;
  message?: string;
  insertedCount?: number;
  skippedClips?: string[];
  warnings?: string[];
  pendingAdjustmentClips?: TrayPendingAdjustmentClipInfo[];
  placedClipLocators?: TrayPlacedClipLocator[];
  appliedClips?: number;
  skippedComponents?: string[];
}

export interface SelectTrayAdjustmentTargetResult {
  ok: boolean;
  found: boolean;
  alreadyAdjustment?: boolean;
  statusBefore?: boolean | null;
  code?: string;
  message?: string;
}

export interface FinalizeTrayAdjustmentTargetResult {
  ok: boolean;
  converted: boolean;
  removed: boolean;
  statusAfter?: boolean | null;
  code?: string;
  message?: string;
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
  const extDir = cepPathToFs(cep.getSystemPath?.('extension') ?? '');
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
      if (!cep || !isNodeAvailable()) {
        return pickLocale(
          activeCepBridgeLanguage,
          'CEP runtime or Node unavailable',
          'CEP runtime ou Node indisponível',
        );
      }
      const fs = getNodeModule('fs');
      const jsxFile = resolveExtensionJsxFile(cep);
      if (!fs.existsSync(jsxFile)) {
        return pickLocale(
          activeCepBridgeLanguage,
          `Missing JSX file: ${jsxFile}`,
          `Arquivo JSX ausente: ${jsxFile}`,
        );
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

function serializeEvalScriptArg(params: unknown): string {
  const innerJson = JSON.stringify(params)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return JSON.stringify(innerJson)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function evalJsxOnce<T = unknown>(method: string, params?: unknown): Promise<{ raw: string; value?: T; evalError?: boolean }> {
  const cep = getCep();
  if (!cep) {
    return Promise.reject(
      new Error(
        pickLocale(
          activeCepBridgeLanguage,
          'Outside Adobe Premiere Pro (standalone browser mode)',
          'Fora do Adobe Premiere Pro (modo browser standalone)',
        ),
      ),
    );
  }
  const argJson = params !== undefined ? serializeEvalScriptArg(params) : '';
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
        reject(
          new Error(
            pickLocale(
              activeCepBridgeLanguage,
              `Invalid response from $.albert.${method}: ${String(err)}`,
              `Resposta inválida de $.albert.${method}: ${String(err)}`,
            ),
          ),
        );
      }
    });
  });
}

export function callJsx<T = unknown>(method: string, params?: unknown): Promise<T> {
  return trackHostCall(method, () => callJsxUntracked<T>(method, params));
}

async function callJsxUntracked<T = unknown>(method: string, params?: unknown): Promise<T> {
  const cep = getCep();
  if (!cep) {
    return Promise.reject(
      new Error(
        pickLocale(
          activeCepBridgeLanguage,
          'Outside Adobe Premiere Pro (standalone browser mode)',
          'Fora do Adobe Premiere Pro (modo browser standalone)',
        ),
      ),
    );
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
          pickLocale(
            activeCepBridgeLanguage,
            `Incompatible ExtendScript host version (${afterInit.value?.hostVersion ?? 'undefined'}, expected ${EXPECTED_HOST_VERSION})`,
            `Versão incompatível do host ExtendScript (${afterInit.value?.hostVersion ?? 'indefinida'}, esperado ${EXPECTED_HOST_VERSION})`,
          ),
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
      ? pickLocale(
          activeCepBridgeLanguage,
          `ExtendScript error in $.albert.${method} (${reload.error})`,
          `ExtendScript error em $.albert.${method} (${reload.error})`,
        )
      : pickLocale(
          activeCepBridgeLanguage,
          `ExtendScript error in $.albert.${method}`,
          `ExtendScript error em $.albert.${method}`,
        ),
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
        throw new Error(
          pickLocale(
            activeCepBridgeLanguage,
            `Failed to load Albert ExtendScript: ${reload.error ?? 'unknown error'}`,
            `Falha ao carregar ExtendScript do Albert: ${reload.error ?? 'erro desconhecido'}`,
          ),
        );
      }
      const afterInit = await evalJsxOnce<{
        ok: boolean;
        hostVersion?: string;
        jsxStamp?: string;
      }>('initialize');
      if (afterInit.evalError || !afterInit.value || afterInit.value.hostVersion !== EXPECTED_HOST_VERSION) {
        clearHostVerification();
        throw new Error(
          pickLocale(
            activeCepBridgeLanguage,
            `Incompatible ExtendScript host version (${afterInit.value?.hostVersion ?? 'undefined'}, expected ${EXPECTED_HOST_VERSION})`,
            `Versão incompatível do host ExtendScript (${afterInit.value?.hostVersion ?? 'indefinida'}, esperado ${EXPECTED_HOST_VERSION})`,
          ),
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
    const res = g.cep.fs.showOpenDialogEx(
      false,
      true,
      pickLocale(activeCepBridgeLanguage, 'Select assets folder', 'Selecionar pasta de assets'),
      initialPath,
    );
    if (res.err === 0 && res.data && res.data.length > 0) {
      return normalizeCepDialogPath(res.data[0]) || null;
    }
    return null;
  }
  if (isRunningInCep()) {
    try {
      const res = await callJsx<{ path: string | null }>('pickFolderDialog', { initialPath });
      return res?.path ? normalizeCepDialogPath(res.path) || null : null;
    } catch {
      return null;
    }
  }
  const typed = window.prompt(
    pickLocale(
      activeCepBridgeLanguage,
      'Enter the full folder path (e.g., D:\\MyAssets):',
      'Digite o caminho completo da pasta (ex.: D:\\MeusAssets):',
    ),
    initialPath,
  );
  return typed ? normalizeCepDialogPath(typed) || null : null;
}

function normalizeCepDialogPath(raw: unknown): string {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (/^file:\/\//i.test(s)) {
    let body = s.replace(/^file:\/\//i, '');
    try {
      body = decodeURIComponent(body);
    } catch {
      try {
        body = decodeURI(body);
      } catch {
        // Ignore malformed URI sequences
      }
    }
    if (/^localhost[\\/]/i.test(body)) {
      body = body.slice('localhost'.length);
    }
    if (/^\/+[A-Za-z]:/.test(body)) {
      body = body.replace(/^\/+/, '').replace(/\//g, '\\');
    } else if (/^[A-Za-z]:/.test(body)) {
      body = body.replace(/\//g, '\\');
    } else {
      const uncTrimmed = body.replace(/^\/+/, '');
      if (/^[A-Za-z0-9._-]+[\\/]/.test(uncTrimmed)) {
        body = `\\\\${uncTrimmed.replace(/\//g, '\\')}`;
      }
    }
    s = body;
  }
  return s;
}

function buildExtendScriptFileFilter(fileTypes?: string[]): string {
  if (!Array.isArray(fileTypes) || fileTypes.length === 0) return '*.*';
  const cleanExts = fileTypes
    .map((ext) => String(ext || '').replace(/^\*?\./, '').trim())
    .filter(Boolean);
  if (cleanExts.length === 0) return '*.*';
  const label = pickLocale(activeCepBridgeLanguage, 'Files', 'Arquivos');
  return `${label} (${cleanExts.join(', ')}):${cleanExts.map((ext) => `*.${ext}`).join(';')}`;
}

type CepFsApi = {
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

export interface PickLocalFilesOptions {
  title: string;
  fileTypes?: string[];
  allowMultiple?: boolean;
  initialPath?: string;
}

export async function pickPrfpsetFileDialog(): Promise<string | null> {
  const g = globalThis as unknown as CepFsApi;
  if (g.cep?.fs?.showOpenDialogEx) {
    try {
      const res = g.cep.fs.showOpenDialogEx(
        false,
        false,
        pickLocale(
          activeCepBridgeLanguage,
          'Import Premiere .prfpset file',
          'Importar arquivo .prfpset do Premiere',
        ),
        'C:\\',
        ['prfpset'],
      );
      if (res && res.err === 0) {
        if (Array.isArray(res.data) && res.data.length > 0) {
          return normalizeCepDialogPath(res.data[0]) || null;
        }
        return null;
      }
    } catch {
      // Fall through to ExtendScript File.openDialog fallback
    }
  }
  if (isRunningInCep()) {
    try {
      const res = await callJsx<{ path?: string | null; paths?: string[] }>('pickFileDialog', {
        title: pickLocale(
          activeCepBridgeLanguage,
          'Select .prfpset preset',
          'Selecionar preset .prfpset',
        ),
        filter: 'Premiere Preset:*.prfpset',
        allowMultiple: false,
      });
      const picked = res?.path || (Array.isArray(res?.paths) ? res.paths[0] : null);
      return picked ? normalizeCepDialogPath(picked) || null : null;
    } catch {
      return null;
    }
  }
  const typed = window.prompt(
    pickLocale(
      activeCepBridgeLanguage,
      'Full path to .prfpset file:',
      'Caminho completo do arquivo .prfpset:',
    ),
    '',
  );
  return typed ? normalizeCepDialogPath(typed) || null : null;
}

export function pickLocalFilesDialog(
  title: string,
  fileTypes?: string[],
  allowMulti = false,
): string[] {
  const g = globalThis as unknown as CepFsApi;
  if (g.cep?.fs?.showOpenDialogEx) {
    try {
      const res = g.cep.fs.showOpenDialogEx(allowMulti, false, title, 'C:\\', fileTypes);
      if (res && res.err === 0 && Array.isArray(res.data)) {
        return res.data.map(normalizeCepDialogPath).filter(Boolean);
      }
    } catch {
      return [];
    }
    return [];
  }
  return [];
}

export async function pickLocalFilesDialogAsync(
  optsOrTitle: PickLocalFilesOptions | string,
  fileTypesArg?: string[],
  allowMultiArg?: boolean,
): Promise<string[]> {
  const title = typeof optsOrTitle === 'string' ? optsOrTitle : optsOrTitle.title;
  const fileTypes = typeof optsOrTitle === 'string' ? fileTypesArg : optsOrTitle.fileTypes;
  const allowMultiple =
    typeof optsOrTitle === 'string' ? Boolean(allowMultiArg) : Boolean(optsOrTitle.allowMultiple);
  const initialPath =
    typeof optsOrTitle === 'string' || !optsOrTitle.initialPath ? 'C:\\' : optsOrTitle.initialPath;

  const g = globalThis as unknown as CepFsApi;
  if (g.cep?.fs?.showOpenDialogEx) {
    try {
      const res = g.cep.fs.showOpenDialogEx(
        allowMultiple,
        false,
        title,
        initialPath,
        fileTypes,
      );
      if (res && res.err === 0) {
        return Array.isArray(res.data) ? res.data.map(normalizeCepDialogPath).filter(Boolean) : [];
      }
    } catch {
      // Fall through to ExtendScript File.openDialog fallback
    }
  }
  if (isRunningInCep()) {
    try {
      const res = await callJsx<{ path?: string | null; paths?: string[] }>('pickFileDialog', {
        title,
        filter: buildExtendScriptFileFilter(fileTypes),
        initialPath: initialPath !== 'C:\\' ? initialPath : undefined,
        allowMultiple,
      });
      if (Array.isArray(res?.paths) && res.paths.length > 0) {
        return res.paths.map(normalizeCepDialogPath).filter(Boolean);
      }
      if (res?.path) {
        const norm = normalizeCepDialogPath(res.path);
        return norm ? [norm] : [];
      }
    } catch {
      return [];
    }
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
  prePlacedByClipKey?: Record<string, TrayPrePlacedClipInfo>;
  forcedAnchorTicks?: number;
  forcedDropTracks?: { videoTrack?: number; audioTrack?: number };
  isDropContext?: boolean;
  isDrop?: boolean;
  /** The dropped placeholder had the length of the Tray: the clips go exactly where it was. */
  fullLengthBlock?: boolean;
  uxpWarnings?: string[];
  exactCurve?: boolean;
  allowPendingAdjustmentLayer?: boolean;
}

const MAX_INLINE_EVALSCRIPT_ARG_CHARS = 24576;

function makeTempOutputPath(prefix: string, ext: string): string {
  const os = getNodeModule('os');
  const path = getNodeModule('path');
  return path.join(
    os.tmpdir(),
    `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`,
  );
}

function makeTempJsonOutputPath(prefix: string): string {
  return makeTempOutputPath(prefix, '.json');
}

async function callTrayHostWithTempFallback<T>(
  method: 'insertTraySelection' | 'dropBricksTray' | 'resolveTrayPlacementPlan',
  payload: TrayInsertHostPayload,
): Promise<T> {
  if (payload.tray && !payload.trayFilePath && isNodeAvailable()) {
    const fullSerializedLen = serializeEvalScriptArg(payload).length;
    if (fullSerializedLen > MAX_INLINE_EVALSCRIPT_ARG_CHARS) {
      const spilledPayload: TrayInsertHostPayload = {
        trayFilePath: '',
        deleteTempFile: true,
        options: payload.options,
        profileName: payload.profileName,
        syntheticPathsByKey: payload.syntheticPathsByKey,
        packagedMogrtPathsByKey: payload.packagedMogrtPathsByKey,
        prePlacedByClipKey: payload.prePlacedByClipKey,
        forcedAnchorTicks: payload.forcedAnchorTicks,
        forcedDropTracks: payload.forcedDropTracks,
        isDropContext: payload.isDropContext,
        isDrop: payload.isDrop,
        fullLengthBlock: payload.fullLengthBlock,
        uxpWarnings: payload.uxpWarnings,
        exactCurve: payload.exactCurve,
        allowPendingAdjustmentLayer: payload.allowPendingAdjustmentLayer,
      };
      const spillCheckSample = serializeEvalScriptArg({
        ...spilledPayload,
        trayFilePath: 'C:\\Temp\\albert-tray-placeholder-path.json',
      }).length;
      const exceedsSpilled = spillCheckSample > MAX_INLINE_EVALSCRIPT_ARG_CHARS;
      const contentToWrite = exceedsSpilled
        ? JSON.stringify({
            tray: payload.tray,
            options: payload.options,
            profileName: payload.profileName,
            syntheticPathsByKey: payload.syntheticPathsByKey,
            packagedMogrtPathsByKey: payload.packagedMogrtPathsByKey,
            prePlacedByClipKey: payload.prePlacedByClipKey,
            forcedAnchorTicks: payload.forcedAnchorTicks,
            forcedDropTracks: payload.forcedDropTracks,
            isDropContext: payload.isDropContext,
            isDrop: payload.isDrop,
            fullLengthBlock: payload.fullLengthBlock,
            uxpWarnings: payload.uxpWarnings,
            exactCurve: payload.exactCurve,
            allowPendingAdjustmentLayer: payload.allowPendingAdjustmentLayer,
          })
        : JSON.stringify(payload.tray);
      return withTempJsonPayloadFile('albert-tray', contentToWrite, (tmpFile) =>
        callJsx<T>(
          method,
          exceedsSpilled
            ? {
                trayFilePath: tmpFile,
                deleteTempFile: true,
                forcedAnchorTicks: payload.forcedAnchorTicks,
                forcedDropTracks: payload.forcedDropTracks,
                isDropContext: payload.isDropContext,
                isDrop: payload.isDrop,
                fullLengthBlock: payload.fullLengthBlock,
                exactCurve: payload.exactCurve,
                allowPendingAdjustmentLayer: payload.allowPendingAdjustmentLayer,
              }
            : {
                trayFilePath: tmpFile,
                deleteTempFile: true,
                options: payload.options,
                profileName: payload.profileName,
                syntheticPathsByKey: payload.syntheticPathsByKey,
                packagedMogrtPathsByKey: payload.packagedMogrtPathsByKey,
                prePlacedByClipKey: payload.prePlacedByClipKey,
                forcedAnchorTicks: payload.forcedAnchorTicks,
                forcedDropTracks: payload.forcedDropTracks,
                isDropContext: payload.isDropContext,
                isDrop: payload.isDrop,
                fullLengthBlock: payload.fullLengthBlock,
                uxpWarnings: payload.uxpWarnings,
                exactCurve: payload.exactCurve,
                allowPendingAdjustmentLayer: payload.allowPendingAdjustmentLayer,
              },
        ),
      );
    }
  }
  return callJsx<T>(method, payload);
}

export interface SequenceClipInfo {
  nodeId: string;
  name: string;
  track: string;
  kind: 'video' | 'audio';
  startTicks: string;
  endTicks: string;
}

export const hostApi = {
  getSelectionState: () => callJsx<RawSelectionState>('getSelectionState'),
  exportFramesAcrossRange: (opts: {
    dir: string;
    startTicks: number;
    endTicks: number;
    count?: number;
    prefix?: string;
  }) => callJsx<{ ok: boolean; frames: string[]; requested: number }>('exportFramesAcrossRange', opts),
  listSequenceClips: () =>
    callJsx<{ hasSequence: boolean; sequenceId: string; clips: SequenceClipInfo[] }>('listSequenceClips'),
  selectClipsByNodeIds: (nodeIds: string[]) => callJsx<{ selected: number }>('selectClipsByNodeIds', { nodeIds }),
  removeClipsByNodeIds: (nodeIds: string[]) => callJsx<{ removed: number }>('removeClipsByNodeIds', { nodeIds }),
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
  openInSourceMonitor: (payload: { filePath: string }) => callJsx<{ ok: boolean }>('openInSourceMonitor', payload),
  freeSourceTracks: () => callJsx<{ ok: boolean }>('freeSourceTracks'),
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
    keyInterps?: Array<{ ticks: string; interp: number }>;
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
  restoreCurvesTransformSnapshot: (payload: {
    clipNodeId?: string;
    componentIndex: number;
    params: CurvesParamSnapshot[];
  }) => callJsx<{ ok: boolean; restoredCount: number }>('restoreCurvesTransformSnapshot', payload),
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
    interp?: number;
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
    clearRanges?: Array<{ startTicks: string; endTicks: string }>;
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
  reorderClipEffects: (payload: {
    clipNodeId?: string;
    orderedComponentIndices: number[];
    cachedInterps?: Record<string, Array<{ ticks: string; interp: number }>>;
  }) => callJsx<{ ok: boolean; reorderedCount: number }>('reorderClipEffects', payload),
  captureClipEffectsPreset: async (payload: {
    clipNodeId?: string;
    componentIndices: number[];
    outputFilePath?: string;
  }): Promise<{
    components: EffectPresetComponentSnapshot[];
    outputFilePath?: string;
    componentCount?: number;
  }> => {
    if (!payload.outputFilePath && isNodeAvailable()) {
      const fs = getNodeModule('fs');
      const tmpOutFile = makeTempJsonOutputPath('albert-fx-cap');
      let writtenPath = tmpOutFile;
      try {
        const res = await callJsx<{
          components?: EffectPresetComponentSnapshot[];
          outputFilePath?: string;
          componentCount?: number;
        }>('captureClipEffectsPreset', {
          ...payload,
          outputFilePath: tmpOutFile,
        });
        if (Array.isArray(res?.components)) {
          return { components: res.components };
        }
        writtenPath = res?.outputFilePath || tmpOutFile;
        if (fs.existsSync(writtenPath)) {
          const raw = fs.readFileSync(writtenPath, 'utf8').replace(/^\uFEFF/, '');
          const parsed = JSON.parse(raw) as { components?: EffectPresetComponentSnapshot[] };
          return { components: Array.isArray(parsed?.components) ? parsed.components : [] };
        }
        return { components: [] };
      } finally {
        try {
          if (writtenPath && fs.existsSync(writtenPath)) fs.unlinkSync(writtenPath);
          if (tmpOutFile !== writtenPath && fs.existsSync(tmpOutFile)) fs.unlinkSync(tmpOutFile);
        } catch {
          // Ignore temp cleanup errors
        }
      }
    }
    return callJsx<{
      components: EffectPresetComponentSnapshot[];
      outputFilePath?: string;
      componentCount?: number;
    }>('captureClipEffectsPreset', payload);
  },
  applyEffectStackPreset: async (payload: {
    components: EffectStackPreset['components'];
    transitionEdge?: TransitionPlacement;
    usePlayheadFallback?: boolean;
    exactCurve?: boolean;
    onlyClipNodeId?: string;
  }): Promise<{
    appliedComponents: number;
    skippedComponents: string[];
    updatedParams: number;
    warnings?: string[];
    createdDomIndices?: number[];
  }> => {
    const serialized = JSON.stringify({ action: 'applyEffectStackPreset', opts: payload });
    const inlineArgLen = serializeEvalScriptArg(payload).length;
    if (
      (inlineArgLen > MAX_INLINE_EVALSCRIPT_ARG_CHARS ||
        serialized.length > MAX_INLINE_EVALSCRIPT_ARG_CHARS) &&
      isNodeAvailable()
    ) {
      return withTempJsonPayloadFile('albert-payload', serialized, (tmpFile) =>
        callJsx<{
          appliedComponents: number;
          skippedComponents: string[];
          updatedParams: number;
          warnings?: string[];
          createdDomIndices?: number[];
        }>('applyEffectPayloadFile', { filePath: tmpFile }),
      );
    }
    return callJsx<{
      appliedComponents: number;
      skippedComponents: string[];
      updatedParams: number;
      warnings?: string[];
      createdDomIndices?: number[];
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
      warnings?: string[];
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
  captureSequenceFramePreview: async (payload?: {
    stepFrames?: number;
  }): Promise<SequenceFramePreviewResult> => {
    if (!isNodeAvailable()) {
      return {
        ok: false,
        errorCode: 'NO_NODE',
        message: pickLocale(
          activeCepBridgeLanguage,
          'Premiere frame capture requires CEP runtime.',
          'Captura de frame do Premiere requer ambiente CEP.',
        ),
      };
    }
    const fs = getNodeModule('fs');
    const tmpPng = makeTempOutputPath('albert-frame-pick', '.png');
    let writtenPath = tmpPng;
    try {
      const res = await callJsx<{
        ok?: boolean;
        outputPath?: string;
        width?: number;
        height?: number;
        timecode?: string;
        errorCode?: string;
        message?: string;
      }>('captureSequenceFramePreview', {
        outputPath: tmpPng,
        ...(typeof payload?.stepFrames === 'number' && Number.isFinite(payload.stepFrames)
          ? { stepFrames: Math.round(payload.stepFrames) }
          : {}),
      });
      if (!res || !res.ok) {
        return {
          ok: false,
          errorCode: res?.errorCode || 'CAPTURE_FAILED',
          message:
            res?.message ||
            pickLocale(
              activeCepBridgeLanguage,
              'Could not capture sequence frame.',
              'Não foi possível capturar o frame da sequência.',
            ),
        };
      }
      writtenPath = res.outputPath || tmpPng;
      const targetPath = fs.existsSync(writtenPath)
        ? writtenPath
        : fs.existsSync(`${tmpPng}.png`)
          ? `${tmpPng}.png`
          : '';
      if (!targetPath) {
        return {
          ok: false,
          errorCode: 'PNG_MISSING',
          message: pickLocale(
            activeCepBridgeLanguage,
            'Captured frame PNG file was not found.',
            'Arquivo PNG do frame capturado não foi encontrado.',
          ),
        };
      }
      const buf = fs.readFileSync(targetPath);
      if (!buf || buf.length === 0) {
        return {
          ok: false,
          errorCode: 'PNG_EMPTY',
          message: pickLocale(
            activeCepBridgeLanguage,
            'Captured frame PNG file is empty.',
            'Arquivo PNG do frame capturado está vazio.',
          ),
        };
      }
      return {
        ok: true,
        dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
        width: res.width,
        height: res.height,
        timecode: res.timecode,
      };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'CAPTURE_ERROR',
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      for (const candidate of [writtenPath, tmpPng, `${tmpPng}.png`]) {
        try {
          if (candidate && fs.existsSync(candidate)) fs.unlinkSync(candidate);
        } catch {
          // Ignore temp cleanup errors
        }
      }
    }
  },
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
  captureTraySelection: async (payload?: {
    outputFilePath?: string;
    name?: string;
    folder?: string;
    includeEffects?: boolean;
    defaultInsertOptions?: Partial<TrayInsertOptions>;
  }): Promise<TrayCaptureHostResult> => {
    if (!payload?.outputFilePath && isNodeAvailable()) {
      const fs = getNodeModule('fs');
      const tmpOutFile = makeTempJsonOutputPath('albert-tray-cap');
      let writtenPath = tmpOutFile;
      try {
        const res = await callJsx<TrayCaptureHostResult>('captureTraySelection', {
          ...(payload || {}),
          outputFilePath: tmpOutFile,
        });
        if (!res || !res.ok || res.capture) {
          return res;
        }
        writtenPath = res.outputFilePath || tmpOutFile;
        if (writtenPath && fs.existsSync(writtenPath)) {
          const raw = fs.readFileSync(writtenPath, 'utf8').replace(/^\uFEFF/, '');
          const capture = JSON.parse(raw) as TrayItem;
          return {
            ok: true,
            capture,
          };
        }
        return res;
      } finally {
        try {
          if (writtenPath && fs.existsSync(writtenPath)) fs.unlinkSync(writtenPath);
          if (tmpOutFile !== writtenPath && fs.existsSync(tmpOutFile)) fs.unlinkSync(tmpOutFile);
        } catch {
          // Ignore temp cleanup errors
        }
      }
    }
    return callJsx<TrayCaptureHostResult>('captureTraySelection', payload);
  },
  exportTrayPayloadToFile: (payload: {
    outputFilePath: string;
    name?: string;
    folder?: string;
    includeEffects?: boolean;
    defaultInsertOptions?: Partial<TrayInsertOptions>;
  }) => callJsx<TrayCaptureHostResult>('exportTrayPayloadToFile', payload),
  resolveTrayPlacementPlan: async (
    payload: TrayInsertHostPayload & { isDrop?: boolean },
  ): Promise<TrayPlacementPlanResult> =>
    callTrayHostWithTempFallback<TrayPlacementPlanResult>('resolveTrayPlacementPlan', payload),
  insertTraySelection: async (payload: TrayInsertHostPayload): Promise<TrayInsertHostResult> =>
    callTrayHostWithTempFallback<TrayInsertHostResult>('insertTraySelection', payload),
  dropBricksTray: async (
    payload: TrayInsertHostPayload,
  ): Promise<TrayInsertHostResult & { dropped?: boolean }> =>
    callTrayHostWithTempFallback<TrayInsertHostResult & { dropped?: boolean }>(
      'dropBricksTray',
      payload,
    ),
  selectTrayAdjustmentTarget: (payload: {
    trackType?: 'video' | 'audio';
    trackIndex: number;
    startTicks: string;
    nodeId?: string;
    clipName?: string;
  }) => callJsx<SelectTrayAdjustmentTargetResult>('selectTrayAdjustmentTarget', payload),
  finalizeTrayAdjustmentTarget: (payload: {
    trackType?: 'video' | 'audio';
    trackIndex: number;
    startTicks: string;
    nodeId?: string;
    clipName?: string;
    commandOk?: boolean;
    commandError?: string;
    removeOnFailure?: boolean;
    restoreClipLocators?: TrayPlacedClipLocator[];
  }) => callJsx<FinalizeTrayAdjustmentTargetResult>('finalizeTrayAdjustmentTarget', payload),
};
