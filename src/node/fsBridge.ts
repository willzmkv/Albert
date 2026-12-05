import type * as FsTypes from 'node:fs';
import type * as PathTypes from 'node:path';
import type * as OsTypes from 'node:os';
import type * as CryptoTypes from 'node:crypto';
import type * as ChildProcessTypes from 'node:child_process';
import type * as ZlibTypes from 'node:zlib';
import type * as HttpsTypes from 'node:https';

type BuiltinMap = {
  fs: typeof FsTypes;
  path: typeof PathTypes;
  os: typeof OsTypes;
  crypto: typeof CryptoTypes;
  child_process: typeof ChildProcessTypes;
  zlib: typeof ZlibTypes;
  https: typeof HttpsTypes;
};

const cache: Partial<BuiltinMap> = {};

export function getNodeModule<K extends keyof BuiltinMap>(name: K): BuiltinMap[K] {
  if (cache[name]) return cache[name]!;

  const g = globalThis as unknown as {
    cep_node?: { require?: (id: string) => unknown };
    require?: (id: string) => unknown;
    process?: { getBuiltinModule?: (id: string) => unknown };
  };

  let mod: unknown = null;
  if (typeof g.cep_node?.require === 'function') {
    mod = g.cep_node.require(name);
  } else if (typeof g.require === 'function') {
    mod = g.require(name);
  } else if (typeof g.process?.getBuiltinModule === 'function') {
    mod = g.process.getBuiltinModule(name);
  }

  if (!mod) {
    throw new Error(`Node builtin "${name}" is unavailable in this environment`);
  }

  cache[name] = mod as BuiltinMap[K];
  return cache[name]!;
}

export function getNodeProcess(): NodeJS.Process {
  const g = globalThis as unknown as {
    cep_node?: { process?: NodeJS.Process; require?: (id: string) => unknown };
    process?: NodeJS.Process;
  };
  if (g.cep_node?.process) return g.cep_node.process;
  if (typeof g.process !== 'undefined') return g.process;
  try {
    return getNodeModule('process' as keyof BuiltinMap) as unknown as NodeJS.Process;
  } catch {
    throw new Error('Node process object is unavailable in this environment');
  }
}

export function getNodeBuffer(): BufferConstructor {
  const g = globalThis as unknown as {
    cep_node?: { Buffer?: BufferConstructor; require?: (id: string) => unknown };
    Buffer?: BufferConstructor;
  };
  if (g.cep_node?.Buffer) return g.cep_node.Buffer;
  if (typeof g.Buffer !== 'undefined') return g.Buffer;
  const mod = getNodeModule('buffer' as keyof BuiltinMap) as unknown as { Buffer: BufferConstructor };
  return mod.Buffer;
}

export function isNodeAvailable(): boolean {
  try {
    getNodeModule('fs');
    return true;
  } catch {
    return false;
  }
}
