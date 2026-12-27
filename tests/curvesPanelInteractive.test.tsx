// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CurvesPanel } from '../src/client/components/CurvesPanel';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import { TICKS_PER_SECOND } from '../src/shared/curvesMath';

const TPF = Math.round(TICKS_PER_SECOND / 30);

const scaleKeyframes = [0, 30, 90].map((frame, i) => ({
  ticks: String(TPF * frame),
  offsetRatio: frame / 90,
  relSeconds: frame / 30,
  value: 90 + i * 35,
  interp: 0,
}));

const clipState = (over: Record<string, unknown> = {}) => ({
  hasSequence: true,
  clipNodeId: 'c1',
  clipName: 'V.mp4',
  trackLabel: 'V1',
  mediaType: 'video',
  durationSeconds: 3,
  fps: 30,
  playheadRatio: 0.5,
  playheadSequenceTimecode: '00:00:01:15',
  sequenceWidth: 1920,
  sequenceHeight: 1080,
  components: [
    {
      componentIndex: 1,
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        { paramIndex: 1, displayName: 'Position', kind: 'point2d', value: [0.5, 0.5], isTimeVarying: false, keyCount: 0 },
        { paramIndex: 3, displayName: 'Scale Height', kind: 'number', value: 120, isTimeVarying: true, keyCount: 3, keyframes: scaleKeyframes },
        { paramIndex: 7, displayName: 'Rotation', kind: 'number', value: 12.5, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 8, displayName: 'Opacity', kind: 'number', value: 80, isTimeVarying: false, keyCount: 0 },
      ],
    },
  ],
  ...over,
});

describe('CurvesPanel interactions', () => {
  let fn: Record<string, ReturnType<typeof vi.fn>>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
    fn = {
      refreshClipEffects: vi.fn(async () => undefined),
      registerClipEffectsSync: vi.fn(() => () => undefined),
      refreshAnimatedProperties: vi.fn(async () => undefined),
      selectTransformForClip: vi.fn(),
      createAdditionalTransformForClip: vi.fn(async () => undefined),
      setCurvesTransformParam: vi.fn(async () => undefined),
      resetCurvesTransformEffect: vi.fn(async () => undefined),
      moveCurvesTransformKeyframe: vi.fn(async () => undefined),
      removeCurvesTransformKeyframe: vi.fn(async () => undefined),
      removeCurvesTransformKeyframes: vi.fn(async () => undefined),
      applyCurveToTransformTargets: vi.fn(async () => undefined),
      clearAppliedCurvesToEndpoints: vi.fn(async () => undefined),
      saveCustomCurvePreset: vi.fn(() => true),
      deleteCustomCurvePreset: vi.fn(),
      previewSegmentOnPremiere: vi.fn(async () => undefined),
      stopPreviewOnPremiere: vi.fn(async () => undefined),
      scrubClipPlayhead: vi.fn(async () => undefined),
      beginEffectsInteraction: vi.fn(),
      endEffectsInteraction: vi.fn(),
      undo: vi.fn(async () => undefined),
      redo: vi.fn(async () => undefined),
    };
    const s = useAlbertStore.getState() as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {
      ...fn,
      activeTab: 'curves',
      curvePresets: [],
      curveMetaByClip: {},
      selectedTransformByClip: { c1: 1 },
      previewingCurveSegment: false,
      applyingEffects: false,
      errorMessage: null,
      clipEffectsState: clipState(),
    };
    prev = {};
    for (const k of Object.keys(patch)) prev[k] = s[k];
    useAlbertStore.setState(patch as never);
  });
  afterEach(() => {
    cleanup();
    useAlbertStore.setState(prev as never);
  });

  const btn = (name: RegExp) => screen.getByRole('button', { name });

  it('applies the chosen preset curve to the selected property and segment', async () => {
    render(<CurvesPanel />);
    fireEvent.click(screen.getByTitle(/^Snappy/));
    fireEvent.click(screen.getByTitle(/^Apply curve to Scale/));
    await vi.waitFor(() => expect(fn.applyCurveToTransformTargets).toHaveBeenCalledTimes(1));
    const arg = fn.applyCurveToTransformTargets.mock.calls[0][0];
    expect(arg).toMatchObject({ clipNodeId: 'c1', componentIndex: 1, curve: [0.22, 1, 0.36, 1] });
    expect(arg.targets).toHaveLength(1);
    expect(arg.targets[0]).toMatchObject({ paramIndex: 3, segmentIndex: 1 });
  });

  it('blocks Apply while another effects operation is running', () => {
    useAlbertStore.setState({ applyingEffects: true });
    render(<CurvesPanel />);
    const apply = document.querySelector('.curves-footer-apply-btn') as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(apply);
    expect(fn.applyCurveToTransformTargets).not.toHaveBeenCalled();
  });

  it('resets the whole Transform effect', async () => {
    render(<CurvesPanel />);
    fireEvent.click(btn(/Reset Transform effect/));
    await vi.waitFor(() => expect(fn.resetCurvesTransformEffect).toHaveBeenCalledWith({ clipNodeId: 'c1', componentIndex: 1 }));
  });

  it('commits a typed value for a property', async () => {
    render(<CurvesPanel />);
    const scale = screen.getByLabelText('Scale') as HTMLInputElement;
    fireEvent.focus(scale);
    fireEvent.change(scale, { target: { value: '150' } });
    fireEvent.keyDown(scale, { key: 'Enter' });
    fireEvent.blur(scale);
    await vi.waitFor(() => expect(fn.setCurvesTransformParam).toHaveBeenCalled());
    const call = fn.setCurvesTransformParam.mock.calls.at(-1)![0];
    expect(call).toEqual({ clipNodeId: 'c1', controlId: 'scale', value: 150 });
  });

  it('ignores text that is not a number', async () => {
    render(<CurvesPanel />);
    const scale = screen.getByLabelText('Scale') as HTMLInputElement;
    fireEvent.focus(scale);
    fireEvent.change(scale, { target: { value: 'abc' } });
    fireEvent.keyDown(scale, { key: 'Enter' });
    fireEvent.blur(scale);
    await new Promise((r) => setTimeout(r, 20));
    expect(fn.setCurvesTransformParam).not.toHaveBeenCalled();
  });

  it('turns a typed pixel position into the normalized position Premiere expects', async () => {
    render(<CurvesPanel />);
    const x = screen.getByLabelText('Position X') as HTMLInputElement;
    fireEvent.focus(x);
    fireEvent.change(x, { target: { value: '480' } });
    fireEvent.keyDown(x, { key: 'Enter' });
    fireEvent.blur(x);
    await vi.waitFor(() => expect(fn.setCurvesTransformParam).toHaveBeenCalled());
    const call = fn.setCurvesTransformParam.mock.calls.at(-1)![0];
    expect(call.controlId).toBe('position');
    expect(call.value[0]).toBeCloseTo(0.25, 5);
    expect(call.value[1]).toBeCloseTo(0.5, 5);
  });

  it('stopwatch: adds a keyframe at the playhead to a static property and turns animation off on an animated one', () => {
    render(<CurvesPanel />);
    fireEvent.click(btn(/Toggle Rotation animation/));
    expect(fn.setCurvesTransformParam).toHaveBeenLastCalledWith({ clipNodeId: 'c1', controlId: 'rotation', toggleKeyframeAtPlayhead: true });
    fireEvent.click(btn(/Toggle Scale animation/));
    expect(fn.setCurvesTransformParam).toHaveBeenLastCalledWith({ clipNodeId: 'c1', controlId: 'scale', setTimeVarying: false });
  });

  it('undo and redo go through the curves history, from buttons and from the keyboard', () => {
    render(<CurvesPanel />);
    fireEvent.click(btn(/^Undo$/));
    fireEvent.click(btn(/^Redo$/));
    expect(fn.undo).toHaveBeenCalledWith({ scope: 'curves' });
    expect(fn.redo).toHaveBeenCalledWith({ scope: 'curves' });
    fn.undo.mockClear();
    fn.redo.mockClear();
    const target = screen.getByLabelText('Scale keyframe 2');
    target.focus();
    fireEvent.keyDown(target, { key: 'z', ctrlKey: true });
    expect(fn.undo).toHaveBeenCalledTimes(1); // once, not once per listener
    fireEvent.keyDown(target, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(fn.redo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(target, { key: 'y', ctrlKey: true });
    expect(fn.redo).toHaveBeenCalledTimes(2);
  });

  it('refresh reloads the clip and its animated properties', () => {
    render(<CurvesPanel />);
    fireEvent.click(btn(/Refresh selected clip data/));
    expect(fn.refreshClipEffects).toHaveBeenCalled();
    expect(fn.refreshAnimatedProperties).toHaveBeenCalled();
  });

  it('deletes a selected keyframe with the Delete key and does nothing without a selection', async () => {
    render(<CurvesPanel />);
    const kf = screen.getByLabelText('Scale keyframe 2');
    kf.focus();
    fireEvent.keyDown(kf, { key: 'Delete' });
    expect(fn.removeCurvesTransformKeyframe).not.toHaveBeenCalled();
    expect(fn.removeCurvesTransformKeyframes).not.toHaveBeenCalled();
    fireEvent.pointerDown(kf, { button: 0, pointerId: 1, clientX: 10, clientY: 10, pointerType: 'mouse' });
    fireEvent.pointerUp(kf, { button: 0, pointerId: 1, clientX: 10, clientY: 10, pointerType: 'mouse' });
    fireEvent.keyDown(kf, { key: 'Delete' });
    await vi.waitFor(() => expect(fn.removeCurvesTransformKeyframe.mock.calls.length + fn.removeCurvesTransformKeyframes.mock.calls.length).toBe(1));
  });

  it('takes the focus when the timeline is pressed, so that Delete works after a box selection', () => {
    render(<CurvesPanel />);
    const root = document.querySelector('.curves-root') as HTMLElement;
    const lane = document.querySelector('.curves-track-lane') as HTMLElement;
    expect(document.activeElement).toBe(document.body);
    fireEvent.pointerDown(lane, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    expect(document.activeElement).toBe(root);
    fireEvent.pointerUp(lane, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
  });

  it('keeps the focus on the panel when a button is pressed, since most turn off while the panel works', () => {
    render(<CurvesPanel />);
    const del = btn(/Delete selected keyframes/);
    fireEvent.pointerDown(del, { button: 0, pointerId: 1 });
    expect(fireEvent.mouseDown(del)).toBe(false); // false: the browser does not move the focus to the button
    expect(document.activeElement).toBe(document.querySelector('.curves-root'));
    expect(fireEvent.mouseDown(screen.getByLabelText('Scale'))).toBe(true);
  });

  it('gives the room of the presets to the graph: small images, then hidden, then back', () => {
    render(<CurvesPanel />);
    const bar = btn(/Size of the curve graph/);
    const view = () => document.querySelector('.curves-presets-section')!.getAttribute('data-view');
    const start = view();
    fireEvent.click(bar);
    expect(view()).toBe('icons');
    expect(screen.getByTitle(/^Snappy/)).toBeTruthy();
    fireEvent.click(bar);
    expect(view()).toBe('hidden');
    expect(screen.queryByTitle(/^Snappy/)).toBeNull();
    fireEvent.click(bar);
    expect(view()).toBe('full');
    fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, clientY: 190 });
    fireEvent.pointerUp(window, { pointerId: 1, clientY: 190 });
    fireEvent.click(bar); // the click that ends a drag changes nothing
    expect(view()).toBe('hidden');
    fireEvent.click(bar);
    expect(view()).toBe(start);
  });

  it('zooms with the wheel without scrolling the panel', () => {
    render(<CurvesPanel />);
    const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    fireEvent(document.querySelector('.curves-lanes-viewport') as HTMLElement, wheel);
    expect(wheel.defaultPrevented).toBe(true);
  });

  it('previews the active segment on Premiere and stops the preview', async () => {
    render(<CurvesPanel />);
    fireEvent.click(screen.getByTitle(/Continuously scrub this segment/));
    await vi.waitFor(() => expect(fn.previewSegmentOnPremiere).toHaveBeenCalledTimes(1));
    const arg = fn.previewSegmentOnPremiere.mock.calls[0][0];
    expect(arg.clipNodeId).toBe('c1');
    expect(arg.startRatio).toBeCloseTo(1 / 3, 3);
    expect(arg.endRatio).toBeCloseTo(1, 3);
  });

  it('stops a running preview instead of starting another', async () => {
    useAlbertStore.setState({ previewingCurveSegment: true });
    render(<CurvesPanel />);
    fireEvent.click(screen.getByTitle(/Stop|scrub this segment/i));
    await vi.waitFor(() => expect(fn.stopPreviewOnPremiere).toHaveBeenCalledTimes(1));
    expect(fn.previewSegmentOnPremiere).not.toHaveBeenCalled();
  });

  it('saves the current curve as a named custom preset and ignores a blank name', () => {
    render(<CurvesPanel />);
    fireEvent.click(screen.getByTitle(/Save current curve as custom preset/));
    const input = screen.getByPlaceholderText(/Name\.\.\.|Nome\.\.\./) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(input.closest('form')!);
    expect(fn.saveCustomCurvePreset).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Minha curva' } });
    fireEvent.submit(input.closest('form')!);
    expect(fn.saveCustomCurvePreset).toHaveBeenCalledWith('Minha curva', [0.42, 0, 0.58, 1]);
  });

  it('shows the empty state without a clip and the audio fallback for an audio clip', () => {
    useAlbertStore.setState({ clipEffectsState: null } as never);
    const first = render(<CurvesPanel />);
    expect(first.container.textContent).toMatch(/Nenhum clipe selecionado|No clip selected/);
    first.unmount();
    useAlbertStore.setState({ clipEffectsState: clipState({ mediaType: 'audio', components: [] }) } as never);
    render(<CurvesPanel />);
    expect(document.body.textContent).toMatch(/Clipe de áudio|Audio clip/);
  });
});
