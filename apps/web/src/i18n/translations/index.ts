import idDict, { type TranslationKey } from './id';
import enDict from './en';

export type { Language, TranslationKey } from './id';

export const translations = {
  id: idDict,
  en: enDict,
} as const;
