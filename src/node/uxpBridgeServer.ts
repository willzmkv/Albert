import type * as HttpTypes from 'node:http';
import type * as NetTypes from 'node:net';
import { isPlainObject, isSafeRecordKey, readJsonSafe, writeAtomicJson } from './atomicFs';
import { getDefaultDataDir } from './configStore';
import { getNodeBuffer, getNodeModule, getNodeProcess } from './fsBridge';
import type { UxpInspectedClipMeta } from '../shared/keyframeEnrichment';

const DEFAULT_MAX_HEARTBEAT_AGE_MS = 25_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;
const MAX_HTTP_POLL_TIMEOUT_MS = 15_000;
const MAX_HTTP_BODY_BYTES = 256 * 1024;
const QUEUE_POLL_INTERVAL_MS = 25;

export interface UxpBridgeEndpointInfo {
  url: string;
  port: number;
  token: string;
  pid: number;
  startedAt: string;
}

export interface UxpBridgeHeartbeatInfo {
  connected: boolean;
  pluginId?: string;
  hostName?: string;
  hostVersion?: string;
  updatedAt: string;
  pid?: number;
}

export interface UxpCloneAdjustmentClipPayload {
  sequencePrprojPath: string;
  sequenceName: string;
  sequenceGuid?: string;
  targetSequenceGuid: string;
  targetStartTicks: string;
  targetVideoTrackIndex: number;
  targetBinSegments: string[];
  frameRateTicks?: number;
  debugLog?: boolean;
}

export interface UxpInspectClipKeyframesPayload {
  targets?: Array<{
    trackType: 'video' | 'audio';
    trackIndex: number;
    startTicks?: string;
  }>;
}

export interface UxpBridgeCommandRequest {
  id?: string;
  type: 'cloneAdjustmentSequenceClip' | 'inspectClipKeyframes' | 'exportSequenceFrames' | 'ping';
  payload: UxpCloneAdjustmentClipPayload | UxpInspectClipKeyframesPayload | Record<string, unknown>;
}

export interface UxpCloneAdjustmentClipResult {
  id: string;
  ok: boolean;
  code?: string;
  message?: string;
  trackIndex?: number;
  startTicks?: string;
  endTicks?: string;
  clipName?: string;
  isAdjustmentLayer?: boolean;
  warnings?: string[];
  clips?: UxpInspectedClipMeta[];
  exported?: number;
  files?: string[];
}

interface QueuedCommand {
  id: string;
  type: UxpBridgeCommandRequest['type'];
  payload: UxpBridgeCommandRequest['payload'];
  createdAt: string;
}

interface PollWaiter {
  res: HttpTypes.ServerResponse;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
}

interface InFlightCommand {
  id: string;
  bridgeDir: string;
  reqPath: string;
  resPath: string;
  settled: boolean;
  settle: (result: UxpCloneAdjustmentClipResult) => void;
}

interface ActiveBridgeServerState {
  bridgeDir: string;
  server: HttpTypes.Server;
  sockets: Set<NetTypes.Socket>;
  endpointInfo: UxpBridgeEndpointInfo;
  queuedForPoll: QueuedCommand[];
  pollWaiters: PollWaiter[];
}

let activeState: ActiveBridgeServerState | null = null;
let startInFlight: Promise<UxpBridgeEndpointInfo> | null = null;
const inFlightCommands = new Map<string, InFlightCommand>();

function getHttpModule(): typeof HttpTypes {
  return (getNodeModule as unknown as (id: 'http') => typeof HttpTypes)('http');
}

function resolvePathString(bridgeDir?: string): string {
  const path = getNodeModule('path');
  if (typeof bridgeDir === 'string' && bridgeDir.trim().length > 0) {
    return path.resolve(bridgeDir.trim());
  }
  return path.resolve(path.join(getDefaultDataDir(), 'uxp-bridge'));
}

/**
 * Resolves the UXP bridge directory (`%LOCALAPPDATA%\Albert\uxp-bridge` by default
 * or the explicitly provided override).
 */
export function getUxpBridgeDir(bridgeDir?: string): string {
  return resolvePathString(bridgeDir);
}

function getQueueDir(bridgeDir: string): string {
  return getNodeModule('path').join(bridgeDir, 'queue');
}

function tryUnlink(filePath: string): void {
  try {
    const fs = getNodeModule('fs');
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore transient unlink errors
  }
}

function writeHttpJson(
  res: HttpTypes.ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
): void {
  if (res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function verifyRequestToken(req: HttpTypes.IncomingMessage, expectedToken: string): boolean {
  const raw = req.headers['x-albert-token'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (typeof token !== 'string' || token.length === 0) return false;
  if (token.length !== expectedToken.length) return false;
  try {
    const crypto = getNodeModule('crypto');
    const NodeBuffer = getNodeBuffer();
    return crypto.timingSafeEqual(
      NodeBuffer.from(token, 'utf8'),
      NodeBuffer.from(expectedToken, 'utf8'),
    );
  } catch {
    return token === expectedToken;
  }
}

function readJsonBody(req: HttpTypes.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const NodeBuffer = getNodeBuffer();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let done = false;

    req.on('data', (chunk: Buffer | string) => {
      if (done) return;
      const buf = typeof chunk === 'string' ? NodeBuffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      if (totalBytes > MAX_HTTP_BODY_BYTES) {
        done = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (done) return;
      done = true;
      const text = NodeBuffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (!isPlainObject(parsed)) {
          reject(new Error('INVALID_JSON_OBJECT'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });

    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function dispatchCommandToPollWaiter(state: ActiveBridgeServerState, cmd: QueuedCommand): boolean {
  while (state.pollWaiters.length > 0) {
    const waiter = state.pollWaiters.shift()!;
    if (waiter.settled || waiter.res.writableEnded || waiter.res.destroyed) {
      clearTimeout(waiter.timer);
      continue;
    }
    waiter.settled = true;
    clearTimeout(waiter.timer);
    const pending = inFlightCommands.get(cmd.id);
    if (pending) {
      tryUnlink(pending.reqPath);
    }
    writeHttpJson(waiter.res, 200, { ok: true, command: cmd });
    return true;
  }
  return false;
}

export function normalizeBridgeResult(
  id: string,
  raw: Record<string, unknown>,
): UxpCloneAdjustmentClipResult {
  const result: UxpCloneAdjustmentClipResult = {
    id,
    ok: raw.ok === true,
  };
  if (typeof raw.code === 'string') result.code = raw.code;
  if (typeof raw.message === 'string') result.message = raw.message;
  if (typeof raw.trackIndex === 'number' && Number.isFinite(raw.trackIndex)) {
    result.trackIndex = raw.trackIndex;
  }
  if (typeof raw.startTicks === 'string') result.startTicks = raw.startTicks;
  if (typeof raw.endTicks === 'string') result.endTicks = raw.endTicks;
  if (typeof raw.clipName === 'string') result.clipName = raw.clipName;
  if (typeof raw.isAdjustmentLayer === 'boolean') {
    result.isAdjustmentLayer = raw.isAdjustmentLayer;
  }
  if (Array.isArray(raw.warnings)) {
    result.warnings = raw.warnings.map((w) => String(w)).filter(Boolean);
  }
  if (Array.isArray(raw.clips)) {
    result.clips = raw.clips.filter((c): c is UxpInspectedClipMeta => isPlainObject(c));
  }
  if (typeof raw.exported === 'number' && Number.isFinite(raw.exported) && raw.exported >= 0) {
    result.exported = raw.exported;
  }
  if (Array.isArray(raw.files)) {
    result.files = raw.files.filter((f): f is string => typeof f === 'string' && f.length > 0);
  }
  return result;
}

function createBridgeRequestHandler(state: ActiveBridgeServerState) {
  return async (req: HttpTypes.IncomingMessage, res: HttpTypes.ServerResponse): Promise<void> => {
    try {
      if (!verifyRequestToken(req, state.endpointInfo.token)) {
        writeHttpJson(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'Invalid token' });
        return;
      }

      const rawUrl = req.url ?? '/';
      const url = new URL(rawUrl, 'http://127.0.0.1');
      const method = (req.method ?? 'GET').toUpperCase();

      if (method === 'POST' && url.pathname === '/heartbeat') {
        const body = await readJsonBody(req);
        const heartbeat: UxpBridgeHeartbeatInfo = {
          connected: body.connected !== false,
          ...(typeof body.pluginId === 'string' ? { pluginId: body.pluginId } : {}),
          ...(typeof body.hostName === 'string' ? { hostName: body.hostName } : {}),
          ...(typeof body.hostVersion === 'string' ? { hostVersion: body.hostVersion } : {}),
          ...(typeof body.pid === 'number' && Number.isFinite(body.pid) ? { pid: body.pid } : {}),
          updatedAt: new Date().toISOString(),
        };
        const path = getNodeModule('path');
        writeAtomicJson(path.join(state.bridgeDir, 'heartbeat.json'), heartbeat);
        writeHttpJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && url.pathname === '/poll') {
        const queued = state.queuedForPoll.shift();
        if (queued) {
          const pending = inFlightCommands.get(queued.id);
          if (pending) {
            tryUnlink(pending.reqPath);
          }
          writeHttpJson(res, 200, { ok: true, command: queued });
          return;
        }

        const rawTimeout = Number(url.searchParams.get('timeoutMs'));
        const timeoutMs = Number.isFinite(rawTimeout)
          ? Math.max(0, Math.min(MAX_HTTP_POLL_TIMEOUT_MS, Math.round(rawTimeout)))
          : MAX_HTTP_POLL_TIMEOUT_MS;

        if (timeoutMs === 0) {
          writeHttpJson(res, 200, { ok: true, command: null });
          return;
        }

        const waiter: PollWaiter = {
          res,
          settled: false,
          timer: setTimeout(() => {
            if (waiter.settled) return;
            waiter.settled = true;
            const idx = state.pollWaiters.indexOf(waiter);
            if (idx >= 0) state.pollWaiters.splice(idx, 1);
            writeHttpJson(res, 200, { ok: true, command: null });
          }, timeoutMs),
        };
        state.pollWaiters.push(waiter);

        const cleanupWaiter = () => {
          if (waiter.settled) return;
          waiter.settled = true;
          clearTimeout(waiter.timer);
          const idx = state.pollWaiters.indexOf(waiter);
          if (idx >= 0) state.pollWaiters.splice(idx, 1);
        };
        req.on('close', cleanupWaiter);
        res.on('close', cleanupWaiter);
        return;
      }

      if (method === 'POST' && url.pathname === '/result') {
        const body = await readJsonBody(req);
        const cmdId = typeof body.id === 'string' ? body.id.trim() : '';
        if (!cmdId || !isSafeRecordKey(cmdId)) {
          writeHttpJson(res, 400, {
            ok: false,
            code: 'INVALID_RESULT_ID',
            message: 'Missing or unsafe command id',
          });
          return;
        }

        const normalized = normalizeBridgeResult(cmdId, body);
        const pending = inFlightCommands.get(cmdId);
        if (pending && pending.bridgeDir === state.bridgeDir) {
          pending.settle(normalized);
        } else {
          const path = getNodeModule('path');
          writeAtomicJson(path.join(getQueueDir(state.bridgeDir), `res-${cmdId}.json`), normalized);
        }
        writeHttpJson(res, 200, { ok: true });
        return;
      }

      writeHttpJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Unknown bridge route' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = msg === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      writeHttpJson(res, status, { ok: false, code: msg || 'BAD_REQUEST', message: msg });
    }
  };
}

/**
 * Starts (or reuses) the authenticated loopback HTTP + atomic file-queue bridge
 * server used to talk to the headless Albert UXP startup plugin, writing
 * `endpoint.json` inside the bridge directory.
 */
export async function ensureUxpBridgeServer(opts?: {
  bridgeDir?: string;
}): Promise<UxpBridgeEndpointInfo> {
  const targetDir = resolvePathString(opts?.bridgeDir);

  if (activeState && activeState.bridgeDir === targetDir) {
    const path = getNodeModule('path');
    const fs = getNodeModule('fs');
    const endpointPath = path.join(targetDir, 'endpoint.json');
    if (!fs.existsSync(endpointPath)) {
      writeAtomicJson(endpointPath, activeState.endpointInfo);
    }
    return activeState.endpointInfo;
  }

  if (startInFlight) {
    await startInFlight.catch(() => undefined);
    if (activeState && activeState.bridgeDir === targetDir) {
      return activeState.endpointInfo;
    }
  }

  if (activeState && activeState.bridgeDir !== targetDir) {
    await stopUxpBridgeServer();
  }

  const startPromise = (async () => {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const crypto = getNodeModule('crypto');
    const http = getHttpModule();
    const proc = getNodeProcess();

    fs.mkdirSync(getQueueDir(targetDir), { recursive: true });
    const token = crypto.randomBytes(24).toString('hex');

    const sockets = new Set<NetTypes.Socket>();
    const queuedForPoll: QueuedCommand[] = [];
    const pollWaiters: PollWaiter[] = [];

    const state: ActiveBridgeServerState = {
      bridgeDir: targetDir,
      server: null as unknown as HttpTypes.Server,
      sockets,
      endpointInfo: {
        url: '',
        port: 0,
        token,
        pid: typeof proc?.pid === 'number' ? proc.pid : 0,
        startedAt: new Date().toISOString(),
      },
      queuedForPoll,
      pollWaiters,
    };

    const handler = createBridgeRequestHandler(state);
    const server = http.createServer((req, res) => {
      void handler(req, res);
    });
    state.server = server;

    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => {
        sockets.delete(socket);
      });
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(0, '127.0.0.1');
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to bind UXP bridge loopback port');
    }

    state.endpointInfo = {
      url: `http://127.0.0.1:${address.port}`,
      port: address.port,
      token,
      pid: typeof proc?.pid === 'number' ? proc.pid : 0,
      startedAt: new Date().toISOString(),
    };

    writeAtomicJson(path.join(targetDir, 'endpoint.json'), state.endpointInfo);
    activeState = state;
    return state.endpointInfo;
  })();

  startInFlight = startPromise;
  try {
    return await startPromise;
  } finally {
    if (startInFlight === startPromise) {
      startInFlight = null;
    }
  }
}

/**
 * Stops the active UXP bridge server (if running), clears pending poll waiters,
 * and cleans up any active sockets.
 */
export async function stopUxpBridgeServer(): Promise<void> {
  if (startInFlight) {
    await startInFlight.catch(() => undefined);
  }
  const state = activeState;
  if (!state) return;
  activeState = null;

  for (const waiter of state.pollWaiters.splice(0, state.pollWaiters.length)) {
    if (waiter.settled) continue;
    waiter.settled = true;
    clearTimeout(waiter.timer);
    writeHttpJson(waiter.res, 200, { ok: true, command: null });
  }

  for (const cmd of inFlightCommands.values()) {
    if (cmd.bridgeDir === state.bridgeDir && !cmd.settled) {
      cmd.settle({
        id: cmd.id,
        ok: false,
        code: 'UXP_SERVER_STOPPED',
        message: 'UXP bridge server stopped before receiving response',
      });
    }
  }

  await new Promise<void>((resolve) => {
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      resolve();
    };
    state.server.close(finish);
    if (typeof state.server.closeAllConnections === 'function') {
      state.server.closeAllConnections();
    }
    for (const socket of state.sockets) {
      socket.destroy();
    }
  });
}

/**
 * Returns true if the headless UXP plugin has recorded a fresh `heartbeat.json`
 * within `maxAgeMs` (default 15s).
 */
export function isUxpBridgeConnected(opts?: { bridgeDir?: string; maxAgeMs?: number }): boolean {
  const path = getNodeModule('path');
  const dir = resolvePathString(opts?.bridgeDir);
  const maxAgeMs =
    typeof opts?.maxAgeMs === 'number' && Number.isFinite(opts.maxAgeMs) && opts.maxAgeMs >= 0
      ? opts.maxAgeMs
      : DEFAULT_MAX_HEARTBEAT_AGE_MS;

  const rawHb = readJsonSafe(path.join(dir, 'heartbeat.json'));
  if (!isPlainObject(rawHb) || rawHb.connected === false) return false;

  let updatedMs = NaN;
  if (typeof rawHb.updatedAt === 'number' && Number.isFinite(rawHb.updatedAt)) {
    updatedMs = rawHb.updatedAt;
  } else if (typeof rawHb.updatedAt === 'string') {
    updatedMs = Date.parse(rawHb.updatedAt);
  } else if (typeof rawHb.updatedAtMs === 'number' && Number.isFinite(rawHb.updatedAtMs)) {
    updatedMs = rawHb.updatedAtMs;
  }
  if (!Number.isFinite(updatedMs)) return false;

  const ageMs = Date.now() - updatedMs;
  return ageMs <= maxAgeMs && ageMs >= -60_000;
}

/**
 * Sends a command to the headless UXP plugin via both HTTP long-poll and the
 * atomic file-queue fallback, fast-failing with `UXP_OFFLINE` if disconnected.
 */
export async function sendUxpBridgeCommand(
  command: UxpBridgeCommandRequest,
  opts?: { bridgeDir?: string; timeoutMs?: number },
): Promise<UxpCloneAdjustmentClipResult> {
  const path = getNodeModule('path');
  const fs = getNodeModule('fs');
  const crypto = getNodeModule('crypto');

  const dir = resolvePathString(opts?.bridgeDir);
  const cmdId =
    typeof command.id === 'string' && command.id.trim().length > 0 && isSafeRecordKey(command.id.trim())
      ? command.id.trim()
      : `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

  if (!isUxpBridgeConnected({ bridgeDir: dir })) {
    return {
      id: cmdId,
      ok: false,
      code: 'UXP_OFFLINE',
      message: 'UXP Bridge is offline or heartbeat expired.',
    };
  }

  const queueDir = getQueueDir(dir);
  fs.mkdirSync(queueDir, { recursive: true });
  const reqPath = path.join(queueDir, `req-${cmdId}.json`);
  const resPath = path.join(queueDir, `res-${cmdId}.json`);
  const timeoutMs =
    typeof opts?.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? Math.round(opts.timeoutMs)
      : DEFAULT_COMMAND_TIMEOUT_MS;

  const queuedCmd: QueuedCommand = {
    id: cmdId,
    type: command.type,
    payload: command.payload,
    createdAt: new Date().toISOString(),
  };

  return new Promise<UxpCloneAdjustmentClipResult>((resolve) => {
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    const entry: InFlightCommand = {
      id: cmdId,
      bridgeDir: dir,
      reqPath,
      resPath,
      settled: false,
      settle: (result) => {
        if (entry.settled) return;
        entry.settled = true;
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        inFlightCommands.delete(cmdId);
        if (activeState && activeState.bridgeDir === dir) {
          const idx = activeState.queuedForPoll.findIndex((item) => item.id === cmdId);
          if (idx >= 0) activeState.queuedForPoll.splice(idx, 1);
        }
        tryUnlink(reqPath);
        tryUnlink(resPath);
        resolve(result);
      },
    };

    inFlightCommands.set(cmdId, entry);

    try {
      tryUnlink(resPath);
      writeAtomicJson(reqPath, queuedCmd);
    } catch (err) {
      entry.settle({
        id: cmdId,
        ok: false,
        code: 'UXP_QUEUE_WRITE_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    if (activeState && activeState.bridgeDir === dir) {
      const delivered = dispatchCommandToPollWaiter(activeState, queuedCmd);
      if (!delivered) {
        activeState.queuedForPoll.push(queuedCmd);
      }
    }

    pollTimer = setInterval(() => {
      if (entry.settled) return;
      const fileResult = readJsonSafe(resPath);
      if (!isPlainObject(fileResult)) return;
      if (typeof fileResult.ok !== 'boolean' && typeof fileResult.code !== 'string') return;
      entry.settle(normalizeBridgeResult(cmdId, fileResult));
    }, QUEUE_POLL_INTERVAL_MS);

    timeoutTimer = setTimeout(() => {
      entry.settle({
        id: cmdId,
        ok: false,
        code: 'UXP_TIMEOUT',
        message: `UXP Bridge command "${cmdId}" timed out after ${timeoutMs}ms`,
      });
    }, timeoutMs);
  });
}
