import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fsBridge from '../src/node/fsBridge';
import * as updaterStore from '../src/node/updaterStore';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

// Store actions that install an Albert package: they must only arm a package that was staged and validated now.

describe('Albert update install actions', () => {
  const g = globalThis as { __adobe_cep__?: unknown };
  let prevCep: unknown;
  const restore: Array<() => void> = [];

  const withExtensionRoot = (root: string | null) => {
    g.__adobe_cep__ = root === null ? undefined : { getSystemPath: () => root };
  };
  const updater = () => useAlbertStore.getState().updaterState;

  beforeEach(() => {
    prevCep = g.__adobe_cep__;
    const nodeSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(true);
    restore.push(() => nodeSpy.mockRestore());
    useAlbertStore.setState({
      updaterStagedDir: null,
      updaterStagedVersion: null,
      updaterState: { ...updater(), downloading: false, lastError: null, pendingResult: null },
    });
  });
  afterEach(() => {
    g.__adobe_cep__ = prevCep;
    while (restore.length) restore.pop()!();
    useAlbertStore.setState({ updaterStagedDir: null, updaterStagedVersion: null });
  });

  describe('armAlbertUpdateInstall', () => {
    it('does nothing without a staged package', async () => {
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => undefined as never);
      restore.push(() => arm.mockRestore());
      await useAlbertStore.getState().armAlbertUpdateInstall();
      expect(arm).not.toHaveBeenCalled();
    });

    it('reports a missing extension folder instead of arming', async () => {
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => undefined as never);
      restore.push(() => arm.mockRestore());
      withExtensionRoot(null);
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue('C:\\definitely\\not\\an\\extension');
      restore.push(() => cwd.mockRestore());
      useAlbertStore.setState({ updaterStagedDir: 'C:\\stage', updaterStagedVersion: '2.0.0' });
      await useAlbertStore.getState().armAlbertUpdateInstall();
      expect(arm).not.toHaveBeenCalled();
      expect(updater().lastError).toMatch(/extens/i);
    });

    it('arms the staged package against the extension folder and shows it as pending', async () => {
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => undefined as never);
      restore.push(() => arm.mockRestore());
      withExtensionRoot('C:/ext/com.albert.premiere');
      useAlbertStore.setState({ updaterStagedDir: 'C:\\stage', updaterStagedVersion: '2.0.0' });
      await useAlbertStore.getState().armAlbertUpdateInstall();
      expect(arm).toHaveBeenCalledTimes(1);
      expect((arm.mock.calls[0][0] as { stagedDir: string; version: string }).stagedDir).toBe('C:\\stage');
      expect((arm.mock.calls[0][0] as { version: string }).version).toBe('2.0.0');
      expect(updater().pendingResult).toMatchObject({ status: 'pending', version: '2.0.0' });
      expect(updater().lastError).toBeNull();
    });

    it('keeps the error when arming fails and does not claim it is pending', async () => {
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => {
        throw new Error('cannot write swap script');
      });
      restore.push(() => arm.mockRestore());
      withExtensionRoot('C:/ext/com.albert.premiere');
      useAlbertStore.setState({ updaterStagedDir: 'C:\\stage', updaterStagedVersion: '2.0.0' });
      await useAlbertStore.getState().armAlbertUpdateInstall();
      expect(updater().lastError).toBe('cannot write swap script');
      expect(updater().pendingResult).toBeNull();
    });
  });

  describe('installLocalUpdatePackage', () => {
    it('validates and arms a chosen package', async () => {
      const stage = vi
        .spyOn(updaterStore, 'stageUpdateFromPackage')
        .mockResolvedValue({ stagedDir: 'C:\\stage', version: '2.1.0' } as never);
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => undefined as never);
      restore.push(() => stage.mockRestore(), () => arm.mockRestore());
      withExtensionRoot('C:/ext/com.albert.premiere');
      await useAlbertStore.getState().installLocalUpdatePackage('C:\\Downloads\\Albert.zip');
      expect(stage.mock.calls[0][0]).toBe('C:\\Downloads\\Albert.zip');
      expect(arm).toHaveBeenCalledTimes(1);
      expect(useAlbertStore.getState().updaterStagedVersion).toBe('2.1.0');
      expect(updater().pendingResult).toMatchObject({ status: 'pending', version: '2.1.0' });
      expect(updater().downloading).toBe(false);
    });

    it('only stages when the extension folder is unknown', async () => {
      const stage = vi
        .spyOn(updaterStore, 'stageUpdateFromPackage')
        .mockResolvedValue({ stagedDir: 'C:\\stage', version: '2.1.0' } as never);
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => undefined as never);
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue('C:\\definitely\\not\\an\\extension');
      restore.push(() => stage.mockRestore(), () => arm.mockRestore(), () => cwd.mockRestore());
      withExtensionRoot(null);
      await useAlbertStore.getState().installLocalUpdatePackage('C:\\Downloads\\Albert.zip');
      expect(arm).not.toHaveBeenCalled();
      expect(useAlbertStore.getState().updaterStagedDir).toBe('C:\\stage');
    });

    it('surfaces an invalid package and leaves nothing armed', async () => {
      const stage = vi.spyOn(updaterStore, 'stageUpdateFromPackage').mockRejectedValue(new Error('manifest sha mismatch'));
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => undefined as never);
      restore.push(() => stage.mockRestore(), () => arm.mockRestore());
      withExtensionRoot('C:/ext/com.albert.premiere');
      await useAlbertStore.getState().installLocalUpdatePackage('C:\\Downloads\\Bad.zip');
      expect(arm).not.toHaveBeenCalled();
      expect(updater().lastError).toBe('manifest sha mismatch');
      expect(updater().downloading).toBe(false);
    });

    it('drops a previously staged package when the new one fails validation, so the old one cannot be armed by mistake', async () => {
      useAlbertStore.setState({ updaterStagedDir: 'C:\old-stage', updaterStagedVersion: '1.9.0' });
      const stage = vi.spyOn(updaterStore, 'stageUpdateFromPackage').mockRejectedValue(new Error('manifest sha mismatch'));
      const arm = vi.spyOn(updaterStore, 'armDetachedSwap').mockImplementation(() => undefined as never);
      restore.push(() => stage.mockRestore(), () => arm.mockRestore());
      withExtensionRoot('C:/ext/com.albert.premiere');
      await useAlbertStore.getState().installLocalUpdatePackage('C:\Downloads\Bad.zip');
      expect(useAlbertStore.getState().updaterStagedDir).toBeNull();
      expect(useAlbertStore.getState().updaterStagedVersion).toBeNull();
      await useAlbertStore.getState().armAlbertUpdateInstall();
      expect(arm).not.toHaveBeenCalled();
    });

    it('translates file:// paths and refuses outside Node', async () => {
      const stage = vi
        .spyOn(updaterStore, 'stageUpdateFromPackage')
        .mockResolvedValue({ stagedDir: 'C:\\stage', version: '2.1.0' } as never);
      restore.push(() => stage.mockRestore());
      withExtensionRoot(null);
      await useAlbertStore.getState().installLocalUpdatePackage('file:///C:/Users/x/My%20Albert.zip');
      expect(String(stage.mock.calls[0][0]).replace(/\\/g, '/')).toBe('C:/Users/x/My Albert.zip');

      vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
      stage.mockClear();
      await useAlbertStore.getState().installLocalUpdatePackage('C:\\x.zip');
      expect(stage).not.toHaveBeenCalled();
      expect(updater().lastError).toMatch(/CEP|Node/);
    });
  });

  describe('refreshPendingUpdaterStatus', () => {
    it('reads the pending result written by the swap script and the installed version', () => {
      const pending = vi
        .spyOn(updaterStore, 'readPendingUpdaterResult')
        .mockReturnValue({ status: 'success', version: '2.0.0' } as never);
      const installed = vi.spyOn(updaterStore, 'readInstalledAlbertVersion').mockReturnValue('2.0.0');
      restore.push(() => pending.mockRestore(), () => installed.mockRestore());
      withExtensionRoot('C:/ext/com.albert.premiere');
      useAlbertStore.getState().refreshPendingUpdaterStatus();
      expect(updater().pendingResult).toMatchObject({ status: 'success' });
      expect(updater().currentVersion).toBe('2.0.0');
    });
  });
});
