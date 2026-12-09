// Builds dist/jsx/albert-ppro.cov.js: the same ExtendScript bundle as build-jsx.mjs, but kept line-for-line with its
// TypeScript sources through an inline source map. The host tests run the bundle inside node:vm, and V8 coverage of that
// script is mapped back to src/jsx/*.ts through this map (see tests/jsxCoverageSetup.ts). It is never shipped to Premiere:
// no ES3 post-processing happens here, which is why it is a separate file.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileModule, moduleNames, rootDir } from './jsxCompile.mjs';


const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeMappings(mappings) {
  const lines = [];
  let srcIdx = 0;
  let srcLine = 0;
  let srcCol = 0;
  let nameIdx = 0;
  for (const lineText of mappings.split(';')) {
    const segments = [];
    let genCol = 0;
    for (const segText of lineText ? lineText.split(',') : []) {
      const values = [];
      let shift = 0;
      let value = 0;
      for (const ch of segText) {
        const digit = B64.indexOf(ch);
        value += (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
        } else {
          values.push(value & 1 ? -(value >> 1) : value >> 1);
          shift = 0;
          value = 0;
        }
      }
      genCol += values[0];
      const seg = [genCol];
      if (values.length > 1) {
        srcIdx += values[1];
        srcLine += values[2];
        srcCol += values[3];
        seg.push(srcIdx, srcLine, srcCol);
        if (values.length > 4) {
          nameIdx += values[4];
          seg.push(nameIdx);
        }
      }
      segments.push(seg);
    }
    lines.push(segments);
  }
  return lines;
}

function encodeVlq(n) {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += B64[digit];
  } while (v > 0);
  return out;
}

function encodeMappings(lines) {
  let srcIdx = 0;
  let srcLine = 0;
  let srcCol = 0;
  let nameIdx = 0;
  return lines
    .map((segments) => {
      let genCol = 0;
      return segments
        .map((seg) => {
          let out = encodeVlq(seg[0] - genCol);
          genCol = seg[0];
          if (seg.length > 1) {
            out += encodeVlq(seg[1] - srcIdx) + encodeVlq(seg[2] - srcLine) + encodeVlq(seg[3] - srcCol);
            srcIdx = seg[1];
            srcLine = seg[2];
            srcCol = seg[3];
            if (seg.length > 4) {
              out += encodeVlq(seg[4] - nameIdx);
              nameIdx = seg[4];
            }
          }
          return out;
        })
        .join(',');
    })
    .join(';');
}

// v8-to-istanbul needs a flat map (a `sources` array), so the per-module maps are merged by hand.
function mergeModuleMaps(moduleMaps) {
  const sources = [];
  const sourcesContent = [];
  const names = [];
  const outLines = [];
  moduleMaps.forEach(({ offsetLine, map }, moduleIndex) => {
    const nameBase = names.length;
    sources.push(map.sources[0]);
    sourcesContent.push(map.sourcesContent[0]);
    names.push(...map.names);
    decodeMappings(map.mappings).forEach((segments, i) => {
      const target = offsetLine + i;
      while (outLines.length <= target) outLines.push([]);
      outLines[target] = segments.map((seg) => {
        if (seg.length === 1) return seg;
        const next = [seg[0], moduleIndex, seg[2], seg[3]];
        if (seg.length > 4) next.push(seg[4] + nameBase);
        return next;
      });
    });
  });
  return { version: 3, sources, sourcesContent, names, mappings: encodeMappings(outLines) };
}

const outFile = path.join(rootDir, 'dist', 'jsx', 'albert-ppro.cov.js');

const lines = [];
const sections = [];
const push = (text) => {
  lines.push(text);
};
const currentLine = () => lines.join('\n').split('\n').length - 1 + (lines.length ? 1 : 0);

push('(function () {');
push('  var __modules__ = {');
moduleNames.forEach((mod, i) => {
  const { code, map, filePath, source } = compileModule(mod, { sourceMap: true });
  const sep = i < moduleNames.length - 1 ? ',' : '';
  push(`    "./${mod}": function(exports, require, module) {`);
  // The module body starts on the line after the wrapper line just pushed.
  sections.push({
    offsetLine: lines.join('\n').split('\n').length,
    map: {
      sources: [pathToFileURL(filePath).href],
      sourcesContent: [source],
      names: map.names,
      mappings: map.mappings,
    },
  });
  push(code.replace(/\n$/, ''));
  push(`    }${sep}`);
});
push('  };');
push('  var __cache__ = {};');
push('  function __require__(id) {');
push('    if (__cache__[id]) return __cache__[id].exports;');
push('    var m = __cache__[id] = { exports: {} };');
push('    if (!__modules__[id]) throw new Error("Missing JSX module: " + id);');
push('    __modules__[id](m.exports, __require__, m);');
push('    return m.exports;');
push('  }');
push('  __require__("./index");');
push('})();');

const indexMap = mergeModuleMaps(sections);
const bundle =
  lines.join('\n') +
  '\n//# sourceMappingURL=data:application/json;base64,' +
  Buffer.from(JSON.stringify(indexMap)).toString('base64') +
  '\n';

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, bundle, 'utf8');
console.log(`Built ExtendScript coverage bundle: ${outFile}`);
