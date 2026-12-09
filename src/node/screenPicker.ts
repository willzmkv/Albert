import { getNodeBuffer, getNodeModule } from './fsBridge';

export type NativePickResult =
  | { status: 'picked'; hex: string }
  | { status: 'cancelled' }
  | { status: 'unsupported' }
  | { status: 'timeout' }
  | { status: 'failed'; error: string };

const DEFAULT_TIMEOUT_MS = 60_000;
/** Extra time on top of the in-script timer for PowerShell to start and tear down before we kill it. */
const PROCESS_GRACE_MS = 8_000;

/**
 * Builds the PowerShell (STA) script of the screen picker.
 *
 * The browser's own EyeDropper does nothing inside CEP (it rejects as "canceled" immediately), so the pick is
 * done natively: a frozen screenshot of every monitor is shown in a borderless topmost form that swallows the
 * click, so Premiere underneath never receives it (a click on the Program Monitor could move the selected
 * clip). The process is per-monitor DPI aware so coordinates and pixels are physical on every monitor, and the color is the average of a
 * 3x3 block so a guide line or scaling artifact does not decide it. Left click picks, right click or Esc cancels.
 */
export function buildScreenPickerScript(timeoutMs: number = DEFAULT_TIMEOUT_MS): string {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class AlbertDpi {',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);',
    '}',
    '"@',
    '# Per-monitor v2 (-4): physical pixels on every monitor even when their scales differ (150% next to 175%).',
    '# Older Windows without that API falls back to system awareness.',
    'try { if (-not [AlbertDpi]::SetProcessDpiAwarenessContext([IntPtr](-4))) { [void][AlbertDpi]::SetProcessDPIAware() } } catch { [void][AlbertDpi]::SetProcessDPIAware() }',
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
    '$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen',
    '$bmp = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)',
    '$gfx = [System.Drawing.Graphics]::FromImage($bmp)',
    '$gfx.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $bmp.Size)',
    '$gfx.Dispose()',
    '$script:result = "CANCEL"',
    '$script:mx = [int]($vs.Width / 2)',
    '$script:my = [int]($vs.Height / 2)',
    'function Get-AvgHex([int]$x, [int]$y) {',
    '  $r = 0; $g = 0; $b = 0; $n = 0',
    '  for ($dy = -1; $dy -le 1; $dy++) { for ($dx = -1; $dx -le 1; $dx++) {',
    '    $px = $x + $dx; $py = $y + $dy',
    '    if ($px -ge 0 -and $py -ge 0 -and $px -lt $bmp.Width -and $py -lt $bmp.Height) {',
    '      $c = $bmp.GetPixel($px, $py); $r += $c.R; $g += $c.G; $b += $c.B; $n++',
    '    }',
    '  } }',
    '  if ($n -eq 0) { return "#000000" }',
    '  return ("#{0:x2}{1:x2}{2:x2}" -f [int][math]::Round($r / $n), [int][math]::Round($g / $n), [int][math]::Round($b / $n))',
    '}',
    '$form = New-Object System.Windows.Forms.Form',
    "$form.FormBorderStyle = 'None'",
    "$form.StartPosition = 'Manual'",
    '$form.Bounds = $vs',
    '$form.TopMost = $true',
    '$form.ShowInTaskbar = $false',
    '$form.KeyPreview = $true',
    '$form.Cursor = [System.Windows.Forms.Cursors]::Cross',
    '$form.BackgroundImage = $bmp',
    "$form.BackgroundImageLayout = 'None'",
    "$flags = [System.Reflection.BindingFlags]'Instance,NonPublic'",
    '$form.GetType().GetProperty("DoubleBuffered", $flags).SetValue($form, $true, $null)',
    '$form.Add_Shown({ $form.Activate() })',
    '$form.Add_MouseMove({ param($s, $e) $script:mx = $e.X; $script:my = $e.Y; $form.Invalidate() })',
    '$form.Add_MouseDown({ param($s, $e)',
    '  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { $script:result = "HEX:" + (Get-AvgHex $e.X $e.Y) }',
    '  $form.Close()',
    '})',
    '$form.Add_KeyDown({ param($s, $e) if ($e.KeyCode -eq [System.Windows.Forms.Keys]::Escape) { $form.Close() } })',
    '$form.Add_Paint({ param($s, $e)',
    '  $g = $e.Graphics',
    '  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor',
    '  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half',
    '  $cells = 11; $zoom = 12; $size = $cells * $zoom',
    '  $lx = $script:mx + 24; $ly = $script:my + 24',
    '  if ($lx + $size + 4 -gt $vs.Width) { $lx = $script:mx - 24 - $size }',
    '  if ($ly + $size + 28 -gt $vs.Height) { $ly = $script:my - 24 - $size - 24 }',
    '  $src = New-Object System.Drawing.Rectangle(($script:mx - 5), ($script:my - 5), $cells, $cells)',
    '  $dst = New-Object System.Drawing.Rectangle($lx, $ly, $size, $size)',
    '  $g.DrawImage($bmp, $dst, $src, [System.Drawing.GraphicsUnit]::Pixel)',
    '  $g.DrawRectangle([System.Drawing.Pens]::Black, ($lx - 1), ($ly - 1), ($size + 1), ($size + 1))',
    '  $g.DrawRectangle([System.Drawing.Pens]::White, ($lx + 5 * $zoom), ($ly + 5 * $zoom), $zoom, $zoom)',
    '  $hex = Get-AvgHex $script:mx $script:my',
    '  $font = New-Object System.Drawing.Font("Consolas", 10)',
    '  $g.FillRectangle([System.Drawing.Brushes]::Black, $lx, ($ly + $size + 2), $size, 20)',
    '  $g.DrawString($hex, $font, [System.Drawing.Brushes]::White, ($lx + 4), ($ly + $size + 4))',
    '  $font.Dispose()',
    '})',
    '$timer = New-Object System.Windows.Forms.Timer',
    `$timer.Interval = ${seconds * 1000}`,
    '$timer.Add_Tick({ $script:result = "TIMEOUT"; $form.Close() })',
    '$timer.Start()',
    '[void]$form.ShowDialog()',
    '$timer.Stop()',
    '$form.Dispose()',
    '$bmp.Dispose()',
    '[Console]::Out.WriteLine($script:result)',
  ].join('\n');
}

/** Reads the last meaningful line of the helper's stdout. Pure so it can be tested without PowerShell. */
export function parseScreenPickerOutput(stdout: string): NativePickResult {
  const lastLine =
    String(stdout ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .pop() ?? '';
  const hexMatch = /^HEX:(#[0-9a-fA-F]{6})$/.exec(lastLine);
  if (hexMatch) return { status: 'picked', hex: hexMatch[1].toLowerCase() };
  if (lastLine === 'CANCEL') return { status: 'cancelled' };
  if (lastLine === 'TIMEOUT') return { status: 'timeout' };
  return { status: 'failed', error: lastLine ? `Unexpected picker output: ${lastLine.slice(0, 120)}` : 'The picker returned nothing' };
}

export function isNativeScreenPickerAvailable(): boolean {
  try {
    const g = globalThis as unknown as { cep_node?: { process?: { platform?: string } }; process?: { platform?: string } };
    const platform = g.cep_node?.process?.platform ?? g.process?.platform;
    if (platform !== 'win32') return false;
    getNodeModule('child_process');
    return true;
  } catch {
    return false;
  }
}

/** Runs the native picker (Windows only). Resolves with a status, never rejects. */
export function pickScreenColorNative(options: { timeoutMs?: number } = {}): Promise<NativePickResult> {
  if (!isNativeScreenPickerAvailable()) return Promise.resolve({ status: 'unsupported' });
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    try {
      const cp = getNodeModule('child_process');
      const encoded = getNodeBuffer().from(buildScreenPickerScript(timeoutMs), 'utf16le').toString('base64');
      cp.execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: timeoutMs + PROCESS_GRACE_MS },
        (err, stdout) => {
          const out = typeof stdout === 'string' ? stdout : String(stdout ?? '');
          const parsed = parseScreenPickerOutput(out);
          if (parsed.status === 'failed' && err) {
            resolve({ status: 'failed', error: (err.message || 'PowerShell failed').split(/\r?\n/)[0].slice(0, 160) });
            return;
          }
          resolve(parsed);
        },
      );
    } catch (e) {
      resolve({ status: 'failed', error: e instanceof Error ? e.message : String(e) });
    }
  });
}
