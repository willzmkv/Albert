import type { MenuEntry } from './components/PremiereMenu';

const FLYOUT_CLICKED_EVENT = 'com.adobe.csxs.events.flyoutMenuClicked';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function flyoutLabel(entry: Extract<MenuEntry, { label: string }>): string {
  // The CEP flyout has no shortcut column, so the hint goes inline.
  return entry.shortcut ? `${entry.label}   ${entry.shortcut}` : entry.label;
}

function entriesToXml(entries: MenuEntry[]): string {
  return entries
    .map((entry) => {
      if (entry.type === 'separator') return '<MenuItem Label="---" />';
      const label = escapeXml(flyoutLabel(entry));
      if (entry.children && entry.children.length > 0) {
        return `<MenuItem Label="${label}">${entriesToXml(entry.children)}</MenuItem>`;
      }
      return `<MenuItem Id="${escapeXml(entry.id)}" Label="${label}" Enabled="${entry.disabled ? 'false' : 'true'}" Checked="${entry.checked ? 'true' : 'false'}"/>`;
    })
    .join('');
}

/** Serializes menu entries to the XML accepted by CSInterface.setPanelFlyoutMenu. */
export function buildFlyoutMenuXml(entries: MenuEntry[]): string {
  return `<Menu>${entriesToXml(entries)}</Menu>`;
}

/** Maps every leaf entry id to its handler so a flyout click can be dispatched. */
export function indexFlyoutActions(entries: MenuEntry[]): Map<string, () => void> {
  const map = new Map<string, () => void>();
  const walk = (list: MenuEntry[]) => {
    for (const entry of list) {
      if (entry.type === 'separator') continue;
      if (entry.children) walk(entry.children);
      else if (entry.onSelect && !entry.disabled) map.set(entry.id, entry.onSelect);
    }
  };
  walk(entries);
  return map;
}

interface FlyoutRuntime {
  invokeSync?: (name: string, payload: string) => unknown;
  addEventListener?: (type: string, handler: (ev: { data?: unknown }) => void) => void;
  removeEventListener?: (type: string, handler: (ev: { data?: unknown }) => void) => void;
}

function getRuntime(): FlyoutRuntime | null {
  return (globalThis as { __adobe_cep__?: FlyoutRuntime }).__adobe_cep__ ?? null;
}

export function extractFlyoutMenuId(ev: { data?: unknown } | null | undefined): string | null {
  let data = ev?.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  const id = (data as { menuId?: unknown } | undefined)?.menuId;
  return typeof id === 'string' && id ? id : null;
}

let lastXml = '';
let actions = new Map<string, () => void>();

/** Installs/refreshes the Premiere panel flyout (≡). Returns false outside CEP. */
export function setPanelFlyout(entries: MenuEntry[]): boolean {
  const cep = getRuntime();
  if (!cep?.invokeSync) return false;
  actions = indexFlyoutActions(entries);
  const xml = buildFlyoutMenuXml(entries);
  if (xml === lastXml) return true;
  try {
    cep.invokeSync('setPanelFlyoutMenu', xml);
    lastXml = xml;
    return true;
  } catch {
    return false;
  }
}

/** Subscribes to flyout clicks once; returns an unsubscribe function. */
export function listenPanelFlyout(): () => void {
  const cep = getRuntime();
  if (!cep?.addEventListener) return () => undefined;
  const handler = (ev: { data?: unknown }) => {
    const id = extractFlyoutMenuId(ev);
    if (id) actions.get(id)?.();
  };
  cep.addEventListener(FLYOUT_CLICKED_EVENT, handler);
  return () => cep.removeEventListener?.(FLYOUT_CLICKED_EVENT, handler);
}
