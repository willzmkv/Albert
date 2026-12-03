import type * as FsTypes from 'node:fs';
import type * as PathTypes from 'node:path';
import type * as OsTypes from 'node:os';
import type * as CryptoTypes from 'node:crypto';
import type * as ChildProcessTypes from 'node:child_process';

type BuiltinMap = {
  fs: typeof FsTypes;
  path: typeof PathTypes;
  os: typeof OsTypes;
  crypto: typeof CryptoTypes;
  child_process: typeof ChildProcessTypes;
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

export function isNodeAvailable(): boolean {
  try {
    getNodeModule('fs');
    return true;
  } catch {
    return false;
  }
}
