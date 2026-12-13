import bg from '../shared/i18n/bg.json';
import hr from '../shared/i18n/hr.json';
import cs from '../shared/i18n/cs.json';
import da from '../shared/i18n/da.json';
import nl from '../shared/i18n/nl.json';
import en from '../shared/i18n/en.json';
import et from '../shared/i18n/et.json';
import fi from '../shared/i18n/fi.json';
import fr from '../shared/i18n/fr.json';
import de from '../shared/i18n/de.json';
import el from '../shared/i18n/el.json';
import hu from '../shared/i18n/hu.json';
import ga from '../shared/i18n/ga.json';
import it from '../shared/i18n/it.json';
import lv from '../shared/i18n/lv.json';
import lt from '../shared/i18n/lt.json';
import mt from '../shared/i18n/mt.json';
import pl from '../shared/i18n/pl.json';
import pt from '../shared/i18n/pt.json';
import ro from '../shared/i18n/ro.json';
import sk from '../shared/i18n/sk.json';
import sl from '../shared/i18n/sl.json';
import es from '../shared/i18n/es.json';
import sv from '../shared/i18n/sv.json';
import { sha256Hex } from './crypto.js';

export const CATALOGS = Object.freeze({
  bg, hr, cs, da, nl, en, et, fi, fr, de, el, hu, ga, it, lv, lt, mt, pl, pt, ro, sk, sl, es, sv,
});

export const SUPPORTED_LOCALES = Object.freeze(Object.keys(CATALOGS));

const SOURCES = {};
const ETAGS = {};

for (const [locale, catalog] of Object.entries(CATALOGS)) {
  const source = JSON.stringify(catalog);
  SOURCES[locale] = source;
  ETAGS[locale] = `"${sha256Hex(source).slice(0, 16)}"`;
}

export function normalizeLocale(value) {
  const base = String(value || '').trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  return CATALOGS[base] ? base : null;
}

export function getCatalog(locale) {
  return CATALOGS[locale] || null;
}

export function getCatalogSource(locale) {
  return SOURCES[locale] || null;
}

export function getCatalogEtag(locale) {
  return ETAGS[locale] || null;
}
