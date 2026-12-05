import React, { useEffect, useState } from 'react';
import {
  AudioLines,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Lock,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
  VolumeX,
} from 'lucide-react';
import {
  ETIQUETTE_PEAK_PRESETS,
  ETIQUETTE_TARGET_PRESETS,
} from '../../shared/etiquetteDsp';
import { useAlbertStore } from '../state/useAlbertStore';

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

export const EtiquettePanel: React.FC<{ isVisibleInWorkspace?: boolean }> = ({
  isVisibleInWorkspace = true,
}) => {
  const etiquetteState = useAlbertStore((s) => s.etiquetteState);
  const prefs = useAlbertStore((s) => s.etiquettePrefs);
  const running = useAlbertStore((s) => s.etiquetteRunning);
  const progress = useAlbertStore((s) => s.etiquetteProgress);
  const summary = useAlbertStore((s) => s.etiquetteSummary);
  const error = useAlbertStore((s) => s.etiquetteError);
  const inPremiere = useAlbertStore((s) => s.inPremiere);

  const refreshEtiquetteState = useAlbertStore((s) => s.refreshEtiquetteState);
  const updateEtiquettePrefs = useAlbertStore((s) => s.updateEtiquettePrefs);
  const runEtiquetteLeveling = useAlbertStore((s) => s.runEtiquetteLeveling);
  const cancelEtiquetteLeveling = useAlbertStore((s) => s.cancelEtiquetteLeveling);
  const openEtiquetteOutputFolder = useAlbertStore((s) => s.openEtiquetteOutputFolder);

  const [selectedTracks, setSelectedTracks] = useState<number[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    if (!isVisibleInWorkspace || !inPremiere) return;
    void refreshEtiquetteState();
  }, [isVisibleInWorkspace, inPremiere, refreshEtiquetteState]);

  useEffect(() => {
    if (!etiquetteState?.tracks) return;
    setSelectedTracks((prev) => {
      if (prev.length > 0) return prev;
      const defaults = etiquetteState.tracks
        .filter((t) => !t.muted && !t.locked && t.clips > 0)
        .map((t) => t.index);
      return defaults;
    });
  }, [etiquetteState?.tracks]);

  const toggleTrack = (idx: number) => {
    setSelectedTracks((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx],
    );
  };

  const canRun =
    !running &&
    Boolean(etiquetteState?.hasSequence) &&
    (prefs.scope === 'selection'
      ? (etiquetteState?.selectedAudioClips ?? 0) > 0
      : selectedTracks.length > 0);

  return (
    <div className="etq-panel" {...blockHtml5DragProps}>
      <header className="etq-header">
        <div className="etq-title-row">
          <AudioLines size={13} className="etq-accent-icon" />
          <span className="etq-title">Etiquette — Nivelador WAV 24-bit</span>
          {etiquetteState?.sequenceName && (
            <span className="etq-seq-badge" title={etiquetteState.sequenceName}>
              {etiquetteState.sequenceName}
            </span>
          )}
        </div>
        <div className="etq-header-actions">
          <button
            type="button"
            className="icon-btn"
            title="Atualizar trilhas e seleção"
            onClick={() => refreshEtiquetteState()}
            disabled={running}
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Abrir pasta portátil do Etiquette"
            onClick={() => openEtiquetteOutputFolder()}
          >
            <FolderOpen size={12} />
          </button>
        </div>
      </header>

      <div className="etq-scroll-body">
        {error && <div className="etq-error-box">{error}</div>}

        <section className="etq-card">
          <div className="etq-card-head">Alvo na Timeline</div>
          <div className="etq-segmented">
            <button
              type="button"
              className={`etq-seg-btn ${prefs.scope === 'selection' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ scope: 'selection' })}
            >
              Selecionados ({etiquetteState?.selectedAudioClips ?? 0})
            </button>
            <button
              type="button"
              className={`etq-seg-btn ${prefs.scope === 'track' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ scope: 'track' })}
            >
              Por Trilha
            </button>
          </div>

          {prefs.scope === 'selection' && (
            <div className="etq-hint-row">
              {(etiquetteState?.selectedAudioClips ?? 0) === 0
                ? 'Selecione um ou mais clipes de áudio no Premiere.'
                : `${etiquetteState?.selectedAudioClips} clipe(s) de áudio selecionado(s).`}
              {(etiquetteState?.selectedClipsLocked ?? 0) > 0 && (
                <span className="etq-warn-pill">
                  {etiquetteState?.selectedClipsLocked} em trilha bloqueada
                </span>
              )}
            </div>
          )}

          {prefs.scope === 'track' && (
            <div className="etq-track-list">
              {(etiquetteState?.tracks ?? []).length === 0 ? (
                <div className="etq-hint-row">
                  {etiquetteState?.hasSequence
                    ? 'Nenhuma trilha de áudio encontrada.'
                    : 'Abra uma sequência no Premiere para listar as trilhas.'}
                </div>
              ) : (
                etiquetteState!.tracks.map((tr) => {
                  const checked = selectedTracks.includes(tr.index);
                  return (
                    <label
                      key={tr.index}
                      className={`etq-track-item ${checked ? 'active' : ''} ${tr.locked ? 'locked' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked && !tr.locked}
                        disabled={tr.locked || tr.clips === 0}
                        onChange={() => toggleTrack(tr.index)}
                      />
                      <span className="etq-track-name">{tr.name}</span>
                      <span className="etq-track-meta">{tr.clips} clipe(s)</span>
                      {tr.muted && <VolumeX size={11} className="etq-track-flag" />}
                      {tr.locked && <Lock size={11} className="etq-track-flag" />}
                    </label>
                  );
                })
              )}
            </div>
          )}
        </section>

        <section className="etq-card">
          <div className="etq-card-head">
            <span>Volume Alvo &amp; Teto</span>
            <span className="etq-value-badge">
              {prefs.targetDb} dBFS · Pico {prefs.peakDb} dB
            </span>
          </div>

          <div className="etq-preset-grid">
            {ETIQUETTE_TARGET_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`etq-preset-btn ${prefs.targetDb === preset.targetDb ? 'active' : ''}`}
                onClick={() => updateEtiquettePrefs({ targetDb: preset.targetDb })}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="etq-slider-row">
            <label htmlFor="etq-target-range">Target</label>
            <input
              id="etq-target-range"
              type="range"
              min={-30}
              max={-10}
              step={0.5}
              value={prefs.targetDb}
              onChange={(e) => updateEtiquettePrefs({ targetDb: Number(e.target.value) })}
            />
            <span className="etq-num">{prefs.targetDb} dB</span>
          </div>

          <div className="etq-peak-row">
            <span>Teto (Peak):</span>
            <div className="etq-peak-pills">
              {ETIQUETTE_PEAK_PRESETS.map((pk) => (
                <button
                  key={pk}
                  type="button"
                  className={`etq-mini-pill ${prefs.peakDb === pk ? 'active' : ''}`}
                  onClick={() => updateEtiquettePrefs({ peakDb: pk })}
                >
                  {pk} dB
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="etq-card">
          <div className="etq-card-head">Destino na Timeline</div>
          <div className="etq-segmented">
            <button
              type="button"
              className={`etq-seg-btn ${prefs.mode === 'safe' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ mode: 'safe' })}
            >
              Nova Trilha Segura
            </button>
            <button
              type="button"
              className={`etq-seg-btn ${prefs.mode === 'replace' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ mode: 'replace' })}
            >
              Substituir
            </button>
            <button
              type="button"
              className={`etq-seg-btn ${prefs.mode === 'track' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ mode: 'track' })}
            >
              Específica
            </button>
          </div>

          {prefs.mode === 'track' && (
            <div className="etq-dest-select-row">
              <label htmlFor="etq-dest-track">Trilha destino</label>
              <select
                id="etq-dest-track"
                className="prop-input"
                value={prefs.destIndex ?? ''}
                onChange={(e) =>
                  updateEtiquettePrefs({
                    destIndex: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              >
                <option value="">Selecionar trilha...</option>
                {(etiquetteState?.tracks ?? []).map((t) => (
                  <option key={t.index} value={t.index} disabled={t.locked}>
                    {t.name} {t.locked ? '(bloqueada)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="etq-peak-row" style={{ marginTop: 6 }}>
            <span>Trechos:</span>
            <div className="etq-peak-pills">
              <button
                type="button"
                className={`etq-mini-pill ${prefs.merge === 'separate' ? 'active' : ''}`}
                onClick={() => updateEtiquettePrefs({ merge: 'separate' })}
              >
                Separados
              </button>
              <button
                type="button"
                className={`etq-mini-pill ${prefs.merge === 'merge' ? 'active' : ''}`}
                onClick={() => updateEtiquettePrefs({ merge: 'merge' })}
              >
                Mesclar por alvo
              </button>
            </div>
          </div>
        </section>

        <section className="etq-card">
          <button
            type="button"
            className="etq-adv-toggle"
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            {advancedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <SlidersHorizontal size={11} />
            <span>Avançado DSP</span>
          </button>

          {advancedOpen && (
            <div className="etq-adv-grid">
              <label className="etq-adv-field">
                <span>Piso de Voz / VAD (dB)</span>
                <input
                  type="number"
                  className="prop-input"
                  value={prefs.noiseDb}
                  min={-75}
                  max={-20}
                  onChange={(e) => updateEtiquettePrefs({ noiseDb: Number(e.target.value) })}
                />
              </label>
              <label className="etq-adv-field">
                <span>High-Pass (Hz)</span>
                <input
                  type="number"
                  className="prop-input"
                  value={prefs.highpassHz}
                  min={0}
                  max={250}
                  onChange={(e) => updateEtiquettePrefs({ highpassHz: Number(e.target.value) })}
                />
              </label>
              <label className="etq-adv-field">
                <span>Ganho Máx (dB)</span>
                <input
                  type="number"
                  className="prop-input"
                  value={prefs.gainLimitDb}
                  min={3}
                  max={42}
                  onChange={(e) => updateEtiquettePrefs({ gainLimitDb: Number(e.target.value) })}
                />
              </label>
              <label className="etq-adv-field">
                <span>Descida (dB/s)</span>
                <input
                  type="number"
                  className="prop-input"
                  value={prefs.downDbPerSec}
                  min={2}
                  max={60}
                  onChange={(e) => updateEtiquettePrefs({ downDbPerSec: Number(e.target.value) })}
                />
              </label>
              <label className="etq-adv-field">
                <span>Subida (s)</span>
                <input
                  type="number"
                  className="prop-input"
                  value={prefs.riseSec}
                  min={0.2}
                  max={10}
                  step={0.2}
                  onChange={(e) => updateEtiquettePrefs({ riseSec: Number(e.target.value) })}
                />
              </label>
            </div>
          )}
        </section>

        {summary && (
          <section className="etq-summary-card">
            <div className="etq-summary-head">
              <strong>Último Nivelamento ({summary.processedCount} arquivo(s))</strong>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => openEtiquetteOutputFolder(summary.outputDir)}
              >
                <FolderOpen size={11} style={{ marginRight: 4 }} />
                Pasta
              </button>
            </div>
            {summary.stats.map((st, idx) => (
              <div key={idx} className="etq-stat-row">
                <span>
                  {st.measuredDb.toFixed(1)} → <strong>{st.finalDb.toFixed(1)} dB</strong>
                </span>
                <span>Pico {st.peakAfterDb.toFixed(1)} dB</span>
                <span>Ganho médio {st.avgGainDb >= 0 ? `+${st.avgGainDb.toFixed(1)}` : st.avgGainDb.toFixed(1)} dB</span>
                {st.dualMono && <span className="etq-dual-pill">Dual Mono</span>}
              </div>
            ))}
            {summary.notRestored.length > 0 && (
              <div className="etq-warn-pill" style={{ marginTop: 6 }}>
                Não restaurado: {summary.notRestored.join(', ')}
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="etq-footer">
        {running ? (
          <div className="etq-progress-wrap">
            <div className="etq-progress-top">
              <span>{progress?.detail ?? 'Processando Etiquette...'}</span>
              <span>{progress?.percent ?? 0}%</span>
            </div>
            <div className="etq-progress-track">
              <div
                className="etq-progress-fill"
                style={{ width: `${Math.max(4, Math.min(100, progress?.percent ?? 0))}%` }}
              />
            </div>
            <button
              type="button"
              className="btn-secondary etq-cancel-btn"
              onClick={() => cancelEtiquetteLeveling()}
            >
              <Square size={10} />
              Cancelar
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn-primary etq-run-btn"
            disabled={!canRun}
            onClick={() => runEtiquetteLeveling(prefs.scope === 'track' ? selectedTracks : undefined)}
          >
            <Play size={12} />
            Nivelar Áudio e Aplicar na Timeline
          </button>
        )}
      </footer>
    </div>
  );
};
