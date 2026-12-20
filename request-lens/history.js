import {$, el, call, allow, parseDomains, status, showCounts} from './shared.js';
import {errorCounts, timeRange, quickRange, localMinute} from './core.js';
import {revealUrl} from './copy-url.js';
import {exportCsv} from './csv.js';

import {t, translate, number, percent, seconds, milliseconds, days, localTime, dateTime} from './i18n.js';

let followLatest = !location.hash || location.hash === '#settings';
let config, missing, selected = location.hash.slice(1), offset = 0, version = 0;
let exporting = false;
let displayedFilters = null;
let period = 'all';
const quickButtons = document.querySelectorAll('[data-period]');
function updateLimit(now) {
  const max = localMinute(now);
  if ($('from').max !== max) $('from').max = $('to').max = max;
}

function choosePeriod(value) {
  period = value;
  for (const button of quickButtons)
    button.setAttribute('aria-pressed', button.dataset.period === value);
  reset();
}

function currentFilters() {
  const now = Date.now();
  updateLimit(now);
  let range;
  if (period) {
    range = quickRange(period, now);
    const from = range.from == null ? '' : localMinute(range.from);
    const to = range.until == null ? '' : localMinute(range.until - 1);
    if ($('from').value !== from || $('from').validity.badInput) $('from').value = from;
    if ($('to').value !== to || $('to').validity.badInput) $('to').value = to;
  } else {
    if (!$('from').validity.valid || !$('to').validity.valid) return null;
    range = timeRange($('from').value, $('to').value, now);
  }
  return range && {...loadFilter(), search:$('search').value.trim(), ...range};
}
function loadFilter() {
  const [mode, status = ''] = $('loadFilter').value.split(':');
  return mode === 'duplicates' ? {only:true, status} : {only:false, status:mode};
}
let initialSettings;
function settingsValues() {
  return {
    language: $('language').value, enabled: $('enabled').checked, domains: $('domains').value,
    seconds: Number($('seconds').value), apiOnly: $('kind').value === 'api',
    retention: Number($('retention').value), time: $('time').value
  };
}
function settings() {
  $('language').value = config.language;
  $('enabled').checked = config.enabled;
  $('domains').value = config.domains.join('\n');
  $('seconds').value = config.seconds;
  $('kind').value = config.apiOnly ? 'api' : 'all';
  $('time').value = config.time;
  $('retention').value = config.retention;
  $('time').disabled = config.retention < 0;
  initialSettings = JSON.stringify(settingsValues());
  $('formError').hidden = true;
  $('prefs').showModal();
  $('prefsFields').scrollTop = 0;
  $('language').focus();
}
for (const id of ['settings','start','schedule']) $(id).onclick = settings;
function closeSettings(event) {
  event.preventDefault();
  if ($('form').inert) return;
  if (JSON.stringify(settingsValues()) === initialSettings) $('prefs').close();
  else $('savePrompt').showModal();
}
for (const id of ['cancel','close']) $(id).onclick = closeSettings;
$('prefs').oncancel = closeSettings;
$('keepEditing').onclick = () => $('savePrompt').close();
$('discardChanges').onclick = () => {
  $('savePrompt').close();
  $('prefs').close();
};
$('confirmSave').onclick = () => {
  $('savePrompt').close();
  $('form').requestSubmit();
};
$('retention').onchange = () => { $('time').disabled = $('retention').value < 0; };
$('form').onsubmit = async event => {
  event.preventDefault();
  if ($('form').inert) return;
  $('form').inert = true;
  $('formError').hidden = true;
  try {
    const values = settingsValues();
    const saved = await allow({...values, domains:parseDomains(values.domains), time:values.time || '03:00'});
    config = saved.config;
  } catch (e) {
    $('formError').hidden = false;
    $('formError').textContent = e.message;
    return;
  } finally {
    $('form').inert = false;
  }
  $('prefs').close();
  await refresh();
};

function pathText(url) {
  return url.pathname + url.search.replaceAll('%E2%80%A6', '…');
}

let feedbackTimer;
function feedback(key) {
  const message = $('copyStatus');
  clearTimeout(feedbackTimer);
  message.textContent = t(key);
  message.hidden = false;
  feedbackTimer = setTimeout(() => { message.hidden = true; }, 3000);
}

function bindCopy(button, visible, protectedUrl) {
  const available = typeof protectedUrl === 'string';
  button.disabled = !available;
  button.title = t(available ? 'copyUrl' : 'urlUnavailable');
  button.setAttribute('aria-label', button.title);
  button.onclick = available ? async () => {
    try {
      const url = await revealUrl(visible, protectedUrl);
      await navigator.clipboard.writeText(url);
      feedback('urlCopied');
    } catch {
      feedback('copyFailed');
    }
  } : null;
}

function renderCalls(details, info, group, selected) {
  const times = el('div', undefined, 'times');
  info.append(times);
  if (!group.stacks?.some(Boolean)) {
    for (const ms of group.times) times.append(el('span', number(ms)));
    return;
  }
  const stack = el('div', undefined, 'callStack');
  const heading = el('strong');
  const frames = el('ol');
  stack.append(heading, frames);
  info.append(stack);
  function show(index) {
    details.dataset.call = index;
    for (const [i, button] of Array.from(times.children).entries())
      button.setAttribute('aria-pressed', String(i === index));
    heading.textContent = t('callStack') + ' · #' + number(index + 1);
    frames.replaceChildren();
    const trace = group.stacks[index];
    if (!trace?.length) {
      frames.append(el('li', t('stackUnavailable')));
      return;
    }
    for (const frame of trace) {
      const item = el('li');
      const location = ':' + frame.line + ':' + frame.column;
      const file = frame.source.split('/').pop() || new URL(frame.source).host;
      const source = el('code', file + location);
      source.title = frame.source + location;
      item.append(el('code', frame.name || '(anonymous)'), source);
      frames.append(item);
    }
    frames.scrollTop = 0;
  }
  for (const [index, ms] of group.times.entries()) {
    const button = el('button', '#' + number(index + 1) + ' · ' + number(ms));
    button.type = 'button';
    button.title = (group.stacks[index] ? t('callStack') : t('stackUnavailable')) + ' · ' + milliseconds(ms);
    button.onclick = () => show(index);
    times.append(button);
  }
  show(group.times[selected] != null ? selected : group.stacks.findIndex(Boolean));
}

function renderGroup(group, open) {
  const details = el('details');
  details.open = open.has(group.signature);
  details.dataset.key = group.signature;
  const line = el('summary');
  const endpoint = el('div', undefined, 'endpoint');
  const url = new URL(group.url);
  endpoint.append(el('strong', pathText(url)), el('small', url.host + ' · ' + group.type));
  if (group.initiator) endpoint.append(el('small', t('initiator') + ' · ' + group.initiator));
  line.append(el('span', group.method, 'method'), endpoint, el('b', '+' + number(group.count - 1), 'count'));
  const info = el('div', undefined, 'info');
  info.append(el('code', group.url),
    el('p', t('calls') + ' — ' + number(group.count) + ' · ' + t('signature') + ' — ' + group.signature),
    el('strong', t('times') + (group.count > 100 ? ' (' + t('first') + ')' : '')));
  renderCalls(details, info, group, open.get(group.signature));
  details.append(line, info);
  return details;
}

function renderErrors(row, errors) {
  $('httpLog').hidden = !errors.length;
  const list = $('httpEntries');
  const scroll = list.dataset.load === row.id ? list.scrollTop : 0;
  list.dataset.load = row.id;
  showCounts($('httpCounts'), errorCounts(errors), errors.length > 0);
  list.replaceChildren(...errors.map(error => {
    const item = el('li', undefined, 'httpEntry');
    const target = el('div', undefined, 'endpoint');
    target.append(el('strong', error.url));
    const meta = [error.type];
    if (error.at != null) meta.push(dateTime(error.at));
    if (error.ms != null) meta.push(milliseconds(error.ms));
    if (error.initiator) meta.push(t('initiator') + ' · ' + error.initiator);
    target.append(el('small', meta.join(' · ')));
    const copy = el('button', undefined, 'copyUrl');
    copy.type = 'button';
    copy.append($('copyPage').querySelector('svg').cloneNode(true));
    bindCopy(copy, error.url, error.copyUrl);
    item.append(el('b', error.status, error.status < 500 ? 'http4' : 'http5'),
      el('span', error.method, 'method'), target, copy);
    return item;
  }));
  list.scrollTop = scroll;
}

function renderRequestTypes(row) {
  const counts = row.requestTypes;
  const cached = $('cached');
  cached.textContent = counts
    ? number(Object.values(counts).reduce((sum, item) => sum + item.cached, 0))
    : row.cacheAdded ? '≥' + number(row.cacheAdded) : '—';
  cached.title = !counts && row.cacheAdded ? t('cacheAdded', {count:number(row.cacheAdded)}) : '';
  const labels = {
    fetch:'Fetch / XHR', script:'JS', style:'CSS', image:t('typeImages'),
    font:t('typeFonts'), media:t('typeMedia'), socket:'WebSocket', ping:'Ping', other:t('typeOther')
  };
  const list = $('requestTypes');
  list.replaceChildren();
  for (const [type,label] of Object.entries(labels)) {
    const item = counts?.[type];
    if (!item?.total) continue;
    const stat = el('li', label);
    stat.append(el('b', number(item.total)));
    stat.title = t('fromCache') + ' · ' + number(item.cached);
    stat.setAttribute('aria-label', label + ' ' + number(item.total) + ', ' + stat.title);
    list.append(stat);
  }
  $('typeSummary').hidden = !list.childElementCount;
}

function renderDetail({row, copyUrl, groups, errors}) {
  const open = new Map();
  if ($('groups').dataset.load === row.id) {
    for (const item of $('groups').querySelectorAll('details[open]'))
      open.set(item.dataset.key, Number(item.dataset.call));
  }
  $('groups').dataset.load = row.id;
  $('page').textContent = row.page;
  bindCopy($('copyPage'), row.page, copyUrl);
  $('date').textContent = dateTime(row.start) + ' · ' +
    (row.end > Date.now() ? t('analyzing') : seconds(Math.round((row.end - row.start)/1000)));
  renderRequestTypes(row);
  $('total').textContent = number(row.total);
  $('unique').textContent = number(row.total - row.repeats);
  $('repeats').textContent = number(row.repeats);
  $('rate').textContent = percent(row.total ? row.repeats / row.total : 0);
  $('scope').textContent = row.apiOnly ? 'Fetch / XHR' : t('all');
  renderErrors(row, errors);
  $('duplicateLog').hidden = !groups.length && errors.length > 0;
  $('groups').replaceChildren(...groups.map(g => renderGroup(g,open)));
  if (!groups.length && !errors.length) $('groups').append(el('p', t(row.total ? 'noDuplicates' : 'noRequests'), 'none'));
  $('note').textContent = (row.skipped ? t('skipped') + ' — ' + number(row.skipped) + '. ' : '') + t('note');
}

async function refresh() {
  const current = ++version;
  const filters = currentFilters();
  displayedFilters = null;
  const filtered = !filters || filters.search || filters.only || filters.status ||
    filters.from != null || filters.until != null;
  // Even an open-ended search should not export loads started after this view.
  if (filters) filters.until = Math.min(filters.until ?? Infinity, Date.now() + 1);
  $('resetFilters').disabled = !filtered;
  $('rangeError').hidden = !!filters;
  $('exportCsv').disabled = true;
  const [settings, result] = await Promise.all([call('config'),
    filters ? call('list', {...filters, offset, selected:followLatest ? null : (selected ?? null)}) : {rows:[], more:false}]);
  if (current !== version) return;
  await translate(settings.config.language);
  if (current !== version) return;
  if (!filters) $('rangeError').textContent =
    $('from').validity.rangeOverflow || $('to').validity.rangeOverflow ? t('futureTime') : t('invalidRange');
  ({config, missing} = settings);
  document.title = t('history') + ' · Request Lens';
  status(config, missing);
  $('catchup').hidden = config.retention < 0;
  $('cleanup').textContent = config.retention < 0 ? t('off') :
    t('scheduled', {time:localTime(config.time)}) + ' · ' +
    (config.retention ? t('keep',{days:days(config.retention)}) : t('clearAll'));
  const {rows, more, detail} = result;
  if (!rows.length && offset) { offset = 0; return refresh(); }
  selected = detail?.row.id;
  displayedFilters = rows.length ? filters : null;
  $('rows').replaceChildren();
  $('clear').disabled = !rows.length && !filtered;
  $('exportCsv').disabled = exporting || !rows.length;
  $('pager').hidden = !(offset || more);
  $('previous').disabled = !offset;
  $('next').disabled = !more;
  $('number').textContent = number(offset/50 + 1);
  for (const row of rows) {
    const button = el('button', undefined, 'row');
    const page = new URL(row.page);
    button.title = row.page;
    button.setAttribute('aria-pressed', row.id === selected);
    const top = el('div', undefined, 'bar');
    top.append(el('strong', page.host), el('span', row.repeats ? '+' + number(row.repeats) : '0',
      row.repeats ? 'count' : 'zero'));
    button.append(top, el('div', pathText(page), 'path'), el('small', dateTime(row.start)));
    if (row.client || row.server) {
      const counts = el('div', undefined, 'httpCounts');
      showCounts(counts, row, true);
      button.append(counts);
    }
    button.onclick = () => { followLatest = false; selected = row.id; refresh(); };
    $('rows').append(button);
  }
  $('detail').hidden = !selected;
  $('empty').hidden = !!selected;
  if (detail) {
    renderDetail(detail);
  } else {
    $('copyPage').onclick = null;
    $('copyPage').disabled = true;
    $('httpEntries').replaceChildren();
    $('groups').replaceChildren();
    const setup = missing || !config.domains.length || !config.enabled;
    $('emptyTitle').textContent = t(filtered ? 'notFound' : missing ? 'grant' :
      !config.domains.length ? 'startDomain' : !config.enabled ? 'paused' : 'waiting');
    $('guide').textContent = filtered ? '' : t(setup ? 'setupHelp' : 'waitHelp');
    $('start').hidden = !!filtered;
    $('start').textContent = t(config.domains.length ? 'configure' : 'addDomain');
  }
}
function reset() {
  followLatest = true;
  offset = 0;
  selected = null;
  $('rows').scrollTop = 0;
  $('httpEntries').scrollTop = 0;
  refresh();
}
$('search').oninput = $('loadFilter').onchange = reset;
for (const button of quickButtons) button.onclick = () => choosePeriod(button.dataset.period);
for (const input of [$('from'), $('to')]) {
  input.onfocus = input.onpointerdown = () => updateLimit(Date.now());
  input.oninput = () => choosePeriod(
    $('from').value || $('to').value || !$('from').validity.valid || !$('to').validity.valid ? '' : 'all'
  );
}
$('resetFilters').onclick = () => {
  $('search').value = $('loadFilter').value = '';
  choosePeriod('all');
};
$('exportCsv').onclick = async () => {
  // Use the range from the rendered search, including rolling time presets.
  const filters = displayedFilters;
  if (!filters || exporting) return;
  exporting = true;
  $('exportCsv').disabled = true;
  $('exportCsv').setAttribute('aria-busy','true');
  try {
    if (!await exportCsv(filters)) feedback('notFound');
  } catch {
    feedback('csvFailed');
  } finally {
    exporting = false;
    $('exportCsv').removeAttribute('aria-busy');
    $('exportCsv').disabled = !displayedFilters;
  }
};
$('previous').onclick = () => { offset -= 50; refresh(); };
$('next').onclick = () => { offset += 50; refresh(); };
$('clear').onclick = async () => {
  if (!confirm(t('confirmClear'))) return;
  await call('clear');
  reset();
};
$('remove').onclick = async () => {
  if (!confirm(t('confirmRemove'))) return;
  await call('remove', {id: selected});
  refresh();
};
chrome.runtime.onMessage.addListener(msg => { if (msg.type === 'refresh') refresh(); });
let clockTimer;
function syncClock() {
  clearTimeout(clockTimer);
  if (document.hidden) return;
  const now = Date.now();
  updateLimit(now);
  if ((period && period !== 'all') || !$('rangeError').hidden) refresh();
  clockTimer = setTimeout(syncClock, 60000 - now % 60000);
}
document.addEventListener('visibilitychange', syncClock);
syncClock();
await refresh();
if (location.hash === '#settings') settings();
