import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Layers,
  Pencil,
  Pin,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ClipEffectComponentInfo, EffectPresetComponentSnapshot, EffectStackPreset } from '../../shared/types';
import { PLATES_FOLDER_NAME } from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import {
  ALBERT_EFFECT_DND_MIME,
  buildPresetDragPayload,
  clearInternalEffectDrag,
  getActiveInternalEffectDrag,
  setActiveInternalEffectDrag,
} from '../workspace/effectDragBridge';
import {
  defaultPlateSelection,
  groupPlates,
  groupTrayEffects,
  moveItem,
  plateChanged,
  plateFolderNames,
  plateFolderOf,
  removeItem,
  trayEntryAsPlate,
  type TrayEffectEntry,
} from '../platesModel';
import { useI18n } from '../useI18n';
import { TrayThumb } from './TrayThumb';

const ERROR_LIFETIME_MS = 20_000;
const CONFIRM_DELETE_MS = 4_000;
const NO_FOLDER_OVERRIDES: Record<string, string> = {};

export interface PlatesPanelProps {
  isVisibleInWorkspace?: boolean;
}

interface EditDraft {
  id: string;
  name: string;
  folder: string;
  components: EffectPresetComponentSnapshot[];
}

/**
 * Albert's own saved effect stacks. Pick which of the selected clip's effects go into a new plate, apply plates, and
 * edit them (rename, move to a folder, reorder or remove their effects). Premiere presets and the effects catalog are
 * not here: the Effects panel is switched off (shared/features.ts) while Premiere cannot apply saved transition presets.
 */
export const PlatesPanel: React.FC<PlatesPanelProps> = ({ isVisibleInWorkspace = true }) => {
  const { lang, tx } = useI18n();
  const clipEffectsState = useAlbertStore((s) => s.clipEffectsState);
  const plates = useAlbertStore((s) => s.albertEffectPresets);
  const applyingEffects = useAlbertStore((s) => s.applyingEffects);
  const effectsError = useAlbertStore((s) => s.effectsError);
  const effectsStatusNote = useAlbertStore((s) => s.effectsStatusNote);
  const bricksEnabled = useAlbertStore((s) => s.config.bricksEnabled);
  const clearEffectsError = useAlbertStore((s) => s.clearEffectsError);
  const registerClipEffectsSync = useAlbertStore((s) => s.registerClipEffectsSync);
  const refreshClipEffects = useAlbertStore((s) => s.refreshClipEffects);
  const refreshEffectPresets = useAlbertStore((s) => s.refreshEffectPresets);
  const saveMultiEffectPreset = useAlbertStore((s) => s.saveMultiEffectPreset);
  const updateEffectPreset = useAlbertStore((s) => s.updateEffectPreset);
  const deleteEffectPreset = useAlbertStore((s) => s.deleteEffectPreset);
  const applyEffectStackPreset = useAlbertStore((s) => s.applyEffectStackPreset);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const prepareEffectBricksDrag = useAlbertStore((s) => s.prepareEffectBricksDrag);
  const finishEffectBricksDrop = useAlbertStore((s) => s.finishEffectBricksDrop);
  const trays = useAlbertStore((s) => s.traysItems);
  const refreshTrays = useAlbertStore((s) => s.refreshTrays);
  const addPlateFromComponents = useAlbertStore((s) => s.addPlateFromComponents);
  const setTrayEffectFolder = useAlbertStore((s) => s.setTrayEffectFolder);
  const trayFolderOverrides = useAlbertStore((s) => s.config.trayEffectFolders) ?? NO_FOLDER_OVERRIDES;

  const [query, setQuery] = usePanelState('plates.query', '');
  const [collapsed, setCollapsed] = usePanelState<Record<string, boolean>>('plates.collapsedFolders', {});
  // Tray folders can hold dozens of entries (imports), so they start closed; a search opens them
  const [openTrayFolders, setOpenTrayFolders] = usePanelState<Record<string, boolean>>('plates.openTrayFolders', {});
  const [newName, setNewName] = useState('');
  const [newFolder, setNewFolder] = useState(PLATES_FOLDER_NAME);
  const [picked, setPicked] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectedTrayIds, setSelectedTrayIds] = useState<string[]>([]);
  const [moveTo, setMoveTo] = useState('');

  // keep the selected clip's effects fresh while the panel is on screen, and show the saved plates from disk
  useEffect(() => {
    refreshEffectPresets();
  }, [refreshEffectPresets]);
  // the Tray effects load on their own: plates never wait for them, and a Tray problem never hides the plates
  useEffect(() => {
    void refreshTrays();
  }, [refreshTrays]);
  useEffect(() => {
    if (!isVisibleInWorkspace) return undefined;
    void refreshClipEffects();
    return registerClipEffectsSync();
  }, [isVisibleInWorkspace, registerClipEffectsSync, refreshClipEffects]);

  useEffect(() => {
    if (!effectsError) return undefined;
    const timer = setTimeout(clearEffectsError, ERROR_LIFETIME_MS);
    return () => clearTimeout(timer);
  }, [effectsError, clearEffectsError]);

  useEffect(() => {
    if (!confirmDeleteId) return undefined;
    const timer = setTimeout(() => setConfirmDeleteId(null), CONFIRM_DELETE_MS);
    return () => clearTimeout(timer);
  }, [confirmDeleteId]);

  const components: ClipEffectComponentInfo[] = clipEffectsState?.components ?? [];
  const clipNodeId = clipEffectsState?.clipNodeId ?? null;
  const componentsKey = components.map((c) => `${c.componentIndex}:${c.matchName}`).join('|');

  // a new clip, or a change in its effect stack, starts again from the default choice
  useEffect(() => {
    setPicked(defaultPlateSelection(components));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipNodeId, componentsKey]);

  const folderNames = useMemo(() => plateFolderNames(plates), [plates]);
  const groups = useMemo(() => groupPlates(plates, query), [plates, query]);
  const plateCount = plates.filter((p) => p.source === 'albert').length;
  const shownCount = groups.reduce((n, g) => n + g.plates.length, 0);
  const trayGroups = useMemo(() => groupTrayEffects(trays, query, trayFolderOverrides), [trays, query, trayFolderOverrides]);
  const allTrayGroups = useMemo(() => groupTrayEffects(trays, '', trayFolderOverrides), [trays, trayFolderOverrides]);
  const trayEntryCount = allTrayGroups.reduce((n, g) => n + g.entries.length, 0);
  const trayFolderNames = allTrayGroups.map((g) => g.folder);
  const shownTrayEntries = trayGroups.reduce((n, g) => n + g.entries.length, 0);

  const saveTrayEntryAsPlate = (entry: TrayEffectEntry) => {
    addPlateFromComponents(entry.label, entry.components);
  };

  const toggleTraySelected = (trayId: string) =>
    setSelectedTrayIds((prev) => (prev.includes(trayId) ? prev.filter((id) => id !== trayId) : [...prev, trayId]));
  const toggleFolderSelected = (group: { entries: TrayEffectEntry[] }) => {
    const ids = [...new Set(group.entries.map((e) => e.trayId))];
    setSelectedTrayIds((prev) => (ids.every((id) => prev.includes(id)) ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
  };
  const moveSelectedTo = (folder: string | null) => {
    const name = (folder ?? '').trim();
    setTrayEffectFolder(selectedTrayIds, name || null);
    if (name) setOpenTrayFolders((prev) => ({ ...prev, [name]: true })); // show where they went
    setSelectedTrayIds([]);
    setMoveTo('');
  };

  const togglePicked = (index: number) =>
    setPicked((prev) => (prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]));

  const canSave = Boolean(clipNodeId) && picked.length > 0 && newName.trim().length > 0 && !saving && !applyingEffects;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      // keep the clip's own order, whatever order the boxes were ticked in
      const ordered = components.map((c) => c.componentIndex).filter((i) => picked.includes(i));
      const ok = await saveMultiEffectPreset(newName.trim(), ordered, newFolder.trim() || PLATES_FOLDER_NAME);
      if (ok) setNewName('');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (plate: EffectStackPreset) => {
    setConfirmDeleteId(null);
    setEditing({ id: plate.id, name: plate.name, folder: plateFolderOf(plate), components: [...plate.components] });
  };

  const editedPlate = editing ? plates.find((p) => p.id === editing.id) : undefined;
  const editDirty = Boolean(editing && editedPlate && plateChanged(editedPlate, editing));
  const editValid = Boolean(editing && editing.name.trim() && editing.components.length > 0);

  const saveEdit = () => {
    if (!editing || !editedPlate || !editValid) return;
    const ok = updateEffectPreset({
      ...editedPlate,
      name: editing.name,
      folderPath: editing.folder,
      components: editing.components,
    });
    if (ok) setEditing(null);
  };

  // dragging a plate onto the Premiere timeline / a clip uses the same bricks mechanism as the Effects panel did
  const activeDragRef = useRef<{ payload: ReturnType<typeof buildPresetDragPayload>; tempBricksPath: string | null } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const handleDragStart = (e: React.DragEvent, plate: EffectStackPreset) => {
    e.stopPropagation();
    if (applyingEffects) {
      e.preventDefault();
      return;
    }
    const payload = buildPresetDragPayload([plate], lang);
    setActiveInternalEffectDrag(payload);
    if (e.dataTransfer?.setData) {
      try {
        e.dataTransfer.setData(
          ALBERT_EFFECT_DND_MIME,
          JSON.stringify({
            payloadKind: payload.payloadKind,
            label: payload.label,
            hasVideo: payload.hasVideo,
            hasAudio: payload.hasAudio,
            effects: payload.effects,
            components: payload.components,
          }),
        );
      } catch {
        // ignore MIME write quirks
      }
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.dropEffect = 'copy';
    }
    const bricksPath = bricksEnabled
      ? prepareEffectBricksDrag({ label: payload.label, hasVideo: payload.hasVideo, hasAudio: payload.hasAudio })
      : null;
    if (bricksPath && e.dataTransfer?.setData) e.dataTransfer.setData('com.adobe.cep.dnd.file.0', bricksPath);
    activeDragRef.current = { payload, tempBricksPath: bricksPath };
    if (dragGhostRef.current && e.dataTransfer?.setDragImage) {
      dragGhostRef.current.textContent = payload.label;
      e.dataTransfer.setDragImage(dragGhostRef.current, 10, 10);
    }
  };

  const handleDragEnd = () => {
    const current = activeDragRef.current;
    activeDragRef.current = null;
    const internal = getActiveInternalEffectDrag();
    clearInternalEffectDrag();
    if (!current) return;
    const droppedInsideAlbert = Boolean(internal?.droppedInsideAlbert);
    if (!droppedInsideAlbert && !current.tempBricksPath) return;
    void finishEffectBricksDrop({
      payloadKind: current.payload.payloadKind,
      label: current.payload.label,
      effects: current.payload.effects,
      components: current.payload.components,
      tempBricksPath: current.tempBricksPath,
      droppedInsideAlbert,
    }).catch(() => {});
  };

  const pinToValet = (plate: EffectStackPreset) =>
    openValetSlotEditor({
      prefillSlot: {
        label: plate.name.slice(0, 18),
        iconType: 'lucide',
        iconValue: 'Sparkles',
        action: { kind: 'plate', plateId: plate.id },
      },
    });

  const requestDelete = (plate: EffectStackPreset) => {
    if (confirmDeleteId === plate.id) {
      deleteEffectPreset(plate.id);
      setConfirmDeleteId(null);
      if (editing?.id === plate.id) setEditing(null);
    } else {
      setConfirmDeleteId(plate.id);
    }
  };

  return (
    <div className="plates-panel">
      <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />
      {effectsError && (
        <div className="plates-error" role="alert">
          <span>{effectsError}</span>
          <button type="button" className="icon-btn" aria-label={tx('Dismiss', 'Dispensar')} onClick={clearEffectsError}>
            <X size={11} />
          </button>
        </div>
      )}

      <div className="plates-scroll">
        {/* ---- new plate from the selected clip's effects ---- */}
        <section className="plates-section" aria-label={tx('New plate from the selected clip', 'Novo plate a partir do clipe selecionado')}>
          <header className="plates-section-head">
            <span className="plates-section-title">{tx('Clip effects', 'Efeitos do clipe')}</span>
            {clipEffectsState?.clipName && (
              <span className="plates-clip-name" title={clipEffectsState.clipName}>
                {clipEffectsState.clipName}
              </span>
            )}
          </header>

          {!clipNodeId ? (
            <p className="plates-empty">
              {tx(
                'Select a clip on the timeline to build a plate from its effects.',
                'Selecione um clipe na timeline para montar um plate com os efeitos dele.',
              )}
            </p>
          ) : components.length === 0 ? (
            <p className="plates-empty">{tx('This clip has no effects yet.', 'Este clipe ainda não tem efeitos.')}</p>
          ) : (
            <form onSubmit={handleSave} className="plates-new">
              <ul className="plates-effect-list">
                {components.map((comp) => {
                  const checked = picked.includes(comp.componentIndex);
                  return (
                    <li key={`${comp.componentIndex}:${comp.matchName}`} className={`plates-effect-row ${checked ? 'is-picked' : ''}`}>
                      <label>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePicked(comp.componentIndex)}
                          aria-label={tx(`Include ${comp.displayName} in the plate`, `Incluir ${comp.displayName} no plate`)}
                        />
                        <span className="plates-effect-name" title={comp.displayName}>
                          {comp.displayName}
                        </span>
                        {comp.isIntrinsic && <span className="plates-pill">{tx('built-in', 'nativo')}</span>}
                        <span className="plates-effect-count">
                          {comp.properties.length} {tx('params', 'params')}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="plates-pick-actions">
                <button type="button" className="plates-link" onClick={() => setPicked(components.map((c) => c.componentIndex))}>
                  {tx('All', 'Todos')}
                </button>
                <button type="button" className="plates-link" onClick={() => setPicked([])}>
                  {tx('None', 'Nenhum')}
                </button>
              </div>
              <div className="plates-new-fields">
                <input
                  type="text"
                  className="prop-input"
                  value={newName}
                  placeholder={tx('Plate name…', 'Nome do plate…')}
                  aria-label={tx('Plate name', 'Nome do plate')}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <input
                  type="text"
                  className="prop-input"
                  list="plates-folder-options"
                  value={newFolder}
                  placeholder={tx('Folder', 'Pasta')}
                  aria-label={tx('Plate folder', 'Pasta do plate')}
                  onChange={(e) => setNewFolder(e.target.value)}
                />
                <button type="submit" className="btn-primary plates-save-btn" disabled={!canSave}>
                  {tx(`Save plate (${picked.length})`, `Salvar plate (${picked.length})`)}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* ---- library ---- */}
        <section className="plates-section" aria-label={tx('Saved plates', 'Plates salvos')}>
          <header className="plates-section-head">
            <span className="plates-section-title">
              {tx('Plates', 'Plates')} ({shownCount === plateCount ? plateCount : `${shownCount}/${plateCount}`})
            </span>
          </header>
          <div className="plates-search">
            <Search size={12} />
            <input
              type="text"
              value={query}
              placeholder={tx('Search plates, Trays or effects…', 'Buscar plates, Trays ou efeitos…')}
              aria-label={tx('Search plates and Trays', 'Buscar plates e Trays')}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button type="button" className="icon-btn" aria-label={tx('Clear search', 'Limpar busca')} onClick={() => setQuery('')}>
                <X size={11} />
              </button>
            )}
          </div>

          {plateCount === 0 ? (
            <p className="plates-empty">
              {tx(
                'No plates yet. Select a clip with effects, tick the ones you want and save.',
                'Nenhum plate ainda. Selecione um clipe com efeitos, marque os que quiser e salve.',
              )}
            </p>
          ) : groups.length === 0 ? (
            <p className="plates-empty">{tx('No plate matches this search.', 'Nenhum plate corresponde à busca.')}</p>
          ) : (
            groups.map((group) => {
              const isCollapsed = !query && Boolean(collapsed[group.folder]);
              return (
                <div key={group.folder} className="plates-folder">
                  <button
                    type="button"
                    className="plates-folder-head"
                    aria-expanded={!isCollapsed}
                    onClick={() => setCollapsed((prev) => ({ ...prev, [group.folder]: !prev[group.folder] }))}
                  >
                    {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    <span className="plates-folder-name" title={group.folder}>
                      {group.folder}
                    </span>
                    <span className="plates-folder-count">{group.plates.length}</span>
                  </button>
                  {!isCollapsed &&
                    group.plates.map((plate) => (
                      <PlateRow
                        key={plate.id}
                        plate={plate}
                        busy={applyingEffects}
                        bricksEnabled={Boolean(bricksEnabled)}
                        editing={editing?.id === plate.id}
                        confirmingDelete={confirmDeleteId === plate.id}
                        onApply={() => void applyEffectStackPreset(plate)}
                        onEdit={() => (editing?.id === plate.id ? setEditing(null) : startEdit(plate))}
                        onPin={() => pinToValet(plate)}
                        onDelete={() => requestDelete(plate)}
                        onDragStart={(e) => handleDragStart(e, plate)}
                        onDragEnd={handleDragEnd}
                      >
                        {editing && editing.id === plate.id && (
                          <PlateEditor
                            draft={editing}
                            dirty={editDirty}
                            valid={editValid}
                            folders={folderNames}
                            onChange={setEditing}
                            onSave={saveEdit}
                            onCancel={() => setEditing(null)}
                          />
                        )}
                      </PlateRow>
                    ))}
                </div>
              );
            })
          )}
        </section>

        {/* ---- effects captured inside Trays ---- */}
        {trayEntryCount > 0 && (
          <section className="plates-section" aria-label={tx('Effects from Trays', 'Efeitos dos Trays')}>
            <header className="plates-section-head">
              <span className="plates-section-title">
                {tx('From Trays', 'Dos Trays')} ({shownTrayEntries === trayEntryCount ? trayEntryCount : `${shownTrayEntries}/${trayEntryCount}`})
              </span>
            </header>
            {selectedTrayIds.length > 0 && (
              <form
                className="plates-move-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (moveTo.trim()) moveSelectedTo(moveTo);
                }}
              >
                <span className="plates-move-count">{tx(`${selectedTrayIds.length} selected`, `${selectedTrayIds.length} selecionado(s)`)}</span>
                <input
                  type="text"
                  className="prop-input"
                  list="plates-tray-folder-options"
                  value={moveTo}
                  placeholder={tx('Move to folder…', 'Mover para a pasta…')}
                  aria-label={tx('Folder to move the selected Trays to', 'Pasta para mover os Trays selecionados')}
                  onChange={(e) => setMoveTo(e.target.value)}
                />
                <button type="submit" className="btn-primary plates-move-btn" disabled={!moveTo.trim()}>
                  {tx('Move', 'Mover')}
                </button>
                <button
                  type="button"
                  className="plates-link"
                  title={tx('Put them back in the folder they came with', 'Devolver à pasta de origem')}
                  onClick={() => moveSelectedTo(null)}
                >
                  {tx('Original folder', 'Pasta original')}
                </button>
                <button type="button" className="icon-btn" aria-label={tx('Clear selection', 'Limpar seleção')} onClick={() => setSelectedTrayIds([])}>
                  <X size={11} />
                </button>
              </form>
            )}
            {trayGroups.length === 0 ? (
              <p className="plates-empty">{tx('No Tray effects match this search.', 'Nenhum efeito de Tray corresponde à busca.')}</p>
            ) : (
              trayGroups.map((group) => {
                const isCollapsed = !query && !openTrayFolders[group.folder];
                return (
                  <div key={group.folder} className="plates-folder">
                    <div className="plates-folder-headrow">
                      <button
                        type="button"
                        className="plates-folder-head"
                        aria-expanded={!isCollapsed}
                        onClick={() => setOpenTrayFolders((prev) => ({ ...prev, [group.folder]: !prev[group.folder] }))}
                      >
                        {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <span className="plates-folder-name" title={group.folder}>
                          {group.folder}
                        </span>
                        <span className="plates-folder-count">{group.entries.length}</span>
                      </button>
                      <button
                        type="button"
                        className="plates-link plates-folder-select"
                        title={tx('Select every Tray in this folder', 'Selecionar todos os Trays desta pasta')}
                        onClick={() => toggleFolderSelected(group)}
                      >
                        {group.entries.every((e) => selectedTrayIds.includes(e.trayId)) ? tx('Deselect', 'Desmarcar') : tx('Select all', 'Marcar todos')}
                      </button>
                    </div>
                    {!isCollapsed && (
                      <div className="plates-card-grid">
                        {group.entries.map((entry) => (
                          <TrayEffectCard
                            key={entry.key}
                            entry={entry}
                            busy={applyingEffects}
                            bricksEnabled={Boolean(bricksEnabled)}
                            selected={selectedTrayIds.includes(entry.trayId)}
                            onToggleSelect={() => toggleTraySelected(entry.trayId)}
                            onApply={() => void applyEffectStackPreset(trayEntryAsPlate(entry))}
                            onSave={() => saveTrayEntryAsPlate(entry)}
                            onDragStart={(e) => handleDragStart(e, trayEntryAsPlate(entry))}
                            onDragEnd={handleDragEnd}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>
        )}
      </div>

      <datalist id="plates-tray-folder-options">
        {trayFolderNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      <datalist id="plates-folder-options">
        {folderNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {effectsStatusNote && (
        <div className="plates-status" role="status" title={effectsStatusNote}>
          {effectsStatusNote}
        </div>
      )}
    </div>
  );
};

interface TrayEffectCardProps {
  entry: TrayEffectEntry;
  busy: boolean;
  bricksEnabled: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onApply: () => void;
  onSave: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}

/** One Tray as a Browse-style card: big preview (animated on hover), name below. Apply its effects or keep them as a plate. */
const TrayEffectCard: React.FC<TrayEffectCardProps> = ({ entry, busy, bricksEnabled, selected, onToggleSelect, onApply, onSave, onDragStart, onDragEnd }) => {
  const { tx } = useI18n();
  const [hovered, setHovered] = useState(false);
  const effectNames = entry.components.map((c) => c.displayName).join(' → ');
  return (
    <div
      className={`plates-card${selected ? ' is-selected' : ''}`}
      onClick={onToggleSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      draggable={bricksEnabled && !busy}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDoubleClick={() => {
        if (!busy) onApply();
      }}
      title={tx(
        `${entry.label}: ${effectNames}. Double-click to apply the effects to the selected clip.`,
        `${entry.label}: ${effectNames}. Clique duplo aplica os efeitos ao clipe selecionado.`,
      )}
    >
      <div className="plates-card-thumb">
        <TrayThumb
          name={entry.label}
          poster={entry.poster}
          frames={entry.frames}
          fps={entry.fps}
          playing={hovered}
          emptyLabel={tx('No preview', 'Sem preview')}
        />
        <span className="plates-card-badge">{entry.components.length} fx</span>
        <input
          type="checkbox"
          className="plates-card-check"
          checked={selected}
          aria-label={tx(`Select ${entry.label}`, `Selecionar ${entry.label}`)}
          onClick={(e) => e.stopPropagation()}
          onChange={onToggleSelect}
        />
      </div>
      <div className="plates-card-body">
        <Archive size={12} className="plates-row-icon" aria-hidden="true" />
        <span className="plates-card-name">{entry.label}</span>
        <span className="plates-row-actions">
          <button
            type="button"
            className="plates-act"
            disabled={busy}
            title={tx('Apply the effects to the selected clip', 'Aplicar os efeitos ao clipe selecionado')}
            aria-label={tx(`Apply effects of ${entry.label}`, `Aplicar efeitos de ${entry.label}`)}
            onClick={onApply}
          >
            <Play size={11} />
          </button>
          <button
            type="button"
            className="plates-act"
            title={tx('Save these effects as a plate', 'Salvar estes efeitos como plate')}
            aria-label={tx(`Save effects of ${entry.label} as a plate`, `Salvar efeitos de ${entry.label} como plate`)}
            onClick={onSave}
          >
            <Plus size={11} />
          </button>
        </span>
      </div>
    </div>
  );
};

interface PlateRowProps {
  plate: EffectStackPreset;
  busy: boolean;
  bricksEnabled: boolean;
  editing: boolean;
  confirmingDelete: boolean;
  onApply: () => void;
  onEdit: () => void;
  onPin: () => void;
  onDelete: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  children?: React.ReactNode;
}

const PlateRow: React.FC<PlateRowProps> = ({
  plate,
  busy,
  bricksEnabled,
  editing,
  confirmingDelete,
  onApply,
  onEdit,
  onPin,
  onDelete,
  onDragStart,
  onDragEnd,
  children,
}) => {
  const { tx } = useI18n();
  const effectNames = plate.components.map((c) => c.displayName).join(' → ');
  return (
    <div className={`plates-row-wrap ${editing ? 'is-editing' : ''}`}>
      <div
        className="plates-row"
        draggable={bricksEnabled && !busy}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDoubleClick={() => {
          if (!busy) onApply();
        }}
        title={
          bricksEnabled
            ? tx(
                `${plate.name}: ${effectNames}. Double-click to apply to the selected clip, or drag it onto a clip.`,
                `${plate.name}: ${effectNames}. Clique duplo aplica ao clipe selecionado; ou arraste sobre um clipe.`,
              )
            : tx(
                `${plate.name}: ${effectNames}. Double-click to apply to the selected clip. Dragging onto a clip needs Bricks on in Settings.`,
                `${plate.name}: ${effectNames}. Clique duplo aplica ao clipe selecionado. Arrastar sobre um clipe exige Bricks ligado nas Configurações.`,
              )
        }
      >
        <Layers size={12} className="plates-row-icon" />
        <span className="plates-row-name">{plate.name}</span>
        <span className="plates-row-meta">· {plate.components.length} fx</span>
        <span className="plates-row-actions">
          <button
            type="button"
            className="plates-act"
            disabled={busy}
            title={tx('Apply to the selected clip', 'Aplicar ao clipe selecionado')}
            aria-label={tx(`Apply ${plate.name}`, `Aplicar ${plate.name}`)}
            onClick={onApply}
          >
            <Play size={11} />
          </button>
          <button
            type="button"
            className={`plates-act ${editing ? 'is-on' : ''}`}
            title={tx('Edit: rename, reorder or remove effects', 'Editar: renomear, reordenar ou remover efeitos')}
            aria-label={tx(`Edit ${plate.name}`, `Editar ${plate.name}`)}
            aria-pressed={editing}
            onClick={onEdit}
          >
            <Pencil size={11} />
          </button>
          <button
            type="button"
            className="plates-act"
            title={tx('Pin to Valet', 'Fixar no Valet')}
            aria-label={tx(`Pin ${plate.name} to Valet`, `Fixar ${plate.name} no Valet`)}
            onClick={onPin}
          >
            <Pin size={11} />
          </button>
          <button
            type="button"
            className={`plates-act plates-act-danger ${confirmingDelete ? 'is-confirming' : ''}`}
            title={
              confirmingDelete
                ? tx('Click again to delete this plate for good', 'Clique de novo para apagar este plate de vez')
                : tx('Delete plate', 'Apagar plate')
            }
            aria-label={
              confirmingDelete
                ? tx(`Confirm deleting ${plate.name}`, `Confirmar apagar ${plate.name}`)
                : tx(`Delete ${plate.name}`, `Apagar ${plate.name}`)
            }
            onClick={onDelete}
          >
            {confirmingDelete ? <Check size={11} /> : <Trash2 size={11} />}
            {confirmingDelete && <span>{tx('Delete?', 'Apagar?')}</span>}
          </button>
        </span>
      </div>
      {children}
    </div>
  );
};

interface PlateEditorProps {
  draft: EditDraft;
  dirty: boolean;
  valid: boolean;
  folders: string[];
  onChange: (next: EditDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}

const PlateEditor: React.FC<PlateEditorProps> = ({ draft, dirty, valid, folders, onChange, onSave, onCancel }) => {
  const { tx } = useI18n();
  return (
    <form
      className="plates-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && valid) onSave();
      }}
      aria-label={tx('Edit plate', 'Editar plate')}
    >
      <label className="plates-field">
        <span>{tx('Name', 'Nome')}</span>
        <input
          type="text"
          className="prop-input"
          value={draft.name}
          aria-label={tx('Plate name', 'Nome do plate')}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </label>
      <label className="plates-field">
        <span>{tx('Folder', 'Pasta')}</span>
        <input
          type="text"
          className="prop-input"
          list="plates-folder-options"
          value={draft.folder}
          aria-label={tx('Plate folder', 'Pasta do plate')}
          onChange={(e) => onChange({ ...draft, folder: e.target.value })}
        />
        <span className="plates-field-hint">
          {tx(`${folders.length} folder(s) in use`, `${folders.length} pasta(s) em uso`)}
        </span>
      </label>

      <div className="plates-editor-effects">
        <span className="plates-field-title">{tx('Effects, applied from top to bottom', 'Efeitos, aplicados de cima para baixo')}</span>
        <ol className="plates-effect-list">
          {draft.components.map((comp, index) => (
            <li key={`${index}:${comp.matchName}`} className="plates-effect-row">
              <span className="plates-effect-index">{index + 1}</span>
              <span className="plates-effect-name" title={`${comp.displayName} (${comp.matchName})`}>
                {comp.displayName}
              </span>
              <span className="plates-effect-count">{comp.params.length} params</span>
              <button
                type="button"
                className="plates-act"
                disabled={index === 0}
                title={tx('Move up', 'Mover para cima')}
                aria-label={tx(`Move ${comp.displayName} up`, `Mover ${comp.displayName} para cima`)}
                onClick={() => onChange({ ...draft, components: moveItem(draft.components, index, -1) })}
              >
                <ChevronUp size={11} />
              </button>
              <button
                type="button"
                className="plates-act"
                disabled={index === draft.components.length - 1}
                title={tx('Move down', 'Mover para baixo')}
                aria-label={tx(`Move ${comp.displayName} down`, `Mover ${comp.displayName} para baixo`)}
                onClick={() => onChange({ ...draft, components: moveItem(draft.components, index, 1) })}
              >
                <ChevronDown size={11} />
              </button>
              <button
                type="button"
                className="plates-act plates-act-danger"
                disabled={draft.components.length <= 1}
                title={
                  draft.components.length <= 1
                    ? tx('A plate keeps at least one effect (delete the plate instead)', 'Um plate mantém ao menos um efeito (apague o plate)')
                    : tx('Remove from this plate', 'Remover deste plate')
                }
                aria-label={tx(`Remove ${comp.displayName} from the plate`, `Remover ${comp.displayName} do plate`)}
                onClick={() => onChange({ ...draft, components: removeItem(draft.components, index) })}
              >
                <X size={11} />
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="plates-editor-actions">
        <button type="button" className="btn-secondary" onClick={onCancel}>
          {tx('Cancel', 'Cancelar')}
        </button>
        <button type="submit" className="btn-primary" disabled={!dirty || !valid}>
          {tx('Save changes', 'Salvar alterações')}
        </button>
      </div>
    </form>
  );
};
