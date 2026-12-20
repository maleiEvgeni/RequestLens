import {t, number} from './i18n.js';
import {domain, origins} from './core.js';

export const $ = id => document.getElementById(id);
export function showCounts(container, {client, server}, compact = false) {
  container.replaceChildren();
  for (const [family, count] of [[4, client], [5, server]]) {
    if (!count && compact) continue;
    container.append(el('span', family + 'xx · ' + number(count), count ? 'http' + family : 'zero'));
  }
}
export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export async function call(type, params = {}) {
  const response = await chrome.runtime.sendMessage({type, ...params});
  if (response.error) throw Error(['storageError','invalidSettings','accessError','invalidDomain','reloadError'].includes(response.error) ? t(response.error) : t('error'));
  return response.data;
}
export async function allow(config) {
  if (config.domains.length &&
    !await chrome.permissions.request({origins: origins(config.domains)}))
    throw Error(t('accessError'));
  return call('configure', {config});
}
export function parseDomains(text) {
  try {
    return [...new Set(text.split(/[\s,;]+/).filter(Boolean).map(domain))];
  } catch {
    throw Error(t('invalidDomain'));
  }
}
export function status(config, missing) {
  const running = config.enabled && config.domains.length && !missing;
  $('state').textContent = t(missing ? 'noAccess' : !config.domains.length ? 'noDomains' :
    running ? 'running' : 'paused');
  $('state').classList.toggle('running', !!running);
}
export function fail(error) {
  $('error').hidden = false;
  $('error').textContent = error.message || t('error');
}
window.addEventListener('unhandledrejection', event => fail(event.reason));
