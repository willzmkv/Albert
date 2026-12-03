import React, { useMemo, useState } from 'react';
import { BookmarkPlus, Palette, Redo2, Sliders, Trash2, Undo2 } from 'lucide-react';
import { MogrtControlType, type EnrichedPropertyNode, type RgbaColor01 } from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { PropertyRenderer } from './PropertyRenderer';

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
        <div style={{ fontWeight: 600 }}>Nenhum MOGRT selecionado na Timeline</div>
        <div style={{ fontSize: 11, maxWidth: 280 }}>
          Selecione até 8 clipes MOGRT na sequência ativa do Premiere Pro para editar texto, fontes,
          cores, sliders, duração e aplicar presets ou paletas.
        </div>
      </div>
    );
  }

  return (
    <div className="edit-container">
      <div className="edit-toolbar">
        <div>
          <div style={{ fontWeight: 600 }}>
            {editableClips.length === 1
              ? editableClips[0].clipName
              : `${editableClips.length} MOGRTs selecionados (parâmetros em comum)`}
          </div>
          {(selectionRaw?.truncatedCount ?? 0) > 0 && (
            <div style={{ fontSize: 10, color: '#f5b942' }}>
              Mostrando interseção dos primeiros 8 clipes selecionados.
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="icon-btn" title="Desfazer (Ctrl+Z)" onClick={() => undo()}>
            <Undo2 size={12} />
          </button>
          <button type="button" className="icon-btn" title="Refazer" onClick={() => redo()}>
            <Redo2 size={12} />
          </button>
        </div>
      </div>

      {/* Presets strip */}
      <div className="preset-strip">
        <BookmarkPlus size={13} color="#9b9ba5" />
        <input
          type="text"
          className="prop-input"
          style={{ width: 130 }}
          placeholder="Novo preset..."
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
          Salvar Preset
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
              onClick={() => deletePreset(p.id)}
            >
              <Trash2 size={10} />
            </button>
          </div>
        ))}
      </div>

      {/* Palettes strip */}
      <div className="preset-strip">
        <Palette size={13} color="#9b9ba5" />
        <input
          type="text"
          className="prop-input"
          style={{ width: 130 }}
          placeholder="Nova paleta..."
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
          Salvar Cores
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
            >
              <Trash2 size={10} />
            </button>
          </div>
        ))}
      </div>

      <div className="edit-scroll">
        {propertyTree.map((section) => (
          <PropertyRenderer key={section.id} node={section} />
        ))}
      </div>
    </div>
  );
};
