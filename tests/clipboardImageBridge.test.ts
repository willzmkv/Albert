import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as fsBridge from '../src/node/fsBridge';
import {
  buildCopyPngClipboardScript,
  buildReadClipboardImageScript,
  copyPngToClipboard,
  escapePsSingleQuoted,
  readClipboardImageToPng,
  resolvePortableClipboardPngPath,
  resolvePortableFreezePngPath,
} from '../src/node/clipboardImageBridge';

describe('clipboardImageBridge', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-clip-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('path resolution helpers', () => {
    it('resolves portable Clipboard and Frames folders inside saved project directory', () => {
      const clip = resolvePortableClipboardPngPath('D:\\Proj\\edit.prproj', 'C:\\Fallback', 1234);
      expect(clip).toMatch(/D:\\Proj\\Albert\\Clipboard\\clip-1234\.png$/);

      const freeze = resolvePortableFreezePngPath('D:\\Proj\\edit.prproj', 'C:\\Fallback', 1234);
      expect(freeze).toMatch(/D:\\Proj\\Albert\\Frames\\freeze-1234\.png$/);

      const trimmed = resolvePortableClipboardPngPath('D:\\Proj\\edit.prproj   ', '', 5678);
      expect(trimmed).toMatch(/D:\\Proj\\Albert\\Clipboard\\clip-5678\.png$/);

      const forwardSlash = resolvePortableFreezePngPath('D:/Proj/edit.prproj', '', 77);
      expect(forwardSlash).toMatch(/D:\\Proj\\Albert\\Frames\\freeze-77\.png$/);
    });

    it('falls back to fallbackDir when projectPath is empty, blank, or relative', () => {
      const p1 = resolvePortableClipboardPngPath('', 'C:\\Fallback', 1234);
      expect(p1).toMatch(/C:\\Fallback\\Clipboard\\clip-1234\.png$/);

      const p2 = resolvePortableClipboardPngPath('   ', 'C:\\Fallback', 1234);
      expect(p2).toMatch(/C:\\Fallback\\Clipboard\\clip-1234\.png$/);

      const p3 = resolvePortableClipboardPngPath('relative\\edit.prproj', 'C:\\Fallback', 1234);
      expect(p3).toMatch(/C:\\Fallback\\Clipboard\\clip-1234\.png$/);

      const f1 = resolvePortableFreezePngPath('', 'C:\\Fallback', 99);
      expect(f1).toMatch(/C:\\Fallback\\Frames\\freeze-99\.png$/);
    });

    it('throws a clear Error when both projectPath and fallbackDir are blank/empty', () => {
      expect(() => resolvePortableClipboardPngPath('', '', 1234)).toThrow(/projectPath|fallbackDir/i);
      expect(() => resolvePortableClipboardPngPath('   ', '   ', 1234)).toThrow(/projectPath|fallbackDir/i);
      expect(() => resolvePortableFreezePngPath('relative.prproj', '', 1234)).toThrow(
        /projectPath|fallbackDir/i,
      );
    });

    it('sanitizes stamp to a safe non-negative integer without path traversal', () => {
      const floored = resolvePortableClipboardPngPath('', 'C:\\Fallback', 42.9);
      expect(floored).toMatch(/\\clip-42\.png$/);

      const clamped = resolvePortableFreezePngPath('', 'C:\\Fallback', -100);
      expect(clamped).toMatch(/\\freeze-0\.png$/);

      const nanStamp = resolvePortableClipboardPngPath('', 'C:\\Fallback', Number.NaN);
      expect(nanStamp).toMatch(/\\clip-\d+\.png$/);

      const infStamp = resolvePortableFreezePngPath('', 'C:\\Fallback', Number.POSITIVE_INFINITY);
      expect(infStamp).toMatch(/\\freeze-\d+\.png$/);

      const traversalStamp = resolvePortableClipboardPngPath(
        '',
        'C:\\Fallback',
        '../../evil' as unknown as number,
      );
      expect(traversalStamp).toMatch(/C:\\Fallback\\Clipboard\\clip-\d+\.png$/);
      expect(traversalStamp).not.toContain('..');
      expect(traversalStamp).not.toContain('evil');

      const defaulted = resolvePortableClipboardPngPath('', 'C:\\Fallback');
      expect(defaulted).toMatch(/\\clip-\d+\.png$/);
    });
  });

  describe('PowerShell script builders', () => {
    it('escapes single quotes (ASCII and PowerShell Unicode variants) and strips NUL bytes safely', () => {
      expect(escapePsSingleQuoted("C:\\dir\\a'b'c.png")).toBe("C:\\dir\\a''b''c.png");
      expect(escapePsSingleQuoted("C:\\Users\\O\u2019Brien\\\u2018a\u2019\u201Ab\u201Bc.png")).toBe(
        "C:\\Users\\O\u2019\u2019Brien\\\u2018\u2018a\u2019\u2019\u201A\u201Ab\u201B\u201Bc.png",
      );
      expect(escapePsSingleQuoted("C:\\dir\\a\0b.png")).toBe('C:\\dir\\ab.png');
    });

    it('builds safe single-quoted copy-to-clipboard PowerShell script with lock-free disposal', () => {
      const copyPs = buildCopyPngClipboardScript("C:\\Users\\O\u2019Brien\\a'b.png");
      expect(copyPs).toContain("$ErrorActionPreference = 'Stop'");
      expect(copyPs).toContain('Add-Type -AssemblyName System.Windows.Forms,System.Drawing');
      expect(copyPs).toContain('Test-Path -LiteralPath');
      expect(copyPs).toContain("'C:\\Users\\O\u2019\u2019Brien\\a''b.png'");
      expect(copyPs).toContain('MemoryStream');
      expect(copyPs).toContain('[System.Drawing.Image]::FromStream');
      expect(copyPs).toContain('[System.Windows.Forms.Clipboard]::SetImage');
      expect(copyPs).toContain('finally');
      expect(copyPs).toContain('.Dispose()');

      expect(() => buildCopyPngClipboardScript('   ')).toThrow();
    });

    it('builds safe single-quoted read-clipboard PowerShell script handling image, file drop list, and NO_IMAGE', () => {
      const readPs = buildReadClipboardImageScript("C:\\Users\\O\u2019Brien\\frame'1.png");
      expect(readPs).toContain("$ErrorActionPreference = 'Stop'");
      expect(readPs).toContain('Add-Type -AssemblyName System.Windows.Forms,System.Drawing');
      expect(readPs).toContain("'C:\\Users\\O\u2019\u2019Brien\\frame''1.png'");
      expect(readPs).toContain('ContainsImage()');
      expect(readPs).toContain('[System.Drawing.Imaging.ImageFormat]::Png');
      expect(readPs).toContain('OK_IMAGE');
      expect(readPs).toContain('ContainsFileDropList()');
      expect(readPs).toContain('.jpg');
      expect(readPs).toContain('.jpeg');
      expect(readPs).toContain('.bmp');
      expect(readPs).toContain('.gif');
      expect(readPs).toContain('.tiff');
      expect(readPs).toContain('OK_FILE');
      expect(readPs).toContain('NO_IMAGE');

      expect(() => buildReadClipboardImageScript('')).toThrow();
    });

    it('generates syntactically valid PowerShell 5.1 AST even with special and Unicode quote path characters', () => {
      if (process.platform !== 'win32') return;
      const trickyPath =
        "C:\\dir [1]\\O\u2019Brien\\$env_test\\a'b\u2018c\u201Ad\u201Be & c;frame.png";
      const scripts = [
        buildCopyPngClipboardScript(trickyPath),
        buildReadClipboardImageScript(trickyPath),
      ];
      const b64List = scripts.map((s) => `'${Buffer.from(s, 'utf8').toString('base64')}'`).join(', ');
      const psCheck = [
        "$ErrorActionPreference = 'Stop'",
        "$ProgressPreference = 'SilentlyContinue'",
        `foreach ($b64 in @(${b64List})) {`,
        '  $src = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))',
        '  $tokens = $null; $errors = $null',
        '  [void][System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$errors)',
        '  if ($errors.Count -gt 0) { throw ($errors[0].Message) }',
        '}',
        "Write-Output 'AST_OK'",
      ].join('\n');
      const encoded = Buffer.from(psCheck, 'utf16le').toString('base64');
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      expect(out.trim()).toBe('AST_OK');
    });
  });

  describe('async execution helpers (mocked child_process, zero clipboard mutation)', () => {
    it('returns { ok: false } without spawning PowerShell when copy source PNG is missing or blank', async () => {
      const execFileMock = vi.fn();
      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') return { execFile: execFileMock } as never;
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const missingRes = await copyPngToClipboard(path.join(tmpDir, 'missing.png'));
      expect(missingRes.ok).toBe(false);
      expect(missingRes.error).toBeTruthy();
      expect(execFileMock).not.toHaveBeenCalled();

      const blankRes = await copyPngToClipboard('   ');
      expect(blankRes.ok).toBe(false);
      expect(blankRes.error).toBeTruthy();
      expect(execFileMock).not.toHaveBeenCalled();

      const dirRes = await copyPngToClipboard(tmpDir);
      expect(dirRes.ok).toBe(false);
      expect(dirRes.error).toBeTruthy();
      expect(execFileMock).not.toHaveBeenCalled();
    });

    it('returns { ok: false } cleanly on non-win32 platforms without spawning PowerShell', async () => {
      const fakePng = path.join(tmpDir, 'sample.png');
      fs.writeFileSync(fakePng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const execFileMock = vi.fn();
      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') return { execFile: execFileMock } as never;
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'linux',
      } as NodeJS.Process);

      const copyRes = await copyPngToClipboard(fakePng);
      expect(copyRes.ok).toBe(false);
      expect(copyRes.error).toMatch(/Windows/i);
      expect(execFileMock).not.toHaveBeenCalled();

      const readRes = await readClipboardImageToPng('', path.join(tmpDir, 'Fallback'));
      expect(readRes.ok).toBe(false);
      expect(readRes.error).toMatch(/Windows/i);
      expect(execFileMock).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(tmpDir, 'Fallback', 'Clipboard'))).toBe(false);
    });

    it('encodes UTF-16LE Base64 PowerShell command with -STA when copying existing PNG', async () => {
      const fakePng = path.join(tmpDir, "clip'test.png");
      fs.writeFileSync(fakePng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));

      let capturedFile = '';
      let capturedArgs: string[] = [];
      let capturedOptions: Record<string, unknown> = {};

      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'win32',
      } as NodeJS.Process);
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') {
          return {
            execFile: (
              file: string,
              args: string[],
              options: Record<string, unknown>,
              cb: (err: Error | null, stdout: string, stderr: string) => void,
            ) => {
              capturedFile = file;
              capturedArgs = args;
              capturedOptions = options;
              cb(null, 'OK_COPIED\r\n', '');
            },
          } as never;
        }
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const res = await copyPngToClipboard(fakePng);
      expect(res).toEqual({ ok: true });
      expect(capturedFile).toBe('powershell.exe');
      expect(capturedArgs.slice(0, 4)).toEqual([
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-EncodedCommand',
      ]);
      expect(capturedOptions).toMatchObject({ windowsHide: true, timeout: 15000 });

      const decoded = Buffer.from(capturedArgs[4], 'base64').toString('utf16le');
      expect(decoded).toBe(buildCopyPngClipboardScript(fakePng));
    });

    it('returns { ok: false } cleanly and strips CLIXML wrapper when PowerShell copy fails', async () => {
      const fakePng = path.join(tmpDir, 'clip.png');
      fs.writeFileSync(fakePng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'win32',
      } as NodeJS.Process);
      const execFileMock = vi
        .fn()
        .mockImplementationOnce(
          (
            _file: string,
            _args: string[],
            _options: Record<string, unknown>,
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            cb(
              new Error('Command failed'),
              '',
              '#< CLIXML\r\n<Objs Version="1.1.0.1"><PR>Preparing</PR></Objs>\r\nAccess denied',
            );
          },
        )
        .mockImplementationOnce(
          (
            _file: string,
            _args: string[],
            _options: Record<string, unknown>,
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            cb(
              new Error('Command failed: exit 1'),
              '',
              '#< CLIXML\r\n<Objs Version="1.1.0.1"><PR>Preparing</PR></Objs>',
            );
          },
        )
        .mockImplementationOnce(
          (
            _file: string,
            _args: string[],
            _options: Record<string, unknown>,
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            cb(
              new Error('Command failed'),
              '',
              '#< CLIXML\r\n<Objs Version="1.1.0.1"><S S="Error">PNG &amp; path missing._x000D__x000A_</S></Objs>',
            );
          },
        );
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') {
          return { execFile: execFileMock } as never;
        }
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const res1 = await copyPngToClipboard(fakePng);
      expect(res1.ok).toBe(false);
      expect(res1.error).toBe('Access denied');

      const res2 = await copyPngToClipboard(fakePng);
      expect(res2.ok).toBe(false);
      expect(res2.error).toBe('Command failed: exit 1');

      const res3 = await copyPngToClipboard(fakePng);
      expect(res3.ok).toBe(false);
      expect(res3.error).toBe('PNG & path missing.');
    });

    it('returns Portuguese NO_IMAGE error cleanly when clipboard has no image', async () => {
      const projPath = path.join(tmpDir, 'Proj', 'edit.prproj');
      const fallbackDir = path.join(tmpDir, 'Fallback');

      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'win32',
      } as NodeJS.Process);
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') {
          return {
            execFile: (
              _file: string,
              _args: string[],
              _options: Record<string, unknown>,
              cb: (err: Error | null, stdout: string, stderr: string) => void,
            ) => {
              cb(null, 'NO_IMAGE\r\n', '');
            },
          } as never;
        }
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const res = await readClipboardImageToPng(projPath, fallbackDir);
      expect(res).toEqual({
        ok: false,
        error: 'Nenhuma imagem encontrada na area de transferencia.',
      });
      expect(fs.existsSync(path.join(tmpDir, 'Proj', 'Albert', 'Clipboard'))).toBe(true);
    });

    it('reads clipboard image to portable project path when OK_IMAGE produces a non-empty PNG', async () => {
      const projPath = path.join(tmpDir, 'Proj', 'edit.prproj');
      const fallbackDir = path.join(tmpDir, 'Fallback');

      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'win32',
      } as NodeJS.Process);
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') {
          return {
            execFile: (
              file: string,
              args: string[],
              options: Record<string, unknown>,
              cb: (err: Error | null, stdout: string, stderr: string) => void,
            ) => {
              expect(file).toBe('powershell.exe');
              expect(args.slice(0, 4)).toEqual([
                '-NoProfile',
                '-NonInteractive',
                '-STA',
                '-EncodedCommand',
              ]);
              expect(options).toMatchObject({ windowsHide: true, timeout: 15000 });
              const script = Buffer.from(args[4], 'base64').toString('utf16le');
              const match = /\$targetPath = '([^']+)'/.exec(script);
              expect(match).not.toBeNull();
              const outPng = match![1].replace(/''/g, "'");
              fs.writeFileSync(outPng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02]));
              cb(null, 'OK_IMAGE\r\n', '');
            },
          } as never;
        }
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const res = await readClipboardImageToPng(projPath, fallbackDir);
      expect(res.ok).toBe(true);
      expect(res.pngPath).toMatch(/\\Proj\\Albert\\Clipboard\\clip-\d+\.png$/);
      expect(fs.existsSync(res.pngPath!)).toBe(true);
    });

    it('reads clipboard file drop image to fallback path when OK_FILE produces a non-empty PNG', async () => {
      const fallbackDir = path.join(tmpDir, 'Fallback');

      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'win32',
      } as NodeJS.Process);
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') {
          return {
            execFile: (
              _file: string,
              args: string[],
              _options: Record<string, unknown>,
              cb: (err: Error | null, stdout: string, stderr: string) => void,
            ) => {
              const script = Buffer.from(args[4], 'base64').toString('utf16le');
              const match = /\$targetPath = '([^']+)'/.exec(script);
              const outPng = match![1].replace(/''/g, "'");
              fs.writeFileSync(outPng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
              cb(null, 'OK_FILE\r\n', '');
            },
          } as never;
        }
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const res = await readClipboardImageToPng('', fallbackDir);
      expect(res.ok).toBe(true);
      expect(res.pngPath).toMatch(/\\Fallback\\Clipboard\\clip-\d+\.png$/);
      expect(fs.existsSync(res.pngPath!)).toBe(true);
    });

    it('rejects empty or missing PNG output even when PowerShell returns OK_IMAGE or OK_FILE', async () => {
      const fallbackDir = path.join(tmpDir, 'Fallback');
      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'win32',
      } as NodeJS.Process);
      const execFileMock = vi
        .fn()
        .mockImplementationOnce(
          (
            _file: string,
            args: string[],
            _options: Record<string, unknown>,
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            const script = Buffer.from(args[4], 'base64').toString('utf16le');
            const match = /\$targetPath = '([^']+)'/.exec(script);
            const outPng = match![1].replace(/''/g, "'");
            fs.writeFileSync(outPng, Buffer.alloc(0));
            cb(null, 'OK_FILE\r\n', '');
          },
        )
        .mockImplementationOnce(
          (
            _file: string,
            _args: string[],
            _options: Record<string, unknown>,
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            // Intentionally do not write the PNG file
            cb(null, 'OK_IMAGE\r\n', '');
          },
        );

      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') return { execFile: execFileMock } as never;
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const emptyRes = await readClipboardImageToPng('', fallbackDir);
      expect(emptyRes.ok).toBe(false);
      expect(emptyRes.error).toBeTruthy();

      const missingRes = await readClipboardImageToPng('', fallbackDir);
      expect(missingRes.ok).toBe(false);
      expect(missingRes.error).toBeTruthy();
    });

    it('never throws unhandled rejections on blank paths or execFile failures in readClipboardImageToPng', async () => {
      const blankRes = await readClipboardImageToPng('', '');
      expect(blankRes.ok).toBe(false);
      expect(blankRes.error).toBeTruthy();

      const fallbackDir = path.join(tmpDir, 'Fallback');
      const origGetNodeModule = fsBridge.getNodeModule;
      vi.spyOn(fsBridge, 'getNodeProcess').mockReturnValue({
        ...process,
        platform: 'win32',
      } as NodeJS.Process);
      vi.spyOn(fsBridge, 'getNodeModule').mockImplementation(((name: string) => {
        if (name === 'child_process') {
          return {
            execFile: (
              _file: string,
              _args: string[],
              _options: Record<string, unknown>,
              cb: (err: Error | null, stdout: string, stderr: string) => void,
            ) => {
              cb(new Error('spawn ENOENT'), '', '');
            },
          } as never;
        }
        return origGetNodeModule(name as never);
      }) as typeof fsBridge.getNodeModule);

      const errRes = await readClipboardImageToPng('', fallbackDir);
      expect(errRes.ok).toBe(false);
      expect(errRes.error).toContain('ENOENT');
    });
  });
});
