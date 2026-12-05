import { describe, expect, it } from 'vitest';
import type { ClipEffectComponentInfo } from '../src/shared/types';
import {
  buildComponentResetParams,
  inferEffectParamBounds,
  inferEffectParamResetSpec,
  isKeyboardEditableTarget,
  makeEffectKeyframeId,
  parseEffectKeyframeId,
  pruneValidEffectKeyframeIds,
  toggleEffectKeyframeSelection,
} from '../src/client/components/effectControlsHelpers';

describe('effectControlsHelpers', () => {
  it('infers accurate Motion, Transform, Opacity, and PT-BR reset defaults (including whitespace Uniform Scale)', () => {
    const motionComp: ClipEffectComponentInfo = {
      componentIndex: 0,
      displayName: 'Movimento',
      matchName: 'AE.ADBE Motion',
      mediaType: 'video',
      isIntrinsic: true,
      properties: [
        {
          paramIndex: 0,
          displayName: 'Posição',
          kind: 'point2d',
          value: [0.8, 0.25],
          isTimeVarying: true,
          keyCount: 2,
          keyframes: [
            { ticks: '0', offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
            { ticks: '100', offsetRatio: 0.5, relSeconds: 1, value: [0.8, 0.25], interp: 0 },
          ],
        },
        { paramIndex: 1, displayName: 'Escala', kind: 'number', value: 150, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 2, displayName: 'Dimensionar largura', kind: 'number', value: 85, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 3, displayName: ' ', kind: 'boolean', value: false, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 4, displayName: 'Rotação', kind: 'number', value: 45, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 5, displayName: 'Ponto de ancoragem', kind: 'point2d', value: [0.2, 0.9], isTimeVarying: false, keyCount: 0 },
        { paramIndex: 6, displayName: 'Filtro anti-cintilação', kind: 'number', value: 0.4, isTimeVarying: false, keyCount: 0 },
      ],
    };

    const specs = buildComponentResetParams(motionComp);
    expect(specs.find((s) => s.paramIndex === 0)?.value).toEqual([0.5, 0.5]);
    expect(specs.find((s) => s.paramIndex === 1)?.value).toBe(100);
    expect(specs.find((s) => s.paramIndex === 2)?.value).toBe(100);
    expect(specs.find((s) => s.paramIndex === 3)?.value).toBe(true);
    expect(specs.find((s) => s.paramIndex === 4)?.value).toBe(0);
    expect(specs.find((s) => s.paramIndex === 5)?.value).toEqual([0.5, 0.5]);
    expect(specs.find((s) => s.paramIndex === 6)?.value).toBe(0);
    // Scale Width (2) must reset BEFORE Uniform Scale (3) locks to true
    expect(specs.findIndex((s) => s.paramIndex === 2)).toBeLessThan(
      specs.findIndex((s) => s.paramIndex === 3),
    );

    const ptbrScaleSpec = inferEffectParamResetSpec({
      paramIndex: 3,
      displayName: 'Dimensionar altura',
      kind: 'number',
      value: 140,
      isTimeVarying: false,
      keyCount: 0,
    });
    expect(ptbrScaleSpec?.value).toBe(100);
    expect(inferEffectParamBounds('Dimensionar largura', 120).min).toBe(0);
  });

  it('uses recorded initial baseline for 3rd-party plugins and handles keyframe selection & keyboard guards', () => {
    const baselineGlow: ClipEffectComponentInfo = {
      componentIndex: 1,
      displayName: 'S_Glow',
      matchName: 'AE.S_Glow',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        { paramIndex: 0, displayName: 'Brightness', kind: 'number', value: 2.0, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 1, displayName: 'Glow Width', kind: 'number', value: 20, isTimeVarying: false, keyCount: 0 },
      ],
    };
    const editedGlow: ClipEffectComponentInfo = {
      ...baselineGlow,
      properties: [
        { paramIndex: 0, displayName: 'Brightness', kind: 'number', value: 7.5, isTimeVarying: true, keyCount: 1, keyframes: [{ ticks: '10', offsetRatio: 0.1, relSeconds: 0.1, value: 7.5, interp: 0 }] },
        { paramIndex: 1, displayName: 'Glow Width', kind: 'number', value: 20, isTimeVarying: false, keyCount: 0 },
      ],
    };

    const glowReset = buildComponentResetParams(editedGlow, baselineGlow);
    expect(glowReset).toEqual([{ paramIndex: 0, kind: 'number', value: 2.0 }]);

    const k1 = makeEffectKeyframeId(0, 1, '100');
    const k2 = makeEffectKeyframeId(1, 0, '200');
    expect(parseEffectKeyframeId(k1)).toEqual({ componentIndex: 0, paramIndex: 1, ticks: '100' });

    let sel = toggleEffectKeyframeSelection([], k1, false);
    sel = toggleEffectKeyframeSelection(sel, k2, true);
    expect(sel).toEqual([k1, k2]);
    sel = toggleEffectKeyframeSelection(sel, k1, true);
    expect(sel).toEqual([k2]);
    expect(pruneValidEffectKeyframeIds([k1, makeEffectKeyframeId(1, 0, '10'), k2], [editedGlow])).toEqual([
      makeEffectKeyframeId(1, 0, '10'),
    ]);

    expect(isKeyboardEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isKeyboardEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isKeyboardEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isKeyboardEditableTarget({ tagName: 'DIV', isContentEditable: false } as unknown as EventTarget)).toBe(false);
  });
});
