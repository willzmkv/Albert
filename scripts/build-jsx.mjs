import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const rootDir = path.resolve(import.meta.dirname, '..');
const jsxSrcDir = path.join(rootDir, 'src', 'jsx');
const outFile = path.join(rootDir, 'dist', 'jsx', 'albert-ppro.jsx');

const moduleNames = [
  'jsonPolyfill',
  'trackUtils',
  'mogrtCodecs',
  'importer',
  'selectionEditor',
  'curvesHost',
  'effectsHost',
  'index',
];

function compileModule(name) {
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
    },
  });

  // Strip ES5 Object.defineProperty(__esModule) emitted by TypeScript 5
  let code = transpiled.outputText.replace(
    /Object\.defineProperty\(exports,\s*["']__esModule["'],\s*\{\s*value:\s*true\s*\}\);?/g,
    'exports.__esModule = true;',
  );
  // Ensure `use strict` doesn't break non-strict Premiere host globals
  code = code.replace(/^["']use strict["'];\s*/gm, '');
  return code;
}

const chunks = [];
chunks.push('(function () {');
chunks.push('  var __modules__ = {');
for (const mod of moduleNames) {
  const compiled = compileModule(mod);
  chunks.push(`    "./${mod}": function(exports, require, module) {\n${compiled}\n    },`);
}
chunks.push('  };');
chunks.push('  var __cache__ = {};');
chunks.push('  function __require__(id) {');
chunks.push('    if (__cache__[id]) return __cache__[id].exports;');
chunks.push('    var m = __cache__[id] = { exports: {} };');
chunks.push('    if (!__modules__[id]) throw new Error("Missing JSX module: " + id);');
chunks.push('    __modules__[id](m.exports, __require__, m);');
chunks.push('    return m.exports;');
chunks.push('  }');
chunks.push('  __require__("./index");');
chunks.push('})();');

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, chunks.join('\n'), 'utf8');
console.log(`Built ES3 ExtendScript bundle: ${outFile}`);
