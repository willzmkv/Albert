import { describe, expect, it } from 'vitest';
import {
  ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH,
  ALBERT_CONTROL_SURFACE_PLUGIN_ID,
  buildDefaultControlSurfaceSettingsXml,
  patchControlSurfaceSettingsXml,
} from '../src/shared/controlSurfaceXml';

const OTHER = 'C:\\Program Files\\Adobe\\Common\\Plug-ins\\ControlSurface\\Other.acsrf';

const withOtherPlugin = (eol = '\n') =>
  [
    '<?xml version="1.0"?>',
    '<prop.map version="4">',
    '<prop.list>',
    '<prop.pair>',
    '<key>ActivePluginIDs</key>',
    '<prop.list>',
    '<prop.pair>',
    '<key>PluginID0</key>',
    '<ustring>Other.Plugin</ustring>',
    '</prop.pair>',
    '</prop.list>',
    '</prop.pair>',
    '<prop.pair>',
    '<key>PluginList</key>',
    '<prop.list>',
    '<prop.pair>',
    `<key>${OTHER}</key>`,
    '<prop.list>',
    '<prop.pair>',
    '<key>ID</key>',
    '<ustring>Other.Plugin</ustring>',
    '</prop.pair>',
    '</prop.list>',
    '</prop.pair>',
    '</prop.list>',
    '</prop.pair>',
    '</prop.list>',
    '</prop.map>',
    '',
  ].join(eol);

const count = (text: string, needle: string): number => text.split(needle).length - 1;

describe('buildDefaultControlSurfaceSettingsXml', () => {
  it('registers Albert as active plugin with its path and name, with CRLF line endings', () => {
    const xml = buildDefaultControlSurfaceSettingsXml();
    expect(xml).toContain(`<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_ID}</ustring>`);
    expect(xml).toContain(`<key>${ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH}</key>`);
    expect(xml).toContain('<ustring>Albert Control Surface</ustring>');
    expect(xml.split('\n').every((l, i, a) => i === a.length - 1 || l.endsWith('\r'))).toBe(true);
  });
});

describe('patchControlSurfaceSettingsXml', () => {
  it('builds the default document from an empty or non-settings file', () => {
    for (const raw of ['', '   \n', 'garbage']) {
      const res = patchControlSurfaceSettingsXml(raw);
      expect(res.changed).toBe(true);
      expect(res.xml).toBe(buildDefaultControlSurfaceSettingsXml());
    }
  });

  it('adds Albert next to another plugin without touching it, numbering the new PluginID after the highest', () => {
    const res = patchControlSurfaceSettingsXml(withOtherPlugin());
    expect(res.changed).toBe(true);
    expect(res.xml).toContain('<ustring>Other.Plugin</ustring>');
    expect(res.xml).toContain(`<key>${OTHER}</key>`);
    expect(res.xml).toContain('<key>PluginID1</key>');
    expect(count(res.xml, `<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_ID}</ustring>`)).toBe(2); // active + list
    expect(count(res.xml, '<prop.list>')).toBe(count(res.xml, '</prop.list>'));
    expect(count(res.xml, '<prop.pair>')).toBe(count(res.xml, '</prop.pair>'));
  });

  it('is idempotent', () => {
    const once = patchControlSurfaceSettingsXml(withOtherPlugin()).xml;
    const twice = patchControlSurfaceSettingsXml(once);
    expect(twice.changed).toBe(false);
    expect(twice.xml).toBe(once);
    const fresh = patchControlSurfaceSettingsXml(buildDefaultControlSurfaceSettingsXml());
    expect(fresh.changed).toBe(false);
  });

  it('keeps the file line endings', () => {
    const res = patchControlSurfaceSettingsXml(withOtherPlugin('\r\n'));
    expect(res.xml).not.toMatch(/[^\r]\n/);
  });

  it('fills self-closing lists', () => {
    const raw = ['<?xml version="1.0"?>', '<prop.map version="4">', '<prop.list>', '<prop.pair>', '<key>ActivePluginIDs</key>', '<prop.list/>', '</prop.pair>', '<prop.pair>', '<key>PluginList</key>', '<prop.list/>', '</prop.pair>', '</prop.list>', '</prop.map>', ''].join('\n');
    const res = patchControlSurfaceSettingsXml(raw);
    expect(res.changed).toBe(true);
    expect(res.xml).toContain('<key>PluginID0</key>');
    expect(res.xml).toContain(`<key>${ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH}</key>`);
    expect(count(res.xml, '<prop.list>')).toBe(count(res.xml, '</prop.list>'));
  });

  it('inserts missing sections at the root list', () => {
    const raw = ['<?xml version="1.0"?>', '<prop.map version="4">', '<prop.list>', '<prop.pair>', '<key>SettingsVersion</key>', '<int size="32" type="unsigned">1</int>', '</prop.pair>', '</prop.list>', '</prop.map>', ''].join('\n');
    const res = patchControlSurfaceSettingsXml(raw);
    expect(res.xml).toContain('<key>ActivePluginIDs</key>');
    expect(res.xml).toContain('<key>PluginList</key>');
    expect(res.xml).toContain('<key>SettingsVersion</key>');
  });

  it('repoints a registered Albert plugin whose path changed (e.g. moved install)', () => {
    const oldPath = 'D:\\Old\\Albert_ControlSurface.acsrf';
    const raw = buildDefaultControlSurfaceSettingsXml(oldPath);
    const res = patchControlSurfaceSettingsXml(raw);
    expect(res.changed).toBe(true);
    expect(res.xml).toContain(`<key>${ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH}</key>`);
    expect(res.xml).not.toContain(oldPath);
  });

  it('writes paths with XML or replacement-pattern characters literally and escaped', () => {
    const odd = 'C:\\Tools & Co\\$&\\Albert_ControlSurface.acsrf';
    const res = patchControlSurfaceSettingsXml(buildDefaultControlSurfaceSettingsXml(), odd);
    expect(res.xml).toContain('<key>C:\\Tools &amp; Co\\$&amp;\\Albert_ControlSurface.acsrf</key>');
    expect(res.xml).not.toContain('Tools & Co');
    // repointing an existing registration must not interpret $& or $1 either
    const old = buildDefaultControlSurfaceSettingsXml('D:\\Old\\Albert_ControlSurface.acsrf');
    const moved = patchControlSurfaceSettingsXml(old, 'C:\\a$1b\\$&\\Albert_ControlSurface.acsrf');
    expect(moved.xml).toContain('<key>C:\\a$1b\\$&amp;\\Albert_ControlSurface.acsrf</key>');
    expect(moved.xml).not.toContain('D:\\Old');
  });
});
