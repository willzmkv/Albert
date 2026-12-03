import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Activity, Info, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import {
  CURVE_PRESETS,
  clampX,
  evaluateCurve,
  type CurveTuple,
} from '../../shared/curvesMath';
import { useAlbertStore } from '../state/useAlbertStore';

const SVG_WIDTH = 240;
const SVG_HEIGHT = 240;
const PAD = { top: 28, right: 24, bottom: 28, left: 28 };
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

  const svgRef = useRef<SVGSVGElement | null>(null);
  const previewDotRef = useRef<SVGCircleElement | null>(null);
  const sideBarDotRef = useRef<HTMLDivElement | null>(null);
  const curveRef = useRef<CurveTuple>(curve);
  curveRef.current = curve;

  const properties = animatedPropsState?.properties ?? [];

  // Keep selected property synchronized when clip selection changes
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

  const activeProp = useMemo(() => {
    return (
      properties.find((p) => `${p.componentIndex}:${p.paramIndex}` === selectedPropKey) ??
      properties[0] ??
      null
    );
  }, [properties, selectedPropKey]);

  useEffect(() => {
    if (!activeProp) {
      setSegmentIndex(null);
      return;
    }
    if (segmentIndex !== null && segmentIndex >= activeProp.segments.length) {
      setSegmentIndex(null);
    }
  }, [activeProp, segmentIndex]);

  const scales = useMemo(() => {
    const xScale = d3
      .scaleLinear()
      .domain([0, 1])
      .range([PAD.left, SVG_WIDTH - PAD.right]);
    const yScale = d3
      .scaleLinear()
      .domain(Y_DOMAIN)
      .range([SVG_HEIGHT - PAD.bottom, PAD.top]);
    return { xScale, yScale };
  }, []);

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

  // Attach d3.drag behaviors to the two cubic-bezier control handles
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

  // Live ~1.15s loop animation for preview dot + vertical track indicator
  useEffect(() => {
    let rafId = 0;
    const loopMs = 1150;
    const pauseMs = 250;
    const totalMs = loopMs + pauseMs;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - start) % totalMs;
      const p = Math.min(1, elapsed / loopMs);
      const [x1, y1, x2, y2] = curveRef.current;
      const e = evaluateCurve(x1, y1, x2, y2, p);

      if (previewDotRef.current) {
        previewDotRef.current.setAttribute('cx', String(scales.xScale(p)));
        previewDotRef.current.setAttribute('cy', String(scales.yScale(e)));
      }
      if (sideBarDotRef.current) {
        const yPx = scales.yScale(e);
        sideBarDotRef.current.style.top = `${yPx}px`;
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

  return (
    <div className="curves-container">
      <div className="edit-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Activity size={14} color="#3d8bff" />
          <strong style={{ fontSize: 12 }}>Curves (Bezier Baker)</strong>
          {animatedPropsState?.clipName && (
            <span className="curves-pill">{animatedPropsState.clipName}</span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {curveStatusReadout && (
            <span className="curves-readout" data-testid="curve-readout">
              {curveStatusReadout}
            </span>
          )}
          <button
            type="button"
            className="icon-btn"
            title="Reverter última ação (Cmd/Ctrl+Z)"
            onClick={() => void undo()}
          >
            <RotateCcw size={12} />
            <span>Undo</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Atualizar propriedades animadas do clipe selecionado"
            onClick={() => void refreshAnimatedProperties()}
          >
            <RefreshCw size={12} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="curves-scroll">
        {/* Preset chips */}
        <div className="curves-section">
          <div className="curves-section-head">
            <span className="prop-label">Presets</span>
            <span className="curves-badge">
              {activePresetId === 'custom' ? 'Custom' : CURVE_PRESETS[activePresetId]?.label}
            </span>
          </div>
          <div className="curves-presets-grid">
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
        </div>

        {/* d3 Bezier Graph + Live Vertical Motion Indicator */}
        <div className="curves-editor-row">
          <div className="curves-svg-wrap">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              width={SVG_WIDTH}
              height={SVG_HEIGHT}
              className="curves-svg"
            >
              {/* Unit [0,1]x[0,1] reference box (overshoot allowed above & below) */}
              <rect
                x={unitLeft}
                y={unitTop}
                width={unitRight - unitLeft}
                height={unitBottom - unitTop}
                fill="rgba(255,255,255,0.025)"
                stroke="rgba(255,255,255,0.12)"
                strokeWidth={1}
              />

              {/* Subtle grid lines at 0.25, 0.5, 0.75 */}
              {[0.25, 0.5, 0.75].map((tick) => (
                <g key={tick}>
                  <line
                    x1={scales.xScale(tick)}
                    y1={unitTop}
                    x2={scales.xScale(tick)}
                    y2={unitBottom}
                    stroke="rgba(255,255,255,0.05)"
                    strokeDasharray="2 2"
                  />
                  <line
                    x1={unitLeft}
                    y1={scales.yScale(tick)}
                    x2={unitRight}
                    y2={scales.yScale(tick)}
                    stroke="rgba(255,255,255,0.05)"
                    strokeDasharray="2 2"
                  />
                </g>
              ))}

              {/* Diagonal linear reference */}
              <line
                x1={p0.x}
                y1={p0.y}
                x2={p1.x}
                y2={p1.y}
                stroke="rgba(255,255,255,0.12)"
                strokeDasharray="3 3"
              />

              {/* Tangent lines to draggable handles */}
              <line
                x1={p0.x}
                y1={p0.y}
                x2={c1.x}
                y2={c1.y}
                stroke="#f5b942"
                strokeWidth={1.25}
                opacity={0.75}
              />
              <line
                x1={p1.x}
                y1={p1.y}
                x2={c2.x}
                y2={c2.y}
                stroke="#4cc9b0"
                strokeWidth={1.25}
                opacity={0.75}
              />

              {/* Cubic-bezier path computed with bezier-easing */}
              <path
                d={curvePathD}
                fill="none"
                stroke="#3d8bff"
                strokeWidth={2.4}
                strokeLinecap="round"
              />

              {/* Endpoint anchors */}
              <circle cx={p0.x} cy={p0.y} r={3.5} fill="#ebebef" />
              <circle cx={p1.x} cy={p1.y} r={3.5} fill="#ebebef" />

              {/* Moving live preview dot */}
              <circle
                ref={previewDotRef}
                cx={p0.x}
                cy={p0.y}
                r={4.5}
                fill="#ffffff"
                stroke="#3d8bff"
                strokeWidth={2}
              />

              {/* Draggable bezier control handles (allow y outside [0,1]) */}
              <circle
                className="curve-handle-1 curve-handle"
                cx={c1.x}
                cy={c1.y}
                r={6}
                fill="#f5b942"
                stroke="#141416"
                strokeWidth={1.5}
              />
              <circle
                className="curve-handle-2 curve-handle"
                cx={c2.x}
                cy={c2.y}
                r={6}
                fill="#4cc9b0"
                stroke="#141416"
                strokeWidth={1.5}
              />
            </svg>
          </div>

          {/* Vertical motion rail mirroring overshoot live */}
          <div className="curves-motion-rail" title="Preview vertical do valor interpolado">
            <div
              className="curves-motion-unit-band"
              style={{
                top: `${unitTop}px`,
                height: `${unitBottom - unitTop}px`,
              }}
            />
            <div ref={sideBarDotRef} className="curves-motion-dot" />
          </div>
        </div>

        {/* Numeric Bezier inputs */}
        <div className="curves-coords-grid">
          {(
            [
              ['x1', 0, '#f5b942', 0, 1],
              ['y1', 1, '#f5b942', -1.5, 2.2],
              ['x2', 2, '#4cc9b0', 0, 1],
              ['y2', 3, '#4cc9b0', -1.5, 2.2],
            ] as const
          ).map(([label, idx, color, min, max]) => (
            <label key={label} className="curves-coord-field">
              <span style={{ color, fontWeight: 700, fontSize: 10 }}>{label}</span>
              <input
                type="number"
                step={0.01}
                min={min}
                max={max}
                className="prop-input num-box"
                style={{ width: '100%' }}
                value={formatNum(curve[idx])}
                onChange={(e) => updateCoord(idx, e.target.value)}
              />
            </label>
          ))}
        </div>

        {/* Samples slider (baking density) */}
        <div className="curves-section">
          <div className="prop-row-head">
            <span className="prop-label">Baking density (samples)</span>
            <span className="curves-badge">{samples} samples</span>
          </div>
          <div className="slider-line">
            <input
              type="range"
              min={8}
              max={60}
              step={1}
              value={samples}
              onChange={(e) => setSamples(Number(e.target.value))}
            />
          </div>
        </div>

        {/* Explicit Premiere selection note + Target Property/Scope picker */}
        <div className="curves-section">
          <div className="curves-note">
            <Info size={13} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              O ExtendScript do Premiere não detecta keyframes selecionados manualmente. Selecione
              o <strong>clipe</strong> na timeline e escolha a propriedade e o segmento abaixo:
            </span>
          </div>

          {properties.length === 0 ? (
            <div className="empty-state" style={{ padding: '18px 10px' }}>
              <div style={{ fontWeight: 600 }}>Nenhuma propriedade animada com 2+ keyframes</div>
              <div style={{ fontSize: 11 }}>
                Selecione um clipe na sequência ativa com animação em Posição, Escala, Opacidade ou
                efeito e clique em Refresh.
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="prop-row">
                <span className="prop-label">Propriedade animada</span>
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
              </label>

              <label className="prop-row">
                <span className="prop-label">Escopo (segmentos)</span>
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
                      Segment #{seg.index + 1}: {seg.startTimecode} &rarr; {seg.endTimecode}
                    </option>
                  ))}
                </select>
              </label>

              <div className="curves-actions">
                <button
                  type="button"
                  className="curves-apply-btn"
                  disabled={!activeProp || applying}
                  onClick={() => void handleApply()}
                >
                  <Sparkles size={13} />
                  <span>{applying ? 'Applying...' : 'Apply'}</span>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  disabled={!hasBackup || applying}
                  title="Restaurar keyframes originais antes do último Apply neste segmento"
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
    </div>
  );
};
