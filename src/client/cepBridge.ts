import type {
  AnimatedKeyframeSnapshot,
  AnimatedPropertiesState,
  ClipEffectsSelectionState,
  EffectPresetComponentSnapshot,
  EffectStackPreset,
  InsertMediaPayload,
  InsertMogrtPayload,
  InstalledEffectCategory,
  InstalledEffectsCatalog,
  RawSelectionState,
  TransitionPlacement,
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
  const normalized = filePath.replace(/\\/g, '/');
  if (/^[A-Za-z]:\//.test(normalized)) {
    return encodeURI(`file:///${normalized}`).replace(/#/g, '%23');
  }
  return encodeURI(`file://${normalized}`).replace(/#/g, '%23');
}

const EXPECTED_HOST_VERSION = '2026-12-03-v15';
let jsxReloadPromise: Promise<string | null> | null = null;
let hostInitPromise: Promise<void> | null = null;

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
  const path = getNodeModule('path');
  let extDir = cep.getSystemPath?.('extension') ?? '';
  if (/^file:\/\//i.test(extDir)) {
    try {
      extDir = decodeURI(extDir);
    } catch {}
    extDir = extDir.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^\/([A-Za-z]:)/, '$1');
  }
  if (!extDir && typeof location !== 'undefined' && location.pathname) {
    let htmlPath = location.pathname;
    try {
      htmlPath = decodeURI(htmlPath);
    } catch {}
    htmlPath = htmlPath.replace(/^\/([A-Za-z]:)/, '$1');
    extDir = path.resolve(path.dirname(htmlPath), '..');
  }
  return path.join(extDir, 'jsx', 'albert-ppro.jsx').replace(/\\/g, '/');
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
  if (hostInitPromise && method !== 'initialize') {
    await hostInitPromise.catch(() => {});
  }
  const first = await evalJsxOnce<T>(method, params);
  if (!first.evalError) {
    return first.value as T;
  }

  // Host script stale or missing: reload JSX once with exact error reporting & retry
  const reload = await forceReloadHostJsx();
  if (reload.ok) {
    if (method !== 'initialize') {
      await evalJsxOnce('initialize');
    }
    const second = await evalJsxOnce<T>(method, params);
    if (!second.evalError) {
      return second.value as T;
    }
  }
  throw new Error(
    reload.error
      ? `ExtendScript error em $.albert.${method} (${reload.error})`
      : `ExtendScript error em $.albert.${method}`,
  );
}

export async function ensureHostInitialized(): Promise<void> {
  const cep = getCep();
  if (!cep) return;
  if (!hostInitPromise) {
    hostInitPromise = (async () => {
      const currentStamp = getDeployedJsxStamp(cep);
      let needsReload = false;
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
        }
      } catch {
        needsReload = true;
      }

      if (!needsReload) return;

      const reload = await forceReloadHostJsx();
      if (!reload.ok) {
        throw new Error(`Falha ao carregar ExtendScript do Albert: ${reload.error ?? 'erro desconhecido'}`);
      }
      const afterInit = await evalJsxOnce<{ ok: boolean; hostVersion?: string }>('initialize');
      if (afterInit.evalError || !afterInit.value || afterInit.value.hostVersion !== EXPECTED_HOST_VERSION) {
        throw new Error(
          `Versão incompatível do host ExtendScript (${afterInit.value?.hostVersion ?? 'indefinida'}, esperado ${EXPECTED_HOST_VERSION})`,
        );
      }
    })().finally(() => {
      hostInitPromise = null;
    });
  }
  await hostInitPromise;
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
  applyPreset: (payload: { valuesByParamName: Record<string, unknown> }) =>
    callJsx<{ ok: boolean }>('applyPreset', payload),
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
  }) => callJsx<{ ok: boolean; outputPath: string }>('captureMogrtPreview', payload),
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
  removeClipEffect: (payload: { clipNodeId?: string; componentIndex: number }) =>
    callJsx<{ ok: boolean; removedName: string }>('removeClipEffect', payload),
  reorderClipEffects: (payload: { clipNodeId?: string; orderedComponentIndices: number[] }) =>
    callJsx<{ ok: boolean; reorderedCount: number }>('reorderClipEffects', payload),
  captureClipEffectsPreset: (payload: { clipNodeId?: string; componentIndices: number[] }) =>
    callJsx<{ components: EffectPresetComponentSnapshot[] }>('captureClipEffectsPreset', payload),
  applyEffectStackPreset: (payload: {
    components: EffectStackPreset['components'];
    transitionEdge?: TransitionPlacement;
  }) =>
    callJsx<{ appliedComponents: number; skippedComponents: string[]; updatedParams: number }>(
      'applyEffectStackPreset',
      payload,
    ),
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
};
