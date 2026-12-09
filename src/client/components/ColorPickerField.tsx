import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ImagePlus,
  Loader2,
  Palette,
  Pipette,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  SOLID_COLOR_PRESETS,
  clampColorByte,
  hexToRgbBytes,
  hsvToRgb,
  mapNormalizedPointToPixel,
  normalizeHexColor,
  rgbBytesToHex,
  rgbToHsv,
  type HsvColor,
} from '../../shared/colorUtils';
import type { SequenceFramePreviewResult } from '../../shared/types';
import { useI18n } from '../useI18n';
import { isScreenEyedropperSupported, pickScreenColor } from '../screenEyedropper';

/** Set once the browser's screen picker fails at runtime, so later clicks go straight to the frame picker. */
let screenPickBroken = false;

export type ColorPickerMode = 'palette' | 'eyedropper';

interface CapturedFrameInfo {
  dataUrl: string;
  width: number;
  height: number;
  timecode?: string;
}

interface FrameSampleState {
  x: number;
  y: number;
  nx: number;
  ny: number;
  r: number;
  g: number;
  b: number;
  hex: string;
}

const LOUPE_GRID_SIZE = 9;
const LOUPE_CANVAS_PX = 36;

function usePointerRectDrag(onPoint: (nx: number, ny: number) => void) {
  const rectRef = useRef<HTMLDivElement | null>(null);
  const onPointRef = useRef(onPoint);
  onPointRef.current = onPoint;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const emitClientCoords = useCallback((clientX: number, clientY: number) => {
    const el = rectRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    onPointRef.current(nx, ny);
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      cleanupRef.current?.();
      emitClientCoords(e.clientX, e.clientY);

      const handleMove = (ev: PointerEvent) => {
        emitClientCoords(ev.clientX, ev.clientY);
      };
      const handleUp = () => {
        cleanupRef.current?.();
        cleanupRef.current = null;
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleUp);
      cleanupRef.current = () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleUp);
      };
    },
    [emitClientCoords],
  );

  return { rectRef, handlePointerDown };
}

export interface ColorPickerBarProps {
  value: string;
  onChange: (hex: string) => void;
  open: boolean;
  onToggleOpen: () => void;
  onOpenEyedropper?: () => void;
  eyedropperActive?: boolean;
  /** When set, the pipette picks from anywhere on screen; the frame picker stays in the expanded panel. */
  onPickScreen?: () => void;
  screenPickBusy?: boolean;
  ariaLabel?: string;
}

export const ColorPickerBar: React.FC<ColorPickerBarProps> = ({
  value,
  onChange,
  open,
  onToggleOpen,
  onOpenEyedropper,
  eyedropperActive = false,
  onPickScreen,
  screenPickBusy = false,
  ariaLabel,
}) => {
  const { tx } = useI18n();
  const normalizedHex = normalizeHexColor(value) ?? '#000000';
  const [hexDraft, setHexDraft] = useState(normalizedHex.toUpperCase());

  useEffect(() => {
    setHexDraft(normalizedHex.toUpperCase());
  }, [normalizedHex]);

  const commitDraft = () => {
    const valid = normalizeHexColor(hexDraft);
    if (valid) {
      setHexDraft(valid.toUpperCase());
      if (valid !== normalizedHex) onChange(valid);
    } else {
      setHexDraft(normalizedHex.toUpperCase());
    }
  };

  return (
    <div className={`albert-color-bar ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="albert-color-trigger"
        onClick={onToggleOpen}
        aria-expanded={open}
        aria-label={ariaLabel ?? tx('Open color picker', 'Abrir seletor de cor')}
        title={tx('Open color picker', 'Abrir seletor de cor')}
      >
        <span
          className="albert-color-swatch-box"
          style={{ backgroundColor: normalizedHex }}
        />
      </button>
      <input
        type="text"
        className="albert-color-hex-input"
        value={hexDraft}
        maxLength={7}
        spellCheck={false}
        aria-label={tx('Hex color code', 'Código Hex da cor')}
        onChange={(e) => {
          const next = e.target.value;
          setHexDraft(next);
          if (/^#?[0-9a-fA-F]{6}$/.test(next.trim())) {
            const norm = normalizeHexColor(next);
            if (norm && norm !== normalizedHex) {
              onChange(norm);
            }
          }
        }}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitDraft();
          } else if (e.key === 'Escape') {
            setHexDraft(normalizedHex.toUpperCase());
          }
        }}
      />
      {onPickScreen && (
        <button
          type="button"
          className={`albert-color-pipette-btn ${screenPickBusy ? 'active' : ''}`}
          onClick={onPickScreen}
          aria-pressed={screenPickBusy}
          aria-label={tx('Eyedropper: pick from the screen', 'Conta-gotas: pegar da tela')}
          title={tx(
            'Pick a color from anywhere on screen, such as the video in the Program Monitor (Esc cancels)',
            'Pegar uma cor de qualquer lugar da tela, como o vídeo no Program Monitor (Esc cancela)',
          )}
        >
          <Pipette size={12} />
        </button>
      )}
      {!onPickScreen && onOpenEyedropper && (
        <button
          type="button"
          className={`albert-color-pipette-btn ${eyedropperActive ? 'active' : ''}`}
          onClick={onOpenEyedropper}
          aria-pressed={eyedropperActive}
          aria-label={tx('Eyedropper from video frame', 'Conta-gotas do frame do vídeo')}
          title={tx('Pick color from video frame', 'Pegar cor de um frame do vídeo')}
        >
          <Pipette size={12} />
        </button>
      )}
      <button
        type="button"
        className="albert-color-chevron-btn"
        onClick={onToggleOpen}
        aria-expanded={open}
        aria-label={
          open
            ? tx('Close color picker', 'Fechar seletor de cor')
            : tx('Expand color picker', 'Expandir seletor de cor')
        }
        title={
          open
            ? tx('Close color picker', 'Fechar seletor de cor')
            : tx('Expand color picker', 'Expandir seletor de cor')
        }
      >
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
    </div>
  );
};

export interface ColorPickerPanelProps {
  value: string;
  onChange: (hex: string) => void;
  onClose?: () => void;
  presets?: readonly string[];
  mode?: ColorPickerMode;
  onModeChange?: (mode: ColorPickerMode) => void;
  onCaptureFrame?: (stepFrames?: number) => Promise<SequenceFramePreviewResult>;
}

export const ColorPickerPanel: React.FC<ColorPickerPanelProps> = ({
  value,
  onChange,
  onClose,
  presets = SOLID_COLOR_PRESETS,
  mode,
  onModeChange,
  onCaptureFrame,
}) => {
  const { tx } = useI18n();
  const normalizedHex = normalizeHexColor(value) ?? '#000000';
  const rgb = hexToRgbBytes(normalizedHex);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const lastEmittedRef = useRef<string>(normalizedHex);

  const [internalMode, setInternalMode] = useState<ColorPickerMode>('palette');
  const activeMode = mode ?? internalMode;
  const switchMode = useCallback(
    (nextMode: ColorPickerMode) => {
      if (onModeChange) onModeChange(nextMode);
      else setInternalMode(nextMode);
    },
    [onModeChange],
  );

  const [hsv, setHsv] = useState<HsvColor>(() => rgbToHsv(rgb.r, rgb.g, rgb.b));
  const hsvRef = useRef<HsvColor>(hsv);
  hsvRef.current = hsv;

  const [frameInfo, setFrameInfo] = useState<CapturedFrameInfo | null>(null);
  const [capturingFrame, setCapturingFrame] = useState(false);
  const [frameError, setFrameError] = useState<string | null>(null);
  const [hoverSample, setHoverSample] = useState<FrameSampleState | null>(null);

  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureSeqIdRef = useRef(0);
  const didAutoCaptureRef = useRef(false);

  useEffect(() => {
    if (normalizedHex !== lastEmittedRef.current) {
      lastEmittedRef.current = normalizedHex;
      const nextRgb = hexToRgbBytes(normalizedHex);
      const computed = rgbToHsv(nextRgb.r, nextRgb.g, nextRgb.b);
      const nextHsv: HsvColor = {
        h: computed.s === 0 ? hsvRef.current.h : computed.h,
        s: computed.s,
        v: computed.v,
      };
      hsvRef.current = nextHsv;
      setHsv(nextHsv);
    }
  }, [normalizedHex]);

  useEffect(() => {
    panelRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeMode, frameInfo?.dataUrl]);

  const applyHexFromExternalSource = useCallback(
    (hex: string) => {
      const norm = normalizeHexColor(hex);
      if (!norm) return;
      const nextRgb = hexToRgbBytes(norm);
      const nextHsv = rgbToHsv(nextRgb.r, nextRgb.g, nextRgb.b);
      const mergedHsv: HsvColor = {
        h: nextHsv.s === 0 ? hsvRef.current.h : nextHsv.h,
        s: nextHsv.s,
        v: nextHsv.v,
      };
      lastEmittedRef.current = norm;
      hsvRef.current = mergedHsv;
      setHsv(mergedHsv);
      onChange(norm);
    },
    [onChange],
  );

  const commitHsv = useCallback(
    (next: HsvColor) => {
      hsvRef.current = next;
      setHsv(next);
      const nextRgb = hsvToRgb(next.h, next.s, next.v);
      const nextHex = rgbBytesToHex(nextRgb.r, nextRgb.g, nextRgb.b);
      lastEmittedRef.current = nextHex;
      if (nextHex !== normalizedHex) {
        onChange(nextHex);
      }
    },
    [normalizedHex, onChange],
  );

  const handleChannelChange = (channel: 'r' | 'g' | 'b', rawVal: string) => {
    const parsed = clampColorByte(Number(rawVal));
    const nextRgb = { ...rgb, [channel]: parsed };
    applyHexFromExternalSource(rgbBytesToHex(nextRgb.r, nextRgb.g, nextRgb.b));
  };

  const svDrag = usePointerRectDrag((nx, ny) => {
    commitHsv({
      h: hsvRef.current.h,
      s: nx,
      v: 1 - ny,
    });
  });

  const hueDrag = usePointerRectDrag((nx) => {
    const nextHue = Math.min(359.99, Math.max(0, nx * 360));
    commitHsv({
      h: nextHue,
      s: hsvRef.current.s,
      v: hsvRef.current.v,
    });
  });

  const triggerCaptureFrame = useCallback(
    async (stepFrames?: number) => {
      if (!onCaptureFrame) return;
      const reqId = captureSeqIdRef.current + 1;
      captureSeqIdRef.current = reqId;
      setCapturingFrame(true);
      setFrameError(null);
      try {
        const res = await onCaptureFrame(stepFrames);
        if (reqId !== captureSeqIdRef.current) return;
        if (!res.ok || !res.dataUrl) {
          setFrameError(
            res.message ||
              tx(
                'Open a sequence in Premiere Pro to capture a video frame.',
                'Abra uma sequência no Premiere Pro para capturar um frame do vídeo.',
              ),
          );
          return;
        }
        setFrameInfo({
          dataUrl: res.dataUrl,
          width: res.width && res.width > 0 ? res.width : 1920,
          height: res.height && res.height > 0 ? res.height : 1080,
          timecode: res.timecode,
        });
        setHoverSample(null);
      } catch (err) {
        if (reqId !== captureSeqIdRef.current) return;
        setFrameError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === captureSeqIdRef.current) {
          setCapturingFrame(false);
        }
      }
    },
    [onCaptureFrame, tx],
  );

  useEffect(() => {
    if (activeMode !== 'eyedropper') {
      didAutoCaptureRef.current = false;
      return;
    }
    if (!didAutoCaptureRef.current && !frameInfo && !capturingFrame && onCaptureFrame) {
      didAutoCaptureRef.current = true;
      void triggerCaptureFrame();
    }
  }, [activeMode, frameInfo, capturingFrame, onCaptureFrame, triggerCaptureFrame]);

  useEffect(() => {
    if (!frameInfo?.dataUrl || activeMode !== 'eyedropper') return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const natW = Math.max(1, img.naturalWidth || frameInfo.width);
      const natH = Math.max(1, img.naturalHeight || frameInfo.height);
      if (natW !== frameInfo.width || natH !== frameInfo.height) {
        setFrameInfo((prev) =>
          prev && prev.dataUrl === frameInfo.dataUrl ? { ...prev, width: natW, height: natH } : prev,
        );
      }

      const off = document.createElement('canvas');
      off.width = natW;
      off.height = natH;
      const offCtx = off.getContext('2d', { willReadFrequently: true });
      if (offCtx) {
        offCtx.drawImage(img, 0, 0, natW, natH);
        offscreenCanvasRef.current = off;
      }

      const disp = displayCanvasRef.current;
      if (disp) {
        disp.width = natW;
        disp.height = natH;
        const dispCtx = disp.getContext('2d');
        if (dispCtx) {
          dispCtx.clearRect(0, 0, natW, natH);
          dispCtx.drawImage(img, 0, 0, natW, natH);
        }
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        setFrameError(
          tx('Failed to decode captured frame image.', 'Falha ao carregar imagem do frame capturado.'),
        );
      }
    };
    img.src = frameInfo.dataUrl;
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
      // Free the full-frame bitmap (up to 4K) once the eyedropper is left or the frame changes.
      const off = offscreenCanvasRef.current;
      if (off) {
        off.width = 0;
        off.height = 0;
        offscreenCanvasRef.current = null;
      }
    };
    // Width/height only seed the decode; correcting them from the decoded image must not decode the frame again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameInfo?.dataUrl, activeMode, tx]);

  const sampleAtClientPoint = useCallback(
    (clientX: number, clientY: number, commitColor: boolean) => {
      const disp = displayCanvasRef.current;
      const off = offscreenCanvasRef.current;
      if (!disp || !off) return;
      const rect = disp.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const { x, y } = mapNormalizedPointToPixel(nx, ny, off.width, off.height);
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const data = ctx.getImageData(x, y, 1, 1).data;
      const r = data[0];
      const g = data[1];
      const b = data[2];
      const hex = rgbBytesToHex(r, g, b);
      setHoverSample({ x, y, nx, ny, r, g, b, hex });

      const loupe = loupeCanvasRef.current;
      if (loupe) {
        const lCtx = loupe.getContext('2d');
        if (lCtx) {
          const half = Math.floor(LOUPE_GRID_SIZE / 2);
          lCtx.clearRect(0, 0, LOUPE_CANVAS_PX, LOUPE_CANVAS_PX);
          lCtx.imageSmoothingEnabled = false;
          lCtx.drawImage(
            off,
            Math.max(0, Math.min(off.width - LOUPE_GRID_SIZE, x - half)),
            Math.max(0, Math.min(off.height - LOUPE_GRID_SIZE, y - half)),
            Math.min(LOUPE_GRID_SIZE, off.width),
            Math.min(LOUPE_GRID_SIZE, off.height),
            0,
            0,
            LOUPE_CANVAS_PX,
            LOUPE_CANVAS_PX,
          );
        }
      }

      if (commitColor) {
        applyHexFromExternalSource(hex);
      }
    },
    [applyHexFromExternalSource],
  );

  const handleLoadImageFile = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      setFrameError(null);
      setHoverSample(null);
      setFrameInfo({
        dataUrl: reader.result,
        width: 1920,
        height: 1080,
        timecode: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const huePureColor = `hsl(${Math.round(hsv.h)}, 100%, 50%)`;

  return (
    <div
      ref={panelRef}
      className="albert-color-panel"
      role="group"
      aria-label={tx('Color selector', 'Seletor de cor')}
    >
      <div className="albert-color-panel-head">
        <span className="albert-color-panel-title">
          {activeMode === 'eyedropper'
            ? tx('Frame Eyedropper', 'Conta-gotas do Frame')
            : tx('Pick Solid Color', 'Escolher Cor do Sólido')}
        </span>
        <div className="albert-color-panel-meta">
          <button
            type="button"
            className={`albert-color-mode-btn ${activeMode === 'palette' ? 'active' : ''}`}
            onClick={() => switchMode('palette')}
            title={tx('Color palette & sliders', 'Paleta e controles')}
            aria-label={tx('Color palette', 'Paleta de cores')}
          >
            <Palette size={12} />
          </button>
          <button
            type="button"
            className={`albert-color-mode-btn ${activeMode === 'eyedropper' ? 'active' : ''}`}
            onClick={() => switchMode('eyedropper')}
            title={tx('Sample color from video frame', 'Pegar cor de um frame do vídeo')}
            aria-label={tx('Frame eyedropper', 'Conta-gotas do frame')}
          >
            <Pipette size={12} />
          </button>
          <span
            className="albert-color-mini-dot"
            style={{ backgroundColor: normalizedHex }}
          />
          <span className="albert-color-hex-readout">{normalizedHex.toUpperCase()}</span>
          {onClose && (
            <button
              type="button"
              className="albert-color-close-btn"
              onClick={onClose}
              aria-label={tx('Close color picker', 'Fechar seletor de cor')}
              title={tx('Done', 'Concluir')}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {activeMode === 'eyedropper' ? (
        <div className="albert-color-frame-box">
          <div className="albert-color-frame-toolbar">
            {onCaptureFrame && (
              <div className="albert-color-frame-nav">
                <button
                  type="button"
                  className="albert-color-step-btn"
                  disabled={capturingFrame}
                  onClick={() => void triggerCaptureFrame(-5)}
                  title={tx('Back 5 frames', 'Voltar 5 frames')}
                >
                  -5f
                </button>
                <button
                  type="button"
                  className="albert-color-step-btn"
                  disabled={capturingFrame}
                  onClick={() => void triggerCaptureFrame(-1)}
                  title={tx('Previous frame', 'Frame anterior')}
                >
                  <ChevronLeft size={12} />
                  <span>1f</span>
                </button>
                <button
                  type="button"
                  className="albert-color-step-btn is-primary"
                  disabled={capturingFrame}
                  onClick={() => void triggerCaptureFrame(0)}
                  title={tx('Capture frame at Premiere playhead', 'Capturar frame atual da agulha')}
                >
                  {capturingFrame ? (
                    <Loader2 size={11} className="spin" />
                  ) : (
                    <RefreshCw size={11} />
                  )}
                  <span>{tx('Capture Frame', 'Capturar Frame')}</span>
                </button>
                <button
                  type="button"
                  className="albert-color-step-btn"
                  disabled={capturingFrame}
                  onClick={() => void triggerCaptureFrame(1)}
                  title={tx('Next frame', 'Próximo frame')}
                >
                  <span>1f</span>
                  <ChevronRight size={12} />
                </button>
                <button
                  type="button"
                  className="albert-color-step-btn"
                  disabled={capturingFrame}
                  onClick={() => void triggerCaptureFrame(5)}
                  title={tx('Forward 5 frames', 'Avançar 5 frames')}
                >
                  +5f
                </button>
              </div>
            )}

            <button
              type="button"
              className="albert-color-step-btn"
              onClick={() => fileInputRef.current?.click()}
              title={tx('Load reference image file', 'Carregar imagem de referência')}
            >
              <ImagePlus size={11} />
              <span>{tx('Image', 'Imagem')}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleLoadImageFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

          {frameError && (
            <div className="albert-color-frame-error" role="alert">
              <span>{frameError}</span>
            </div>
          )}

          {frameInfo?.dataUrl ? (
            <>
              <div className="albert-color-frame-viewport">
                <div
                  className="albert-color-frame-stage"
                  style={{ aspectRatio: `${frameInfo.width} / ${frameInfo.height}` }}
                >
                  <canvas
                    ref={displayCanvasRef}
                    className="albert-color-frame-canvas"
                    onPointerDown={(e) => {
                      if (e.pointerType === 'mouse' && e.button !== 0) return;
                      e.preventDefault();
                      sampleAtClientPoint(e.clientX, e.clientY, true);
                    }}
                    onPointerMove={(e) => {
                      sampleAtClientPoint(e.clientX, e.clientY, (e.buttons & 1) !== 0);
                    }}
                  />
                  {hoverSample && (
                    <div
                      className="albert-color-frame-crosshair"
                      style={{
                        left: `${hoverSample.nx * 100}%`,
                        top: `${hoverSample.ny * 100}%`,
                      }}
                    />
                  )}
                </div>
              </div>

              <div className="albert-color-frame-status">
                <canvas
                  ref={loupeCanvasRef}
                  width={LOUPE_CANVAS_PX}
                  height={LOUPE_CANVAS_PX}
                  className="albert-color-loupe"
                />
                <div className="albert-color-frame-readout">
                  {hoverSample ? (
                    <>
                      <span
                        className="albert-color-mini-dot"
                        style={{ backgroundColor: hoverSample.hex }}
                      />
                      <span className="albert-color-hex-readout">
                        {hoverSample.hex.toUpperCase()}
                      </span>
                      <span className="albert-color-frame-coords">
                        RGB({hoverSample.r}, {hoverSample.g}, {hoverSample.b})
                      </span>
                    </>
                  ) : (
                    <span className="albert-color-frame-hint">
                      {tx(
                        'Move over the frame and click any pixel to pick the solid color',
                        'Passe o mouse no frame e clique em qualquer pixel para pegar a cor',
                      )}
                    </span>
                  )}
                </div>
                {frameInfo.timecode && (
                  <span className="albert-color-frame-tc">{frameInfo.timecode}</span>
                )}
              </div>
            </>
          ) : (
            <div className="albert-color-frame-empty">
              {capturingFrame ? (
                <span>{tx('Capturing video frame...', 'Capturando frame do vídeo...')}</span>
              ) : (
                <span>
                  {tx(
                    'Click "Capture Frame" to sample the active Premiere timeline frame, or load an image.',
                    'Clique em "Capturar Frame" para pegar a imagem da agulha no Premiere, ou carregue uma imagem.',
                  )}
                </span>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div
            ref={svDrag.rectRef}
            className="albert-color-sv"
            style={{ backgroundColor: huePureColor }}
            role="slider"
            tabIndex={0}
            aria-label={tx('Saturation and brightness', 'Saturação e brilho')}
            aria-valuetext={`${Math.round(hsv.s * 100)}% ${Math.round(hsv.v * 100)}%`}
            onPointerDown={svDrag.handlePointerDown}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.1 : 0.03;
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                commitHsv({ ...hsv, s: Math.min(1, hsv.s + step) });
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                commitHsv({ ...hsv, s: Math.max(0, hsv.s - step) });
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                commitHsv({ ...hsv, v: Math.min(1, hsv.v + step) });
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                commitHsv({ ...hsv, v: Math.max(0, hsv.v - step) });
              }
            }}
          >
            <div className="albert-color-sv-white" />
            <div className="albert-color-sv-black" />
            <div
              className="albert-color-sv-cursor"
              style={{
                left: `${hsv.s * 100}%`,
                top: `${(1 - hsv.v) * 100}%`,
              }}
            />
          </div>

          <div
            ref={hueDrag.rectRef}
            className="albert-color-hue"
            role="slider"
            tabIndex={0}
            aria-label={tx('Hue', 'Matiz')}
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsv.h)}
            onPointerDown={hueDrag.handlePointerDown}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 15 : 5;
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                commitHsv({ ...hsv, h: (hsv.h + step) % 360 });
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                commitHsv({ ...hsv, h: (hsv.h - step + 360) % 360 });
              }
            }}
          >
            <div
              className="albert-color-hue-thumb"
              style={{ left: `${(hsv.h / 360) * 100}%` }}
            />
          </div>

          <div className="albert-color-rgb-row">
            {(['r', 'g', 'b'] as const).map((ch) => (
              <label key={ch} className="albert-color-rgb-cell">
                <span>{ch.toUpperCase()}</span>
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={rgb[ch]}
                  onChange={(e) => handleChannelChange(ch, e.target.value)}
                />
              </label>
            ))}
          </div>

          {presets.length > 0 && (
            <div className="albert-color-presets" role="group" aria-label={tx('Preset colors', 'Cores rápidas')}>
              {presets.map((presetHex) => {
                const norm = normalizeHexColor(presetHex) ?? '#000000';
                const isActive = norm === normalizedHex;
                return (
                  <button
                    key={norm}
                    type="button"
                    className={`albert-color-preset-btn ${isActive ? 'active' : ''}`}
                    style={{ backgroundColor: norm }}
                    title={norm.toUpperCase()}
                    aria-label={norm.toUpperCase()}
                    aria-pressed={isActive}
                    onClick={() => applyHexFromExternalSource(norm)}
                  />
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export interface ColorPickerFieldProps {
  value: string;
  onChange: (hex: string) => void;
  ariaLabel?: string;
  onCaptureFrame?: (stepFrames?: number) => Promise<SequenceFramePreviewResult>;
  /** Pipette picks from the screen (with fallback to the frame picker). Off by default. */
  screenPick?: boolean;
  /**
   * Called when a screen pick starts; returns a check run when it finishes. If it returns false (for
   * example the user selected another clip meanwhile) the picked color is dropped instead of applied.
   */
  captureGuard?: () => () => boolean;
}

export const ColorPickerField: React.FC<ColorPickerFieldProps> = ({
  value,
  onChange,
  ariaLabel,
  onCaptureFrame,
  screenPick = false,
  captureGuard,
}) => {
  const { tx } = useI18n();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ColorPickerMode>('palette');
  const [screenBusy, setScreenBusy] = useState(false);
  const [screenNote, setScreenNote] = useState<string | null>(null);

  const openFramePicker = () => {
    setOpen(true);
    setMode('eyedropper');
  };

  const runScreenPick = async () => {
    if (screenBusy) return;
    setScreenNote(null);
    if (screenPickBroken || !isScreenEyedropperSupported()) {
      openFramePicker();
      return;
    }
    const stillValid = captureGuard ? captureGuard() : () => true;
    setScreenBusy(true);
    const res = await pickScreenColor();
    setScreenBusy(false);
    if (res.status === 'picked') {
      if (stillValid()) {
        onChange(res.hex);
      } else {
        setScreenNote(
          tx(
            'The selection changed while picking; the color was not applied.',
            'A seleção mudou durante a escolha; a cor não foi aplicada.',
          ),
        );
      }
    } else if (res.status === 'failed' || res.status === 'unsupported') {
      // Sticky only when the host truly has no picker; a transient failure (blocked PowerShell, timeout kill,
      // empty output) falls back to the frame picker for this click and tries the screen picker again next time.
      if (res.status === 'unsupported' || /not implemented/i.test(res.error)) screenPickBroken = true;
      setScreenNote(
        tx(
          'Screen picker unavailable here; using the video frame picker.',
          'Conta-gotas de tela indisponível aqui; usando o conta-gotas do frame do vídeo.',
        ),
      );
      openFramePicker();
    }
  };

  return (
    <div className="albert-color-field">
      <ColorPickerBar
        value={value}
        onChange={onChange}
        open={open}
        onToggleOpen={() => {
          setOpen((prev) => {
            const next = !prev;
            if (!next) setMode('palette');
            return next;
          });
        }}
        onOpenEyedropper={openFramePicker}
        eyedropperActive={open && mode === 'eyedropper'}
        onPickScreen={screenPick ? () => void runScreenPick() : undefined}
        screenPickBusy={screenBusy}
        ariaLabel={ariaLabel}
      />
      {screenNote && <div className="albert-color-note">{screenNote}</div>}
      {open && (
        <ColorPickerPanel
          value={value}
          onChange={onChange}
          mode={mode}
          onModeChange={setMode}
          onCaptureFrame={onCaptureFrame}
          onClose={() => {
            setOpen(false);
            setMode('palette');
          }}
        />
      )}
    </div>
  );
};
