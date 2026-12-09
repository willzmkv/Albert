import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const rootDir = path.resolve(import.meta.dirname, '..');
export const jsxSrcDir = path.join(rootDir, 'src', 'jsx');

export const moduleNames = [
  'jsonPolyfill',
  'trackUtils',
  'hostUtils',
  'mogrtCodecs',
  'importer',
  'selectionEditor',
  'curvesHost',
  'effectsHost',
  'etiquetteHost',
  'folioHost',
  'valetToolsHost',
  'traysHost',
  'assetWatchHost',
  'index',
];

/**
 * Compiles one src/jsx module to ES3 CommonJS. With `sourceMap` the result also carries the module's source map and
 * every edit keeps line numbers intact (only used for the coverage build, which runs in Node, not in Premiere).
 */
export function compileModule(name, options = {}) {
  const filePath = path.join(jsxSrcDir, `${name}.ts`);
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      target: ts.ScriptTarget.ES3,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: false,
      strict: false,
      removeComments: true,
      ...(options.sourceMap ? { sourceMap: true } : {}),
    },
  });

  // Strip ES5 Object.defineProperty(__esModule) emitted by TypeScript 5
  let code = transpiled.outputText.replace(
    /Object\.defineProperty\(exports,\s*["']__esModule["'],\s*\{\s*value:\s*true\s*\}\);?/g,
    'exports.__esModule = true;',
  );
  // Ensure `use strict` doesn't break non-strict Premiere host globals
  code = options.sourceMap
    ? code.replace(/^["']use strict["'];[ 	]*/gm, '')
    : code.replace(/^["']use strict["'];\s*/gm, '');
  if (!options.sourceMap) return code;
  return {
    code: code.replace(/\/\/# sourceMappingURL=.*$/m, ''),
    map: JSON.parse(transpiled.sourceMapText),
    filePath,
    source,
  };
}
