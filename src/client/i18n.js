import bg from './i18n/bg.json';
import hr from './i18n/hr.json';
import cs from './i18n/cs.json';
import da from './i18n/da.json';
import nl from './i18n/nl.json';
import en from './i18n/en.json';
import et from './i18n/et.json';
import fi from './i18n/fi.json';
import fr from './i18n/fr.json';
import de from './i18n/de.json';
import el from './i18n/el.json';
import hu from './i18n/hu.json';
import ga from './i18n/ga.json';
import it from './i18n/it.json';
import lv from './i18n/lv.json';
import lt from './i18n/lt.json';
import mt from './i18n/mt.json';
import pl from './i18n/pl.json';
import pt from './i18n/pt.json';
import ro from './i18n/ro.json';
import sk from './i18n/sk.json';
import sl from './i18n/sl.json';
import es from './i18n/es.json';
import sv from './i18n/sv.json';

// European Union official languages. Catalogs are bundled at build time: no
// runtime request and no separately served JSON file.
const CATALOGS = Object.freeze({
  bg, hr, cs, da, nl, en, et, fi, fr, de, el, hu, ga, it, lv, lt, mt, pl, pt, ro, sk, sl, es, sv,
});

export const DEFAULT_LOCALE = 'en';
export const SUPPORTED_LOCALES = Object.freeze(Object.keys(CATALOGS));

const PLACEHOLDER = /\{(\w+)\}/g;

function baseTag(tag) {
  return String(tag || '').trim().toLowerCase().replace(/_/g, '-').split('-')[0];
}

// Resolution order: lang on the element, then <html lang>, then the browser
// preferences, then English.
export function resolveLocale(element) {
  const tags = [];
  const own = element?.getAttribute?.('lang');
  if (own) tags.push(own);
  if (typeof document !== 'undefined') {
    const html = document.documentElement?.getAttribute('lang');
    if (html) tags.push(html);
  }
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (Array.isArray(nav?.languages)) tags.push(...nav.languages);
  if (nav?.language) tags.push(nav.language);

  for (const tag of tags) {
    const base = baseTag(tag);
    if (CATALOGS[base]) return base;
  }
  return DEFAULT_LOCALE;
}

function fill(template, params) {
  return String(template).replace(PLACEHOLDER, (match, name) => (
    name in params ? String(params[name]) : match
  ));
}

export function createTranslator(locale) {
  const lang = CATALOGS[locale] ? locale : DEFAULT_LOCALE;
  const catalog = CATALOGS[lang];
  const fallback = CATALOGS[DEFAULT_LOCALE];
  const numbers = new Intl.NumberFormat(lang);
  const compactNumbers = new Intl.NumberFormat(lang, {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  const relative = new Intl.RelativeTimeFormat(lang, { numeric: 'always' });

  const lookup = (key) => catalog[key] ?? fallback[key] ?? key;

  return {
    locale: lang,

    text(key) {
      return lookup(key);
    },

    t(key, params = {}) {
      const values = { ...params };
      if (typeof values.count === 'number') values.count = numbers.format(values.count);
      return fill(lookup(key), values);
    },

    duration(minutes) {
      return relative.format(Number(minutes), 'minute');
    },

    relative(value, unit) {
      return relative.format(Number(value), unit);
    },

    compact(value) {
      return compactNumbers.format(Number(value) || 0);
    },

    number(value) {
      return numbers.format(value);
    },
  };
}
