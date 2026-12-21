import {$, call, fail, status, showCounts} from './shared.js';
import {t, translate, dateTime, seconds, number} from './i18n.js';
import {domain, matches, origins, errorCounts} from './core.js';

const [tab] = await chrome.tabs.query({currentWindow: true, active: true});
let host, config, result, starting = false;
try {
  if (/^https?:/.test(tab.url)) host = domain(new URL(tab.url).hostname);
} catch {}
function open(page) {
  chrome.tabs.create({url: chrome.runtime.getURL('history.html' + page)});
  window.close();
}
async function render() {
  const settings = await call('config');
  config = settings.config;
  await translate(config.language);
  status(config, settings.missing);
  const known = host && matches(host, config.domains);
  $('host').textContent = host || t('openPage');
  $('pause').hidden = !config.enabled || !config.domains.length;
  $('description').textContent = !host ? t('unsupported') :
    !known ? t('addHelp') :
    t('reloadHelp', {duration:seconds(config.seconds)});
  $('run').textContent = !host ? t('configureDomains') : !known ? t('addReload') :
    !config.enabled ? t('enableReload') : t('reload');
  $('run').disabled = starting;
  result = known && await call('live', {tab: tab.id});
  $('stats').hidden = !result;
  $('httpSummary').hidden = !result?.errors;
  if (result?.errors) showCounts($('httpCounts'), errorCounts(result.errors));
  if (result) {
    $('description').textContent = result.end > Date.now() ? t('analyzing') : t('loaded') + ' · ' + dateTime(result.start);
    if (result.cacheAdded) $('description').textContent += ' · ' + t('cacheAdded', {count:number(result.cacheAdded)});
    $('total').textContent = number(result.total);
    $('unique').textContent = number(result.total - result.repeats);
    $('repeats').textContent = number(result.repeats);
  }
}
$('run').onclick = async () => {
  if (!host) return open('#settings');
  if (starting) return;
  starting = true;
  $('run').disabled = true;
  $('error').hidden = true;
  try {
    // The popup has a parent browser window. A service worker has none, so
    // Chrome can show its prompt in a different window. Don't await before
    // requesting access, and let the worker finish if the popup disappears.
    const target = {tabId: tab.id, host};
    const started = call('startAnalysis', target);
    chrome.permissions.request({origins: origins([host])})
      .catch(() => false)
      .then(granted => call('permissionResult', {...target, granted}))
      .catch(fail);
    await started;
    window.close();
  } catch (error) {
    starting = false;
    $('run').disabled = false;
    fail(error);
  }
};
$('pause').onclick = async () => {
  await call('configure', {config: {...config, enabled:false}});
  await render();
};
$('settings').onclick = () => open('#settings');
$('history').onclick = () => open(result ? '#' + result.id : '');
chrome.runtime.onMessage.addListener(msg => { if (msg.type === 'refresh') render(); });
await render();
