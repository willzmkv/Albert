import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';

export type MenuEntry =
  | { type: 'separator' }
  | {
      type?: 'item';
      id: string;
      label: string;
      shortcut?: string;
      checked?: boolean;
      disabled?: boolean;
      onSelect?: () => void;
      children?: MenuEntry[];
    };

interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const VIEWPORT_MARGIN = 4;

function toAnchor(el: Element): AnchorRect {
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

interface MenuLayerProps {
  entries: MenuEntry[];
  anchor: AnchorRect;
  placement: 'below' | 'side';
  align: 'start' | 'end';
  minWidth?: number;
  /** Leaves out the column of ticks. */
  plain?: boolean;
  onCloseAll: () => void;
  onCloseSelf?: () => void;
}

const stopHere = (e: React.SyntheticEvent) => e.stopPropagation();

/**
 * React sends the events of a portal on to the component that opened it. The menu of a workspace tab is opened from
 * inside the tab, which starts a drag and captures the pointer on pointerdown: the item then never got its click.
 */
const keepPointerEvents = {
  onPointerDown: stopHere,
  onMouseDown: stopHere,
  onClick: stopHere,
  onAuxClick: stopHere,
  onDoubleClick: stopHere,
  onContextMenu: stopHere,
};

const MenuLayer: React.FC<MenuLayerProps> = ({
  entries,
  anchor,
  placement,
  align,
  minWidth,
  plain,
  onCloseAll,
  onCloseSelf,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [openSub, setOpenSub] = useState<{ id: string; anchor: AnchorRect } | null>(null);

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left: number;
    let top: number;
    if (placement === 'below') {
      left = align === 'end' ? anchor.right - w : anchor.left;
      top = anchor.bottom + 2;
    } else {
      left = anchor.right - 2;
      top = anchor.top - 4;
      if (left + w > vw - VIEWPORT_MARGIN) left = anchor.left - w + 2;
    }
    left = clamp(left, VIEWPORT_MARGIN, vw - w - VIEWPORT_MARGIN);
    if (top + h > vh - VIEWPORT_MARGIN) {
      const above = anchor.top - h - 2;
      top =
        placement === 'below' && above >= VIEWPORT_MARGIN
          ? above
          : Math.max(VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN);
    }
    setPos({ left, top, maxHeight: vh - VIEWPORT_MARGIN * 2 });
  }, [anchor, placement, align, entries]);

  useEffect(() => {
    layerRef.current?.querySelector<HTMLButtonElement>('button.pm-item:not(:disabled)')?.focus({
      preventScroll: true,
    });
  }, []);

  const focusSibling = (delta: 1 | -1) => {
    const buttons = Array.from(
      layerRef.current?.querySelectorAll<HTMLButtonElement>(':scope > .pm-scroll > button.pm-item:not(:disabled)') ??
        [],
    );
    if (buttons.length === 0) return;
    const idx = buttons.findIndex((b) => b === document.activeElement);
    const next = idx < 0 ? 0 : (idx + delta + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: false });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      focusSibling(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      focusSibling(-1);
    } else if (e.key === 'ArrowLeft' && onCloseSelf) {
      e.preventDefault();
      e.stopPropagation();
      onCloseSelf();
    }
  };

  return createPortal(
    <div
      ref={layerRef}
      className="pm-layer"
      data-pm-layer=""
      role="menu"
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        maxHeight: pos?.maxHeight,
        minWidth,
        visibility: pos ? 'visible' : 'hidden',
      }}
      onKeyDown={handleKeyDown}
      {...keepPointerEvents}
    >
      <div className="pm-scroll">
        {entries.map((entry, i) => {
          if (entry.type === 'separator') {
            return <div key={`sep-${i}`} className="pm-separator" role="separator" />;
          }
          const hasChildren = Boolean(entry.children && entry.children.length > 0);
          const subOpen = openSub?.id === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              role={entry.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={entry.checked}
              aria-haspopup={hasChildren ? 'menu' : undefined}
              aria-expanded={hasChildren ? subOpen : undefined}
              className={`pm-item${subOpen ? ' is-open' : ''}`}
              disabled={entry.disabled}
              onMouseEnter={(e) => {
                if (hasChildren && !entry.disabled) {
                  setOpenSub({ id: entry.id, anchor: toAnchor(e.currentTarget) });
                } else {
                  setOpenSub(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' && hasChildren) {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpenSub({ id: entry.id, anchor: toAnchor(e.currentTarget) });
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (hasChildren) {
                  setOpenSub({ id: entry.id, anchor: toAnchor(e.currentTarget) });
                  return;
                }
                onCloseAll();
                entry.onSelect?.();
              }}
            >
              {!plain && (
                <span className="pm-tick" aria-hidden="true">
                  {entry.checked ? <Check size={12} strokeWidth={2.5} /> : null}
                </span>
              )}
              <span className="pm-label">{entry.label}</span>
              {entry.shortcut && <span className="pm-shortcut">{entry.shortcut}</span>}
              {hasChildren && <ChevronRight size={12} className="pm-chevron" />}
            </button>
          );
        })}
      </div>
      {openSub &&
        (() => {
          const parent = entries.find((en) => en.type !== 'separator' && en.id === openSub.id);
          if (!parent || parent.type === 'separator' || !parent.children) return null;
          return (
            <MenuLayer
              entries={parent.children}
              anchor={openSub.anchor}
              placement="side"
              align="start"
              onCloseAll={onCloseAll}
              onCloseSelf={() => setOpenSub(null)}
            />
          );
        })()}
    </div>,
    document.body,
  );
};

export interface MenuButtonProps {
  entries: MenuEntry[];
  label: string;
  title?: string;
  className?: string;
  align?: 'start' | 'end';
  children: React.ReactNode;
  onOpenChange?: (open: boolean) => void;
}

export const MenuButton: React.FC<MenuButtonProps> = ({
  entries,
  label,
  title,
  className,
  align = 'start',
  children,
  onOpenChange,
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const open = anchor !== null;

  const close = useCallback(() => {
    setAnchor(null);
    onOpenChange?.(false);
  }, [onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target)) return;
      if ((target as Element).closest?.('[data-pm-layer]')) return;
      close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        btnRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`${className ?? ''}${open ? ' is-open' : ''}`.trim()}
        aria-label={label}
        title={title ?? label}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (open) {
            close();
          } else if (btnRef.current) {
            setAnchor(toAnchor(btnRef.current));
            onOpenChange?.(true);
          }
        }}
      >
        {children}
      </button>
      {anchor && (
        <MenuLayer
          entries={entries}
          anchor={anchor}
          placement="below"
          align={align}
          onCloseAll={close}
        />
      )}
    </>
  );
};

export interface ContextMenuProps {
  entries: MenuEntry[];
  at: { x: number; y: number };
  onClose: () => void;
}

/** The same menu, opened at the pointer by a right click. Rendered while open. */
export const ContextMenu: React.FC<ContextMenuProps> = ({ entries, at, onClose }) => {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const anchor = useMemo(() => ({ left: at.x, right: at.x, top: at.y, bottom: at.y }), [at.x, at.y]);

  useEffect(() => {
    const close = () => closeRef.current();
    const onOutside = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('[data-pm-layer]'))) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('scroll', onOutside, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('scroll', onOutside, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, []);

  return <MenuLayer entries={entries} anchor={anchor} placement="below" align="start" plain onCloseAll={onClose} />;
};

export interface DropdownOption {
  value: string;
  label: string;
  disabled?: boolean;
  /** Renders a separator line before this option (Premiere blend-mode style grouping). */
  groupStart?: boolean;
}

export interface DropdownProps {
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  title?: string;
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
  placeholder?: string;
}

/** Premiere-style dropdown: replaces native <select> with the same dark menu look. */
export const Dropdown: React.FC<DropdownProps> = ({
  value,
  options,
  onChange,
  ariaLabel,
  title,
  className,
  style,
  disabled,
  placeholder,
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const open = anchor !== null;
  const close = useCallback(() => setAnchor(null), []);
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target)) return;
      if ((target as Element).closest?.('[data-pm-layer]')) return;
      close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        btnRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [open, close]);

  const entries: MenuEntry[] = [];
  options.forEach((opt, i) => {
    if (opt.groupStart && i > 0) entries.push({ type: 'separator' });
    entries.push({
      id: `opt-${opt.value}`,
      label: opt.label,
      checked: opt.value === value,
      disabled: opt.disabled,
      onSelect: () => onChange(opt.value),
    });
  });

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`pm-dropdown${className ? ` ${className}` : ''}${open ? ' is-open' : ''}`}
        aria-label={ariaLabel}
        title={title}
        style={style}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) close();
          else if (btnRef.current) setAnchor(toAnchor(btnRef.current));
        }}
      >
        <span className="pm-dropdown-label" title={selected?.label ?? placeholder ?? ''}>
          {selected?.label ?? placeholder ?? ''}
        </span>
        <svg className="pm-dropdown-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1.5 3.2 5 6.8l3.5-3.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      {anchor && (
        <MenuLayer
          entries={entries}
          anchor={anchor}
          placement="below"
          align="start"
          minWidth={Math.max(120, Math.round(anchor.right - anchor.left))}
          onCloseAll={close}
        />
      )}
    </>
  );
};

function optionText(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : ''))
    .join('');
}

function collectSelectOptions(children: React.ReactNode): DropdownOption[] {
  const out: DropdownOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as { value?: string | number; children?: React.ReactNode; disabled?: boolean };
    if (child.type === React.Fragment) {
      out.push(...collectSelectOptions(props.children));
    } else if (child.type === 'option') {
      const label = optionText(props.children);
      out.push({ value: String(props.value ?? label), label, disabled: props.disabled });
    }
  });
  return out;
}

export interface PmSelectChangeEvent {
  target: { value: string };
  currentTarget: { value: string };
}

export interface PmSelectProps {
  value: string | number;
  onChange?: (e: PmSelectChangeEvent) => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  disabled?: boolean;
  'aria-label'?: string;
  // Props meant for a native <select> (e.g. drag blockers) are accepted and ignored.
  [extra: string]: unknown;
}

/** Drop-in replacement for `<select>` + `<option>` children that renders the Premiere-style Dropdown. */
export const PmSelect: React.FC<PmSelectProps> = ({
  value,
  onChange,
  children,
  className,
  style,
  title,
  disabled,
  'aria-label': ariaLabel,
}) => (
  <Dropdown
    value={String(value)}
    options={collectSelectOptions(children)}
    onChange={(v) => onChange?.({ target: { value: v }, currentTarget: { value: v } })}
    className={className}
    style={style}
    title={title}
    ariaLabel={ariaLabel}
    disabled={disabled}
  />
);
