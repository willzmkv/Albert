import { useEffect, useRef } from 'react';

/**
 * Keyboard behaviour every modal dialog needs: focus moves into the dialog when it opens (so Tab and screen readers start
 * there), Escape closes it from anywhere on the page, and focus goes back to what had it before. Escape that something
 * inside already handled (a shortcut recorder, a closed dropdown) is left alone.
 */
export function useDialogBehavior(open: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previous = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    dialogRef.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      try {
        previous?.focus?.({ preventScroll: true });
      } catch {
        // the previous element may be gone
      }
    };
  }, [open]);

  return dialogRef;
}
