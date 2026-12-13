import { describe, expect, test } from 'bun:test';
import { CATALOGS, SUPPORTED_LOCALES, normalizeLocale } from '../src/server/i18n.js';
import en from '../src/shared/i18n/en.json';

const placeholders = (value) => [...String(value).matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
  .map((match) => match[1])
  .sort();

describe('i18n catalogs', () => {
  test('all EU27 catalogs expose the English keys', () => {
    expect(SUPPORTED_LOCALES).toHaveLength(24);
    const keys = Object.keys(en).sort();
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(CATALOGS[locale]).sort()).toEqual(keys);
    }
  });

  test('placeholders match the English catalog', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of Object.keys(en)) {
        expect(placeholders(CATALOGS[locale][key])).toEqual(placeholders(en[key]));
      }
    }
  });

  test('locale tags normalize to a supported base language', () => {
    expect(normalizeLocale('fr-FR')).toBe('fr');
    expect(normalizeLocale('EL_gr')).toBe('el');
    expect(normalizeLocale('pt-BR')).toBe('pt');
    expect(normalizeLocale('tr')).toBeNull();
    expect(normalizeLocale('')).toBeNull();
  });
});
