import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { HelpCircle, RefreshCw, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  CURVE_PRESETS,
  clampX,
  createCurveEvaluator,
  type CurveTuple,
} from '../../shared/curvesMath';
import { useAlbertStore } from '../state/useAlbertStore';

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
  const applyCurveToProperties = useAlbertStore((s) => s.applyCurveToProperties);
  const resetCurveProperties = useAlbertStore((s) => s.resetCurveProperties);
  const undo = useAlbertStore((s) => s.undo);

  const [curve, setCurve] = useState<CurveTuple>(CURVE_PRESETS.easeInOut.curve);
  const [samples, setSamples] = useState<number>(24);
  const [selectedPropKeys, setSelectedPropKeys] = useState<string[]>([]);
  const [segmentIndex, setSegmentIndex] = useState<number | null>(null);
  const [applying, setApplying] = useState<boolean>(false);
  const [showHelp, setShowHelp] = useState<boolean>(false);

  const [side, setSide] = useState<number>(240);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const previewDotRef = useRef<SVGCircleElement | null>(null);
  const railDotRef = useRef<SVGCircleElement | null>(null);
  const curveRef = useRef<CurveTuple>(curve);
  curveRef.current = curve;
  const curveEvaluator = useMemo(
    () => createCurveEvaluator(curve[0], curve[1], curve[2], curve[3]),
    [curve],
  );
  const evaluatorRef = useRef(curveEvaluator);
  evaluatorRef.current = curveEvaluator;

  const properties = animatedPropsState?.properties ?? [];

  // Keep the curve plot strictly square (1:1 aspect ratio) and proportional to available viewport
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const maxHByViewport =
        typeof window !== 'undefined' && window.innerHeight > 0
          ? Math.round(window.innerHeight * 0.44)
          : 300;
      const next = Math.max(168, Math.min(340, Math.floor(rect.width - 8), maxHByViewport));
      setSide((prev) => (prev === next ? prev : next));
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
      setSelectedPropKeys([]);
      setSegmentIndex(null);
      return;
    }
    const validSet = new Set(properties.map((p) => `${p.componentIndex}:${p.paramIndex}`));
    setSelectedPropKeys((prev) => {
      const kept = prev.filter((k) => validSet.has(k));
      if (kept.length > 0) return kept;
      const first = properties[0];
      return [`${first.componentIndex}:${first.paramIndex}`];
    });
  }, [properties]);

  const selectedProps = useMemo(() => {
    const keySet = new Set(selectedPropKeys);
    const list = properties.filter((p) => keySet.has(`${p.componentIndex}:${p.paramIndex}`));
    return list;
  }, [properties, selectedPropKeys]);

  const activeProp = selectedProps[0] ?? null;

  useEffect(() => {
    if (!activeProp) {
      setSegmentIndex(null);
      return;
    }
    if (segmentIndex !== null && segmentIndex >= activeProp.segments.length) {
      setSegmentIndex(null);
    }
  }, [activeProp, segmentIndex]);

  // Dynamic Y domain: tight [-0.1, 1.1] normally so unit box fills the square; expands for overshoot!
  const yDomain = useMemo<[number, number]>(() => {
    const minY = Math.min(0, curve[1], curve[3]);
    const maxY = Math.max(1, curve[1], curve[3]);
    const lo = minY < -0.02 ? Math.max(-0.85, minY - 0.14) : -0.12;
    const hi = maxY > 1.02 ? Math.min(1.85, maxY + 0.14) : 1.12;
    return [lo, hi];
  }, [curve]);

  const pad = useMemo(() => {
    const small = side < 210;
    return {
      top: small ? 14 : 18,
      right: small ? 22 : 26,
      bottom: small ? 14 : 18,
      left: small ? 14 : 16,
    };
  }, [side]);

  const scales = useMemo(() => {
    const xScale = d3
      .scaleLinear()
      .domain([0, 1])
      .range([pad.left, side - pad.right]);
    const yScale = d3
      .scaleLinear()
      .domain(yDomain)
      .range([side - pad.bottom, pad.top]);
    return { xScale, yScale };
  }, [side, pad, yDomain]);

  const curvePathD = useMemo(() => {
    const pts: Array<[number, number]> = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const e = curveEvaluator(p);
      pts.push([scales.xScale(p), scales.yScale(e)]);
    }
    return d3.line<[number, number]>()(pts) ?? '';
  }, [curveEvaluator, scales]);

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
      const e = evaluatorRef.current(p);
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

  const selectedBackupTargets = useMemo(() => {
    if (!animatedPropsState?.clipNodeId) return [];
    return selectedProps.filter(
      (p) => Boolean(curveBackups[`${animatedPropsState.clipNodeId}:${p.componentIndex}:${p.paramIndex}`]),
    );
  }, [animatedPropsState?.clipNodeId, selectedProps, curveBackups]);
  const hasBackup = selectedBackupTargets.length > 0;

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
    if (selectedProps.length === 0 || applying) return;
    setApplying(true);
    try {
      await applyCurveToProperties({
        targets: selectedProps.map((p) => ({
          componentIndex: p.componentIndex,
          paramIndex: p.paramIndex,
        })),
        segmentIndex,
        curve,
        samples,
      });
    } finally {
      setApplying(false);
    }
  };

  const handleReset = async () => {
    if (selectedBackupTargets.length === 0 || applying) return;
    setApplying(true);
    try {
      await resetCurveProperties(
        selectedBackupTargets.map((p) => ({
          componentIndex: p.componentIndex,
          paramIndex: p.paramIndex,
        })),
      );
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
  const railX = side - Math.max(9, Math.round(pad.right * 0.42));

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
        {/* Centered 1:1 square minimalist curve canvas */}
        <div ref={stageRef} className="curves-min-stage">
          <svg
            ref={svgRef}
            width={side}
            height={side}
            viewBox={`0 0 ${side} ${side}`}
            className="curves-svg"
          >
            {/* 0..1 square reference box */}
            <rect
              x={unitLeft}
              y={unitTop}
              width={Math.max(1, unitRight - unitLeft)}
              height={Math.max(1, unitBottom - unitTop)}
              fill="rgba(255,255,255,0.02)"
              stroke="rgba(255,255,255,0.1)"
              strokeWidth={1}
            />

            {/* Subtle 0.25/0.5/0.75 grid */}
            {[0.25, 0.5, 0.75].map((tick) => (
              <g key={tick}>
                <line
                  x1={scales.xScale(tick)}
                  y1={unitTop}
                  x2={scales.xScale(tick)}
                  y2={unitBottom}
                  stroke="rgba(255,255,255,0.045)"
                />
                <line
                  x1={unitLeft}
                  y1={scales.yScale(tick)}
                  x2={unitRight}
                  y2={scales.yScale(tick)}
                  stroke="rgba(255,255,255,0.045)"
                />
              </g>
            ))}

            {/* Linear reference */}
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
              stroke="rgba(245, 185, 66, 0.75)"
              strokeWidth={1.3}
            />
            <line
              x1={p1.x}
              y1={p1.y}
              x2={c2.x}
              y2={c2.y}
              stroke="rgba(76, 201, 176, 0.75)"
              strokeWidth={1.3}
            />

            {/* Smooth bezier curve */}
            <path
              d={curvePathD}
              fill="none"
              stroke="#3d8bff"
              strokeWidth={2.3}
              strokeLinecap="round"
            />

            {/* Anchor endpoints */}
            <circle cx={p0.x} cy={p0.y} r={3} fill="#b8b8c2" />
            <circle cx={p1.x} cy={p1.y} r={3} fill="#b8b8c2" />

            {/* Moving live preview dot */}
            <circle
              ref={previewDotRef}
              cx={p0.x}
              cy={p0.y}
              r={3.8}
              fill="#ffffff"
              stroke="#3d8bff"
              strokeWidth={1.6}
            />

            {/* Minimalist integrated motion rail */}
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

            {/* Draggable bezier handles */}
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

        {/* Presets */}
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

        {/* Samples slider */}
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

        {/* Target animated property pills + segment scope + Apply/Reset */}
        {properties.length === 0 ? (
          <div className="curves-min-empty">
            <span>Selecione um clipe com 2+ keyframes na timeline</span>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '2px 8px', fontSize: 10 }}
              onClick={() => void refreshAnimatedProperties()}
            >
              Atualizar
            </button>
          </div>
        ) : (
          <div className="curves-min-controls">
            {/* Multi-select property chips (Position, Scale, Opacity...) */}
            <div className="curves-min-presets">
              {properties.map((p) => {
                const key = `${p.componentIndex}:${p.paramIndex}`;
                const active = selectedPropKeys.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    className={`chip-btn ${active ? 'active' : ''}`}
                    title={`${p.componentName} > ${p.displayName} (${p.keyCount} keys) — clique para marcar/desmarcar`}
                    onClick={() => {
                      setSelectedPropKeys((prev) =>
                        prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
                      );
                      setSegmentIndex(null);
                    }}
                  >
                    {p.displayName} ({p.keyCount})
                  </button>
                );
              })}
              {properties.length >= 2 && (
                <button
                  type="button"
                  className={`chip-btn ${selectedProps.length === properties.length ? 'active' : ''}`}
                  title="Selecionar todas as propriedades animadas"
                  onClick={() => {
                    const allKeys = properties.map((p) => `${p.componentIndex}:${p.paramIndex}`);
                    setSelectedPropKeys(
                      selectedProps.length === properties.length ? [allKeys[0]] : allKeys,
                    );
                    setSegmentIndex(null);
                  }}
                >
                  Todas
                </button>
              )}
            </div>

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
                disabled={selectedProps.length === 0 || applying}
                onClick={() => void handleApply()}
              >
                <Sparkles size={13} />
                <span>
                  {applying
                    ? 'Baking...'
                    : selectedProps.length > 1
                      ? `Apply (${selectedProps.length})`
                      : 'Apply'}
                </span>
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={selectedProps.length === 0 || applying}
                title="Desmarcar todas as propriedades selecionadas"
                onClick={() => {
                  setSelectedPropKeys([]);
                  setSegmentIndex(null);
                }}
              >
                <X size={12} />
                <span>Desmarcar</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={!hasBackup || applying}
                title="Restaurar keyframes originais das propriedades selecionadas"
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
