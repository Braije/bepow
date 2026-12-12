import { NAME_RE } from '../shared/protocol.js';

export function validateName(name) {
  return typeof name === 'string' && NAME_RE.test(name);
}

export function findForm(element) {
  return element.closest('form');
}
