import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import {
  MogrtControlType,
  type EnrichedPropertyNode,
  type RgbaColor01,
  type TextPropertyValue,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { useI18n } from '../useI18n';
import { PmSelect } from './PremiereMenu';

function rgb01ToHex(rgb: RgbaColor01): string {
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255))).toString(16).padStart(2, '0');
  return `#${hex(rgb[0])}${hex(rgb[1])}${hex(rgb[2])}`;
}

function hexToRgb01(hex: string): RgbaColor01 {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [1, 1, 1];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

export const PropertyRenderer: React.FC<{ node: EnrichedPropertyNode }> = ({ node }) => {
  const { tx } = useI18n();
  const [expanded, setExpanded] = useState(true);
  const updatePropertyValue = useAlbertStore((s) => s.updatePropertyValue);
  const resetPropertyValue = useAlbertStore((s) => s.resetPropertyValue);
  const fonts = useAlbertStore((s) => s.fonts);
  const selectionRaw = useAlbertStore((s) => s.selectionRaw);

  if (node.kind === 'section' || node.kind === 'group') {
    if (node.children.length === 0) return null;
    return (
      <div className="prop-group">
        <div className="prop-group-header" onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>{node.name}</span>
        </div>
        {expanded && (
          <div className="prop-group-body">
            {node.children.map((ch) => (
              <PropertyRenderer key={ch.id} node={ch} />
            ))}
          </div>
        )}
      </div>
    );
  }

  const resetBtn =
    node.defaultValue !== undefined ? (
      <button
        type="button"
        className="icon-btn"
        style={{ height: 20, padding: '0 5px' }}
        title={tx('Reset to default', 'Resetar para padrão')}
        aria-label={tx(`Reset ${node.name} to default`, `Resetar ${node.name} para padrão`)}
        onClick={() => resetPropertyValue(node)}
      >
        <RotateCcw size={10} />
      </button>
    ) : null;

  if (node.controlType === MogrtControlType.Text && node.value && typeof node.value === 'object') {
    const tv = node.value as TextPropertyValue;
    return (
      <div className="prop-row">
        <div className="prop-row-head">
          <span className="prop-label">{node.name}</span>
          {resetBtn}
        </div>
        <textarea
          className="prop-textarea"
          rows={2}
          defaultValue={tv.text}
          key={`${node.id}-${tv.text}`}
          onBlur={(e) => {
            if (e.target.value !== tv.text) {
              updatePropertyValue(node, 'text', { text: e.target.value });
            }
          }}
        />
        <div className="text-style-bar">
          {tv.canEditFont && (
            <PmSelect
              className="prop-select"
              style={{ flex: 2 }}
              value={tv.fontFamily}
              onChange={(e) => updatePropertyValue(node, 'text', { fontFamily: e.target.value })}
            >
              {!fonts.includes(tv.fontFamily) && tv.fontFamily && (
                <option value={tv.fontFamily}>{tv.fontFamily}</option>
              )}
              {fonts.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </PmSelect>
          )}
          {tv.canEditSize && (
            <input
              type="number"
              className="prop-input num-box"
              value={Math.round(tv.fontSize)}
              min={4}
              max={1000}
              onChange={(e) => {
                const n = parseFloat(e.target.value);
                if (Number.isFinite(n)) updatePropertyValue(node, 'text', { fontSize: n });
              }}
            />
          )}
          {tv.canEditStyle && (
            <>
              <button
                type="button"
                className={`icon-btn ${tv.bold ? 'active' : ''}`}
                onClick={() => updatePropertyValue(node, 'text', { bold: !tv.bold })}
              >
                <b>B</b>
              </button>
              <button
                type="button"
                className={`icon-btn ${tv.italic ? 'active' : ''}`}
                onClick={() => updatePropertyValue(node, 'text', { italic: !tv.italic })}
              >
                <i>I</i>
              </button>
              <PmSelect
                className="prop-select"
                style={{ width: 92 }}
                value={tv.variant}
                onChange={(e) =>
                  updatePropertyValue(node, 'text', {
                    variant: e.target.value as TextPropertyValue['variant'],
                  })
                }
              >
                <option value="normal">Normal</option>
                <option value="all_caps">AA</option>
                <option value="small_caps">Aa</option>
              </PmSelect>
            </>
          )}
        </div>
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Color) {
    const rgb = Array.isArray(node.value) ? (node.value as RgbaColor01) : ([1, 1, 1] as RgbaColor01);
    const hex = rgb01ToHex(rgb);
    return (
      <div className="prop-row">
        <div className="prop-row-head">
          <span className="prop-label">{node.name}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="color"
              value={hex}
              onChange={(e) => updatePropertyValue(node, 'color', hexToRgb01(e.target.value))}
              style={{ width: 30, height: 22, padding: 0, border: 'none', background: 'none' }}
            />
            <span style={{ fontSize: 10, color: '#9b9ba5', fontFamily: 'monospace' }}>{hex}</span>
            {resetBtn}
          </div>
        </div>
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Checkbox) {
    return (
      <div className="prop-row">
        <div className="prop-row-head">
          <label className="toggle-label">
            <input
              type="checkbox"
              checked={Boolean(node.value)}
              onChange={(e) => updatePropertyValue(node, 'plain', e.target.checked)}
            />
            <span>{node.name}</span>
          </label>
          {resetBtn}
        </div>
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Dropdown) {
    const opts = node.options ?? [];
    const currentVal = Math.max(1, Math.round(Number(node.value ?? 1) || 1));
    if (opts.length > 0) {
      const hasCurrent = currentVal >= 1 && currentVal <= opts.length;
      return (
        <div className="prop-row">
          <div className="prop-row-head">
            <span className="prop-label">{node.name}</span>
            {resetBtn}
          </div>
          <PmSelect
            className="prop-select"
            value={currentVal}
            onChange={(e) => updatePropertyValue(node, 'dropdown', Number(e.target.value))}
          >
            {!hasCurrent && (
              <option value={currentVal}>{tx(`Option ${currentVal}`, `Opção ${currentVal}`)}</option>
            )}
            {opts.map((opt, idx) => (
              <option key={idx} value={idx + 1}>
                {opt}
              </option>
            ))}
          </PmSelect>
        </div>
      );
    }
    return (
      <div className="prop-row">
        <div className="prop-row-head">
          <span className="prop-label">{node.name} ({tx('option', 'opção')})</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="number"
              className="prop-input num-box"
              min={1}
              step={1}
              value={currentVal}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (Number.isFinite(n) && n >= 1) updatePropertyValue(node, 'dropdown', n);
              }}
            />
            {resetBtn}
          </div>
        </div>
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Point2D || node.controlType === MogrtControlType.Point2DExt) {
    const pt = Array.isArray(node.value) ? (node.value as [number, number]) : [960, 540];
    const px = Number.isFinite(Number(pt[0])) ? Number(pt[0]) : 0;
    const py = Number.isFinite(Number(pt[1])) ? Number(pt[1]) : 0;
    const refW = node.graphicWidth || selectionRaw?.sequenceWidth || 1920;
    const refH = node.graphicHeight || selectionRaw?.sequenceHeight || 1080;
    const xMin = px < -refW * 0.5 ? Math.floor(px - 200) : -Math.round(refW * 0.5);
    const xMax = px > refW * 1.5 ? Math.ceil(px + 200) : Math.round(refW * 1.5);
    const yMin = py < -refH * 0.5 ? Math.floor(py - 200) : -Math.round(refH * 0.5);
    const yMax = py > refH * 1.5 ? Math.ceil(py + 200) : Math.round(refH * 1.5);

    return (
      <div className="prop-row">
        <div className="prop-row-head">
          <span className="prop-label">{node.name} (px)</span>
          {resetBtn}
        </div>
        <div className="ec-point-wrap" style={{ paddingLeft: 0 }}>
          <div className="ec-point-axis-row">
            <span className="ec-axis-tag">X</span>
            <input
              type="range"
              min={xMin}
              max={xMax}
              step={1}
              value={px}
              onChange={(e) => updatePropertyValue(node, 'point2d', [Number(e.target.value), py])}
            />
            <input
              type="number"
              className="prop-input ec-num-input"
              value={Math.round(px)}
              onChange={(e) => {
                const x = parseFloat(e.target.value);
                if (Number.isFinite(x)) updatePropertyValue(node, 'point2d', [x, py]);
              }}
            />
          </div>
          <div className="ec-point-axis-row">
            <span className="ec-axis-tag">Y</span>
            <input
              type="range"
              min={yMin}
              max={yMax}
              step={1}
              value={py}
              onChange={(e) => updatePropertyValue(node, 'point2d', [px, Number(e.target.value)])}
            />
            <input
              type="number"
              className="prop-input ec-num-input"
              value={Math.round(py)}
              onChange={(e) => {
                const y = parseFloat(e.target.value);
                if (Number.isFinite(y)) updatePropertyValue(node, 'point2d', [px, y]);
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (node.isDuration) {
    const dur = Number(node.value ?? 3);
    return (
      <div className="prop-row">
        <div className="prop-row-head">
          <span className="prop-label">{node.name} ({tx('sec', 'seg')})</span>
          {resetBtn}
        </div>
        <div className="slider-line">
          <input
            type="range"
            min={node.sliderMin ?? 0.2}
            max={node.sliderMax ?? 30}
            step={0.1}
            value={dur}
            onChange={(e) => updatePropertyValue(node, 'duration', Number(e.target.value))}
          />
          <input
            type="number"
            className="prop-input num-box"
            step={0.1}
            min={0.1}
            value={Number(dur.toFixed(2))}
            onChange={(e) => {
              const d = parseFloat(e.target.value);
              if (Number.isFinite(d) && d > 0) updatePropertyValue(node, 'duration', d);
            }}
          />
        </div>
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Slider || node.controlType === MogrtControlType.Angle) {
    const val = Number(node.value ?? 0);
    const min = node.sliderMin ?? (node.controlType === MogrtControlType.Angle ? -360 : 0);
    const max = node.sliderMax ?? (node.controlType === MogrtControlType.Angle ? 360 : 100);
    return (
      <div className="prop-row">
        <div className="prop-row-head">
          <span className="prop-label">
            {node.name}
            {node.controlType === MogrtControlType.Angle ? ' (°)' : ''}
          </span>
          {resetBtn}
        </div>
        <div className="slider-line">
          <input
            type="range"
            min={min}
            max={max}
            step={max - min <= 5 ? 0.05 : max - min <= 50 ? 0.5 : 1}
            value={val}
            onChange={(e) => updatePropertyValue(node, 'plain', Number(e.target.value))}
          />
          <input
            type="number"
            className="prop-input num-box"
            step={0.1}
            value={Number(val.toFixed(2))}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (Number.isFinite(v)) updatePropertyValue(node, 'plain', v);
            }}
          />
        </div>
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Media) {
    return (
      <div className="prop-row">
        <span className="prop-label">{node.name}</span>
        <span style={{ fontSize: 10, color: '#9b9ba5' }}>
          {tx(
            'Replace media by dragging into Premiere’s Window / Properties panel.',
            'Substitua a mídia arrastando para o painel Window / Properties do Premiere.',
          )}
        </span>
      </div>
    );
  }

  return (
    <div className="prop-row">
      <span className="prop-label">{node.name}</span>
      <span style={{ fontSize: 10, color: '#9b9ba5' }}>{node.comment ?? String(node.value ?? '')}</span>
    </div>
  );
};
