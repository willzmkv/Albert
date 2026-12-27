const SHOW_DELAY_MS = 600;
const GAP = 14;

/**
 * Shows the `title` hints of the page inside the page. The browser's own hint is a separate window, and under Wine
 * that window takes the keyboard focus from the panel: with the mouse resting on a keyframe, Delete and Ctrl+Z went
 * to Premiere. The element gets its title back when the mouse leaves it.
 */
export function initTooltips(doc: Document = document): () => void {
  let hovered: Element | null = null;
  let taken = new Map<Element, string>();
  let timer = 0;
  let box: HTMLElement | null = null;

  const takeTitles = (from: Element) => {
    // Every ancestor too: the browser shows the nearest title it finds.
    for (let el: Element | null = from; el; el = el.parentElement) {
      const title = el.getAttribute('title');
      if (title === null) continue;
      taken.set(el, title);
      el.removeAttribute('title');
    }
  };
  // React writes a title again when its text changes under the mouse.
  const rewritten = new MutationObserver(() => {
    if (!hovered) return;
    takeTitles(hovered);
    if (box) show(box.offsetLeft, box.offsetTop);
  });
  const hide = () => {
    window.clearTimeout(timer);
    box?.remove();
    box = null;
  };
  const release = () => {
    hide();
    rewritten.disconnect();
    for (const [el, title] of taken) {
      if (!el.hasAttribute('title')) el.setAttribute('title', title);
    }
    taken = new Map();
    hovered = null;
  };
  const show = (x: number, y: number) => {
    let text: string | undefined;
    for (let el = hovered; el && !text; el = el.parentElement) text = taken.get(el);
    box?.remove();
    box = null;
    if (!text || !hovered?.isConnected) return;
    box = doc.createElement('div');
    box.className = 'app-tooltip';
    box.textContent = text;
    doc.body.appendChild(box);
    const maxX = doc.documentElement.clientWidth - box.offsetWidth - 4;
    const fitsBelow = y + box.offsetHeight + 4 <= doc.documentElement.clientHeight;
    box.style.left = `${Math.max(4, Math.min(x, maxX))}px`;
    box.style.top = `${Math.max(4, fitsBelow ? y : y - 2 * GAP - box.offsetHeight)}px`;
  };

  const onOver = (e: MouseEvent) => {
    const target = e.target as Element;
    if (target === hovered) return;
    release();
    hovered = target;
    takeTitles(target);
    rewritten.observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: ['title'] });
    if (taken.size > 0) {
      const { clientX, clientY } = e;
      timer = window.setTimeout(() => show(clientX, clientY + GAP), SHOW_DELAY_MS);
    }
  };
  const onOut = (e: MouseEvent) => {
    if (!e.relatedTarget) release();
  };

  // Pointer events, since a disabled button sends no mouse events and would keep its own hint.
  doc.addEventListener('pointerover', onOver, true);
  doc.addEventListener('pointerout', onOut, true);
  for (const type of ['pointerdown', 'wheel', 'keydown', 'dragstart']) doc.addEventListener(type, hide, true);
  return () => {
    release();
    doc.removeEventListener('pointerover', onOver, true);
    doc.removeEventListener('pointerout', onOut, true);
    for (const type of ['pointerdown', 'wheel', 'keydown', 'dragstart']) doc.removeEventListener(type, hide, true);
  };
}
