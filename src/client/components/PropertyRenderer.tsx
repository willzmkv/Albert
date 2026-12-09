import React from 'react';
import { ChevronDown, ChevronRight, Type } from 'lucide-react';
import {
  MogrtControlType,
  type EnrichedPropertyNode,
  type RgbaColor01,
  type TextPropertyValue,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import { useI18n } from '../useI18n';
import { valuesEqual } from '../../shared/valuesEqual';
import { ColorPickerField } from './ColorPickerField';
import { PmSelect } from './PremiereMenu';
import { ScrubNumber } from './ScrubNumber';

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

function sliderStep(min: number, max: number): number {
  return max - min <= 5 ? 0.05 : max - min <= 50 ? 0.5 : 1;
}

/** Identity of the clips being edited; a screen pick is dropped if this changes while the picker is open. */
function selectedClipsSignature(): string {
  return (useAlbertStore.getState().selectionRaw?.editableClips ?? []).map((c) => c.clipNodeId).join('|');
}

export const PropertyRenderer: React.FC<{ node: EnrichedPropertyNode }> = ({ node }) => {
  const { tx } = useI18n();
  const [collapsed, setCollapsed] = usePanelState<Record<string, boolean>>('edit.collapsed', {});
  const [openSliders, setOpenSliders] = usePanelState<Record<string, boolean>>('edit.openSliders', {});
  const updatePropertyValue = useAlbertStore((s) => s.updatePropertyValue);
  const resetPropertyValue = useAlbertStore((s) => s.resetPropertyValue);
  const captureSequenceFrameDataUrl = useAlbertStore((s) => s.captureSequenceFrameDataUrl);
  const fonts = useAlbertStore((s) => s.fonts);
  const selectionRaw = useAlbertStore((s) => s.selectionRaw);
  const activeTemplateKey = useAlbertStore((s) => s.activeTemplateKey);
  // node ids are only unique inside one template ("section-controls" exists in every MOGRT)
  const stateKey = `${activeTemplateKey ?? ''}:${node.id}`;

  if (node.kind === 'section' || node.kind === 'group') {
    if (node.children.length === 0) return null;
    const expanded = !collapsed[stateKey];
    return (
      <div className={`pe-group ${node.kind === 'section' ? 'is-section' : 'is-group'}`}>
        <div
          className="pe-group-header"
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={() => setCollapsed((prev) => ({ ...prev, [stateKey]: expanded }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setCollapsed((prev) => ({ ...prev, [stateKey]: expanded }));
            }
          }}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>{node.name}</span>
        </div>
        {expanded && (
          <div className="pe-group-body">
            {node.children.map((ch) => (
              <PropertyRenderer key={ch.id} node={ch} />
            ))}
          </div>
        )}
      </div>
    );
  }

  const atDefault = node.defaultValue === undefined || valuesEqual(node.value, node.defaultValue);
  const resetBtn =
    node.defaultValue !== undefined ? (
      <button
        type="button"
        className="pe-reset"
        disabled={atDefault}
        title={tx('Reset to default', 'Resetar para padrão')}
        aria-label={tx(`Reset ${node.name} to default`, `Resetar ${node.name} para padrão`)}
        onClick={() => void resetPropertyValue(node)}
      >
        {tx('Reset', 'Redefinir')}
      </button>
    ) : (
      <span className="pe-reset-spacer" />
    );

  const sliderOpen = Boolean(openSliders[stateKey]);
  const sliderToggle = (
    <button
      type="button"
      className="pe-twirl"
      aria-expanded={sliderOpen}
      aria-label={tx(`Show slider for ${node.name}`, `Mostrar slider de ${node.name}`)}
      onClick={() => setOpenSliders((prev) => ({ ...prev, [stateKey]: !sliderOpen }))}
    >
      {sliderOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </button>
  );

  if (node.controlType === MogrtControlType.Text && node.value && typeof node.value === 'object') {
    const tv = node.value as TextPropertyValue;
    const toggleVariant = (variant: TextPropertyValue['variant']) =>
      updatePropertyValue(node, 'text', { variant: tv.variant === variant ? 'normal' : variant });
    return (
      <div className="pe-block">
        <div className="pe-row pe-row-title">
          <span className="pe-label" title={node.name}>{node.name}</span>
          <span />
          {resetBtn}
        </div>
        <textarea
          className="pe-textarea"
          rows={2}
          defaultValue={tv.text}
          key={`${node.id}-${tv.text}`}
          onBlur={(e) => {
            if (e.target.value !== tv.text) {
              updatePropertyValue(node, 'text', { text: e.target.value });
            }
          }}
        />
        <div className="pe-text-style">
          {tv.canEditFont && (
            <PmSelect
              className="pe-font-select"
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
          <div className="pe-text-tools">
            {tv.canEditSize && (
              <span className="pe-size">
                <Type size={15} aria-hidden="true" />
                <ScrubNumber
                  value={Math.round(tv.fontSize)}
                  min={4}
                  max={1000}
                  step={1}
                  suffix="px"
                  ariaLabel={tx(`${node.name} font size`, `Tamanho da fonte de ${node.name}`)}
                  onCommit={(n) => updatePropertyValue(node, 'text', { fontSize: n })}
                />
              </span>
            )}
            {tv.canEditStyle && (
              <span className="pe-style-btns">
                <button
                  type="button"
                  className={`pe-style-btn ${tv.bold ? 'active' : ''}`}
                  aria-pressed={tv.bold}
                  title={tx('Bold', 'Negrito')}
                  onClick={() => updatePropertyValue(node, 'text', { bold: !tv.bold })}
                >
                  <b>T</b>
                </button>
                <button
                  type="button"
                  className={`pe-style-btn ${tv.italic ? 'active' : ''}`}
                  aria-pressed={tv.italic}
                  title={tx('Italic', 'Itálico')}
                  onClick={() => updatePropertyValue(node, 'text', { italic: !tv.italic })}
                >
                  <i>T</i>
                </button>
                <button
                  type="button"
                  className={`pe-style-btn ${tv.variant === 'all_caps' ? 'active' : ''}`}
                  aria-pressed={tv.variant === 'all_caps'}
                  title={tx('All caps', 'Tudo em maiúsculas')}
                  onClick={() => toggleVariant('all_caps')}
                >
                  TT
                </button>
                <button
                  type="button"
                  className={`pe-style-btn ${tv.variant === 'small_caps' ? 'active' : ''}`}
                  aria-pressed={tv.variant === 'small_caps'}
                  title={tx('Small caps', 'Versalete')}
                  onClick={() => toggleVariant('small_caps')}
                >
                  T<span className="pe-smallcap">T</span>
                </button>
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Color) {
    const rgb = Array.isArray(node.value) ? (node.value as RgbaColor01) : ([1, 1, 1] as RgbaColor01);
    return (
      <div className="pe-row">
        <span className="pe-label" title={node.name}>{node.name}</span>
        <div className="pe-value pe-value-color">
          <ColorPickerField
            value={rgb01ToHex(rgb)}
            ariaLabel={node.name}
            onChange={(hex) => void updatePropertyValue(node, 'color', hexToRgb01(hex))}
            onCaptureFrame={captureSequenceFrameDataUrl}
            screenPick
            captureGuard={() => {
              const signature = selectedClipsSignature();
              return () => selectedClipsSignature() === signature;
            }}
          />
        </div>
        {resetBtn}
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Checkbox) {
    return (
      <div className="pe-row">
        <span className="pe-label" title={node.name}>{node.name}</span>
        <div className="pe-value">
          <input
            type="checkbox"
            className="pm-check"
            checked={Boolean(node.value)}
            aria-label={node.name}
            onChange={(e) => updatePropertyValue(node, 'plain', e.target.checked)}
          />
        </div>
        {resetBtn}
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Dropdown) {
    const opts = node.options ?? [];
    const currentVal = Math.max(1, Math.round(Number(node.value ?? 1) || 1));
    if (opts.length > 0) {
      const hasCurrent = currentVal >= 1 && currentVal <= opts.length;
      return (
        <div className="pe-row">
          <span className="pe-label" title={node.name}>{node.name}</span>
          <div className="pe-value pe-value-select">
            <PmSelect
              className="pe-select"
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
          {resetBtn}
        </div>
      );
    }
    return (
      <div className="pe-row">
        <span className="pe-label" title={node.name}>
          {node.name} ({tx('option', 'opção')})
        </span>
        <div className="pe-value">
          <ScrubNumber
            value={currentVal}
            min={1}
            step={1}
            ariaLabel={node.name}
            onCommit={(n) => updatePropertyValue(node, 'dropdown', Math.max(1, Math.round(n)))}
          />
        </div>
        {resetBtn}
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
      <div className="pe-block">
        <div className="pe-row">
          <span className="pe-label" title={node.name}>
            {sliderToggle}
            {node.name} (px)
          </span>
          <div className="pe-value pe-value-point">
            <ScrubNumber
              value={px}
              step={1}
              ariaLabel={`${node.name} X`}
              onCommit={(x) => updatePropertyValue(node, 'point2d', [x, py])}
            />
            <span className="pe-point-sep">,</span>
            <ScrubNumber
              value={py}
              step={1}
              ariaLabel={`${node.name} Y`}
              onCommit={(y) => updatePropertyValue(node, 'point2d', [px, y])}
            />
          </div>
          {resetBtn}
        </div>
        {sliderOpen && (
          <>
            <div className="pe-slider-line">
              <span className="pe-axis-tag">X</span>
              <input
                type="range"
                className="pm-slider"
                min={xMin}
                max={xMax}
                step={1}
                value={px}
                onChange={(e) => updatePropertyValue(node, 'point2d', [Number(e.target.value), py])}
              />
            </div>
            <div className="pe-slider-line">
              <span className="pe-axis-tag">Y</span>
              <input
                type="range"
                className="pm-slider"
                min={yMin}
                max={yMax}
                step={1}
                value={py}
                onChange={(e) => updatePropertyValue(node, 'point2d', [px, Number(e.target.value)])}
              />
            </div>
          </>
        )}
      </div>
    );
  }

  if (node.isDuration) {
    const dur = Number(node.value ?? 3);
    const min = node.sliderMin ?? 0.2;
    const max = node.sliderMax ?? 30;
    return (
      <div className="pe-block">
        <div className="pe-row">
          <span className="pe-label" title={node.name}>
            {sliderToggle}
            {node.name} ({tx('sec', 'seg')})
          </span>
          <div className="pe-value">
            <ScrubNumber
              value={dur}
              min={min}
              max={node.sliderMax}
              step={0.1}
              ariaLabel={node.name}
              onCommit={(d) => updatePropertyValue(node, 'duration', d)}
            />
          </div>
          {resetBtn}
        </div>
        {sliderOpen && (
          <div className="pe-slider-line">
            <span className="pe-range-end">{min}</span>
            <input
              type="range"
              className="pm-slider"
              min={min}
              max={max}
              step={0.1}
              value={dur}
              onChange={(e) => updatePropertyValue(node, 'duration', Number(e.target.value))}
            />
            <span className="pe-range-end">{max}</span>
          </div>
        )}
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Slider || node.controlType === MogrtControlType.Angle) {
    const val = Number(node.value ?? 0);
    const min = node.sliderMin ?? (node.controlType === MogrtControlType.Angle ? -360 : 0);
    const max = node.sliderMax ?? (node.controlType === MogrtControlType.Angle ? 360 : 100);
    return (
      <div className="pe-block">
        <div className="pe-row">
          <span className="pe-label" title={node.name}>
            {sliderToggle}
            {node.name}
            {node.controlType === MogrtControlType.Angle ? ' (°)' : ''}
          </span>
          <div className="pe-value">
            <ScrubNumber
              value={val}
              min={node.sliderMin}
              max={node.sliderMax}
              step={sliderStep(min, max)}
              ariaLabel={node.name}
              onCommit={(v) => updatePropertyValue(node, 'plain', v)}
            />
          </div>
          {resetBtn}
        </div>
        {sliderOpen && (
          <div className="pe-slider-line">
            <span className="pe-range-end">{min}</span>
            <input
              type="range"
              className="pm-slider"
              min={min}
              max={max}
              step={sliderStep(min, max)}
              value={val}
              onChange={(e) => updatePropertyValue(node, 'plain', Number(e.target.value))}
            />
            <span className="pe-range-end">{max}</span>
          </div>
        )}
      </div>
    );
  }

  if (node.controlType === MogrtControlType.Media) {
    return (
      <div className="pe-row">
        <span className="pe-label" title={node.name}>{node.name}</span>
        <span className="pe-note">
          {tx(
            'Replace media by dragging into Premiere’s Window / Properties panel.',
            'Substitua a mídia arrastando para o painel Window / Properties do Premiere.',
          )}
        </span>
        <span />
      </div>
    );
  }

  return (
    <div className="pe-row">
      <span className="pe-label" title={node.name}>{node.name}</span>
      <span className="pe-note">{node.comment ?? String(node.value ?? '')}</span>
      <span />
    </div>
  );
};
