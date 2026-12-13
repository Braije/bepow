import en from '../shared/i18n/en.json';

const BOOT = globalThis.__BEPOW_BOOT__ || null;
const INJECTED = globalThis.__BEPOW_I18N__ || null;

const CATALOGS = { en };
let forcedLocale = null;

if (INJECTED && INJECTED.forced === true) {
  forcedLocale = typeof INJECTED.locale === 'string' ? INJECTED.locale : 'en';
  if (INJECTED.catalog && typeof INJECTED.catalog === 'object') {
    CATALOGS[forcedLocale] = INJECTED.catalog;
  }
}

export const DEFAULT_LOCALE = 'en';

// EU27 official languages. The codes stay in the core (a few bytes) so an
// unsupported browser language never triggers a pointless fetch.
const SUPPORTED = new Set([
  'bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu',
  'ga', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv',
]);

const PLACEHOLDER = /\{(\w+)\}/g;
const pending = new Map();

function baseTag(tag) {
  return String(tag || '').trim().toLowerCase().replace(/_/g, '-').split('-')[0];
}

function catalogUrl(locale) {
  const base = BOOT?.assets?.i18n || '/rest/bepow/i18n';
  return `${String(base).replace(/\/+$/, '')}/${locale}.json`;
}

export function hasCatalog(locale) {
  return Boolean(CATALOGS[locale]);
}

// Resolution order: lang on the element, then <html lang>, then the browser
// preferences, then English. A forced locale (?lang=xx) wins over everything
// and disables detection.
export function resolveLocale(element) {
  if (forcedLocale) return forcedLocale;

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
    if (SUPPORTED.has(base)) return base;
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

// Loads one catalog on demand and shares the request between instances. A
// failure falls back to English without surfacing an error.
export function loadTranslator(locale) {
  if (CATALOGS[locale]) return Promise.resolve(createTranslator(locale));
  if (!SUPPORTED.has(locale)) return Promise.resolve(createTranslator(DEFAULT_LOCALE));

  if (!pending.has(locale)) {
    const request = fetch(catalogUrl(locale), { credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((catalog) => {
        if (catalog && typeof catalog === 'object') CATALOGS[locale] = catalog;
        return createTranslator(locale);
      })
      .catch(() => createTranslator(DEFAULT_LOCALE));
    pending.set(locale, request);
  }

  return pending.get(locale);
}
