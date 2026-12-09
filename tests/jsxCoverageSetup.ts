// Active only with ALBERT_JSX_COVERAGE=1 (npm run test:coverage). The host tests run dist/jsx/albert-ppro.jsx inside
// node:vm; here that exact bundle is swapped for dist/jsx/albert-ppro.cov.js, which carries a source map to
// src/jsx/*.ts and is registered under a file:// URL, so V8 coverage of the host code is reported against the TS sources.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

if (process.env.ALBERT_JSX_COVERAGE === '1') {
  const dist = path.resolve(import.meta.dirname, '..', 'dist', 'jsx');
  const prodBundle = fs.readFileSync(path.join(dist, 'albert-ppro.jsx'), 'utf8');
  const covPath = path.join(dist, 'albert-ppro.cov.js');
  const covBundle = fs.readFileSync(covPath, 'utf8');
  const covUrl = pathToFileURL(covPath).href;
  const original = vm.runInNewContext;

  vm.runInNewContext = ((code: string, contextObject?: vm.Context, options?: vm.RunningScriptOptions | string) => {
    if (code === prodBundle) {
      const script = new vm.Script(covBundle, { filename: covUrl });
      return script.runInNewContext(contextObject, typeof options === 'object' ? options : undefined);
    }
    return original(code, contextObject, options as vm.RunningScriptOptions);
  }) as typeof vm.runInNewContext;
}
