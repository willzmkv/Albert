import { getNodeBuffer, getNodeModule, getNodeProcess } from './fsBridge';

export interface ClipboardCopyResult {
  ok: boolean;
  error?: string;
}

export interface ClipboardReadResult {
  ok: boolean;
  pngPath?: string;
  error?: string;
}

const NO_IMAGE_ERROR = 'Nenhuma imagem encontrada na area de transferencia.';
const WIN_ONLY_ERROR = 'Area de transferencia de imagens suportada apenas no Windows.';
const POWERSHELL_TIMEOUT_MS = 15000;

function sanitizeStamp(stamp?: number): number {
  if (typeof stamp === 'number' && Number.isFinite(stamp)) {
    return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(stamp)));
  }
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(Date.now())));
}

function resolvePortableMediaPath(
  projectPath: string,
  fallbackDir: string,
  folderName: 'Clipboard' | 'Frames',
  filePrefix: 'clip' | 'freeze',
  stamp?: number,
): string {
  const path = getNodeModule('path');
  const cleanProject = typeof projectPath === 'string' ? projectPath.replace(/\0/g, '').trim() : '';
  const cleanFallback = typeof fallbackDir === 'string' ? fallbackDir.replace(/\0/g, '').trim() : '';
  const fileName = `${filePrefix}-${sanitizeStamp(stamp)}.png`;

  if (cleanProject && path.isAbsolute(cleanProject)) {
    const projDir = path.dirname(cleanProject);
    if (projDir && projDir !== '.' && projDir !== cleanProject) {
      return path.join(projDir, 'Albert', folderName, fileName);
    }
  }

  if (!cleanFallback) {
    throw new Error(
      `Cannot resolve portable ${folderName} PNG path: both projectPath and fallbackDir are empty or invalid.`,
    );
  }

  if (path.isAbsolute(cleanFallback)) {
    return path.join(path.normalize(cleanFallback), folderName, fileName);
  }
  return path.resolve(cleanFallback, folderName, fileName);
}

/**
 * Resolves a portable PNG path for clipboard image reads:
 * `<projectDir>/Albert/Clipboard/clip-<stamp>.png` for saved projects, or
 * `<fallbackDir>/Clipboard/clip-<stamp>.png` when unsaved.
 */
export function resolvePortableClipboardPngPath(
  projectPath: string,
  fallbackDir: string,
  stamp?: number,
): string {
  return resolvePortableMediaPath(projectPath, fallbackDir, 'Clipboard', 'clip', stamp);
}

/**
 * Resolves a portable PNG path for freeze-frame exports:
 * `<projectDir>/Albert/Frames/freeze-<stamp>.png` for saved projects, or
 * `<fallbackDir>/Frames/freeze-<stamp>.png` when unsaved.
 */
export function resolvePortableFreezePngPath(
  projectPath: string,
  fallbackDir: string,
  stamp?: number,
): string {
  return resolvePortableMediaPath(projectPath, fallbackDir, 'Frames', 'freeze', stamp);
}

/**
 * Escapes a string for safe embedding inside a PowerShell single-quoted literal,
 * including Unicode single-quote delimiters recognized by Windows PowerShell 5.1.
 */
export function escapePsSingleQuoted(value: string): string {
  return String(value ?? '')
    .replace(/\0/g, '')
    .replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&');
}

/**
 * Builds a self-contained PowerShell STA script that copies a PNG file to the
 * Windows clipboard without holding a file lock on disk.
 */
export function buildCopyPngClipboardScript(pngPath: string): string {
  const cleanPath = typeof pngPath === 'string' ? pngPath.replace(/\0/g, '').trim() : '';
  if (!cleanPath) {
    throw new Error('pngPath must be a non-empty string.');
  }
  const escaped = escapePsSingleQuoted(cleanPath);

  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
    `$pngPath = '${escaped}'`,
    'if (-not (Test-Path -LiteralPath $pngPath -PathType Leaf)) {',
    "  throw 'PNG file not found.'",
    '}',
    '$bytes = [System.IO.File]::ReadAllBytes($pngPath)',
    '$ms = $null',
    '$img = $null',
    '$bmp = $null',
    'try {',
    '  $ms = New-Object System.IO.MemoryStream(,$bytes)',
    '  $img = [System.Drawing.Image]::FromStream($ms)',
    '  $bmp = New-Object System.Drawing.Bitmap($img)',
    '  [System.Windows.Forms.Clipboard]::SetImage($bmp)',
    "  Write-Output 'OK_COPIED'",
    '} finally {',
    '  if ($null -ne $bmp) { $bmp.Dispose() }',
    '  if ($null -ne $img) { $img.Dispose() }',
    '  if ($null -ne $ms) { $ms.Dispose() }',
    '}',
  ].join('\n');
}

/**
 * Builds a self-contained PowerShell STA script that extracts an image from the
 * Windows clipboard (bitmap or supported image file drop list) and writes it as PNG.
 */
export function buildReadClipboardImageScript(targetPngPath: string): string {
  const cleanPath = typeof targetPngPath === 'string' ? targetPngPath.replace(/\0/g, '').trim() : '';
  if (!cleanPath) {
    throw new Error('targetPngPath must be a non-empty string.');
  }
  const escaped = escapePsSingleQuoted(cleanPath);

  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
    `$targetPath = '${escaped}'`,
    '$parentDir = [System.IO.Path]::GetDirectoryName($targetPath)',
    'if (-not [string]::IsNullOrWhiteSpace($parentDir) -and -not (Test-Path -LiteralPath $parentDir)) {',
    '  [System.IO.Directory]::CreateDirectory($parentDir) | Out-Null',
    '}',
    'if ([System.Windows.Forms.Clipboard]::ContainsImage()) {',
    '  $img = [System.Windows.Forms.Clipboard]::GetImage()',
    '  if ($null -ne $img) {',
    '    $ms = $null',
    '    try {',
    '      $ms = New-Object System.IO.MemoryStream',
    '      $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)',
    '      [System.IO.File]::WriteAllBytes($targetPath, $ms.ToArray())',
    "      Write-Output 'OK_IMAGE'",
    '      exit 0',
    '    } finally {',
    '      if ($null -ne $ms) { $ms.Dispose() }',
    '      $img.Dispose()',
    '    }',
    '  }',
    '}',
    'if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {',
    "  $allowed = @('.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff')",
    '  $files = [System.Windows.Forms.Clipboard]::GetFileDropList()',
    '  if ($null -ne $files) {',
    '    foreach ($candidate in $files) {',
    '      if ([string]::IsNullOrWhiteSpace($candidate)) { continue }',
    '      if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }',
    '      $ext = [System.IO.Path]::GetExtension($candidate).ToLowerInvariant()',
    '      if ($allowed -notcontains $ext) { continue }',
    "      if ($ext -eq '.png') {",
    '        if (-not [string]::Equals($candidate, $targetPath, [System.StringComparison]::OrdinalIgnoreCase)) {',
    '          [System.IO.File]::Copy($candidate, $targetPath, $true)',
    '        }',
    "        Write-Output 'OK_FILE'",
    '        exit 0',
    '      }',
    '      $msIn = $null',
    '      $msOut = $null',
    '      $srcImg = $null',
    '      try {',
    '        $bytes = [System.IO.File]::ReadAllBytes($candidate)',
    '        $msIn = New-Object System.IO.MemoryStream(,$bytes)',
    '        $srcImg = [System.Drawing.Image]::FromStream($msIn)',
    '        $msOut = New-Object System.IO.MemoryStream',
    '        $srcImg.Save($msOut, [System.Drawing.Imaging.ImageFormat]::Png)',
    '        [System.IO.File]::WriteAllBytes($targetPath, $msOut.ToArray())',
    "        Write-Output 'OK_FILE'",
    '        exit 0',
    '      } catch {',
    '        continue',
    '      } finally {',
    '        if ($null -ne $msOut) { $msOut.Dispose() }',
    '        if ($null -ne $srcImg) { $srcImg.Dispose() }',
    '        if ($null -ne $msIn) { $msIn.Dispose() }',
    '      }',
    '    }',
    '  }',
    '}',
    "Write-Output 'NO_IMAGE'",
  ].join('\n');
}

function cleanPowerShellStderr(stderr: string): string {
  const trimmed = stderr.trim();
  if (!trimmed) return '';
  if (!/^#< CLIXML/i.test(trimmed)) return trimmed;

  const withoutClixml = trimmed
    .replace(/^#< CLIXML\r?\n?/i, '')
    .replace(/<Objs[\s\S]*?<\/Objs>/gi, '')
    .trim();
  if (withoutClixml) return withoutClixml;

  const errorSegments: string[] = [];
  const errRe = /<S S="Error">([\s\S]*?)<\/S>/gi;
  let match: RegExpExecArray | null;
  while ((match = errRe.exec(trimmed)) !== null) {
    const cleaned = match[1]
      .replace(/_x000D__x000A_|_x000A_|_x000D_/g, '\n')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
    if (cleaned) errorSegments.push(cleaned);
  }
  return errorSegments.join('\n').trim();
}

function runPowerShellStaScript(
  script: string,
): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }> {
  const cp = getNodeModule('child_process');
  const NodeBuffer = getNodeBuffer();
  const encoded = NodeBuffer.from(script, 'utf16le').toString('base64');

  return new Promise((resolve) => {
    try {
      cp.execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: POWERSHELL_TIMEOUT_MS },
        (err, stdout, stderr) => {
          const outStr = typeof stdout === 'string' ? stdout : String(stdout ?? '');
          const errStr = typeof stderr === 'string' ? stderr : String(stderr ?? '');
          if (err) {
            const cleanErr = cleanPowerShellStderr(errStr);
            resolve({
              ok: false,
              stdout: outStr,
              stderr: errStr,
              error: cleanErr || err.message || 'PowerShell execution failed.',
            });
            return;
          }
          resolve({ ok: true, stdout: outStr, stderr: errStr });
        },
      );
    } catch (err) {
      resolve({
        ok: false,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

/**
 * Copies an existing PNG image file to the Windows clipboard via headless STA PowerShell.
 */
export async function copyPngToClipboard(pngPath: string): Promise<ClipboardCopyResult> {
  try {
    const fs = getNodeModule('fs');
    const cleanPath = typeof pngPath === 'string' ? pngPath.replace(/\0/g, '').trim() : '';
    if (!cleanPath) {
      return { ok: false, error: 'Caminho da imagem PNG invalido.' };
    }
    if (!fs.existsSync(cleanPath)) {
      return { ok: false, error: `Arquivo PNG nao encontrado: ${cleanPath}` };
    }
    const stat = typeof fs.statSync === 'function' ? fs.statSync(cleanPath) : null;
    if (stat && !stat.isFile()) {
      return { ok: false, error: `Caminho nao aponta para um arquivo PNG: ${cleanPath}` };
    }
    if (getNodeProcess().platform !== 'win32') {
      return { ok: false, error: WIN_ONLY_ERROR };
    }

    const script = buildCopyPngClipboardScript(cleanPath);
    const execRes = await runPowerShellStaScript(script);
    if (!execRes.ok) {
      return { ok: false, error: execRes.error || 'Falha ao copiar imagem para a area de transferencia.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Reads an image or image file from the Windows clipboard into a portable PNG path.
 */
export async function readClipboardImageToPng(
  projectPath: string,
  fallbackDir: string,
): Promise<ClipboardReadResult> {
  try {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const targetPngPath = resolvePortableClipboardPngPath(projectPath, fallbackDir);

    if (getNodeProcess().platform !== 'win32') {
      return { ok: false, error: WIN_ONLY_ERROR };
    }

    fs.mkdirSync(path.dirname(targetPngPath), { recursive: true });

    const script = buildReadClipboardImageScript(targetPngPath);
    const execRes = await runPowerShellStaScript(script);
    if (!execRes.ok) {
      return { ok: false, error: execRes.error || 'Falha ao ler imagem da area de transferencia.' };
    }

    const status =
      execRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .pop() ?? '';

    if (status === 'NO_IMAGE') {
      return { ok: false, error: NO_IMAGE_ERROR };
    }
    if (status !== 'OK_IMAGE' && status !== 'OK_FILE') {
      return {
        ok: false,
        error: status ? `Resposta inesperada da area de transferencia: ${status}` : NO_IMAGE_ERROR,
      };
    }

    if (!fs.existsSync(targetPngPath)) {
      return { ok: false, error: 'Arquivo PNG nao foi criado a partir da area de transferencia.' };
    }
    const stat = fs.statSync(targetPngPath);
    if (!stat.isFile() || stat.size <= 0) {
      try {
        fs.unlinkSync(targetPngPath);
      } catch {
        // ignore cleanup error
      }
      return { ok: false, error: 'Arquivo PNG gerado a partir da area de transferencia esta vazio.' };
    }

    return { ok: true, pngPath: targetPngPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
