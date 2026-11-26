import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Language, TranslationKey, translations } from './translations';

interface LanguageContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  /** Accepts dynamic keys (e.g. `typeLabel.${type}`); unknown keys fall back to the key itself. */
  t: (key: TranslationKey | (string & Record<never, never>), params?: Record<string, string | number>) => string;
  /** Inline bilingual text: tx('Simpan', 'Save'). Supports {param} placeholders. */
  tx: Tx;
  /** BCP-47 locale for number/date formatting (id-ID or en-US). */
  locale: string;
}

export type Tx = (id: string, en: string, params?: Record<string, string | number>) => string;

function fill(str: string, params?: Record<string, string | number>): string {
  if (!params) return str;
  let out = str;
  for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v));
  return out;
}

// Current language for non-React helpers (formatters, catalog labels). Updated by
// LanguageProvider during render, before any child renders.
// Read lazily: module-level callers may run before STORAGE_KEY below is initialized.
let activeLang: Language | null = null;

/** Current UI language outside React (call it during render so it stays in sync). */
export const getLang = (): Language => (activeLang ??= getInitialLanguage());
/** Locale for Intl formatting outside React. */
export const getLocale = (): string => (getLang() === 'en' ? 'en-US' : 'id-ID');
/** Inline bilingual text outside React components (call during render). */
export const tx: Tx = (id, en, params) => fill(getLang() === 'en' ? en : id, params);

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

const STORAGE_KEY = 'geohub_language';

export function getInitialLanguage(): Language {
  if (typeof window === 'undefined') return 'id';
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === 'en' || stored === 'id') return stored;
  return 'id';
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Language>(getInitialLanguage);
  activeLang = lang;

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.setAttribute('lang', lang);
  }, [lang]);

  const value = useMemo<LanguageContextValue>(() => {
    const setLang = (next: Language) => setLangState(next);
    const t = (key: TranslationKey | (string & Record<never, never>), params?: Record<string, string | number>) => {
      const raw = (translations[lang] as Record<string, string | readonly string[]>)[key] ?? key;
      // List entries (e.g. permission bullet points) are returned as-is for callers that cast them.
      if (typeof raw !== "string") return raw as unknown as string;
      let str: string = raw;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          str = str.replace(new RegExp(`{${k}}`, 'g'), String(v));
        }
      }
      return str;
    };
    const txLocal: Tx = (id, en, params) => fill(lang === 'en' ? en : id, params);
    return { lang, setLang, t, tx: txLocal, locale: lang === 'en' ? 'en-US' : 'id-ID' };
  }, [lang]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}

/** Shorthand: `const tx = useTx(); tx('Simpan', 'Save')`. */
export function useTx(): Tx {
  return useLanguage().tx;
}
