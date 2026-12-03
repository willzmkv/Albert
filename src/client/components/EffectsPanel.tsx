import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderOpen,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { flattenCatalogEffects } from '../../shared/effectsUtils';
import type {
  ClipEffectComponentInfo,
  ClipEffectParamInfo,
  EffectStackPreset,
  InstalledEffectCategory,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';

type EffectsSubView = 'presets' | 'catalog' | 'controls';
type KindFilter = 'all' | InstalledEffectCategory | 'favorites';

function rgba255ToHex(rgba?: [number, number, number, number]): string {
  if (!rgba) return '#ffffff';
  const r = Math.max(0, Math.min(255, Math.round(rgba[1]))).toString(16).padStart(2, '0');
  const g = Math.max(0, Math.min(255, Math.round(rgba[2]))).toString(16).padStart(2, '0');
  const b = Math.max(0, Math.min(255, Math.round(rgba[3]))).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

function hexToRgba255(hex: string, alpha = 255): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return [alpha, r, g, b];
}

export const EffectsPanel: React.FC = () => {
  const effectsCatalog = useAlbertStore((s) => s.effectsCatalog);
  const clipEffectsState = useAlbertStore((s) => s.clipEffectsState);
  const albertEffectPresets = useAlbertStore((s) => s.albertEffectPresets);
  const premiereEffectPresets = useAlbertStore((s) => s.premiereEffectPresets);
  const favoriteEffects = useAlbertStore((s) => s.favoriteEffects);
  const effectsStatusNote = useAlbertStore((s) => s.effectsStatusNote);
  const effectsError = useAlbertStore((s) => s.effectsError);

  const refreshEffectsCatalog = useAlbertStore((s) => s.refreshEffectsCatalog);
  const clearEffectsError = useAlbertStore((s) => s.clearEffectsError);
  const refreshClipEffects = useAlbertStore((s) => s.refreshClipEffects);
  const refreshEffectPresets = useAlbertStore((s) => s.refreshEffectPresets);
  const applyInstalledEffect = useAlbertStore((s) => s.applyInstalledEffect);
  const setClipEffectParam = useAlbertStore((s) => s.setClipEffectParam);
  const saveMultiEffectPreset = useAlbertStore((s) => s.saveMultiEffectPreset);
  const applyEffectStackPreset = useAlbertStore((s) => s.applyEffectStackPreset);
  const deleteEffectPreset = useAlbertStore((s) => s.deleteEffectPreset);
  const toggleFavoriteEffect = useAlbertStore((s) => s.toggleFavoriteEffect);
  const importPrfpsetFile = useAlbertStore((s) => s.importPrfpsetFile);
  const setActiveTab = useAlbertStore((s) => s.setActiveTab);

  const [subView, setSubView] = useState<EffectsSubView>('presets');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [catalogQuery, setCatalogQuery] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(120);

  const [presetSourceFilter, setPresetSourceFilter] = useState<'all' | 'albert' | 'prfpset'>('all');
  const [presetFolderFilter, setPresetFolderFilter] = useState<string>('all');
  const [presetQuery, setPresetQuery] = useState<string>('');
  const [presetLimit, setPresetLimit] = useState<number>(120);

  const [expandedCompIndices, setExpandedCompIndices] = useState<Record<number, boolean>>({});
  const [selectedForStack, setSelectedForStack] = useState<Record<number, boolean>>({});
  const [stackPresetName, setStackPresetName] = useState<string>('');

  const allCatalog = useMemo(() => flattenCatalogEffects(effectsCatalog), [effectsCatalog]);

  const vendorOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of allCatalog) set.add(item.vendor);
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [allCatalog]);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return allCatalog.filter((entry) => {
      if (kindFilter === 'favorites') {
        if (!favoriteEffects.has(entry.key)) return false;
      } else if (kindFilter !== 'all' && entry.kind !== kindFilter) {
        return false;
      }
      if (vendorFilter !== 'all' && entry.vendor !== vendorFilter) return false;
      if (q && !entry.name.toLowerCase().includes(q) && !entry.vendor.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allCatalog, kindFilter, vendorFilter, catalogQuery, favoriteEffects]);

  const combinedPresets = useMemo<EffectStackPreset[]>(() => {
    return [...albertEffectPresets, ...premiereEffectPresets];
  }, [albertEffectPresets, premiereEffectPresets]);

  const presetFolders = useMemo(() => {
    const set = new Set<string>();
    for (const p of combinedPresets) set.add(p.folderPath || 'Outros');
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [combinedPresets]);

  const filteredPresets = useMemo(() => {
    const q = presetQuery.trim().toLowerCase();
    return combinedPresets.filter((p) => {
      if (presetSourceFilter !== 'all' && p.source !== presetSourceFilter) return false;
      if (presetFolderFilter !== 'all' && p.folderPath !== presetFolderFilter) return false;
      if (q) {
        const compNames = p.components.map((c) => `${c.displayName} ${c.matchName}`).join(' ');
        const hay = `${p.name} ${p.folderPath} ${compNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [combinedPresets, presetSourceFilter, presetFolderFilter, presetQuery]);

  const lastClipIdRef = useRef<string | null>(null);

  // Reset expanded/selected effects when switching timeline clips; preserve user toggles on same clip
  useEffect(() => {
    const comps = clipEffectsState?.components ?? [];
    const nextSel: Record<number, boolean> = {};
    const nextExp: Record<number, boolean> = {};
    for (const c of comps) {
      if (!c.isIntrinsic) {
        nextSel[c.componentIndex] = true;
        nextExp[c.componentIndex] = true;
      }
    }
    const currentClipId = clipEffectsState?.clipNodeId ?? null;
    const clipChanged = lastClipIdRef.current !== currentClipId;
    if (clipChanged) {
      lastClipIdRef.current = currentClipId;
    }
    setSelectedForStack(nextSel);
    setExpandedCompIndices((prev) => (clipChanged ? nextExp : { ...nextExp, ...prev }));
  }, [clipEffectsState?.clipNodeId, clipEffectsState?.components.length]);

  const selectedStackIndices = useMemo(
    () =>
      Object.entries(selectedForStack)
        .filter(([, checked]) => checked)
        .map(([idx]) => Number(idx))
        .sort((a, b) => a - b),
    [selectedForStack],
  );

  const handleSaveStack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stackPresetName.trim() || selectedStackIndices.length === 0) return;
    const ok = await saveMultiEffectPreset(stackPresetName, selectedStackIndices);
    if (ok) {
      setStackPresetName('');
    }
  };

  const handleRefreshAll = async () => {
    await refreshEffectsCatalog();
    await refreshClipEffects();
    refreshEffectPresets();
  };

  const toggleExpanded = (idx: number) => {
    setExpandedCompIndices((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const toggleCheckedForStack = (idx: number) => {
    setSelectedForStack((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const components = clipEffectsState?.components ?? [];

  return (
    <div className="effects-container">
      {/* Top Toolbar */}
      <div className="edit-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Wand2 size={14} color="#3d8bff" />
          <strong style={{ fontSize: 12 }}>Effects &amp; Plug-ins</strong>
          {clipEffectsState?.clipName && (
            <span className="curves-pill">{clipEffectsState.clipName}</span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="icon-btn"
            title="Importar arquivo .prfpset adicional"
            onClick={() => void importPrfpsetFile()}
          >
            <FolderOpen size={12} />
            <span>Importar .prfpset</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Recarregar efeitos do Premiere, clipes e presets"
            onClick={() => void handleRefreshAll()}
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="effects-subtabs">
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'presets' ? 'active' : ''}`}
          onClick={() => setSubView('presets')}
        >
          <Layers size={12} />
          <span>Presets ({combinedPresets.length})</span>
        </button>
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'catalog' ? 'active' : ''}`}
          onClick={() => setSubView('catalog')}
        >
          <Sparkles size={12} />
          <span>Efeitos ({allCatalog.length})</span>
        </button>
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'controls' ? 'active' : ''}`}
          onClick={() => setSubView('controls')}
        >
          <Wand2 size={12} />
          <span>Effect Controls ({components.length})</span>
        </button>
      </div>

      {effectsError && (
        <div className="effects-error-banner">
          <span>{effectsError}</span>
          <button
            type="button"
            className="effects-error-close"
            onClick={clearEffectsError}
            aria-label="Fechar erro"
          >
            <X size={12} />
          </button>
        </div>
      )}
      {effectsStatusNote && <div className="effects-status-banner">{effectsStatusNote}</div>}

      {/* SUBVIEW 1: CATALOG (All native + third-party plugins) */}
      {subView === 'catalog' && (
        <div className="effects-body">
          <div className="effects-filters">
            <div className="search-box">
              <Search size={12} color="#9b9ba5" />
              <input
                type="text"
                value={catalogQuery}
                onChange={(e) => {
                  setCatalogQuery(e.target.value);
                  setVisibleLimit(120);
                }}
                placeholder="Buscar Sapphire, BCC, Universe, Lumetri, VST..."
              />
            </div>

            <div className="chip-group" style={{ flexWrap: 'wrap' }}>
              {(
                [
                  ['all', 'Todos'],
                  ['videoEffect', 'Vídeo'],
                  ['audioEffect', 'Áudio'],
                  ['videoTransition', 'Trans. Vídeo'],
                  ['audioTransition', 'Trans. Áudio'],
                  ['favorites', '★ Favoritos'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`chip-btn ${kindFilter === id ? 'active' : ''}`}
                  onClick={() => {
                    setKindFilter(id);
                    setVisibleLimit(120);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              className="prop-select"
              value={vendorFilter}
              onChange={(e) => {
                setVendorFilter(e.target.value);
                setVisibleLimit(120);
              }}
            >
              <option value="all">Todos os fabricantes / pacotes ({allCatalog.length})</option>
              {vendorOptions
                .filter((v) => v !== 'all')
                .map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
            </select>
          </div>

          <div className="effects-scroll">
            {filteredCatalog.length === 0 ? (
              <div className="empty-state">
                <div style={{ fontWeight: 600 }}>Nenhum efeito carregado</div>
                <div style={{ fontSize: 11 }}>
                  {allCatalog.length === 0
                    ? 'Abra o painel dentro do Premiere Pro e clique em Refresh para ler todos os efeitos e plug-ins.'
                    : 'Nenhum efeito corresponde aos filtros atuais.'}
                </div>
              </div>
            ) : (
              <>
                <div className="effects-list">
                  {filteredCatalog.slice(0, visibleLimit).map((item) => {
                    const isFav = favoriteEffects.has(item.key);
                    return (
                      <div key={item.key} className="effects-row-card">
                        <button
                          type="button"
                          className={`effects-fav-btn ${isFav ? 'active' : ''}`}
                          title="Favoritar efeito"
                          onClick={() => toggleFavoriteEffect(item.key)}
                        >
                          <Star size={12} fill={isFav ? 'currentColor' : 'none'} />
                        </button>
                        <div className="effects-row-meta">
                          <div className="effects-row-title">{item.name}</div>
                          <div className="effects-row-sub">
                            {item.vendor} · {item.kind}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="effects-apply-chip"
                          title="Aplicar no(s) clipe(s) selecionado(s)"
                          onClick={() => void applyInstalledEffect(item.name, item.kind)}
                        >
                          <Plus size={12} />
                          <span>Aplicar</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
                {filteredCatalog.length > visibleLimit && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={() => setVisibleLimit((n) => n + 120)}
                  >
                    Mostrar mais ({filteredCatalog.length - visibleLimit} restantes)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 2: PRESETS (User .prfpset from Premiere + Albert Multi-Effect Stacks) */}
      {subView === 'presets' && (
        <div className="effects-body">
          <div className="effects-filters">
            <div className="search-box">
              <Search size={12} color="#9b9ba5" />
              <input
                type="text"
                value={presetQuery}
                onChange={(e) => {
                  setPresetQuery(e.target.value);
                  setPresetLimit(120);
                }}
                placeholder="Buscar presets (.prfpset do Premiere ou Albert)..."
              />
            </div>

            <div className="chip-group" style={{ flexWrap: 'wrap' }}>
              {(
                [
                  ['all', `Todos (${combinedPresets.length})`],
                  ['albert', `Albert Stacks (${albertEffectPresets.length})`],
                  ['prfpset', `Premiere .prfpset (${premiereEffectPresets.length})`],
                ] as const
              ).map(([src, label]) => (
                <button
                  key={src}
                  type="button"
                  className={`chip-btn ${presetSourceFilter === src ? 'active' : ''}`}
                  onClick={() => setPresetSourceFilter(src)}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              className="prop-select"
              value={presetFolderFilter}
              onChange={(e) => setPresetFolderFilter(e.target.value)}
            >
              <option value="all">Todas as pastas de presets</option>
              {presetFolders
                .filter((f) => f !== 'all')
                .map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
            </select>
          </div>

          <div className="effects-scroll">
            {filteredPresets.length === 0 ? (
              <div className="empty-state">
                <div style={{ fontWeight: 600 }}>Nenhum preset encontrado</div>
                <div style={{ fontSize: 11 }}>
                  Vá em <strong>Effect Controls</strong> para salvar múltiplos efeitos aplicados como um
                  único preset, ou clique em <strong>Importar .prfpset</strong>.
                </div>
              </div>
            ) : (
              <>
                <div className="effects-list">
                  {filteredPresets.slice(0, presetLimit).map((preset) => (
                    <div key={preset.id} className="effects-row-card">
                      <div className="effects-row-meta">
                        <div className="effects-row-title">
                          <span>{preset.name}</span>
                          <span
                            className={`effects-source-badge ${preset.source}`}
                          >
                            {preset.source === 'albert' ? 'Albert Stack' : '.prfpset'}
                          </span>
                        </div>
                        <div className="effects-row-sub">
                          {preset.folderPath} · {preset.components.length} efeito(s):{' '}
                          {preset.components.map((c) => c.displayName).join(' + ')}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <button
                          type="button"
                          className="effects-apply-chip"
                          title="Aplicar todos os efeitos deste preset no clipe selecionado"
                          onClick={() => void applyEffectStackPreset(preset)}
                        >
                          <Sparkles size={11} />
                          <span>Aplicar</span>
                        </button>
                        {preset.source === 'albert' && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Excluir preset Albert"
                            onClick={() => deleteEffectPreset(preset.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {filteredPresets.length > presetLimit && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={() => setPresetLimit((n) => n + 120)}
                  >
                    Mostrar mais ({filteredPresets.length - presetLimit} restantes)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 3: EFFECT CONTROLS + SAVE MULTIPLE EFFECTS AS PRESET */}
      {subView === 'controls' && (
        <div className="effects-body">
          {!clipEffectsState?.clipNodeId ? (
            <div className="empty-state" style={{ flex: 1 }}>
              <Wand2 size={28} color="#6e6e78" />
              <div style={{ fontWeight: 600 }}>Nenhum clipe selecionado na Timeline</div>
              <div style={{ fontSize: 11, maxWidth: 280 }}>
                Selecione um clipe de vídeo ou áudio na sequência ativa para visualizar/editar seus
                parâmetros de Effect Controls e salvar múltiplos efeitos como um único preset.
              </div>
            </div>
          ) : (
            <div className="effects-scroll">
              {/* Save multiple applied effects into one stack preset */}
              <form className="effects-stack-box" onSubmit={handleSaveStack}>
                <div className="curves-section-head">
                  <span style={{ fontWeight: 600, fontSize: 11 }}>
                    Salvar múltiplos efeitos como 1 Preset ({selectedStackIndices.length} selecionado(s))
                  </span>
                  <span className="curves-badge">Marque os efeitos abaixo</span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    className="prop-input"
                    value={stackPresetName}
                    placeholder="Nome do preset combo (ex.: Look Glow + Blur)"
                    onChange={(e) => setStackPresetName(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="curves-apply-btn"
                    style={{ flex: '0 0 auto', padding: '0 10px' }}
                    disabled={!stackPresetName.trim() || selectedStackIndices.length === 0}
                  >
                    <BookmarkPlus size={12} />
                    <span>Salvar ({selectedStackIndices.length})</span>
                  </button>
                </div>
              </form>

              {components.map((comp) => (
                <EffectComponentCard
                  key={`${comp.componentIndex}:${comp.matchName}`}
                  clipNodeId={clipEffectsState.clipNodeId!}
                  component={comp}
                  expanded={Boolean(expandedCompIndices[comp.componentIndex])}
                  checkedForStack={Boolean(selectedForStack[comp.componentIndex])}
                  onToggleExpanded={() => toggleExpanded(comp.componentIndex)}
                  onToggleChecked={() => toggleCheckedForStack(comp.componentIndex)}
                  onUpdateParam={setClipEffectParam}
                  onOpenCurves={() => setActiveTab('curves')}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface EffectComponentCardProps {
  clipNodeId: string;
  component: ClipEffectComponentInfo;
  expanded: boolean;
  checkedForStack: boolean;
  onToggleExpanded: () => void;
  onToggleChecked: () => void;
  onUpdateParam: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    value?: unknown;
    colorValue?: number[];
    setTimeVarying?: boolean;
  }) => Promise<void>;
  onOpenCurves: () => void;
}

const EffectComponentCard: React.FC<EffectComponentCardProps> = ({
  clipNodeId,
  component,
  expanded,
  checkedForStack,
  onToggleExpanded,
  onToggleChecked,
  onUpdateParam,
  onOpenCurves,
}) => {
  return (
    <div className="prop-group">
      <div className="prop-group-header" style={{ justifyContent: 'space-between' }}>
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, cursor: 'pointer' }}
          onClick={onToggleExpanded}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>{component.displayName}</span>
          {component.isIntrinsic && <span className="curves-pill">Nativo</span>}
        </div>
        <label
          className="effects-stack-check"
          title="Incluir este efeito ao salvar preset combinado"
          onClick={(e) => e.stopPropagation()}
        >
          <input type="checkbox" checked={checkedForStack} onChange={onToggleChecked} />
          <Check size={10} />
        </label>
      </div>

      {expanded && (
        <div className="prop-group-body">
          {component.properties.length === 0 ? (
            <div style={{ fontSize: 11, color: '#9b9ba5' }}>
              Nenhum parâmetro exposto pelo host. Use a UI nativa do plugin no Premiere se houver.
            </div>
          ) : (
            component.properties.map((param) => (
              <EffectParamControl
                key={param.paramIndex}
                clipNodeId={clipNodeId}
                componentIndex={component.componentIndex}
                param={param}
                onUpdateParam={onUpdateParam}
                onOpenCurves={onOpenCurves}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};

interface EffectParamControlProps {
  clipNodeId: string;
  componentIndex: number;
  param: ClipEffectParamInfo;
  onUpdateParam: EffectComponentCardProps['onUpdateParam'];
  onOpenCurves: () => void;
}

const EffectParamControl: React.FC<EffectParamControlProps> = ({
  clipNodeId,
  componentIndex,
  param,
  onUpdateParam,
  onOpenCurves,
}) => {
  const send = (patch: Partial<Parameters<EffectComponentCardProps['onUpdateParam']>[0]>) => {
    void onUpdateParam({
      clipNodeId,
      componentIndex,
      paramIndex: param.paramIndex,
      kind: param.kind,
      ...patch,
    });
  };

  return (
    <div className="prop-row">
      <div className="prop-row-head">
        <span className="prop-label">{param.displayName}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {param.keyCount >= 2 && (
            <button
              type="button"
              className="chip-btn"
              style={{ padding: '1px 6px', fontSize: 10 }}
              title="Editar easing na aba Curves"
              onClick={onOpenCurves}
            >
              <Activity size={10} style={{ verticalAlign: 'middle', marginRight: 2 }} />
              Curvas ({param.keyCount})
            </button>
          )}
          <button
            type="button"
            className={`icon-btn ${param.isTimeVarying ? 'active' : ''}`}
            style={{ height: 20, padding: '0 5px' }}
            title="Alternar Keyframes (Stopwatch)"
            onClick={() => send({ setTimeVarying: !param.isTimeVarying })}
          >
            <Clock size={11} />
          </button>
        </div>
      </div>

      {param.kind === 'boolean' && (
        <label className="toggle-label">
          <input
            type="checkbox"
            checked={Boolean(param.value)}
            onChange={(e) => send({ value: e.target.checked })}
          />
          <span>{param.value ? 'Ativado' : 'Desativado'}</span>
        </label>
      )}

      {param.kind === 'color' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="color"
            value={rgba255ToHex(param.colorValue)}
            onChange={(e) =>
              send({ colorValue: hexToRgba255(e.target.value, param.colorValue?.[0] ?? 255) })
            }
          />
          <span style={{ fontSize: 11, color: '#9b9ba5', fontVariantNumeric: 'tabular-nums' }}>
            {rgba255ToHex(param.colorValue).toUpperCase()}
          </span>
        </div>
      )}

      {param.kind === 'point2d' && Array.isArray(param.value) && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <input
            type="number"
            step={0.01}
            className="prop-input num-box"
            style={{ width: '100%' }}
            value={Number(param.value[0] ?? 0).toFixed(3)}
            onChange={(e) => {
              const x = parseFloat(e.target.value);
              if (Number.isFinite(x)) {
                send({ value: [x, Number((param.value as number[])[1] ?? 0)] });
              }
            }}
          />
          <input
            type="number"
            step={0.01}
            className="prop-input num-box"
            style={{ width: '100%' }}
            value={Number(param.value[1] ?? 0).toFixed(3)}
            onChange={(e) => {
              const y = parseFloat(e.target.value);
              if (Number.isFinite(y)) {
                send({ value: [Number((param.value as number[])[0] ?? 0), y] });
              }
            }}
          />
        </div>
      )}

      {param.kind === 'number' && (
        <input
          type="number"
          step={0.1}
          className="prop-input num-box"
          style={{ width: '100%' }}
          value={Number.isFinite(Number(param.value)) ? Number(param.value) : 0}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (Number.isFinite(v)) send({ value: v });
          }}
        />
      )}

      {param.kind === 'opaque' && (
        <div style={{ fontSize: 10, color: '#6e6e78' }}>
          Parâmetro/UI customizada do plugin (ajuste no Effect Controls nativo se necessário).
        </div>
      )}
    </div>
  );
};
