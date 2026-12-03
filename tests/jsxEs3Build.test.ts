import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

describe('ES3 ExtendScript build output', () => {
  it('builds dist/jsx/albert-ppro.jsx with zero ES5+/trailing commas and loads safely even if qe is undefined', () => {
    const jsxPath = path.resolve('dist/jsx/albert-ppro.jsx');
    expect(fs.existsSync(jsxPath)).toBe(true);
    const code = fs.readFileSync(jsxPath, 'utf8');

    expect(code).not.toMatch(/Object\.defineProperty/);
    expect(code).not.toMatch(/\blet\s+|\bconst\s+|=>/);

    // Verify zero trailing commas in object or array literals (Adobe ExtendScript rejects them)
    const sf = ts.createSourceFile('albert-ppro.jsx', code, ts.ScriptTarget.ES3, true);
    let trailingCount = 0;
    function walk(node: ts.Node) {
      if (
        (ts.isObjectLiteralExpression(node) && node.properties.hasTrailingComma) ||
        (ts.isArrayLiteralExpression(node) && node.elements.hasTrailingComma)
      ) {
        trailingCount++;
      }
      ts.forEachChild(node, walk);
    }
    walk(sf);
    expect(trailingCount).toBe(0);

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
    expect(typeof albert!.undo).toBe('function');

    // Calling undo or getInstalledEffects without `qe` must return valid JSON, never crash
    const undoRes = JSON.parse(albert!.undo());
    expect(undoRes.result).toEqual({ ok: true });
    const fxRes = JSON.parse(albert!.getInstalledEffects());
    expect(fxRes.result.videoEffects).toEqual([]);
  });
});
