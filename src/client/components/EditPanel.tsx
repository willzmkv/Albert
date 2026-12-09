import React, { useMemo, useState } from 'react';
import { BookmarkPlus, ChevronDown, ChevronRight, Palette, Redo2, Sliders, Trash2, Undo2 } from 'lucide-react';
import { MogrtControlType, type EnrichedPropertyNode, type RgbaColor01 } from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import { PropertyRenderer } from './PropertyRenderer';
import { useI18n } from '../useI18n';

function collectColorsFromTree(nodes: EnrichedPropertyNode[]): RgbaColor01[] {
  const out: RgbaColor01[] = [];
  const walk = (arr: EnrichedPropertyNode[]) => {
    for (const n of arr) {
      if (n.controlType === MogrtControlType.Color && Array.isArray(n.value)) {
        out.push(n.value as RgbaColor01);
      }
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

export const EditPanel: React.FC = () => {
  const { tx } = useI18n();
  const selectionRaw = useAlbertStore((s) => s.selectionRaw);
  const propertyTree = useAlbertStore((s) => s.propertyTree);
  const activeTemplateKey = useAlbertStore((s) => s.activeTemplateKey);
  const presets = useAlbertStore((s) => s.presets);
  const palettes = useAlbertStore((s) => s.palettes);
  const saveCurrentPreset = useAlbertStore((s) => s.saveCurrentPreset);
  const applyPreset = useAlbertStore((s) => s.applyPreset);
  const deletePreset = useAlbertStore((s) => s.deletePreset);
  const savePalette = useAlbertStore((s) => s.savePalette);
  const applyPalette = useAlbertStore((s) => s.applyPalette);
  const deletePalette = useAlbertStore((s) => s.deletePalette);
  const undo = useAlbertStore((s) => s.undo);
  const redo = useAlbertStore((s) => s.redo);

  const [presetName, setPresetName] = useState('');
  const [paletteName, setPaletteName] = useState('');
  const [presetsOpen, setPresetsOpen] = usePanelState<boolean>('edit.presetsOpen', true);
  const [palettesOpen, setPalettesOpen] = usePanelState<boolean>('edit.palettesOpen', true);

  const matchingPresets = useMemo(
    () => presets.filter((p) => p.templateKey === activeTemplateKey),
    [presets, activeTemplateKey],
  );
  const currentColors = useMemo(() => collectColorsFromTree(propertyTree), [propertyTree]);

  const editableClips = selectionRaw?.editableClips ?? [];

  if (editableClips.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <Sliders size={28} color="#6e6e78" />
        <div style={{ fontWeight: 600 }}>
          {tx('No MOGRT selected on Timeline', 'Nenhum MOGRT selecionado na Timeline')}
        </div>
        <div style={{ fontSize: 11, maxWidth: 280 }}>
          {tx(
            'Select up to 8 MOGRT clips in the active Premiere Pro sequence to edit text, fonts, colors, sliders, duration, and apply presets or palettes.',
            'Selecione até 8 clipes MOGRT na sequência ativa do Premiere Pro para editar texto, fontes, cores, sliders, duração e aplicar presets ou paletas.',
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="edit-container">
      <div className="edit-clip-bar">
        <div className="edit-clip-info">
          <div className="edit-clip-name">
            <span className="edit-clip-prefix">{tx('Clip:', 'Clipe:')}</span>
            <strong title={editableClips.length === 1 ? editableClips[0].clipName : undefined}>
              {editableClips.length === 1
                ? editableClips[0].clipName
                : tx(
                    `${editableClips.length} MOGRTs selected (shared parameters)`,
                    `${editableClips.length} MOGRTs selecionados (parâmetros em comum)`,
                  )}
            </strong>
          </div>
          {(selectionRaw?.truncatedCount ?? 0) > 0 && (
            <div className="edit-clip-warn">
              {tx(
                'Showing intersection of the first 8 selected clips.',
                'Mostrando interseção dos primeiros 8 clipes selecionados.',
              )}
            </div>
          )}
        </div>

        <div className="edit-clip-actions">
          <button
            type="button"
            className="icon-btn"
            title={tx('Undo (Ctrl+Z)', 'Desfazer (Ctrl+Z)')}
            aria-label={tx('Undo', 'Desfazer')}
            onClick={() => undo()}
          >
            <Undo2 size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={tx('Redo', 'Refazer')}
            aria-label={tx('Redo', 'Refazer')}
            onClick={() => redo()}
          >
            <Redo2 size={12} />
          </button>
        </div>
      </div>

      {/* Presets section */}
      <div
        className="pe-section-bar"
        role="button"
        tabIndex={0}
        aria-expanded={presetsOpen}
        onClick={() => setPresetsOpen(!presetsOpen)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setPresetsOpen(!presetsOpen);
          }
        }}
      >
        {presetsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>Presets</span>
        <span className="pe-section-count">{matchingPresets.length}</span>
      </div>
      {presetsOpen && (
      <div className="preset-strip">
        <BookmarkPlus size={13} color="#9b9ba5" />
        <input
          type="text"
          className="prop-input"
          style={{ width: 130 }}
          placeholder={tx('New preset...', 'Novo preset...')}
          value={presetName}
          onChange={(e) => setPresetName(e.target.value)}
        />
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            if (!presetName.trim()) return;
            saveCurrentPreset(presetName);
            setPresetName('');
          }}
        >
          {tx('Save Preset', 'Salvar Preset')}
        </button>
        {matchingPresets.map((p) => (
          <div key={p.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            <button type="button" className="chip-btn" onClick={() => applyPreset(p)}>
              {p.name}
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ height: 22, padding: '0 4px' }}
              aria-label={tx(`Delete preset ${p.name}`, `Excluir preset ${p.name}`)}
              onClick={() => deletePreset(p.id)}
            >
              <Trash2 size={10} />
            </button>
          </div>
        ))}
      </div>

      )}

      {/* Palettes section */}
      <div
        className="pe-section-bar"
        role="button"
        tabIndex={0}
        aria-expanded={palettesOpen}
        onClick={() => setPalettesOpen(!palettesOpen)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setPalettesOpen(!palettesOpen);
          }
        }}
      >
        {palettesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>{tx('Palettes', 'Paletas')}</span>
        <span className="pe-section-count">{palettes.length}</span>
      </div>
      {palettesOpen && (
      <div className="preset-strip">
        <Palette size={13} color="#9b9ba5" />
        <input
          type="text"
          className="prop-input"
          style={{ width: 130 }}
          placeholder={tx('New palette...', 'Nova paleta...')}
          value={paletteName}
          onChange={(e) => setPaletteName(e.target.value)}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={currentColors.length === 0}
          onClick={() => {
            if (!paletteName.trim() || currentColors.length === 0) return;
            savePalette(paletteName, currentColors);
            setPaletteName('');
          }}
        >
          {tx('Save Colors', 'Salvar Cores')}
        </button>
        {palettes.map((pal) => (
          <div key={pal.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <button
              type="button"
              className="chip-btn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              onClick={() => applyPalette(pal)}
            >
              <span>{pal.name}</span>
              <span className="palette-dots">
                {pal.colors.slice(0, 4).map((c, idx) => (
                  <span
                    key={idx}
                    className="palette-dot"
                    style={{
                      background: `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`,
                    }}
                  />
                ))}
              </span>
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ height: 22, padding: '0 4px' }}
              onClick={() => deletePalette(pal.id)}
              aria-label={tx('Delete palette', 'Excluir paleta')}
              title={tx('Delete palette', 'Excluir paleta')}
            >
              <Trash2 size={10} />
            </button>
          </div>
        ))}
      </div>

      )}

      <div className="edit-scroll">
        {propertyTree.map((section) => (
          <PropertyRenderer key={section.id} node={section} />
        ))}
      </div>
    </div>
  );
};
