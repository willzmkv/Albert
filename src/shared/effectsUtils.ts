import type { InstalledEffectCategory } from './types';

export interface CatalogEffectEntry {
  key: string;
  name: string;
  kind: InstalledEffectCategory;
  vendor: string;
}

export function classifyEffectVendor(
  name: string,
  kind: InstalledEffectCategory,
): string {
  const n = name.trim();
  const lower = n.toLowerCase();

  if (n.startsWith('S_') || lower.includes('sapphire')) return 'Sapphire';
  if (n.startsWith('BCC') || lower.includes('boris') || lower.includes('mocha')) {
    return 'BorisFX / Mocha';
  }
  if (n.startsWith('uni.') || lower.includes('universe')) return 'Red Giant Universe';
  if (
    lower.includes('optical glow') ||
    lower.includes('chromatic') ||
    lower.includes('primatte') ||
    lower.includes('lens flare') ||
    lower.includes('supercomp') ||
    lower.includes('kingpin') ||
    lower.includes('shadow') ||
    lower.includes('reflection') ||
    lower.includes('spot clone') ||
    lower.includes('bang') ||
    lower.includes('depth generator') ||
    lower.includes('rg ')
  ) {
    return 'Red Giant VFX';
  }
  if (
    lower.includes('colorista') ||
    lower.includes('looks') ||
    lower.includes('mojo') ||
    lower.includes('cosmo') ||
    lower.includes('denoiser') ||
    lower.includes('renoiser') ||
    lower.includes('magic bullet') ||
    n.startsWith('MB ')
  ) {
    return 'Magic Bullet';
  }
  if (lower.includes('shine') || lower.includes('starglow') || lower.includes('3d stroke') || lower.includes('trapcode')) {
    return 'Trapcode';
  }
  if (lower.includes('ntsc') || lower.includes('good gold')) return 'Good Gold / Retro';
  if (kind === 'audioEffect' || kind === 'audioTransition') return 'Áudio / VST';
  if (kind === 'videoTransition') return 'Transições Vídeo';
  return 'Premiere Nativos';
}

export function flattenCatalogEffects(catalog: {
  videoEffects: string[];
  audioEffects: string[];
  videoTransitions: string[];
  audioTransitions: string[];
}): CatalogEffectEntry[] {
  const out: CatalogEffectEntry[] = [];
  const pushList = (arr: string[], kind: InstalledEffectCategory) => {
    for (const name of arr) {
      out.push({
        key: `${kind}:${name}`,
        name,
        kind,
        vendor: classifyEffectVendor(name, kind),
      });
    }
  };
  pushList(catalog.videoEffects, 'videoEffect');
  pushList(catalog.audioEffects, 'audioEffect');
  pushList(catalog.videoTransitions, 'videoTransition');
  pushList(catalog.audioTransitions, 'audioTransition');
  return out;
}
