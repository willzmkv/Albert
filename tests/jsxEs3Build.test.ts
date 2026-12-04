import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  assertValidEs3ExtendScript,
  validateEs3ExtendScript,
  validateEs3RegexLiteral,
  type Es3ErrorCountField,
} from '../scripts/es3Validator.mjs';

describe('ES3 ExtendScript build output', () => {
  it('builds dist/jsx/albert-ppro.jsx with zero ES5+/trailing commas/ES3 lexer hazards and loads safely even if qe is undefined', () => {
    const jsxPath = path.resolve('dist/jsx/albert-ppro.jsx');
    expect(fs.existsSync(jsxPath)).toBe(true);
    const code = fs.readFileSync(jsxPath, 'utf8');

    expect(code).not.toMatch(/Object\.defineProperty/);
    expect(code).not.toMatch(/\blet\s+|\bconst\s+|=>/);
    expect(code).not.toMatch(/[^\x09\x0a\x0d\x20-\x7e]/);

    // Run full shared ES3 ExtendScript AST + regex lexer validation
    const result = assertValidEs3ExtendScript(code, 'albert-ppro.jsx');
    expect(result.ok).toBe(true);
    expect(result.parseDiagnostics).toHaveLength(0);
    expect(result.remainingCommas).toBe(0);
    expect(result.catchlessFinally).toBe(0);
    expect(result.nestedTernary).toBe(0);
    expect(result.reservedWordUse).toBe(0);
    expect(result.es3RegexErrors).toBe(0);
    expect(result.es5PlusErrors).toBe(0);
    expect(result.nonAsciiCount).toBe(0);

    // Also ensure CSXS/manifest.xml does not set <ScriptPath> (prevents PlugPlug deadlock)
    const manifest = fs.readFileSync(path.resolve('CSXS/manifest.xml'), 'utf8');
    expect(manifest).not.toMatch(/<ScriptPath>/i);

    const sandbox: Record<string, unknown> = {
      $: {},
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: null,
        projects: { numProjects: 0 },
      },
      // Leave `qe` intentionally undefined to verify no ReferenceError occurs
      ExternalObject: function () {},
      CSXSEvent: function () {},
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
      Object: {
        prototype: Object.prototype,
        keys: undefined,
        defineProperty: undefined,
      },
    };
    vm.runInNewContext(code, sandbox);
    const albert = (sandbox.$ as { albert?: Record<string, (arg?: string) => string> }).albert;
    expect(albert).toBeTruthy();
    expect(typeof albert!.insertMogrt).toBe('function');
    expect(typeof albert!.getSelectionState).toBe('function');
    expect(typeof albert!.setPropertyValue).toBe('function');
    expect(typeof albert!.getInstalledEffects).toBe('function');
    expect(typeof albert!.applyEffectStackPreset).toBe('function');
    expect(typeof albert!.dropBricks).toBe('function');
    expect(typeof albert!.captureClipPreviewFrame).toBe('function');
    expect(typeof albert!.captureMogrtPreview).toBe('function');
    expect(typeof albert!.undo).toBe('function');

    // Calling undo or getInstalledEffects without `qe` must return valid JSON, never crash
    const undoRes = JSON.parse(albert!.undo());
    expect(undoRes.result).toEqual({ ok: true });
    const fxRes = JSON.parse(albert!.getInstalledEffects());
    expect(fxRes.result.videoEffects).toEqual([]);
  });

  it('rejects unescaped "/" inside regex character classes and non-ES3 regex flags', () => {
    // Exact ExtendScript L2008 regression case: unescaped "/" inside [...]
    const badRegexResult = validateEs3ExtendScript(
      "var leaf = String(x).replace(/^.*[/\\\\]/, '');",
      'bad-regex.jsx',
    );
    expect(badRegexResult.ok).toBe(false);
    expect(badRegexResult.es3RegexErrors).toBeGreaterThan(0);
    expect(() =>
      assertValidEs3ExtendScript("var leaf = String(x).replace(/^.*[/\\\\]/, '');"),
    ).toThrow(/ES3 regex literal error/);

    // Escaped backslash immediately followed by unescaped slash inside [...] must also fail
    expect(validateEs3RegexLiteral('/[\\\\/]/').length).toBeGreaterThan(0);

    // Escaped slash inside [...] and valid ES3 [gim] flags must pass
    expect(validateEs3RegexLiteral('/^.*[\\/\\\\]/gim')).toEqual([]);
    expect(validateEs3RegexLiteral('/[\\\\\\/]/')).toEqual([]);

    // Non-ES3 flags (u, y, s, d, v) or duplicate flags must fail
    for (const badFlags of ['/abc/u', '/abc/y', '/abc/s', '/abc/d', '/abc/gg']) {
      const res = validateEs3ExtendScript(`var re = ${badFlags};`, 'bad-flags.jsx');
      expect(res.ok).toBe(false);
      expect(res.es3RegexErrors).toBeGreaterThan(0);
    }

    // Slashes inside strings/comments and escaped "/" outside [...] are fine
    const safeResult = validateEs3ExtendScript(
      'var s = "/a/[b/c]"; // /^.*[/\\\\]/\nvar re = /foo\\/bar/gim;',
      'safe-slashes.jsx',
    );
    expect(safeResult.ok).toBe(true);
  });

  it('rejects trailing commas, default/rest params, reserved words in declarations/params/catch, and ES5+/ES6 constructs', () => {
    const invalidSamples: Array<{ name: string; code: string; field: Es3ErrorCountField }> = [
      { name: 'trailing comma in object', code: 'var o = { a: 1, };', field: 'remainingCommas' },
      { name: 'trailing comma in array', code: 'var a = [1, 2, ];', field: 'remainingCommas' },
      { name: 'trailing comma in call args', code: 'foo(1, 2, );', field: 'remainingCommas' },
      { name: 'trailing comma in new args', code: 'var x = new Foo(1, );', field: 'remainingCommas' },
      { name: 'trailing comma in function params', code: 'function fn(a, b, ) { return a + b; }', field: 'remainingCommas' },
      { name: 'default parameter initializer', code: 'function fn(a = 1) { return a; }', field: 'es5PlusErrors' },
      { name: 'rest parameter', code: 'function fn(...args) { return args; }', field: 'es5PlusErrors' },
      { name: 'reserved word parameter', code: 'function fn(abstract) { return abstract; }', field: 'reservedWordUse' },
      { name: 'reserved word function name', code: 'function goto() { return 1; }', field: 'reservedWordUse' },
      { name: 'reserved word catch clause', code: 'try { a(); } catch (byte) {}', field: 'reservedWordUse' },
      { name: 'reserved word property assignment', code: 'var o = { default: 1 };', field: 'reservedWordUse' },
      { name: 'reserved word dot access', code: 'var x = obj.export;', field: 'reservedWordUse' },
      { name: 'reserved word variable declaration', code: 'var final = 1;', field: 'reservedWordUse' },
      { name: 'catchless try..finally', code: 'try { a(); } finally { b(); }', field: 'catchlessFinally' },
      { name: 'nested ternary', code: 'var x = a ? b : c ? d : e;', field: 'nestedTernary' },
      { name: 'arrow function', code: 'var f = (x) => x + 1;', field: 'es5PlusErrors' },
      { name: 'class declaration', code: 'class Foo {}', field: 'es5PlusErrors' },
      { name: 'getter/setter', code: 'var o = { get x() { return 1; }, set x(v) {} };', field: 'es5PlusErrors' },
      { name: 'shorthand property', code: 'var o = { a };', field: 'es5PlusErrors' },
      { name: 'computed property', code: 'var o = { [k]: 1 };', field: 'es5PlusErrors' },
      { name: 'spread element/assignment', code: 'foo(...arr); var o = { ...x };', field: 'es5PlusErrors' },
      { name: 'template literal', code: 'var s = `hi ${x}`; var p = `plain`;', field: 'es5PlusErrors' },
      { name: 'for..of statement', code: 'for (var k of list) {}', field: 'es5PlusErrors' },
      { name: 'object/array binding pattern', code: 'var { a } = obj; function f([b]) { return b; }', field: 'es5PlusErrors' },
      { name: 'let/const declaration', code: 'let a = 1; const b = 2;', field: 'es5PlusErrors' },
      { name: 'optional catch binding', code: 'try { a(); } catch {}', field: 'es5PlusErrors' },
      { name: 'optional chaining & nullish coalescing', code: 'var x = a?.b ?? 1;', field: 'es5PlusErrors' },
    ];

    for (const sample of invalidSamples) {
      const res = validateEs3ExtendScript(sample.code, `${sample.name}.jsx`);
      expect(res.ok, `Expected failure for ${sample.name}`).toBe(false);
      expect(
        Number(res[sample.field]),
        `Expected ${sample.field} > 0 for ${sample.name}`,
      ).toBeGreaterThan(0);
      expect(() => assertValidEs3ExtendScript(sample.code, `${sample.name}.jsx`)).toThrow(
        /ES3 build failed/,
      );
    }

    // Valid ES3 workarounds (string-literal property key, bracket property access, switch default) must pass
    const validRes = validateEs3ExtendScript(
      'var o = { "default": 1 }; var v = o["delete"]; switch (v) { default: break; }',
      'valid-es3.jsx',
    );
    expect(validRes.ok).toBe(true);
  });
});
