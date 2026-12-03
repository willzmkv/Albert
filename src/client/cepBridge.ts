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

const EXPECTED_HOST_VERSION = '2026-12-03-v6';
let jsxReloadPromise: Promise<string | null> | null = null;

async function forceReloadHostJsx(): Promise<{ ok: boolean; error?: string }> {
  if (!jsxReloadPromise) {
    jsxReloadPromise = (async (): Promise<string | null> => {
      const cep = getCep();
      if (!cep?.getSystemPath || !isNodeAvailable()) return 'CEP runtime indisponível';
      const path = getNodeModule('path');
      const rawExtDir = cep.getSystemPath('extension');
      const extDir = rawExtDir.replace(/^file:\/\/\//i, '').replace(/^\/([A-Za-z]:)/, '$1');
      const jsxFile = path.join(extDir, 'jsx', 'albert-ppro.jsx').replace(/\\/g, '/');

      const diagScript = `try { var __f = new File(${JSON.stringify(jsxFile)}); if (!__f.exists) { "ERR:Missing " + __f.fsName; } else { $.evalFile(__f); typeof($.albert) === "object" ? "OK" : "ERR:albert undefined after evalFile"; } } catch (__e) { "ERR:L" + (__e.line || "?") + " " + __e.toString(); }`;
      return await new Promise<string | null>((resolve) => {
        cep.evalScript(diagScript, (res) => {
          if (res === 'OK') resolve(null);
          else resolve(res || 'EvalScript error loading albert-ppro.jsx');
        });
      });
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
  if (!isRunningInCep()) return;
  try {
    const info = await evalJsxOnce<{ ok: boolean; hostVersion?: string }>('initialize');
    if (info.evalError || !info.value || info.value.hostVersion !== EXPECTED_HOST_VERSION) {
      const reload = await forceReloadHostJsx();
      if (reload.ok) {
        await callJsx('initialize');
      }
    }
  } catch {
    const reload = await forceReloadHostJsx();
    if (reload.ok) {
      await callJsx('initialize');
    }
  }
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
    callJsx<{ ok: boolean }>('insertMogrt', payload),
  replaceMogrt: (payload: InsertMogrtPayload) => callJsx<{ ok: boolean }>('replaceMogrt', payload),
  insertMedia: (payload: InsertMediaPayload) => callJsx<{ ok: boolean }>('insertMedia', payload),
  dropBricks: (payload: { mogrtPath: string; withAudio: boolean }) =>
    callJsx<{ ok: boolean }>('dropBricks', payload),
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
  applyInstalledEffect: (payload: { effectName: string; effectKind: InstalledEffectCategory }) =>
    callJsx<{ appliedCount: number }>('applyInstalledEffect', payload),
  setClipEffectParam: (payload: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    value?: unknown;
    colorValue?: number[];
    setTimeVarying?: boolean;
  }) => callJsx<{ ok: boolean }>('setClipEffectParam', payload),
  captureClipEffectsPreset: (payload: { clipNodeId?: string; componentIndices: number[] }) =>
    callJsx<{ components: EffectPresetComponentSnapshot[] }>('captureClipEffectsPreset', payload),
  applyEffectStackPreset: (payload: { components: EffectStackPreset['components'] }) =>
    callJsx<{ appliedComponents: number; skippedComponents: string[]; updatedParams: number }>(
      'applyEffectStackPreset',
      payload,
    ),
};
