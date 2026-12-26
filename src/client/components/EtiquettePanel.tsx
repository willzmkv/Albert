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
import { playbackGuard, useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import { useI18n } from '../useI18n';
import { PmSelect } from './PremiereMenu';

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
  const { isPt, tx } = useI18n();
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
  const [lastSequenceId, setLastSequenceId] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = usePanelState('etq.advancedOpen', false);

  useEffect(() => {
    if (!isVisibleInWorkspace || !inPremiere) return;
    void refreshEtiquetteState();

    let disposed = false;
    const timer = globalThis.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (useAlbertStore.getState().etiquetteRunning) return;
      void playbackGuard.isPlaying().then((playing) => {
        if (playing || disposed || useAlbertStore.getState().etiquetteRunning) return;
        void refreshEtiquetteState();
      });
    }, 750);

    const onFocus = () => {
      if (!useAlbertStore.getState().etiquetteRunning) {
        void refreshEtiquetteState();
      }
    };
    window.addEventListener('focus', onFocus);

    return () => {
      disposed = true;
      globalThis.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [isVisibleInWorkspace, inPremiere, refreshEtiquetteState]);

  useEffect(() => {
    const seqId = etiquetteState?.sequenceID ?? null;
    if (!etiquetteState?.tracks) {
      if (seqId !== lastSequenceId) {
        setLastSequenceId(seqId);
        setSelectedTracks([]);
      }
      return;
    }
    const tracks = etiquetteState.tracks;
    if (seqId !== lastSequenceId) {
      setLastSequenceId(seqId);
      const defaults = tracks
        .filter((t) => !t.muted && !t.locked && t.clips > 0)
        .map((t) => t.index);
      setSelectedTracks(defaults);
      return;
    }
    setSelectedTracks((prev) => {
      const validSet = new Set(tracks.filter((t) => !t.locked && t.clips > 0).map((t) => t.index));
      const kept = prev.filter((idx) => validSet.has(idx));
      if (kept.length > 0) return kept.length === prev.length ? prev : kept;
      const defaults = tracks
        .filter((t) => !t.muted && !t.locked && t.clips > 0)
        .map((t) => t.index);
      return defaults;
    });
  }, [etiquetteState?.sequenceID, etiquetteState?.tracks, lastSequenceId]);

  const toggleTrack = (idx: number) => {
    setSelectedTracks((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx],
    );
  };

  const missingDestTrack =
    prefs.mode === 'track' && (prefs.destIndex === null || prefs.destIndex === undefined);

  const canRun =
    !running &&
    Boolean(etiquetteState?.hasSequence) &&
    !missingDestTrack &&
    (prefs.scope === 'selection'
      ? (etiquetteState?.selectedAudioClips ?? 0) > 0
      : selectedTracks.length > 0);

  const disabledReason = !running && !canRun
    ? !inPremiere
      ? tx('Open this panel inside Premiere Pro.', 'Abra este painel dentro do Premiere Pro.')
      : !etiquetteState?.hasSequence
        ? tx('Open an active sequence in Premiere.', 'Abra uma sequência ativa no Premiere.')
        : prefs.scope === 'selection' && (etiquetteState?.selectedAudioClips ?? 0) <= 0
          ? tx(
              'Select one or more audio clips on the timeline.',
              'Selecione um ou mais clipes de áudio na timeline.',
            )
          : prefs.scope === 'track' && selectedTracks.length === 0
            ? tx('Select at least one track above.', 'Marque pelo menos uma trilha acima.')
            : missingDestTrack
              ? tx('Select a destination track.', 'Selecione uma trilha de destino.')
              : null
    : null;

  return (
    <div className="etq-panel" {...blockHtml5DragProps}>
      <header className="etq-header">
        <div className="etq-title-row">
          <AudioLines size={13} className="etq-accent-icon" />
          <span className="etq-title">
            {tx('Etiquette — 24-bit WAV Leveler', 'Etiquette — Nivelador WAV 24-bit')}
          </span>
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
            title={tx('Refresh tracks and selection', 'Atualizar trilhas e seleção')}
            aria-label={tx('Refresh tracks and selection', 'Atualizar trilhas e seleção')}
            onClick={() => refreshEtiquetteState()}
            disabled={running}
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={tx('Open Etiquette portable folder', 'Abrir pasta portátil do Etiquette')}
            aria-label={tx('Open Etiquette portable folder', 'Abrir pasta portátil do Etiquette')}
            onClick={() => openEtiquetteOutputFolder()}
          >
            <FolderOpen size={12} />
          </button>
        </div>
      </header>

      <div className="etq-scroll-body">
        {error && <div className="etq-error-box">{error}</div>}

        <section className="etq-card">
          <div className="etq-card-head">{tx('Timeline Target', 'Alvo na Timeline')}</div>
          <div className="etq-segmented">
            <button
              type="button"
              className={`etq-seg-btn ${prefs.scope === 'selection' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ scope: 'selection' })}
            >
              {tx('Selected', 'Selecionados')} ({etiquetteState?.selectedAudioClips ?? 0})
            </button>
            <button
              type="button"
              className={`etq-seg-btn ${prefs.scope === 'track' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ scope: 'track' })}
            >
              {tx('By Track', 'Por Trilha')}
            </button>
          </div>

          {prefs.scope === 'selection' && (
            <div className="etq-hint-row">
              {(etiquetteState?.selectedAudioClips ?? 0) === 0
                ? tx(
                    'Select one or more audio clips in Premiere.',
                    'Selecione um ou mais clipes de áudio no Premiere.',
                  )
                : tx(
                    `${etiquetteState?.selectedAudioClips} audio clip(s) selected.`,
                    `${etiquetteState?.selectedAudioClips} clipe(s) de áudio selecionado(s).`,
                  )}
              {(etiquetteState?.selectedClipsLocked ?? 0) > 0 && (
                <span className="etq-warn-pill">
                  {tx(
                    `${etiquetteState?.selectedClipsLocked} on locked track`,
                    `${etiquetteState?.selectedClipsLocked} em trilha bloqueada`,
                  )}
                </span>
              )}
            </div>
          )}

          {prefs.scope === 'track' && (
            <div className="etq-track-list">
              {(etiquetteState?.tracks ?? []).length === 0 ? (
                <div className="etq-hint-row">
                  {etiquetteState?.hasSequence
                    ? tx('No audio tracks found.', 'Nenhuma trilha de áudio encontrada.')
                    : tx(
                        'Open a sequence in Premiere to list tracks.',
                        'Abra uma sequência no Premiere para listar as trilhas.',
                      )}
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
                      <span className="etq-track-meta">
                        {tr.clips} {tx('clip(s)', 'clipe(s)')}
                      </span>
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
            <span>{tx('Target Level & Ceiling', 'Volume Alvo & Teto')}</span>
            <span className="etq-value-badge">
              {prefs.targetDb} dBFS · {tx('Peak', 'Pico')} {prefs.peakDb} dB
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
            <label htmlFor="etq-target-range">{tx('Target', 'Target')}</label>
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
            <span>{tx('Ceiling (Peak):', 'Teto (Peak):')}</span>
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
          <div className="etq-card-head">{tx('Timeline Destination', 'Destino na Timeline')}</div>
          <div className="etq-segmented">
            <button
              type="button"
              className={`etq-seg-btn ${prefs.mode === 'safe' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ mode: 'safe' })}
            >
              {tx('New Safe Track', 'Nova Trilha Segura')}
            </button>
            <button
              type="button"
              className={`etq-seg-btn ${prefs.mode === 'replace' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ mode: 'replace' })}
            >
              {tx('Replace', 'Substituir')}
            </button>
            <button
              type="button"
              className={`etq-seg-btn ${prefs.mode === 'track' ? 'active' : ''}`}
              onClick={() => updateEtiquettePrefs({ mode: 'track' })}
            >
              {tx('Specific', 'Específica')}
            </button>
          </div>

          {prefs.mode === 'track' && (
            <div className="etq-dest-select-row">
              <label htmlFor="etq-dest-track">{tx('Target track', 'Trilha destino')}</label>
              <PmSelect
                id="etq-dest-track"
                className="prop-input"
                value={prefs.destIndex ?? ''}
                onChange={(e) =>
                  updateEtiquettePrefs({
                    destIndex: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              >
                <option value="">{tx('Select track...', 'Selecionar trilha...')}</option>
                {(etiquetteState?.tracks ?? []).map((t) => (
                  <option key={t.index} value={t.index} disabled={t.locked}>
                    {t.name} {t.locked ? tx('(locked)', '(bloqueada)') : ''}
                  </option>
                ))}
              </PmSelect>
            </div>
          )}

          <div className="etq-peak-row" style={{ marginTop: 6 }}>
            <span>{tx('Segments:', 'Trechos:')}</span>
            <div className="etq-peak-pills">
              <button
                type="button"
                className={`etq-mini-pill ${prefs.merge === 'separate' ? 'active' : ''}`}
                onClick={() => updateEtiquettePrefs({ merge: 'separate' })}
              >
                {tx('Separate', 'Separados')}
              </button>
              <button
                type="button"
                className={`etq-mini-pill ${prefs.merge === 'merge' ? 'active' : ''}`}
                onClick={() => updateEtiquettePrefs({ merge: 'merge' })}
              >
                {tx('Merge per target', 'Mesclar por alvo')}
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
            <span>{tx('Advanced DSP', 'Avançado DSP')}</span>
          </button>

          {advancedOpen && (
            <div className="etq-adv-grid">
              <label className="etq-adv-field">
                <span>{tx('Voice Floor / VAD (dB)', 'Piso de Voz / VAD (dB)')}</span>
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
                <span>{tx('Max Gain (dB)', 'Ganho Máx (dB)')}</span>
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
                <span>{tx('Release (dB/s)', 'Descida (dB/s)')}</span>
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
                <span>{tx('Attack (s)', 'Subida (s)')}</span>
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
              <strong>
                {tx(
                  `Last Leveling (${summary.processedCount} file(s))`,
                  `Último Nivelamento (${summary.processedCount} arquivo(s))`,
                )}
              </strong>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => openEtiquetteOutputFolder(summary.outputDir)}
              >
                <FolderOpen size={11} style={{ marginRight: 4 }} />
                {tx('Folder', 'Pasta')}
              </button>
            </div>
            {summary.stats.map((st, idx) => (
              <div key={idx} className="etq-stat-row">
                <span>
                  {st.measuredDb.toFixed(1)} → <strong>{st.finalDb.toFixed(1)} dB</strong>
                </span>
                <span>
                  {tx('Peak', 'Pico')} {st.peakAfterDb.toFixed(1)} dB
                </span>
                <span>
                  {isPt ? 'Ganho médio' : 'Avg gain'}{' '}
                  {st.avgGainDb >= 0 ? `+${st.avgGainDb.toFixed(1)}` : st.avgGainDb.toFixed(1)} dB
                </span>
                {st.dualMono && <span className="etq-dual-pill">Dual Mono</span>}
              </div>
            ))}
            {summary.notRestored.length > 0 && (
              <div className="etq-warn-pill" style={{ marginTop: 6 }}>
                {tx('Not restored:', 'Não restaurado:')} {summary.notRestored.join(', ')}
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="etq-footer">
        {!running && error && <div className="etq-footer-error">{error}</div>}
        {running ? (
          <div className="etq-progress-wrap">
            <div className="etq-progress-top">
              <span>{progress?.detail ?? tx('Processing Etiquette...', 'Processando Etiquette...')}</span>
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
              {tx('Cancel', 'Cancelar')}
            </button>
          </div>
        ) : (
          <div className="etq-footer-action">
            {disabledReason && <div className="etq-disabled-hint">{disabledReason}</div>}
            <button
              type="button"
              className="btn-primary etq-run-btn"
              disabled={!canRun}
              title={disabledReason ?? tx('Level audio and place on timeline', 'Nivelar áudio e aplicar na timeline')}
              onClick={() => void runEtiquetteLeveling(prefs.scope === 'track' ? selectedTracks : undefined)}
            >
              <Play size={12} />
              {tx('Level Audio & Apply to Timeline', 'Nivelar Áudio e Aplicar na Timeline')}
            </button>
          </div>
        )}
      </footer>
    </div>
  );
};
