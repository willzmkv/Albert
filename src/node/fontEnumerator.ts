import { getNodeModule, getNodeProcess } from './fsBridge';

let cachedFonts: string[] | null = null;

export function listSystemFonts(): string[] {
  if (cachedFonts) return cachedFonts;

  const cp = getNodeModule('child_process');
  const set = new Set<string>([
    'Arial',
    'Montserrat',
    'Inter',
    'Roboto',
    'Open Sans',
    'Poppins',
    'Helvetica Neue',
    'Impact',
    'Georgia',
    'Times New Roman',
  ]);

  try {
    if (getNodeProcess().platform === 'win32') {
      const out = cp.execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'],
        { encoding: 'utf8', windowsHide: true },
      );
      for (const line of out.split(/\r?\n/)) {
        const match = /^\s+(.+?)\s+\((?:TrueType|OpenType)\)\s+REG_SZ\s+/i.exec(line);
        if (match) {
          const clean = match[1].replace(/\s+(Bold|Italic|Regular|Light|Medium|SemiBold|Black)$/i, '').trim();
          if (clean) set.add(clean);
        }
      }
    }
  } catch {
    // Fallback list remains available
  }

  cachedFonts = [...set].sort((a, b) => a.localeCompare(b));
  return cachedFonts;
}
