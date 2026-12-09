// @vitest-environment jsdom
import './domSetup';
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ColorPickerField } from '../src/client/components/ColorPickerField';
import { rgbBytesToHex } from '../src/shared/colorUtils';
import type { SequenceFramePreviewResult } from '../src/shared/types';

// B-12: the frame eyedropper decoded the captured frame again whenever its own corrected size came back, and kept the
// full-frame offscreen bitmap alive after the eyedropper was closed.

const NAT_W = 4;
const NAT_H = 2;

let images: FakeImage[] = [];
let canvases: HTMLCanvasElement[] = [];
let failDecode = false;

class FakeImage {
  naturalWidth = NAT_W;
  naturalHeight = NAT_H;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = '';
  constructor() {
    images.push(this);
  }
  set src(v: string) {
    this._src = v;
    setTimeout(() => (failDecode ? this.onerror?.() : this.onload?.()), 0);
  }
  get src() {
    return this._src;
  }
}

const Host: React.FC<{ onCaptureFrame?: (n?: number) => Promise<SequenceFramePreviewResult>; onColor: (hex: string) => void }> = ({
  onCaptureFrame,
  onColor,
}) => {
  const [value, setValue] = useState('#102030');
  return (
    <ColorPickerField
      value={value}
      ariaLabel="Cor"
      onCaptureFrame={onCaptureFrame}
      onChange={(hex) => {
        setValue(hex);
        onColor(hex);
      }}
    />
  );
};

const ok = (over: Partial<SequenceFramePreviewResult> = {}): SequenceFramePreviewResult => ({
  ok: true,
  dataUrl: 'data:image/png;base64,AAAA',
  width: 1920,
  height: 1080,
  timecode: '00:00:01:00',
  ...over,
});

describe('ColorPickerField frame eyedropper', () => {
  beforeEach(() => {
    images = [];
    canvases = [];
    failDecode = false;
    vi.stubGlobal('Image', FakeImage);
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, opts?: ElementCreationOptions) => {
      const el = origCreate(tag, opts);
      if (tag === 'canvas') canvases.push(el as HTMLCanvasElement);
      return el;
    }) as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      drawImage: vi.fn(),
      clearRect: vi.fn(),
      imageSmoothingEnabled: true,
      // pixel (x, y) has colour (x*40, y*100, 7): the picked hex tells which pixel was read
      getImageData: (x: number, y: number) => ({ data: new Uint8ClampedArray([x * 40, y * 100, 7, 255]) }),
    })) as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 100,
      height: 50,
      right: 100,
      bottom: 50,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const openFramePicker = () => fireEvent.click(screen.getByRole('button', { name: /Conta-gotas do frame do vídeo|Eyedropper from video frame/ }));
  const displayCanvas = () => document.querySelector('canvas.albert-color-frame-canvas') as HTMLCanvasElement;
  const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));

  it('captures the playhead frame when the eyedropper opens and decodes it exactly once', async () => {
    const capture = vi.fn(async () => ok());
    render(<Host onCaptureFrame={capture} onColor={() => undefined} />);
    openFramePicker();
    await waitFor(() => expect(displayCanvas()).toBeTruthy());
    await tick();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(screen.getByText('00:00:01:00')).toBeTruthy();
    // the decoded size (4x2) differs from the reported one (1920x1080): correcting it must not decode again
    expect(images).toHaveLength(1);
    expect(displayCanvas().width).toBe(NAT_W);
    expect(displayCanvas().height).toBe(NAT_H);
    expect((displayCanvas().parentElement as HTMLElement).style.aspectRatio.replace(/\s/g, '')).toBe(`${NAT_W}/${NAT_H}`);
  });

  it('picks the colour of the pixel under the pointer and shows it in the readout', async () => {
    const onColor = vi.fn();
    render(<Host onCaptureFrame={async () => ok()} onColor={onColor} />);
    openFramePicker();
    await waitFor(() => expect(displayCanvas()).toBeTruthy());
    await tick();
    // 75% across, 100% down a 4x2 frame -> pixel (3, 1)
    fireEvent.pointerDown(displayCanvas(), { button: 0, clientX: 75, clientY: 50, pointerType: 'mouse' });
    expect(onColor).toHaveBeenLastCalledWith(rgbBytesToHex(3 * 40, 100, 7));
    expect(screen.getByText(/RGB\(120, 100, 7\)/)).toBeTruthy();
    // hovering without a button only previews
    onColor.mockClear();
    fireEvent.pointerMove(displayCanvas(), { clientX: 0, clientY: 0, buttons: 0 });
    expect(onColor).not.toHaveBeenCalled();
    expect(screen.getByText(/RGB\(0, 0, 7\)/)).toBeTruthy();
    // dragging with the primary button held keeps picking
    fireEvent.pointerMove(displayCanvas(), { clientX: 30, clientY: 10, buttons: 1 });
    expect(onColor).toHaveBeenLastCalledWith(rgbBytesToHex(40, 0, 7));
  });

  it('ignores a right click and clicks outside the frame area clamp to the edge', async () => {
    const onColor = vi.fn();
    render(<Host onCaptureFrame={async () => ok()} onColor={onColor} />);
    openFramePicker();
    await waitFor(() => expect(displayCanvas()).toBeTruthy());
    await tick();
    fireEvent.pointerDown(displayCanvas(), { button: 2, clientX: 10, clientY: 10, pointerType: 'mouse' });
    expect(onColor).not.toHaveBeenCalled();
    fireEvent.pointerDown(displayCanvas(), { button: 0, clientX: 9999, clientY: -50, pointerType: 'mouse' });
    expect(onColor).toHaveBeenLastCalledWith(rgbBytesToHex(3 * 40, 0, 7)); // last column, first row
  });

  it('frees the full-frame bitmap when the eyedropper is left', async () => {
    render(<Host onCaptureFrame={async () => ok()} onColor={() => undefined} />);
    openFramePicker();
    await waitFor(() => expect(displayCanvas()).toBeTruthy());
    await tick();
    const offscreen = canvases.find((c) => c.width === NAT_W && c.height === NAT_H && !c.className);
    expect(offscreen).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Paleta de cores|Color palette/ }));
    expect(offscreen!.width).toBe(0);
    expect(offscreen!.height).toBe(0);
  });

  it('shows the host message when the capture fails and lets a later capture recover', async () => {
    const capture = vi
      .fn<(n?: number) => Promise<SequenceFramePreviewResult>>()
      .mockResolvedValueOnce({ ok: false, message: 'Nenhuma sequência aberta' })
      .mockResolvedValue(ok());
    render(<Host onCaptureFrame={capture} onColor={() => undefined} />);
    openFramePicker();
    expect((await screen.findByRole('alert')).textContent).toContain('Nenhuma sequência aberta');
    expect(images).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Capturar Frame|Capture Frame|Capturar|Capture/i }));
    await waitFor(() => expect(displayCanvas()).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reports an exception from the host and an image that cannot be decoded', async () => {
    const boom = vi.fn(async () => {
      throw new Error('host caiu');
    });
    const first = render(<Host onCaptureFrame={boom} onColor={() => undefined} />);
    openFramePicker();
    expect((await screen.findByRole('alert')).textContent).toContain('host caiu');
    first.unmount();

    failDecode = true;
    render(<Host onCaptureFrame={async () => ok()} onColor={() => undefined} />);
    openFramePicker();
    expect((await screen.findByRole('alert')).textContent).toMatch(/decode|carregar imagem/i);
  });

  it('steps frames with the nav buttons and blocks them while a capture is running', async () => {
    let release!: (r: SequenceFramePreviewResult) => void;
    const capture = vi
      .fn<(n?: number) => Promise<SequenceFramePreviewResult>>()
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
      .mockResolvedValue(ok({ timecode: 'PASSO' }));
    render(<Host onCaptureFrame={capture} onColor={() => undefined} />);
    openFramePicker();
    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    const btn = (title: RegExp) => screen.getByTitle(title) as HTMLButtonElement;
    expect(btn(/Next frame|Próximo frame/).disabled).toBe(true);
    fireEvent.click(btn(/Next frame|Próximo frame/));
    expect(capture).toHaveBeenCalledTimes(1);
    await act(async () => release(ok({ timecode: 'INICIAL' })));
    await waitFor(() => expect(screen.getByText('INICIAL')).toBeTruthy());

    fireEvent.click(btn(/Forward 5 frames|Avançar 5 frames/));
    await waitFor(() => expect(capture).toHaveBeenLastCalledWith(5));
    await waitFor(() => expect(screen.getByText('PASSO')).toBeTruthy());
    fireEvent.click(btn(/Previous frame|Frame anterior/));
    await waitFor(() => expect(capture).toHaveBeenLastCalledWith(-1));
  });
});
