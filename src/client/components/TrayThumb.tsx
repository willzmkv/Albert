import React, { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import { filePathToUrl } from '../cepBridge';

export interface TrayThumbProps {
  name: string;
  /** Still shown at rest; the middle frame of the animation. */
  poster: string | null;
  frames: string[];
  fps: number;
  /** Plays the frames while true (the card is hovered). */
  playing: boolean;
  /** Text under the icon when there is no preview. */
  emptyLabel?: string;
}

/** A Tray's preview filling its container: still poster at rest, animated while `playing`; an icon when there is none. */
export const TrayThumb: React.FC<TrayThumbProps> = ({ name, poster, frames, fps, playing, emptyLabel = '' }) => {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!playing || frames.length < 2) {
      setIndex(0);
      return undefined;
    }
    const timer = setInterval(() => setIndex((i) => (i + 1) % frames.length), Math.round(1000 / Math.max(1, fps)));
    return () => clearInterval(timer);
  }, [playing, frames.length, fps]);

  const shown = playing && frames.length > 0 ? frames[index % frames.length] : poster;
  if (!shown) {
    return (
      <div className="plates-card-empty">
        <Layers size={22} color="#8b8b96" aria-hidden="true" />
        {emptyLabel && <span>{emptyLabel}</span>}
      </div>
    );
  }
  return <img className="plates-card-img" src={filePathToUrl(shown)} alt={name} loading="lazy" draggable={false} />;
};
