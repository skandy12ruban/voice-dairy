import { useCallback } from 'react';
import { langInfo } from '../lib/languages';
import { useAppState } from '../lib/store';
import en from './en.json';
import ta from './ta.json';
import hi from './hi.json';
import kn from './kn.json';
import te from './te.json';

export type Key = keyof typeof en;
const DICTS: Record<string, Record<string, string>> = { en, ta, hi, kn, te };

export function translate(lang: string, key: Key, vars?: Record<string, string | number>): string {
  let s = DICTS[lang]?.[key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export function useT() {
  const lang = useAppState().settings.appLang;
  const ui = DICTS[lang] ? lang : 'en';
  const t = useCallback((key: Key, vars?: Record<string, string | number>) => translate(ui, key, vars), [ui]);
  return { t, lang: ui, locale: langInfo(ui).bcp47 };
}
