import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFlyoutMenuXml,
  extractFlyoutMenuId,
  indexFlyoutActions,
  listenPanelFlyout,
  setPanelFlyout,
} from '../src/client/hostFlyout';
import type { MenuEntry } from '../src/client/components/PremiereMenu';

describe('hostFlyout', () => {
  afterEach(() => {
    delete (globalThis as { __adobe_cep__?: unknown }).__adobe_cep__;
  });

  const entries = (onSettings: () => void): MenuEntry[] => [
    { id: 'module-edit', label: 'Edit (2)', checked: true, onSelect: () => undefined },
    { type: 'separator' },
    {
      id: 'layouts',
      label: 'Layouts',
      children: [{ id: 'layout-single', label: 'Single "Pane" & <more>', onSelect: () => undefined }],
    },
    { id: 'reindex', label: 'Reindex', disabled: true, onSelect: () => undefined },
    { id: 'settings', label: 'Settings…', shortcut: 'Ctrl+,', onSelect: onSettings },
  ];

  it('serializes checked, disabled, separators, submenus and escapes XML', () => {
    const xml = buildFlyoutMenuXml(entries(() => undefined));
    expect(xml.startsWith('<Menu>')).toBe(true);
    expect(xml).toContain('<MenuItem Id="module-edit" Label="Edit (2)" Enabled="true" Checked="true"/>');
    expect(xml).toContain('<MenuItem Label="---" />');
    expect(xml).toContain('<MenuItem Label="Layouts"><MenuItem Id="layout-single"');
    expect(xml).toContain('Label="Single &quot;Pane&quot; &amp; &lt;more&gt;"');
    expect(xml).toContain('Id="reindex" Label="Reindex" Enabled="false"');
    expect(xml).toContain('Label="Settings…   Ctrl+,"');
  });

  it('indexes only enabled leaf handlers', () => {
    const onSettings = vi.fn();
    const map = indexFlyoutActions(entries(onSettings));
    expect([...map.keys()].sort()).toEqual(['layout-single', 'module-edit', 'settings']);
    map.get('settings')?.();
    expect(onSettings).toHaveBeenCalledOnce();
  });

  it('reads the menu id from object or JSON-string event data', () => {
    expect(extractFlyoutMenuId({ data: { menuId: 'settings' } })).toBe('settings');
    expect(extractFlyoutMenuId({ data: JSON.stringify({ menuId: 'settings' }) })).toBe('settings');
    expect(extractFlyoutMenuId({ data: 'not json' })).toBeNull();
    expect(extractFlyoutMenuId({})).toBeNull();
    expect(extractFlyoutMenuId(null)).toBeNull();
  });

  it('is a no-op outside CEP', () => {
    expect(setPanelFlyout(entries(() => undefined))).toBe(false);
    expect(listenPanelFlyout()).toBeTypeOf('function');
  });

  it('registers the flyout, skips unchanged XML and dispatches clicks', () => {
    const handlers: Array<(ev: { data?: unknown }) => void> = [];
    const invokeSync = vi.fn();
    (globalThis as { __adobe_cep__?: unknown }).__adobe_cep__ = {
      invokeSync,
      addEventListener: (_t: string, h: (ev: { data?: unknown }) => void) => handlers.push(h),
      removeEventListener: vi.fn(),
    };
    const onSettings = vi.fn();
    const menu = entries(onSettings);
    expect(setPanelFlyout(menu)).toBe(true);
    expect(invokeSync).toHaveBeenCalledWith('setPanelFlyoutMenu', expect.stringContaining('<Menu>'));
    const calls = invokeSync.mock.calls.length;
    setPanelFlyout(entries(onSettings));
    expect(invokeSync.mock.calls.length).toBe(calls);

    listenPanelFlyout();
    handlers[0]({ data: { menuId: 'settings' } });
    expect(onSettings).toHaveBeenCalledOnce();
  });
});
