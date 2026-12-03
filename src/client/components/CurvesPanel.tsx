import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { HelpCircle, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import {
  CURVE_PRESETS,
  clampX,
  evaluateCurve,
  type CurveTuple,
} from '../../shared/curvesMath';
import { useAlbertStore } from '../state/useAlbertStore';

const Y_DOMAIN: [number, number] = [-0.55, 1.65];

function clampY(y: number): number {
  return Math.max(-1.5, Math.min(2.2, Number.isFinite(y) ? y : 0));
}

function formatNum(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

function tuplesMatch(a: CurveTuple, b: CurveTuple): boolean {
  return (
    Math.abs(a[0] - b[0]) < 0.005 &&
    Math.abs(a[1] - b[1]) < 0.005 &&
    Math.abs(a[2] - b[2]) < 0.005 &&
    Math.abs(a[3] - b[3]) < 0.005
  );
}

export const CurvesPanel: React.FC = () => {
  const animatedPropsState = useAlbertStore((s) => s.animatedPropsState);
  const curveBackups = useAlbertStore((s) => s.curveBackups);
  const curveStatusReadout = useAlbertStore((s) => s.curveStatusReadout);
  const refreshAnimatedProperties = useAlbertStore((s) => s.refreshAnimatedProperties);
  const applyCurveToProperty = useAlbertStore((s) => s.applyCurveToProperty);
  const resetCurveProperty = useAlbertStore((s) => s.resetCurveProperty);
  const undo = useAlbertStore((s) => s.undo);

  const [curve, setCurve] = useState<CurveTuple>(CURVE_PRESETS.easeInOut.curve);
  const [samples, setSamples] = useState<number>(24);
  const [selectedPropKey, setSelectedPropKey] = useState<string>('');
  const [segmentIndex, setSegmentIndex] = useState<number | null>(null);
  const [applying, setApplying] = useState<boolean>(false);
  const [showHelp, setShowHelp] = useState<boolean>(false);

  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 280, h: 210 });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const previewDotRef = useRef<SVGCircleElement | null>(null);
  const railDotRef = useRef<SVGCircleElement | null>(null);
  const curveRef = useRef<CurveTuple>(curve);
  curveRef.current = curve;

  const properties = animatedPropsState?.properties ?? [];

  // Fluid adaptive sizing following both host CEP window width and height
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const w = Math.max(160, Math.floor(rect.width));
      const maxHByViewport =
        typeof window !== 'undefined' && window.innerHeight > 0
          ? Math.round(window.innerHeight * 0.36)
          : 280;
      const h = Math.max(120, Math.min(280, maxHByViewport, Math.round(w * 0.72)));
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    updateSize();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    if (obs) obs.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      obs?.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  useEffect(() => {
    if (properties.length === 0) {
      setSelectedPropKey('');
      setSegmentIndex(null);
      return;
    }
    const exists = properties.some(
      (p) => `${p.componentIndex}:${p.paramIndex}` === selectedPropKey,
    );
    if (!exists) {
      const first = properties[0];
      setSelectedPropKey(`${first.componentIndex}:${first.paramIndex}`);
      setSegmentIndex(null);
    }
  }, [properties, selectedPropKey]);

  const activeProp = useMemo(
    () =>
      properties.find((p) => `${p.componentIndex}:${p.paramIndex}` === selectedPropKey) ??
      properties[0] ??
      null,
    [properties, selectedPropKey],
  );

  useEffect(() => {
    if (!activeProp) {
      setSegmentIndex(null);
      return;
    }
    if (segmentIndex !== null && segmentIndex >= activeProp.segments.length) {
      setSegmentIndex(null);
    }
  }, [activeProp, segmentIndex]);

  const pad = useMemo(() => {
    const narrow = canvasSize.w < 220;
    return {
      top: narrow ? 18 : 22,
      right: narrow ? 22 : 28,
      bottom: narrow ? 18 : 22,
      left: narrow ? 14 : 18,
    };
  }, [canvasSize.w]);

  const scales = useMemo(() => {
    const xScale = d3
      .scaleLinear()
      .domain([0, 1])
      .range([pad.left, canvasSize.w - pad.right]);
    const yScale = d3
      .scaleLinear()
      .domain(Y_DOMAIN)
      .range([canvasSize.h - pad.bottom, pad.top]);
    return { xScale, yScale };
  }, [canvasSize, pad]);

  const curvePathD = useMemo(() => {
    const [x1, y1, x2, y2] = curve;
    const pts: Array<[number, number]> = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const e = evaluateCurve(x1, y1, x2, y2, p);
      pts.push([scales.xScale(p), scales.yScale(e)]);
    }
    return d3.line<[number, number]>()(pts) ?? '';
  }, [curve, scales]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const svg = d3.select(svgEl);

    const makeDrag = (handleIndex: 1 | 2) =>
      d3
        .drag<SVGCircleElement, unknown>()
        .subject(() => {
          const cur = curveRef.current;
          return {
            x: scales.xScale(handleIndex === 1 ? cur[0] : cur[2]),
            y: scales.yScale(handleIndex === 1 ? cur[1] : cur[3]),
          };
        })
        .on('drag', (event) => {
          const [px, py] = d3.pointer(event, svgEl);
          const nx = Number(clampX(scales.xScale.invert(px)).toFixed(3));
          const ny = Number(clampY(scales.yScale.invert(py)).toFixed(3));
          setCurve((prev) =>
            handleIndex === 1 ? [nx, ny, prev[2], prev[3]] : [prev[0], prev[1], nx, ny],
          );
        });

    const h1 = svg.select<SVGCircleElement>('.curve-handle-1');
    const h2 = svg.select<SVGCircleElement>('.curve-handle-2');
    h1.call(makeDrag(1));
    h2.call(makeDrag(2));

    return () => {
      h1.on('.drag', null);
      h2.on('.drag', null);
    };
  }, [scales]);

  useEffect(() => {
    let rafId = 0;
    const loopMs = 1100;
    const pauseMs = 240;
    const totalMs = loopMs + pauseMs;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - start) % totalMs;
      const p = Math.min(1, elapsed / loopMs);
      const [x1, y1, x2, y2] = curveRef.current;
      const e = evaluateCurve(x1, y1, x2, y2, p);
      const cy = String(scales.yScale(e));

      if (previewDotRef.current) {
        previewDotRef.current.setAttribute('cx', String(scales.xScale(p)));
        previewDotRef.current.setAttribute('cy', cy);
      }
      if (railDotRef.current) {
        railDotRef.current.setAttribute('cy', cy);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [scales]);

  const activeBackupKey =
    animatedPropsState?.clipNodeId && activeProp
      ? `${animatedPropsState.clipNodeId}:${activeProp.componentIndex}:${activeProp.paramIndex}`
      : null;
  const hasBackup = Boolean(activeBackupKey && curveBackups[activeBackupKey]);

  const activePresetId = useMemo(() => {
    for (const preset of Object.values(CURVE_PRESETS)) {
      if (tuplesMatch(curve, preset.curve)) return preset.id;
    }
    return 'custom';
  }, [curve]);

  const updateCoord = (idx: 0 | 1 | 2 | 3, raw: string) => {
    const val = parseFloat(raw);
    if (!Number.isFinite(val)) return;
    setCurve((prev) => {
      const next: CurveTuple = [...prev] as CurveTuple;
      next[idx] = idx === 0 || idx === 2 ? clampX(val) : clampY(val);
      return next;
    });
  };

  const handleApply = async () => {
    if (!activeProp || applying) return;
    setApplying(true);
    try {
      await applyCurveToProperty({
        componentIndex: activeProp.componentIndex,
        paramIndex: activeProp.paramIndex,
        segmentIndex,
        curve,
        samples,
      });
    } finally {
      setApplying(false);
    }
  };

  const handleReset = async () => {
    if (!activeProp || !hasBackup || applying) return;
    setApplying(true);
    try {
      await resetCurveProperty(activeProp.componentIndex, activeProp.paramIndex);
    } finally {
      setApplying(false);
    }
  };

  const p0 = { x: scales.xScale(0), y: scales.yScale(0) };
  const p1 = { x: scales.xScale(1), y: scales.yScale(1) };
  const c1 = { x: scales.xScale(curve[0]), y: scales.yScale(curve[1]) };
  const c2 = { x: scales.xScale(curve[2]), y: scales.yScale(curve[3]) };

  const unitTop = scales.yScale(1);
  const unitBottom = scales.yScale(0);
  const unitLeft = scales.xScale(0);
  const unitRight = scales.xScale(1);
  const railX = canvasSize.w - Math.max(10, Math.round(pad.right * 0.42));

  return (
    <div className="curves-min-root">
      {/* Compact minimal header */}
      <div className="curves-min-header">
        <div className="curves-min-title-group">
          {animatedPropsState?.clipName ? (
            <span className="curves-pill" title={animatedPropsState.clipName}>
              {animatedPropsState.clipName}
            </span>
          ) : (
            <span className="curves-min-muted">Curves</span>
          )}
          {curveStatusReadout && (
            <span className="curves-readout" data-testid="curve-readout">
              {curveStatusReadout}
            </span>
          )}
        </div>
        <div className="curves-min-header-actions">
          <button
            type="button"
            className={`icon-btn ${showHelp ? 'active' : ''}`}
            title="Sobre seleção de keyframes no Premiere"
            onClick={() => setShowHelp((v) => !v)}
          >
            <HelpCircle size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Desfazer (Ctrl/Cmd+Z)"
            onClick={() => void undo()}
          >
            <RotateCcw size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Atualizar propriedades animadas"
            onClick={() => void refreshAnimatedProperties()}
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      {showHelp && (
        <div className="curves-note">
          O ExtendScript do Premiere não identifica keyframes destacados diretamente. Selecione o{' '}
          <strong>clipe</strong> na timeline e escolha a propriedade e o segmento abaixo.
        </div>
      )}

      <div className="curves-min-scroll">
        {/* Adaptive minimalist curve canvas */}
        <div ref={stageRef} className="curves-min-stage">
          <svg
            ref={svgRef}
            width={canvasSize.w}
            height={canvasSize.h}
            viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
            className="curves-svg"
          >
            {/* Clean 0..1 reference box (overshoot allowed above & below) */}
            <rect
              x={unitLeft}
              y={unitTop}
              width={Math.max(1, unitRight - unitLeft)}
              height={Math.max(1, unitBottom - unitTop)}
              fill="rgba(255,255,255,0.018)"
              stroke="rgba(255,255,255,0.09)"
              strokeWidth={1}
            />

            {/* Minimal crosshair at 0.5 */}
            <line
              x1={scales.xScale(0.5)}
              y1={unitTop}
              x2={scales.xScale(0.5)}
              y2={unitBottom}
              stroke="rgba(255,255,255,0.04)"
            />
            <line
              x1={unitLeft}
              y1={scales.yScale(0.5)}
              x2={unitRight}
              y2={scales.yScale(0.5)}
              stroke="rgba(255,255,255,0.04)"
            />

            {/* Linear diagonal */}
            <line
              x1={p0.x}
              y1={p0.y}
              x2={p1.x}
              y2={p1.y}
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="2 3"
            />

            {/* Tangent arms */}
            <line
              x1={p0.x}
              y1={p0.y}
              x2={c1.x}
              y2={c1.y}
              stroke="rgba(245, 185, 66, 0.72)"
              strokeWidth={1.25}
            />
            <line
              x1={p1.x}
              y1={p1.y}
              x2={c2.x}
              y2={c2.y}
              stroke="rgba(76, 201, 176, 0.72)"
              strokeWidth={1.25}
            />

            {/* Bezier curve */}
            <path
              d={curvePathD}
              fill="none"
              stroke="#3d8bff"
              strokeWidth={2.2}
              strokeLinecap="round"
            />

            {/* Endpoint dots */}
            <circle cx={p0.x} cy={p0.y} r={3} fill="#b8b8c2" />
            <circle cx={p1.x} cy={p1.y} r={3} fill="#b8b8c2" />

            {/* Animated preview dot */}
            <circle
              ref={previewDotRef}
              cx={p0.x}
              cy={p0.y}
              r={3.8}
              fill="#ffffff"
              stroke="#3d8bff"
              strokeWidth={1.6}
            />

            {/* Integrated minimalist vertical motion rail inside the same adaptive SVG */}
            <line
              x1={railX}
              y1={unitTop}
              x2={railX}
              y2={unitBottom}
              stroke="rgba(255,255,255,0.14)"
              strokeWidth={2}
              strokeLinecap="round"
            />
            <circle ref={railDotRef} cx={railX} cy={p0.y} r={3.5} fill="#3d8bff" />

            {/* Draggable bezier handles (allow y outside [0,1] for overshoot) */}
            <circle
              className="curve-handle-1 curve-handle"
              cx={c1.x}
              cy={c1.y}
              r={5.5}
              fill="#f5b942"
              stroke="#141416"
              strokeWidth={1.5}
            />
            <circle
              className="curve-handle-2 curve-handle"
              cx={c2.x}
              cy={c2.y}
              r={5.5}
              fill="#4cc9b0"
              stroke="#141416"
              strokeWidth={1.5}
            />
          </svg>
        </div>

        {/* Presets row (fluid wrap) */}
        <div className="curves-min-presets">
          {Object.values(CURVE_PRESETS).map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`chip-btn ${activePresetId === preset.id ? 'active' : ''}`}
              onClick={() => setCurve([...preset.curve] as CurveTuple)}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Compact numeric bezier inputs */}
        <div className="curves-min-coords">
          {(
            [
              ['x1', 0, '#f5b942', 0, 1],
              ['y1', 1, '#f5b942', -1.5, 2.2],
              ['x2', 2, '#4cc9b0', 0, 1],
              ['y2', 3, '#4cc9b0', -1.5, 2.2],
            ] as const
          ).map(([label, idx, color, min, max]) => (
            <label key={label} className="curves-min-coord">
              <span style={{ color, fontWeight: 700, fontSize: 10 }}>{label}</span>
              <input
                type="number"
                step={0.01}
                min={min}
                max={max}
                className="curves-min-num"
                value={formatNum(curve[idx])}
                onChange={(e) => updateCoord(idx, e.target.value)}
              />
            </label>
          ))}
        </div>

        {/* Compact samples slider */}
        <div className="curves-min-samples">
          <span className="prop-label">Samples</span>
          <input
            type="range"
            min={8}
            max={60}
            step={1}
            value={samples}
            onChange={(e) => setSamples(Number(e.target.value))}
          />
          <span className="curves-badge">{samples}</span>
        </div>

        {/* Target Property + Segment + Apply/Reset */}
        {properties.length === 0 ? (
          <div className="curves-min-empty">
            Selecione um clipe com 2+ keyframes na timeline e clique em{' '}
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '2px 6px', fontSize: 10 }}
              onClick={() => void refreshAnimatedProperties()}
            >
              Atualizar
            </button>
          </div>
        ) : (
          <div className="curves-min-controls">
            <select
              className="prop-select"
              value={activeProp ? `${activeProp.componentIndex}:${activeProp.paramIndex}` : ''}
              onChange={(e) => {
                setSelectedPropKey(e.target.value);
                setSegmentIndex(null);
              }}
            >
              {properties.map((p) => {
                const key = `${p.componentIndex}:${p.paramIndex}`;
                return (
                  <option key={key} value={key}>
                    {p.componentName} &rsaquo; {p.displayName} ({p.keyCount} keys)
                  </option>
                );
              })}
            </select>

            <select
              className="prop-select"
              value={segmentIndex === null ? 'all' : String(segmentIndex)}
              onChange={(e) =>
                setSegmentIndex(e.target.value === 'all' ? null : Number(e.target.value))
              }
            >
              <option value="all">
                All segments ({activeProp?.segments.length ?? 0})
              </option>
              {(activeProp?.segments ?? []).map((seg) => (
                <option key={seg.index} value={String(seg.index)}>
                  #{seg.index + 1}: {seg.startTimecode} &rarr; {seg.endTimecode}
                </option>
              ))}
            </select>

            <div className="curves-actions">
              <button
                type="button"
                className="curves-apply-btn"
                disabled={!activeProp || applying}
                onClick={() => void handleApply()}
              >
                <Sparkles size={13} />
                <span>{applying ? 'Baking...' : 'Apply'}</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={!hasBackup || applying}
                title="Restaurar keyframes originais neste segmento"
                onClick={() => void handleReset()}
              >
                <RotateCcw size={12} />
                <span>Reset segment</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
