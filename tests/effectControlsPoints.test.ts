import { describe, expect, it } from 'vitest';
import { isNormalizedFramePoint } from '../src/client/components/effectControlsHelpers';

describe('isNormalizedFramePoint', () => {
  it('treats Motion Position (0) and Anchor Point (5) as 0..1 frame coordinates', () => {
    expect(isNormalizedFramePoint('AE.ADBE Motion', 0, 'point2d')).toBe(true);
    expect(isNormalizedFramePoint('AE.ADBE Motion', 5, 'point2d')).toBe(true);
  });

  it('treats Transform Anchor Point (0) and Position (1) as 0..1 frame coordinates', () => {
    expect(isNormalizedFramePoint('AE.ADBE Geometry2', 0, 'point2d')).toBe(true);
    expect(isNormalizedFramePoint('AE.ADBE Geometry2', 1, 'point2d')).toBe(true);
  });

  it('keeps every other point2d raw (Graphic Parameters Position is a pixel offset, centre = 0,0)', () => {
    // Found live: Graphic Parameters (AE.ADBE Capsule) param 3 "Position" reads [0,0] at centre.
    expect(isNormalizedFramePoint('AE.ADBE Capsule', 3, 'point2d')).toBe(false);
    expect(isNormalizedFramePoint('AE.ADBE Round Corners', 4, 'point2d')).toBe(false);
    expect(isNormalizedFramePoint('AE.ADBE Motion', 1, 'point2d')).toBe(false);
    expect(isNormalizedFramePoint('AE.ADBE Geometry2', 2, 'point2d')).toBe(false);
  });

  it('never applies to non-point params, independent of the UI language', () => {
    expect(isNormalizedFramePoint('AE.ADBE Motion', 0, 'number')).toBe(false);
    expect(isNormalizedFramePoint('AE.ADBE Motion', 5, 'boolean')).toBe(false);
  });
});
