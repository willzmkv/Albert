import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

describe('ES3 ExtendScript build output', () => {
  it('builds dist/jsx/albert-ppro.jsx without ES5+ constructs and loads in an ES3-restricted VM', () => {
    const jsxPath = path.resolve('dist/jsx/albert-ppro.jsx');
    expect(fs.existsSync(jsxPath)).toBe(true);
    const code = fs.readFileSync(jsxPath, 'utf8');

    expect(code).not.toMatch(/Object\.defineProperty/);
    expect(code).not.toMatch(/\blet\s+|\bconst\s+|=>/);

    const sandbox: Record<string, unknown> = {
      $: {},
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: null,
        projects: { numProjects: 0 },
      },
      qe: {},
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
    const albert = (sandbox.$ as { albert?: Record<string, unknown> }).albert;
    expect(albert).toBeTruthy();
    expect(typeof albert!.insertMogrt).toBe('function');
    expect(typeof albert!.getSelectionState).toBe('function');
    expect(typeof albert!.setPropertyValue).toBe('function');
  });
});
