import React, { useEffect, useRef, useState } from 'react';
import {
  SCRUB_DEAD_ZONE_PX,
  clampToRange,
  formatScrubValue,
  parseTypedNumber,
  scrubbedValue,
  steppedValue,
} from '../scrubMath';

interface ScrubNumberProps {
  value: number;
  onCommit: (next: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  ariaLabel: string;
  /** Minimum ms between commits while dragging, so a drag does not flood the host with calls. */
  commitIntervalMs?: number;
}

/**
 * Premiere-style blue number: drag it sideways to scrub (Shift = fine, Ctrl = coarse), click it to type.
 * Shows the dragged value immediately and sends it to the host at a throttled rate plus once on release.
 */
export const ScrubNumber: React.FC<ScrubNumberProps> = ({
  value,
  onCommit,
  step = 1,
  min,
  max,
  suffix,
  ariaLabel,
  commitIntervalMs = 90,
}) => {
  const [draft, setDraft] = useState<number | null>(null);
  /** The last committed value, shown until the host reports back, so the number does not flick to the old one. */
  const [held, setHeld] = useState<number | null>(null);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const dragRef = useRef<{ startX: number; startValue: number; moved: boolean; latest: number } | null>(null);
  const lastCommitRef = useRef(0);
  const trailingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  useEffect(
    () => () => {
      if (trailingRef.current) clearTimeout(trailingRef.current);
    },
    [],
  );

  useEffect(() => {
    setHeld(null);
  }, [value]);

  useEffect(() => {
    if (held === null) return undefined;
    const timer = setTimeout(() => setHeld(null), 3000);
    return () => clearTimeout(timer);
  }, [held]);

  const shown = draft ?? held ?? value;

  const commit = (next: number) => {
    lastCommitRef.current = Date.now();
    setHeld(next);
    onCommitRef.current(next);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || typing) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { startX: e.clientX, startValue: value, moved: false, latest: value };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < SCRUB_DEAD_ZONE_PX) return;
    d.moved = true;
    const next = scrubbedValue(d.startValue, dx, { min, max, step }, { fine: e.shiftKey, coarse: e.ctrlKey || e.metaKey });
    d.latest = next;
    setDraft(next);
    const wait = commitIntervalMs - (Date.now() - lastCommitRef.current);
    if (wait <= 0) {
      commit(next);
    } else if (!trailingRef.current) {
      trailingRef.current = setTimeout(() => {
        trailingRef.current = null;
        if (dragRef.current) commit(dragRef.current.latest);
      }, wait);
    }
  };

  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (trailingRef.current) {
      clearTimeout(trailingRef.current);
      trailingRef.current = null;
    }
    if (!d) return;
    if (d.moved) {
      commit(d.latest);
      setDraft(null);
    } else {
      setText(formatScrubValue(value, step));
      setTyping(true);
    }
  };

  // A cancelled gesture (focus loss, system interruption) is not a release: put the start value back, never open typing.
  const onPointerCancel = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (trailingRef.current) {
      clearTimeout(trailingRef.current);
      trailingRef.current = null;
    }
    if (!d) return;
    setDraft(null);
    if (d.moved) commit(d.startValue);
  };

  const finishTyping = (accept: boolean) => {
    setTyping(false);
    if (!accept) return;
    const parsed = parseTypedNumber(text);
    if (parsed === null) return;
    const next = clampToRange(parsed, { min, max });
    if (next !== value) commit(next);
  };

  if (typing) {
    return (
      <input
        className="pm-scrub-input"
        type="text"
        inputMode="decimal"
        autoFocus
        value={text}
        aria-label={ariaLabel}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finishTyping(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finishTyping(true);
          else if (e.key === 'Escape') finishTyping(false);
        }}
      />
    );
  }

  return (
    <span
      className={`pm-scrub${draft !== null ? ' is-scrubbing' : ''}`}
      role="spinbutton"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuenow={shown}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          e.preventDefault();
          commit(steppedValue(shown, 1, { min, max, step }, e.shiftKey));
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          e.preventDefault();
          commit(steppedValue(shown, -1, { min, max, step }, e.shiftKey));
        } else if (e.key === 'Enter') {
          setText(formatScrubValue(value, step));
          setTyping(true);
        }
      }}
    >
      {formatScrubValue(shown, step)}
      {suffix ? <span className="pm-scrub-suffix"> {suffix}</span> : null}
    </span>
  );
};
