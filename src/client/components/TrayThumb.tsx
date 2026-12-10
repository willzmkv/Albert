import React, { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { filePathToUrl } from '../cepBridge';

export interface TrayThumbProps {
  name: string;
  /** Still shown at rest; the middle frame of the animation. */
  poster: string | null;
  frames: string[];
  fps: number;
  /** Plays the frames while true (the row is hovered). */
  playing: boolean;
}

/** A Tray's preview as a small thumbnail: still poster, animated while `playing`. Falls back to an icon without a preview. */
export const TrayThumb: React.FC<TrayThumbProps> = ({ name, poster, frames, fps, playing }) => {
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
  if (!shown) return <Archive size={12} className="plates-row-icon" aria-hidden="true" />;
  return <img className="plates-thumb" src={filePathToUrl(shown)} alt={name} loading="lazy" draggable={false} />;
};
