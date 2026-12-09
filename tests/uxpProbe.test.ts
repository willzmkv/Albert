import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// probeApiSurface maps the Premiere UXP API so we can tell what a plugin may do (transition params, presets...). It must
// be strictly read-only: names plus zero-argument get*/is*/has* calls, never anything that creates, sets or removes.

function loadBridge(pproMock: unknown) {
  const code = fs.readFileSync(path.resolve('uxp-bridge/index.js'), 'utf8');
  const cjs: { exports: Record<string, unknown> } = { exports: {} };
  vm.runInNewContext(code, {
    module: cjs,
    exports: cjs.exports,
    require: (id: string) => {
      if (id === 'premierepro') return pproMock;
      throw new Error(`unexpected require ${id}`);
    },
    setTimeout,
    clearTimeout,
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    JSON,
    Promise,
  });
  return cjs.exports as {
    probeApiSurface: (p?: unknown) => Promise<any>;
    dispatchCommand: (name: string, p?: unknown) => Promise<any>;
    probeTransitionWrite: (p?: unknown) => Promise<any>;
  };
}

function makeFake() {
  const called: string[] = [];
  class Param {
    getDisplayName() {
      called.push('Param.getDisplayName');
      return 'Direction';
    }
    getValue() {
      called.push('Param.getValue');
      return 2;
    }
    createSetValueAction() {
      called.push('Param.createSetValueAction');
      throw new Error('MUTATION');
    }
  }
  class Component {
    getMatchName() {
      called.push('Component.getMatchName');
      return 'AE.AE_Impact_Push';
    }
    getParamCount() {
      called.push('Component.getParamCount');
      return 1;
    }
    getParam() {
      called.push('Component.getParam');
      return new Param();
    }
  }
  class Chain {
    getComponentCount() {
      called.push('Chain.getComponentCount');
      return 1;
    }
    getComponentAtIndex() {
      called.push('Chain.getComponentAtIndex');
      return new Component();
    }
  }
  class TrackItem {
    getName() {
      called.push('TrackItem.getName');
      return 'Push';
    }
    getComponentChain() {
      called.push('TrackItem.getComponentChain');
      return new Chain();
    }
    getBrokenThing() {
      throw new Error('getter exploded');
    }
    getSlowThing() {
      return new Promise(() => undefined);
    }
    remove() {
      called.push('TrackItem.remove');
      throw new Error('MUTATION');
    }
    setName() {
      called.push('TrackItem.setName');
      throw new Error('MUTATION');
    }
    createAddTransitionAction() {
      called.push('TrackItem.createAddTransitionAction');
      throw new Error('MUTATION');
    }
  }
  const track = {
    getTrackItems: async (type: number) => (type === 2 ? [new TrackItem()] : []),
    removeAll() {
      called.push('Track.removeAll');
      throw new Error('MUTATION');
    },
  };
  const seq = {
    getVideoTrackCount: async () => 1,
    getVideoTrack: async () => track,
    getName: () => 'Albert AC Import',
    close() {
      called.push('Sequence.close');
      throw new Error('MUTATION');
    },
  };
  const project = {
    getActiveSequence: async () => seq,
    getName: () => 'proj',
    save() {
      called.push('Project.save');
      throw new Error('MUTATION');
    },
  };
  const ppro = {
    Project: { getActiveProject: async () => project },
    Constants: { TrackItemType: { CLIP: 1, TRANSITION: 2 } },
    TransitionFactory: class {
      static createVideoTransition() {
        called.push('TransitionFactory.createVideoTransition');
        throw new Error('MUTATION');
      }
    },
    AppInfo: { getAppVersion: async () => '27.0.0' },
  };
  return { ppro, called };
}

describe('uxp-bridge probeApiSurface', () => {
  it('maps exports, live objects and transition internals without calling anything that mutates', async () => {
    const { ppro, called } = makeFake();
    const bridge = loadBridge(ppro);
    const report = await bridge.probeApiSurface({});
    expect(report.live.error).toBeUndefined();
    expect(report.ok).toBe(true);
    expect(report.exports.TransitionFactory.static).toContain('createVideoTransition');
    expect(report.exports.Constants.keys.TrackItemType).toBe('object');
    expect(report.live.videoTrackCount).toBe(1);
    expect(report.live.trackItemTypeConstants).toEqual({ CLIP: 1, TRANSITION: 2 });
    const transitions = report.live.tracks[0].itemsByType.TRANSITION;
    expect(transitions.count).toBe(1);
    const item = transitions.described[0];
    expect(item.members).toEqual(expect.arrayContaining(['getName', 'getComponentChain', 'remove', 'setName']));
    expect(item.values.getName).toBe('Push');
    // it walks into the component chain down to the parameter, reading only getters
    const chain = item.values.getComponentChain;
    expect(chain.values.getComponentCount).toBe(1);
    expect(called).toContain('Param.getValue');
    // a getter that throws or never answers is reported, not fatal
    expect(item.values.getBrokenThing).toMatch(/exploded/);
    expect(item.values.getSlowThing).toBe('<timeout>');
    // nothing that creates/sets/removes/saves was ever invoked
    expect(called.filter((n) => /remove|set|create|close|save|add/i.test(n.split('.')[1] ?? ''))).toEqual([]);
  }, 20000);

  it('is reachable as a command and reports a missing premierepro module cleanly', async () => {
    const bridge = loadBridge(null);
    const viaDispatch = await bridge.dispatchCommand('probeApiSurface', {});
    expect(viaDispatch).toMatchObject({ ok: false, code: 'NO_PREMIEREPRO' });
  });

  it('survives a project with no active sequence', async () => {
    const { ppro } = makeFake();
    (ppro.Project as any).getActiveProject = async () => ({ getActiveSequence: async () => null });
    const report = await loadBridge(ppro).probeApiSurface({});
    expect(report.ok).toBe(true);
    expect(report.live.sequence).toBeNull();
  });
});

describe('uxp-bridge probeTransitionWrite', () => {
  function writableFake(seqName = 'Albert AC Import') {
    const state = { value: 2, writes: [] as number[] };
    const param = {
      getValue: () => state.value,
      createKeyframe: (v: number) => ({ value: v }),
      createSetValueAction: (kf: { value: number }) => ({ apply: () => { state.value = kf.value; state.writes.push(kf.value); } }),
    };
    const comp = { getParamCount: () => 1, getParam: () => param };
    const chain = { getComponentCount: () => 1, getComponentAtIndex: () => comp };
    const transition = { getComponentChain: () => chain };
    const project: any = {
      getActiveSequence: async () => ({
        getName: () => seqName,
        getVideoTrack: async () => ({ getTrackItems: async () => [transition] }),
      }),
      executeTransaction: (build: (c: { addAction: (a: { apply: () => void }) => void }) => void) => {
        build({ addAction: (a) => a.apply() });
        return true;
      },
    };
    const ppro = { Project: { getActiveProject: async () => project }, Constants: { TrackItemType: { TRANSITION: 2 } }, AppInfo: { getAppVersion: async () => '27' } };
    return { ppro, state };
  }

  it('refuses without allowWrite or for a sequence other than the named one', async () => {
    const { ppro, state } = writableFake('Sequence 01');
    const bridge = loadBridge(ppro);
    expect(await bridge.probeTransitionWrite({})).toMatchObject({ ok: false, code: 'WRITE_NOT_ALLOWED' });
    expect(await bridge.probeTransitionWrite({ allowWrite: true, sequenceName: 'Albert AC Import' })).toMatchObject({ ok: false, code: 'WRONG_SEQUENCE' });
    expect(state.writes).toEqual([]);
  });

  it('writes the same value, then a changed one, and puts the original value back', async () => {
    const { ppro, state } = writableFake();
    const res = await loadBridge(ppro).probeTransitionWrite({ allowWrite: true, sequenceName: 'Albert AC Import' });
    expect(res).toMatchObject({ ok: true, wrote: true, original: 2, changed: 3 });
    expect(state.writes).toEqual([2, 3, 2]);
    expect(state.value).toBe(2);
  });

  it('reports what it found when the transition exposes no parameters', async () => {
    const { ppro } = writableFake();
    const project = await ppro.Project.getActiveProject();
    const seq = await project.getActiveSequence();
    (project as any).getActiveSequence = async () => ({ ...seq, getVideoTrack: async () => ({ getTrackItems: async () => [{}] }) });
    const res = await loadBridge(ppro).probeTransitionWrite({ allowWrite: true, sequenceName: 'Albert AC Import' });
    expect(res).toMatchObject({ ok: true, wrote: false });
    expect(res.steps.join(' ')).toContain('chainAccessor: none');
  });
});
