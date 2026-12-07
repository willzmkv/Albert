import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH,
  ALBERT_CONTROL_SURFACE_PLUGIN_ID,
  ALBERT_CONTROL_SURFACE_PLUGIN_NAME,
  ensureControlSurfaceSettingsXml,
  execControlSurfaceCommand,
  patchControlSurfaceSettingsXml,
  pingControlSurface,
  readControlSurfaceStatus,
} from '../src/node/controlSurfaceClient';

describe('controlSurfaceClient & ControlSurfaceSettings XML', () => {
  it('patches ControlSurfaceSettings.xml preserving MHPC.ControlSurface and staying idempotent', () => {
    const existingXml = [
      '<?xml version="1.0"?>',
      '<prop.map version="4">',
      '<prop.list>',
      '<prop.pair>',
      '<key>ActivePluginIDs</key>',
      '<prop.list>',
      '<prop.pair>',
      '<key>PluginID0</key>',
      '<ustring>MHPC.ControlSurface</ustring>',
      '</prop.pair>',
      '</prop.list>',
      '</prop.pair>',
      '<prop.pair>',
      '<key>PluginList</key>',
      '<prop.list>',
      '<prop.pair>',
      '<key>C:\\Program Files\\Adobe\\Common\\Plug-ins\\ControlSurface\\MHPC_ControlSurface.acsrf</key>',
      '<prop.list>',
      '<prop.pair>',
      '<key>ID</key>',
      '<ustring>MHPC.ControlSurface</ustring>',
      '</prop.pair>',
      '<prop.pair>',
      '<key>Name</key>',
      '<ustring>MHPC.ControlSurface</ustring>',
      '</prop.pair>',
      '</prop.list>',
      '</prop.pair>',
      '</prop.list>',
      '</prop.pair>',
      '<prop.pair>',
      '<key>PluginSettingsList</key>',
      '<prop.list/>',
      '</prop.pair>',
      '<prop.pair>',
      '<key>SettingsVersion</key>',
      '<int size="32" type="unsigned">1</int>',
      '</prop.pair>',
      '</prop.list>',
      '</prop.map>',
    ].join('\r\n');

    const first = patchControlSurfaceSettingsXml(existingXml);
    expect(first.changed).toBe(true);
    expect(first.xml).toContain('<key>PluginID0</key>');
    expect(first.xml).toContain('<ustring>MHPC.ControlSurface</ustring>');
    expect(first.xml).toContain('<key>PluginID1</key>');
    expect(first.xml).toContain(`<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_ID}</ustring>`);
    expect(first.xml).toContain(`<key>${ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH}</key>`);
    expect(first.xml).toContain(`<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_NAME}</ustring>`);

    const second = patchControlSurfaceSettingsXml(first.xml);
    expect(second.changed).toBe(false);
    expect(second.xml).toBe(first.xml);

    // Self-closing <prop.list/> expansion
    const minimalSelfClosing = existingXml
      .replace(
        /<key>ActivePluginIDs<\/key>[\s\S]*?<\/prop\.pair>\r\n(?=<prop\.pair>\r\n<key>PluginList)/,
        '<key>ActivePluginIDs</key>\r\n<prop.list/>\r\n',
      );
    const expanded = patchControlSurfaceSettingsXml(minimalSelfClosing);
    expect(expanded.changed).toBe(true);
    expect(expanded.xml).toContain(`<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_ID}</ustring>`);

    // Empty / missing XML creates full valid document
    const created = patchControlSurfaceSettingsXml('');
    expect(created.changed).toBe(true);
    expect(created.xml).toContain('<prop.map version="4">');
    expect(created.xml).toContain(`<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_ID}</ustring>`);

    // Updates stale PluginList key path when ID already exists under an older path
    const stalePathXml = first.xml.replace(
      `<key>${ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH}</key>`,
      '<key>C:\\OldPath\\Albert_ControlSurface.acsrf</key>',
    );
    const updatedPath = patchControlSurfaceSettingsXml(stalePathXml);
    expect(updatedPath.changed).toBe(true);
    expect(updatedPath.xml).toContain(`<key>${ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH}</key>`);
    expect(updatedPath.xml).not.toContain('C:\\OldPath\\Albert_ControlSurface.acsrf');
  });

  it('ensureControlSurfaceSettingsXml updates 27.0 and discovered version directories safely', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-cs-xml-'));
    try {
      const v26Dir = path.join(tmpRoot, '26.0', 'ControlSurface');
      fs.mkdirSync(v26Dir, { recursive: true });
      fs.writeFileSync(
        path.join(v26Dir, 'ControlSurfaceSettings.xml'),
        '<?xml version="1.0"?>\n<prop.map version="4">\n<prop.list>\n<prop.pair>\n<key>ActivePluginIDs</key>\n<prop.list/>\n</prop.pair>\n<prop.pair>\n<key>PluginList</key>\n<prop.list/>\n</prop.pair>\n</prop.list>\n</prop.map>\n',
        'utf8',
      );
      fs.mkdirSync(path.join(tmpRoot, 'Logs'), { recursive: true });

      const firstRun = ensureControlSurfaceSettingsXml({ premiereAppDataRoot: tmpRoot });
      expect(firstRun.errors).toEqual([]);
      expect(firstRun.updatedFiles).toEqual([
        path.join(tmpRoot, '26.0', 'ControlSurface', 'ControlSurfaceSettings.xml'),
        path.join(tmpRoot, '27.0', 'ControlSurface', 'ControlSurfaceSettings.xml'),
      ]);

      const secondRun = ensureControlSurfaceSettingsXml({ premiereAppDataRoot: tmpRoot });
      expect(secondRun.updatedFiles).toEqual([]);
      expect(secondRun.unchangedFiles).toHaveLength(2);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('reads status snapshots and round-trips ping + exec commands over a Windows named pipe', async () => {
    const tmpStatusDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-cs-status-'));
    const pipeName = `\\\\.\\pipe\\albert-cs-test-${process.pid}-${Date.now()}`;
    const requests: Array<Record<string, unknown>> = [];

    const server = net.createServer((socket) => {
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const nl = buf.indexOf('\n');
        if (nl < 0) return;
        const req = JSON.parse(buf.slice(0, nl)) as { id?: string; op?: string; commandId?: string };
        requests.push(req);
        if (req.op === 'ping') {
          socket.write(
            JSON.stringify({
              ok: true,
              id: req.id,
              op: 'ping',
              updateCounter: 42,
              commandCount: 912,
              matchedAdjustmentCommands: [
                {
                  contextId: 'Timeline',
                  contextName: 'Timeline',
                  commandId: 'cmd.clip.adjustmentlayer',
                  commandName: 'Adjustment Layer',
                },
              ],
            }) + '\n',
          );
        } else {
          socket.write(
            JSON.stringify({
              ok: true,
              id: req.id,
              op: 'exec',
              commandId: req.commandId,
              contextId: 'Timeline',
              spErr: 0,
              updateCounter: 43,
              commandCount: 912,
            }) + '\n',
          );
        }
        socket.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(pipeName, resolve));
    try {
      const missingPing = await pingControlSurface(200, `${pipeName}-missing`);
      expect(missingPing.ok).toBe(false);
      expect(missingPing.transportAvailable).toBe(false);

      const okPing = await pingControlSurface(1000, pipeName);
      expect(okPing.ok).toBe(true);
      expect(okPing.transportAvailable).toBe(true);
      expect(okPing.commandCount).toBe(912);
      expect(okPing.matchedAdjustmentCommands?.[0].commandId).toBe('cmd.clip.adjustmentlayer');

      const execAck = await execControlSurfaceCommand('cmd.clip.adjustmentlayer', {
        pipeName,
        timeoutMs: 1000,
      });
      expect(execAck.ok).toBe(true);
      expect(execAck.transportAvailable).toBe(true);
      expect(execAck.spErr).toBe(0);
      expect(execAck.contextId).toBe('Timeline');
      expect(requests).toHaveLength(2);

      const statusPath = path.join(tmpStatusDir, 'status.json');
      fs.writeFileSync(
        statusPath,
        JSON.stringify({ pluginId: ALBERT_CONTROL_SURFACE_PLUGIN_ID, connected: true, commandCount: 912 }),
        'utf8',
      );
      expect(readControlSurfaceStatus(statusPath)).toMatchObject({
        pluginId: ALBERT_CONTROL_SURFACE_PLUGIN_ID,
        connected: true,
        commandCount: 912,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpStatusDir, { recursive: true, force: true });
    }
  });
});
