'use strict';

const byId = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const ru = (params.get('lang') || navigator.language).toLowerCase().startsWith('ru');
const localServer = document.body.hasAttribute('data-http-503');
const scenarios = [...byId('scenarios').querySelectorAll('a')];
const scenario = scenarios.find(link => link.id === params.get('case')) || byId('all');

if (ru) {
  document.documentElement.lang = 'ru';
  document.title = 'Проверка расширения — Request Lens';
  const labels = {
    guide: 'Инструкция', support: 'Поддержка', language: 'English',
    label: 'Проверка расширения', all: 'Дубли и ошибки', duplicates: 'Только дубли',
    errors: 'Только ошибки', clean: 'Без дублей и ошибок', again: 'Запустить ещё раз',
    expected: 'Что должно появиться в Request Lens', repeatLabel: 'Повторы',
    errorLabel: 'Ошибки HTTP', log: 'Журнал запросов', request: 'Запрос',
    source: 'Функция', status: 'Статус', time: 'Время',
    note: 'Каждый сценарий перезагружает страницу и отправляет реальные запросы на этот сайт. В журнале показаны ответы, которые получил браузер.'
  };
  for (const [id, label] of Object.entries(labels)) byId(id).textContent = label;
  byId('scenarios').ariaLabel = 'Сценарий';
  byId('title').innerHTML = 'Дубли и <span>HTTP-ошибки</span>';
  byId('instructions').innerHTML = 'Откройте Request Lens, нажмите <strong>«Добавить домен и перезагрузить»</strong> и разрешите доступ. Затем сравните результат с последней записью в разделе <strong>«История загрузок»</strong>.';
  byId('server').innerHTML = 'Для проверки HTTP 503 запустите <code>node request-lens-tests/demo.cjs</code> из корня проекта и откройте локальный адрес из терминала.';
}
byId('server').hidden = localServer;
const language = byId('language');
language.lang = ru ? 'en' : 'ru';
language.href = '?case=' + scenario.id + '&lang=' + language.lang;
for (const link of scenarios) link.href += '&lang=' + document.documentElement.lang;
scenario.setAttribute('aria-current', 'page');
byId('replay').addEventListener('click', () => location.reload());

// Keep distinct named call sites visible in the extension's stack comparison.
function loadCart(url) {
  return fetch(url, {cache: 'no-store'});
}
function refreshBadge(url) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.setRequestHeader('Cache-Control', 'no-cache');
    xhr.onload = () => resolve(xhr);
    xhr.onerror = xhr.onabort = reject;
    xhr.send();
  });
}
function updateCheckout(url) {
  return fetch(url, {cache: 'no-store'});
}
function loadProduct(url) {
  return fetch(url, {cache: 'no-store'});
}
function loadShipping(url) {
  return fetch(url, {cache: 'no-store'});
}

const cart = 'demo/cart.json';
const duplicates = [
  [loadCart, cart, 200],
  [refreshBadge, cart, 200],
  [updateCheckout, cart, 200]
];
const errors = [[loadProduct, 'demo/missing-product.json', 404]];
if (localServer) errors.push([loadShipping, 'demo/shipping.json', 503]);
const plans = {
  all: [...duplicates, ...errors],
  duplicates,
  errors,
  clean: [[loadCart, cart + '?id=1', 200], [refreshBadge, cart + '?id=2', 200]]
};
const plan = plans[scenario.id];
const repeats = plan.length - new Set(plan.map(([, url]) => url)).size;
const failures = plan.filter(([, , code]) => code >= 400).length;
byId('total').textContent = plan.length;
byId('repeats').textContent = repeats;
byId('failures').textContent = failures;
byId('failures').classList.toggle('active', failures > 0);

if (repeats) {
  byId('explanation').textContent = ru
    ? 'Три вызова cart.json образуют одну группу с отметкой +2. Раскройте её в истории и сравните стеки #1, #2 и #3.'
    : 'Three calls to cart.json form one group marked +2. Expand it in history and compare stacks #1, #2 and #3.';
} else if (failures) {
  byId('explanation').textContent = ru
    ? 'Каждый адрес запрашивается один раз. В истории откройте раздел «Ошибки HTTP» или введите 404 в поиске.'
    : 'Each URL is requested once. Open HTTP errors in history or search for 404.';
} else {
  byId('explanation').textContent = ru
    ? 'Значения id разные. Расширение сравнивает полные адреса, даже когда скрывает параметры в истории.'
    : 'The id values differ. Request Lens compares full URLs even when the values are hidden in history.';
}

async function send([call, url, expected], index) {
  const row = byId('results').insertRow();
  const request = row.insertCell();
  const path = document.createElement('code');
  path.textContent = 'GET ' + url;
  const meta = document.createElement('small');
  meta.textContent = '#' + (index + 1) + (call === refreshBadge ? ' · XHR' : ' · Fetch');
  request.append(path, meta);
  row.insertCell().textContent = call.name;
  const badge = document.createElement('span');
  badge.textContent = '…';
  row.insertCell().append(badge);
  const duration = row.insertCell();

  // Start every call early in the capture window, even if a response is slow.
  await new Promise(resolve => setTimeout(resolve, index * 180));
  const start = performance.now();
  let status;
  try {
    const response = await call(url);
    status = response.status;
    if (response instanceof Response) await response.text();
  } catch {
    status = 0;
  }
  duration.textContent = Math.round(performance.now() - start) + (ru ? ' мс' : ' ms');
  badge.textContent = status || (ru ? 'Сбой сети' : 'Network error');
  badge.className = status >= 200 && status < 300 ? 'method' : 'method error';
  if (status !== expected) {
    const hint = document.createElement('small');
    hint.textContent = (ru ? 'Ожидался ' : 'Expected ') + expected;
    badge.after(hint);
  }
  return status === expected;
}

const state = byId('state');
if (!/^https?:$/.test(location.protocol)) {
  state.className = 'warning';
  state.textContent = ru ? 'Откройте страницу через HTTP или HTTPS.' : 'Open this page over HTTP or HTTPS.';
  byId('server').hidden = false;
} else {
  state.textContent = ru ? 'Отправляем запросы…' : 'Sending requests…';
  Promise.all(plan.map(send)).then(results => {
    if (results.every(Boolean)) {
      state.textContent = ru ? 'Получены ожидаемые ответы' : 'Responses match the scenario';
    } else {
      state.className = 'warning';
      state.textContent = ru ? 'Ответы отличаются от ожидаемых' : 'Unexpected response or network error';
    }
  });
}
