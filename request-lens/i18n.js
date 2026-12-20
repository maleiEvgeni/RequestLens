import {languages, resolveLanguage} from './locales.js';

const browser = chrome.i18n.getUILanguage();
const catalogs = new Map();
let locale, messages, current, version = 0;

// getMessage uses Chrome's UI language. Load the same packaged catalog directly
// so that users can override the language inside the extension.
async function catalog(code) {
  if (!catalogs.has(code)) {
    const response = await fetch(chrome.runtime.getURL('_locales/' + code + '/messages.json'));
    if (!response.ok) throw Error('Missing locale ' + code);
    catalogs.set(code, await response.json());
  }
  return catalogs.get(code);
}

export function t(key, args = {}) {
  const pattern = messages?.[key]?.message || chrome.i18n.getMessage(key) || key;
  return pattern.replace(/\{(\w+)\}/g, (_, name) => args[name]);
}

export const number = n => n.toLocaleString(locale);
export const percent = n => n.toLocaleString(locale, {style:'percent', maximumFractionDigits:1});
export const seconds = n => n.toLocaleString(locale, {style:'unit', unit:'second', unitDisplay:'short'});
export const milliseconds = n => n.toLocaleString(locale, {style:'unit', unit:'millisecond', unitDisplay:'short'});
export const days = n => n.toLocaleString(locale, {style:'unit', unit:'day', unitDisplay:'short'});
export const dateTime = ts => new Date(ts).toLocaleString(locale, {
  day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit', second:'2-digit'
});
export function localTime(time) {
  const [hour, minute] = time.split(':').map(Number);
  return new Date(2000,0,1,hour,minute).toLocaleTimeString(locale, {hour:'2-digit', minute:'2-digit'});
}

export async function translate(choice) {
  const id = ++version;
  const code = resolveLanguage(choice, browser);
  const format = (!choice || choice === 'auto') && browser.split('-')[0] === code.split('_')[0]
    ? browser : code.replace('_', '-');
  if (current === code && locale === format) return;
  const data = await catalog(code);
  if (id !== version) return;
  current = code;
  locale = format;
  messages = data;
  document.documentElement.lang = locale;
  for (const element of document.querySelectorAll('[data-i18n]'))
    element.textContent = t(element.dataset.i18n);
  for (const element of document.querySelectorAll('[data-label]'))
    element.setAttribute('aria-label', t(element.dataset.label));
  for (const option of document.querySelectorAll('#loadFilter [data-http]'))
    option.textContent = t('repeats') + ' + HTTP ' + option.dataset.http;
  for (const button of document.querySelectorAll('[data-period]:not([data-i18n])')) {
    const minutes = Number(button.dataset.period);
    const hours = minutes >= 60;
    button.textContent = (hours ? minutes / 60 : minutes).toLocaleString(locale,
      {style:'unit', unit:hours ? 'hour' : 'minute', unitDisplay:'short'});
  }
  const search = document.getElementById('search');
  if (search) search.placeholder = t('search');
  const picker = document.getElementById('language');
  if (picker) {
    const automatic = t('auto') + ' · ' + languages[resolveLanguage('auto', browser)];
    if (!picker.options.length) {
      picker.add(new Option(automatic, 'auto'));
      for (const [value, name] of Object.entries(languages)) picker.add(new Option(name,value));
    }
    picker.options[0].textContent = automatic;
    for (const option of document.querySelectorAll('#seconds option'))
      option.textContent = seconds(Number(option.value));
    for (const option of document.querySelectorAll('#retention option'))
      if (Number(option.value) > 0) option.textContent = t('older',{days:days(Number(option.value))});
  }
}
