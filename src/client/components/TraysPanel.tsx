import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useAlbertStore } from '../state/useAlbertStore';
import { useI18n } from '../useI18n';
import { TraysSubView } from './TraysSubView';

/**
 * The Trays tool on its own: capture the timeline into Trays, keep them in profiles, insert, apply or export them.
 * It used to be a sub-tab of the Valet, but the Valet is meant to stay small and docked, and Trays need room.
 * (It keeps the `valet-panel` class because the Trays styles are scoped under it, and sets `is-narrow` / `is-compact`
 * itself from its own width, as the Valet does, because those classes carry the narrow-width layout.)
 */
export const TraysPanel: React.FC<{ isVisibleInWorkspace?: boolean }> = ({ isVisibleInWorkspace = true }) => {
  const { tx } = useI18n();
  const valetStatus = useAlbertStore((s) => s.valetStatus);
  const valetWarning = useAlbertStore((s) => s.valetWarning);
  const valetError = useAlbertStore((s) => s.valetError);
  const clearValetFeedback = useAlbertStore((s) => s.clearValetFeedback);
  const refreshTrays = useAlbertStore((s) => s.refreshTrays);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (isVisibleInWorkspace) void refreshTrays();
  }, [isVisibleInWorkspace, refreshTrays]);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return undefined;
    const sync = (w?: number) => {
      const next = Math.round(w ?? (el.clientWidth || el.getBoundingClientRect().width));
      setWidth((prev) => (prev === next ? prev : next));
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) sync(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisibleInWorkspace]);

  const classes = ['valet-panel', 'trays-panel', width > 0 && width < 440 ? 'is-narrow' : '', width > 0 && width < 310 ? 'is-compact' : '']
    .filter(Boolean)
    .join(' ');

  const close = (label: string, labelPt: string) => (
    <button
      type="button"
      className="valet-feedback-close"
      onClick={clearValetFeedback}
      aria-label={tx(label, labelPt)}
      title={tx('Close', 'Fechar')}
    >
      <X size={12} />
    </button>
  );

  return (
    <div ref={panelRef} className={classes}>
      {(valetError || valetWarning || valetStatus) && (
        <div style={{ padding: '6px 8px 0', display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
          {valetError && (
            <div className="valet-feedback error" role="alert">
              <span className="valet-feedback-text">{valetError}</span>
              {close('Close error', 'Fechar erro')}
            </div>
          )}
          {valetWarning && !valetError && (
            <div className="valet-feedback warn" role="status">
              <span className="valet-feedback-text">{valetWarning}</span>
              {close('Close warning', 'Fechar aviso')}
            </div>
          )}
          {valetStatus && !valetError && (
            <div className="valet-feedback ok">
              <span className="valet-feedback-text">{valetStatus}</span>
              {close('Close status', 'Fechar status')}
            </div>
          )}
        </div>
      )}
      <TraysSubView isVisibleInWorkspace={isVisibleInWorkspace} />
    </div>
  );
};
