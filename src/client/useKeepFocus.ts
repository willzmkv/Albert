import { useEffect, type RefObject } from 'react';

/**
 * Pressing a button of the panel leaves the keyboard focus on the panel itself. A focused button that turns off, as
 * most do while the panel works, makes CEP send the next keys to Premiere until another click, even if the page moves
 * the focus back: Ctrl+Z would then undo far more than the last step here.
 */
export function useKeepFocus(rootRef: RefObject<HTMLElement>): void {
  useEffect(() => {
    const root = rootRef.current;
    const onMouseDown = (e: MouseEvent) => {
      if ((e.target as Element).closest('button')) e.preventDefault();
    };
    root?.addEventListener('mousedown', onMouseDown);
    return () => root?.removeEventListener('mousedown', onMouseDown);
  }, [rootRef]);
}
