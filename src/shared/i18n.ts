import type { AlbertLanguage } from './types';

export function normalizeAlbertLanguage(raw: unknown): AlbertLanguage {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === 'pt-br' || trimmed === 'pt_br' || trimmed === 'pt') {
      return 'pt-BR';
    }
  }
  return 'en';
}

export function pickLocale(
  language: AlbertLanguage | undefined,
  en: string,
  ptBr: string,
): string {
  return normalizeAlbertLanguage(language) === 'pt-BR' ? ptBr : en;
}
