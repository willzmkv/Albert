import type * as NetTypes from 'node:net';
import { writeAtomicUtf8 } from './atomicFs';
import { getNodeModule, getNodeProcess } from './fsBridge';
import {
  ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH,
  ALBERT_CONTROL_SURFACE_FILENAME,
  ALBERT_CONTROL_SURFACE_PIPE_NAME,
  ALBERT_CONTROL_SURFACE_PLUGIN_ID,
  ALBERT_CONTROL_SURFACE_PLUGIN_NAME,
  buildDefaultControlSurfaceSettingsXml,
  patchControlSurfaceSettingsXml,
} from '../shared/controlSurfaceXml';

export {
  ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH,
  ALBERT_CONTROL_SURFACE_FILENAME,
  ALBERT_CONTROL_SURFACE_PIPE_NAME,
  ALBERT_CONTROL_SURFACE_PLUGIN_ID,
  ALBERT_CONTROL_SURFACE_PLUGIN_NAME,
  buildDefaultControlSurfaceSettingsXml,
  patchControlSurfaceSettingsXml,
};

export interface DiscoveredControlSurfaceCommand {
  contextId: string;
  contextName: string;
  commandId: string;
  commandName: string;
}

export interface ControlSurfaceStatusSnapshot {
  version?: number;
  pluginId?: string;
  pid?: number;
  connected?: boolean;
  hostIdentifier?: number;
  updateCounter?: number;
  commandCount?: number;
  matchedAdjustmentCommands?: DiscoveredControlSurfaceCommand[];
  lastError?: string;
  /** State of AlbertNative.dll: "ready, library drag", or why its features are off. */
  native?: string;
}

export interface ControlSurfacePipeReply {
  ok: boolean;
  transportAvailable: boolean;
  id?: string;
  op?: string;
  commandId?: string;
  contextId?: string;
  spErr?: number;
  updateCounter?: number;
  commandCount?: number;
  matchedAdjustmentCommands?: DiscoveredControlSurfaceCommand[];
  error?: string;
}

export interface EnsureControlSurfaceSettingsResult {
  updatedFiles: string[];
  unchangedFiles: string[];
  errors: string[];
}

function getNetModule(): typeof NetTypes {
  return (getNodeModule as unknown as (id: 'net') => typeof NetTypes)('net');
}

function createRequestId(prefix: string): string {
  try {
    const crypto = getNodeModule('crypto');
    return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  } catch {
    return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  }
}

export function getControlSurfaceStatusPath(localAppDataOverride?: string): string {
  const path = getNodeModule('path');
  const os = getNodeModule('os');
  const proc = getNodeProcess();
  const baseLocalAppData =
    localAppDataOverride || proc.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(baseLocalAppData, 'Albert', 'controlsurface', 'status.json');
}

export function getControlSurfaceHotkeyPath(localAppDataOverride?: string): string {
  const path = getNodeModule('path');
  return path.join(path.dirname(getControlSurfaceStatusPath(localAppDataOverride)), 'hotkey.json');
}

export function getControlSurfaceRecorderLockPath(localAppDataOverride?: string): string {
  const path = getNodeModule('path');
  return path.join(path.dirname(getControlSurfaceStatusPath(localAppDataOverride)), 'recorder.lock');
}

export interface ControlSurfaceHotkeyEvent {
  version?: number;
  seq: number;
  mode: 'concierge' | 'cmd';
  shortcut?: string;
  timestampMs?: number;
}

export function setControlSurfaceHotkeyRecorderActive(
  active: boolean,
  localAppDataOverride?: string,
): void {
  try {
    const fs = getNodeModule('fs');
    const lockPath = getControlSurfaceRecorderLockPath(localAppDataOverride);
    if (active) {
      writeAtomicUtf8(lockPath, String(Date.now()));
    } else if (fs.existsSync(lockPath)) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Ignore recorder lock errors outside Node/CEP
  }
}

export function readControlSurfaceHotkeyEvent(
  hotkeyPathOverride?: string,
  localAppDataOverride?: string,
): ControlSurfaceHotkeyEvent | null {
  try {
    const fs = getNodeModule('fs');
    const targetPath = hotkeyPathOverride || getControlSurfaceHotkeyPath(localAppDataOverride);
    if (!fs.existsSync(targetPath)) return null;
    const raw = fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ControlSurfaceHotkeyEvent>;
    const seq = typeof parsed?.seq === 'number' && Number.isFinite(parsed.seq) ? parsed.seq : 0;
    if (seq <= 0) return null;
    const mode = parsed.mode === 'cmd' ? 'cmd' : 'concierge';
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      seq,
      mode,
      shortcut: typeof parsed.shortcut === 'string' ? parsed.shortcut : undefined,
      timestampMs: typeof parsed.timestampMs === 'number' ? parsed.timestampMs : undefined,
    };
  } catch {
    return null;
  }
}

export function startControlSurfaceHotkeyWatcher(
  onHotkey: (event: ControlSurfaceHotkeyEvent) => void,
  options?: { localAppData?: string; pollMs?: number },
): () => void {
  let stopped = false;
  let lastSeq = 0;
  let fsWatcher: { close?: () => void } | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  try {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const hotkeyPath = getControlSurfaceHotkeyPath(options?.localAppData);
    const dir = path.dirname(hotkeyPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const initial = readControlSurfaceHotkeyEvent(hotkeyPath);
    if (initial && initial.seq > 0) {
      lastSeq = initial.seq;
    }

    const checkForNewHotkey = () => {
      if (stopped) return;
      const evt = readControlSurfaceHotkeyEvent(hotkeyPath);
      if (!evt || evt.seq <= lastSeq) return;
      lastSeq = evt.seq;
      try {
        onHotkey(evt);
      } catch {
        // Ignore handler exceptions inside file watcher
      }
    };

    try {
      fsWatcher = fs.watch(dir, (_evType, fileName) => {
        const fname = typeof fileName === 'string' ? fileName.toLowerCase() : '';
        if (!fname || fname === 'hotkey.json') {
          checkForNewHotkey();
        }
      });
    } catch {
      fsWatcher = null;
    }

    const pollMs = Math.max(80, options?.pollMs ?? 250);
    pollTimer = setInterval(checkForNewHotkey, pollMs);
    if (pollTimer && typeof (pollTimer as { unref?: () => void }).unref === 'function') {
      (pollTimer as { unref: () => void }).unref();
    }
  } catch {
    // Ignore watcher setup failures outside Node/CEP
  }

  return () => {
    stopped = true;
    try {
      fsWatcher?.close?.();
    } catch {
      // Ignore close error
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

export function getControlSurfaceInstallPaths(): {
  installedAcsrfPath: string;
  installerScriptPath: string;
  stagedDir: string;
} {
  const path = getNodeModule('path');
  const os = getNodeModule('os');
  const proc = getNodeProcess();
  const localAppData = proc.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const stagedDir = path.join(localAppData, 'Albert', 'controlsurface');
  return {
    installedAcsrfPath: ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH,
    installerScriptPath: path.join(stagedDir, 'install-control-surface.ps1'),
    stagedDir,
  };
}

export function isControlSurfacePluginInstalled(
  installedPath = ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH
): boolean {
  try {
    const fs = getNodeModule('fs');
    return fs.existsSync(installedPath);
  } catch {
    return false;
  }
}

export function readControlSurfaceStatus(
  statusPath = getControlSurfaceStatusPath()
): ControlSurfaceStatusSnapshot | null {
  try {
    const fs = getNodeModule('fs');
    if (!fs.existsSync(statusPath)) return null;
    const raw = fs.readFileSync(statusPath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as ControlSurfaceStatusSnapshot) : null;
  } catch {
    return null;
  }
}

function parsePipeReplyJson(
  rawLine: string,
  fallbackId: string,
  op: string,
  commandId: string | undefined,
  incompleteLabel: string
): ControlSurfacePipeReply {
  try {
    const parsed = JSON.parse(rawLine) as Partial<ControlSurfacePipeReply>;
    return {
      ok: Boolean(parsed.ok),
      transportAvailable: true,
      id: typeof parsed.id === 'string' ? parsed.id : fallbackId,
      op: typeof parsed.op === 'string' ? parsed.op : op,
      commandId: typeof parsed.commandId === 'string' ? parsed.commandId : commandId,
      contextId: typeof parsed.contextId === 'string' ? parsed.contextId : undefined,
      spErr: typeof parsed.spErr === 'number' ? parsed.spErr : undefined,
      updateCounter: typeof parsed.updateCounter === 'number' ? parsed.updateCounter : undefined,
      commandCount: typeof parsed.commandCount === 'number' ? parsed.commandCount : undefined,
      matchedAdjustmentCommands: Array.isArray(parsed.matchedAdjustmentCommands)
        ? parsed.matchedAdjustmentCommands
        : undefined,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      transportAvailable: true,
      id: fallbackId,
      op,
      commandId,
      error: `${incompleteLabel}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function sendSinglePipeAttempt(
  net: typeof NetTypes,
  pipeName: string,
  payload: string,
  id: string,
  op: 'ping' | 'exec',
  commandId: string | undefined,
  timeoutMs: number
): Promise<{ reply: ControlSurfacePipeReply; retryableDisconnect: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    let connectedOnce = false;
    let rawReply = '';
    const socket = net.createConnection(pipeName);

    const finish = (reply: ControlSurfacePipeReply, retryableDisconnect = false): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.removeAllListeners();
        if (!socket.destroyed) socket.destroy();
      } catch {
        // Ignore teardown errors
      }
      resolve({ reply, retryableDisconnect });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        transportAvailable: connectedOnce,
        id,
        op,
        commandId,
        error: connectedOnce
          ? `Timeout (${timeoutMs}ms) aguardando resposta de Albert.ControlSurface.`
          : `Timeout (${timeoutMs}ms) conectando ao pipe AlbertControlSurface.`,
      });
    }, timeoutMs);

    socket.on('connect', () => {
      connectedOnce = true;
      try {
        socket.write(payload, 'utf8');
      } catch (err) {
        finish({
          ok: false,
          transportAvailable: true,
          id,
          op,
          commandId,
          error: `Falha ao enviar comando ao pipe: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    });

    socket.on('data', (chunk) => {
      rawReply += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const nlIdx = rawReply.indexOf('\n');
      if (nlIdx >= 0) {
        const line = rawReply.slice(0, nlIdx).trim();
        finish(
          parsePipeReplyJson(
            line,
            id,
            op,
            commandId,
            'Resposta JSON invalida do ControlSurface'
          )
        );
      }
    });

    socket.on('error', (err) => {
      const code = (err as { code?: string } | null)?.code || '';
      const unavailableCode = code === 'ENOENT' || code === 'ECONNREFUSED' || code === 'EPIPE';
      const retryable = !connectedOnce && (code === 'ENOENT' || code === 'EPIPE');
      finish(
        {
          ok: false,
          transportAvailable: connectedOnce && !unavailableCode,
          id,
          op,
          commandId,
          error: err instanceof Error ? err.message : String(err),
        },
        retryable
      );
    });

    socket.on('end', () => {
      if (settled) return;
      const trimmed = rawReply.trim();
      if (!trimmed) {
        finish({
          ok: false,
          transportAvailable: connectedOnce,
          id,
          op,
          commandId,
          error: 'Pipe AlbertControlSurface encerrou conexao sem resposta.',
        });
        return;
      }
      finish(
        parsePipeReplyJson(
          trimmed,
          id,
          op,
          commandId,
          'Resposta incompleta do ControlSurface'
        )
      );
    });
  });
}

export async function sendControlSurfacePipeRequest(
  request: { id?: string; op: 'ping' | 'exec'; commandId?: string; contextId?: string },
  options?: { pipeName?: string; timeoutMs?: number }
): Promise<ControlSurfacePipeReply> {
  let net: typeof NetTypes;
  try {
    net = getNetModule();
  } catch (err) {
    return {
      ok: false,
      transportAvailable: false,
      error: `Node net module unavailable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const pipeName = options?.pipeName || ALBERT_CONTROL_SURFACE_PIPE_NAME;
  const totalBudgetMs = Math.max(50, Math.min(15000, Math.round(options?.timeoutMs ?? 2000)));
  const id = request.id || createRequestId(request.op);
  const payload = JSON.stringify({ ...request, id }) + '\n';
  const deadline = Date.now() + totalBudgetMs;

  let lastReply: ControlSurfacePipeReply = {
    ok: false,
    transportAvailable: false,
    id,
    op: request.op,
    commandId: request.commandId,
    error: 'Falha ao conectar ao pipe AlbertControlSurface.',
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const remainingMs = Math.max(50, deadline - Date.now());
    const { reply, retryableDisconnect } = await sendSinglePipeAttempt(
      net,
      pipeName,
      payload,
      id,
      request.op,
      request.commandId,
      remainingMs
    );
    lastReply = reply;
    if (!retryableDisconnect || attempt >= 2 || Date.now() + 45 >= deadline) {
      return reply;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
  }
  return lastReply;
}

export async function pingControlSurface(timeoutMs = 600, pipeName?: string): Promise<ControlSurfacePipeReply> {
  return sendControlSurfacePipeRequest({ op: 'ping' }, { timeoutMs, pipeName });
}

export async function execControlSurfaceCommand(
  commandId: string,
  options?: { contextId?: string; timeoutMs?: number; pipeName?: string }
): Promise<ControlSurfacePipeReply> {
  return sendControlSurfacePipeRequest(
    {
      op: 'exec',
      commandId,
      ...(typeof options?.contextId === 'string' ? { contextId: options.contextId } : {}),
    },
    { timeoutMs: options?.timeoutMs ?? 3500, pipeName: options?.pipeName }
  );
}

export function ensureControlSurfaceSettingsXml(options?: {
  premiereAppDataRoot?: string;
  versions?: string[];
  acsrfPath?: string;
}): EnsureControlSurfaceSettingsResult {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const os = getNodeModule('os');
  const proc = getNodeProcess();

  const appData = proc.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const rootDir = options?.premiereAppDataRoot || path.join(appData, 'Adobe', 'Premiere Pro');
  const acsrfPath = options?.acsrfPath || ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH;

  const targetVersions = new Set<string>(options?.versions || ['27.0']);
  if (!options?.versions && fs.existsSync(rootDir)) {
    try {
      for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (entry.isDirectory() && /^\d+\.\d+$/.test(entry.name)) {
          targetVersions.add(entry.name);
        }
      }
    } catch {
      // Keep default 27.0 target if AppData scan fails
    }
  }

  const updatedFiles: string[] = [];
  const unchangedFiles: string[] = [];
  const errors: string[] = [];

  for (const version of Array.from(targetVersions).sort()) {
    const xmlPath = path.join(rootDir, version, 'ControlSurface', 'ControlSurfaceSettings.xml');
    try {
      const existing = fs.existsSync(xmlPath) ? fs.readFileSync(xmlPath, 'utf8') : '';
      const patched = patchControlSurfaceSettingsXml(existing, acsrfPath);
      if (patched.changed || !fs.existsSync(xmlPath)) {
        writeAtomicUtf8(xmlPath, patched.xml);
        updatedFiles.push(xmlPath);
      } else {
        unchangedFiles.push(xmlPath);
      }
    } catch (err) {
      errors.push(`${xmlPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { updatedFiles, unchangedFiles, errors };
}
