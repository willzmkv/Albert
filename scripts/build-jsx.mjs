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

function stripTrailingCommasEs3(code) {
  let current = code;
  for (let pass = 0; pass < 16; pass++) {
    const sf = ts.createSourceFile('bundle.jsx', current, ts.ScriptTarget.ES3, true);
    const commaPositions = [];
    function visit(node) {
      if (ts.isObjectLiteralExpression(node) && node.properties.hasTrailingComma) {
        let p = node.properties.end - 1;
        while (p >= 0 && /\s/.test(current[p])) p--;
        if (current[p] === ',') commaPositions.push(p);
      } else if (ts.isArrayLiteralExpression(node) && node.elements.hasTrailingComma) {
        let p = node.elements.end - 1;
        while (p >= 0 && /\s/.test(current[p])) p--;
        if (current[p] === ',') commaPositions.push(p);
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
    if (commaPositions.length === 0) return current;
    const uniqueSorted = [...new Set(commaPositions)].sort((a, b) => b - a);
    for (const pos of uniqueSorted) {
      current = current.slice(0, pos) + current.slice(pos + 1);
    }
  }
  return current;
}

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
moduleNames.forEach((mod, i) => {
  const compiled = compileModule(mod);
  const sep = i < moduleNames.length - 1 ? ',' : '';
  chunks.push(`    "./${mod}": function(exports, require, module) {\n${compiled}\n    }${sep}`);
});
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

function escapeNonAsciiStrings(code) {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const ch = code.charCodeAt(i);
    if (ch > 0x7e) {
      out += '\\u' + ch.toString(16).padStart(4, '0');
    } else {
      out += code[i];
    }
  }
  return out;
}

const rawBundle = chunks.join('\n');
const asciiBundle = escapeNonAsciiStrings(rawBundle);
const finalBundle = stripTrailingCommasEs3(asciiBundle);

// Assert zero parse errors, trailing commas, catchless try-finally, nested ternaries, reserved words, or non-ASCII bytes
const EXTENDSCRIPT_RESERVED = new Set(
  'abstract,boolean,byte,char,class,const,debugger,default,delete,do,double,else,enum,export,extends,false,final,float,for,function,goto,if,implements,import,in,instanceof,int,interface,let,long,native,new,null,package,private,protected,public,return,short,static,super,switch,synchronized,this,throw,throws,transient,true,try,typeof,var,void,volatile,while,with,yield,await'.split(
    ',',
  ),
);
const verifySf = ts.createSourceFile('albert-ppro.jsx', finalBundle, ts.ScriptTarget.ES3, true);
if (verifySf.parseDiagnostics && verifySf.parseDiagnostics.length > 0) {
  throw new Error(
    `ES3 build failed: ${verifySf.parseDiagnostics.length} parse diagnostic(s) in bundle.`,
  );
}
let remainingCommas = 0;
let catchlessFinally = 0;
let nestedTernary = 0;
let reservedWordUse = 0;
function checkNode(node) {
  if (
    (ts.isObjectLiteralExpression(node) && node.properties.hasTrailingComma) ||
    (ts.isArrayLiteralExpression(node) && node.elements.hasTrailingComma)
  ) {
    remainingCommas++;
  }
  if (ts.isTryStatement(node) && !node.catchClause && node.finallyBlock) {
    catchlessFinally++;
  }
  if (ts.isConditionalExpression(node) && ts.isConditionalExpression(node.parent)) {
    nestedTernary++;
  }
  if (
    (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && EXTENDSCRIPT_RESERVED.has(node.name.text)) ||
    (ts.isPropertyAccessExpression(node) && EXTENDSCRIPT_RESERVED.has(node.name.text)) ||
    (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && EXTENDSCRIPT_RESERVED.has(node.name.text))
  ) {
    reservedWordUse++;
  }
  ts.forEachChild(node, checkNode);
}
checkNode(verifySf);
if (remainingCommas > 0) {
  throw new Error(`ES3 build failed: ${remainingCommas} trailing commas remain in bundle.`);
}
if (catchlessFinally > 0) {
  throw new Error(`ES3 build failed: ${catchlessFinally} catchless try-finally block(s) remain in bundle.`);
}
if (nestedTernary > 0) {
  throw new Error(`ES3 build failed: ${nestedTernary} nested ternary expression(s) remain in bundle.`);
}
if (reservedWordUse > 0) {
  throw new Error(`ES3 build failed: ${reservedWordUse} reserved word identifier/property usage(s) remain in bundle.`);
}
if (/[^\x09\x0a\x0d\x20-\x7e]/.test(finalBundle)) {
  throw new Error('ES3 build failed: non-ASCII characters remain in bundle.');
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, finalBundle, 'utf8');
console.log(`Built ES3 ExtendScript bundle: ${outFile}`);
