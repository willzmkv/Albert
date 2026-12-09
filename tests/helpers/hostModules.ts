import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const BUNDLE_PATH = path.resolve(import.meta.dirname, '..', '..', 'dist', 'jsx', 'albert-ppro.jsx');

/** Appended on the same line as the bootstrap call so a source-mapped twin of the bundle keeps its line numbers. */
export const EXPOSE_REQUIRE = ' this.__albertRequire = __require__;';
export const BOOTSTRAP_LINE = '  __require__("./index");';

/**
 * Runs the compiled ExtendScript bundle in a fresh context and returns its module loader, so a test can call
 * the individual src/jsx modules (hostUtils, trackUtils...) directly instead of going through the $.albert API.
 * `globals` are the Premiere host objects the modules read (app, qe, Time, File, ...).
 */
export function loadHostModules(globals: Record<string, unknown> = {}): {
  require: <T = Record<string, any>>(name: string) => T;
  sandbox: Record<string, unknown>;
} {
  const prod = fs.readFileSync(BUNDLE_PATH, 'utf8');
  if (!prod.includes(BOOTSTRAP_LINE)) throw new Error('albert-ppro.jsx bootstrap line not found; rebuild with npm run build:jsx');
  const exposed = prod.replace(BOOTSTRAP_LINE, BOOTSTRAP_LINE + EXPOSE_REQUIRE);
  const sandbox: Record<string, unknown> = {
    $: {},
    Time: class {},
    app: { enableQE: () => undefined, project: null },
    qe: {},
    ExternalObject: class {},
    CSXSEvent: class {
      dispatch() {}
    },
    ...globals,
  };
  vm.runInNewContext(exposed, sandbox);
  const req = sandbox.__albertRequire as (id: string) => unknown;
  return { require: ((name: string) => req(`./${name}`)) as never, sandbox };
}
