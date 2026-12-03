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
    expect(code).not.toMatch(/[^\x09\x0a\x0d\x20-\x7e]/);

    // Verify zero parse diagnostics, trailing commas, catchless try..finally, nested ternaries, or reserved words
    const reserved = new Set(
      'abstract,boolean,byte,char,class,const,debugger,default,delete,do,double,else,enum,export,extends,false,final,float,for,function,goto,if,implements,import,in,instanceof,int,interface,let,long,native,new,null,package,private,protected,public,return,short,static,super,switch,synchronized,this,throw,throws,transient,true,try,typeof,var,void,volatile,while,with,yield,await'.split(
        ',',
      ),
    );
    const sf = ts.createSourceFile('albert-ppro.jsx', code, ts.ScriptTarget.ES3, true);
    expect((sf as ts.SourceFile & { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).toHaveLength(0);
    let trailingCount = 0;
    let catchlessFinally = 0;
    let nestedTernary = 0;
    let reservedUse = 0;
    function walk(node: ts.Node) {
      if (
        (ts.isObjectLiteralExpression(node) && node.properties.hasTrailingComma) ||
        (ts.isArrayLiteralExpression(node) && node.elements.hasTrailingComma)
      ) {
        trailingCount++;
      }
      if (ts.isTryStatement(node) && !node.catchClause && node.finallyBlock) {
        catchlessFinally++;
      }
      if (ts.isConditionalExpression(node) && ts.isConditionalExpression(node.parent)) {
        nestedTernary++;
      }
      if (
        (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && reserved.has(node.name.text)) ||
        (ts.isPropertyAccessExpression(node) && reserved.has(node.name.text)) ||
        (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && reserved.has(node.name.text))
      ) {
        reservedUse++;
      }
      ts.forEachChild(node, walk);
    }
    walk(sf);
    expect(trailingCount).toBe(0);
    expect(catchlessFinally).toBe(0);
    expect(nestedTernary).toBe(0);
    expect(reservedUse).toBe(0);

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
    expect(typeof albert!.undo).toBe('function');

    // Calling undo or getInstalledEffects without `qe` must return valid JSON, never crash
    const undoRes = JSON.parse(albert!.undo());
    expect(undoRes.result).toEqual({ ok: true });
    const fxRes = JSON.parse(albert!.getInstalledEffects());
    expect(fxRes.result.videoEffects).toEqual([]);
  });
});
