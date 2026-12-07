import { normalizeAlbertLanguage, pickLocale } from '../shared/i18n';
import type { AlbertLanguage } from '../shared/types';
import { useAlbertStore } from './state/useAlbertStore';

export function useI18n(): {
  lang: AlbertLanguage;
  isPt: boolean;
  tx: (en: string, ptBr: string) => string;
} {
  const rawLang = useAlbertStore((s) => s.config.language);
  const lang = normalizeAlbertLanguage(rawLang);
  const isPt = lang === 'pt-BR';
  return {
    lang,
    isPt,
    tx: (en: string, ptBr: string) => (isPt ? ptBr : en),
  };
}

export { normalizeAlbertLanguage, pickLocale };
