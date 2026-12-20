import {languages} from './locales.js';

export const defaults = {
  domains: [], enabled: true, seconds: 15, apiOnly: false,
  language: 'auto', retention: 7, time: '03:00'
};

export function domain(input) {
  const value = input.trim().toLowerCase().replace(/^https?:\/\//, '');
  const wildcard = value.startsWith('*.');
  const raw = wildcard ? value.slice(2) : value;
  if (!raw || /[\s@*\\]/.test(raw) || /^[/?#]/.test(raw)) throw Error('invalidDomain');
  const host = new URL('https://' + raw).hostname.replace(/\.$/, '');
  const labels = host.split('.');
  if (host.length > 253 || labels.some(s => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))
    || (wildcard && (labels.length < 2 || /^\d+$/.test(labels.at(-1)))))
    throw Error('invalidDomain');
  return (wildcard ? '*.' : '') + host;
}

export const origins = domains => domains.map(d => '*://' + d + '/*');
export function matches(host, domains) {
  host = host.toLowerCase().replace(/\.$/, '');
  return domains.some(d => d === host || (d.startsWith('*.') &&
    (host === d.slice(2) || host.endsWith(d.slice(1)))));
}

export function masked(url) {
  const u = new URL(url);
  const keys = [...new Set(u.searchParams.keys())].slice(0, 20);
  return (u.origin + u.pathname + (keys.length ? '?' +
    keys.map(k => encodeURIComponent(k) + '=…').join('&') : '')).slice(0, 1500);
}

const encode = text => new TextEncoder().encode(text);
async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}

async function bodyKey(body) {
  if (!body) return '';
  if (body.error) return null;
  if (body.formData) {
    return digest(encode(JSON.stringify(Object.entries(body.formData).sort(([a],[b]) => a.localeCompare(b)))));
  }
  if (!body.raw || body.raw.some(part => !part.bytes)) return null;
  const length = body.raw.reduce((n, p) => n + p.bytes.byteLength, 0);
  if (length > 2 * 1024 * 1024) return null;
  if (body.raw.length === 1) return digest(body.raw[0].bytes);
  return digest(await new Blob(body.raw.map(p => p.bytes)).arrayBuffer());
}

export function newLoad(tabId, url, start, config) {
  return {
    id: crypto.randomUUID(), tabId, page: masked(url), origin: new URL(url).origin,
    start, end: start + config.seconds * 1000, apiOnly: config.apiOnly,
    total: 0, repeats: 0, skipped: 0, groups: new Map(), seen: new Set(),
    errors: [], pending: new Map(), assets: new Map(), cacheAdded: 0, requestTypes: {}
  };
}

// Resource Timing reports an initiator (e.g. "link" or "css") where
// webRequest reports a resource type. A CSS rule can load a font or image.
function requestType(type, url) {
  switch (type) {
    case 'xmlhttprequest': return 'fetch';
    case 'script': return 'script';
    case 'stylesheet': return 'style';
    case 'image': case 'img': case 'icon': case 'input': return 'image';
    case 'font': return 'font';
    case 'media': case 'audio': case 'video': case 'track': return 'media';
    case 'websocket': return 'socket';
    case 'ping': return 'ping';
    case 'link': case 'css': {
      const path = new URL(url).pathname;
      if (/\.css$/i.test(path)) return 'style';
      if (/\.[cm]?js$/i.test(path)) return 'script';
      if (/\.(woff2?|ttf|otf|eot)$/i.test(path)) return 'font';
      if (/\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i.test(path)) return 'image';
    }
    default: return 'other';
  }
}

export function recordCacheHit(row, pending) {
  const counts = row.requestTypes?.[pending.bucket];
  if (!counts || pending.cacheCounted) return false;
  pending.cacheCounted = true;
  counts.cached++;
  return true;
}

export async function collect(load, event, domains) {
  const {url, type, timeStamp, initiator, method, requestId, frameId} = event;
  if (timeStamp < load.start || timeStamp > load.end || frameId !== 0 ||
      type === 'main_frame' || type === 'sub_frame' ||
      (load.apiOnly && type !== 'xmlhttprequest') || initiator !== load.origin ||
      !matches(new URL(url).hostname, domains) || load.seen.has(requestId)) return;
  // HTTP status tracking doesn't require a readable request body.
  const pending = {started:timeStamp};
  load.pending.set(requestId, pending);
  if (method === 'OPTIONS') return;
  load.seen.add(requestId); // A redirect chain keeps the same requestId.
  const body = await bodyKey(event.requestBody);
  if (body === null) { load.skipped++; return; }
  if (method === 'GET' && type !== 'xmlhttprequest') assetCounts(load, url).counted++;
  const key = await digest(encode(JSON.stringify([method, url, body])));
  let group = load.groups.get(key);
  if (!group) {
    group = {method, url: masked(url), initiator, type: type === 'xmlhttprequest' ? 'Fetch / XHR' : type,
      signature: key.slice(0, 8), groupId:load.groups.size, count: 0, times: [], statuses: []};
    load.groups.set(key, group);
  }
  pending.key = key;
  pending.groupId = group.groupId;
  pending.index = group.count;
  group.statuses.push(null);
  if (group.count++) load.repeats++;
  load.total++;
  pending.bucket = requestType(type, url);
  const counts = load.requestTypes[pending.bucket] ??= {total:0, cached:0};
  counts.total++;
  if (group.times.length < 100) group.times.push(Math.round(timeStamp - load.start));
  // The second call has the same URL. Only persist URLs for confirmed duplicates.
  if (group.count === 2) return group;
}

// Reconcile per URL and occurrence, not just by URL. A disk cache hit may
// already be present in webRequest, and a later memory cache hit may not be.
function assetCounts(load, url) {
  if (!load.assets.has(url)) load.assets.set(url, {counted:0, observed:0, cached:[]});
  return load.assets.get(url);
}

export function missingCachedAsset(load, entry) {
  if (load.apiOnly || entry.started < load.start || entry.started > load.end) return;
  const counts = assetCounts(load, entry.url);
  counts.observed++;
  if (entry.cached) counts.cached.push(entry);
  if (counts.observed > counts.counted) return counts.cached.pop();
}

export function snapshot(load) {
  const {id, page, pageStatus, pageTiming, start, end, total, repeats, skipped, apiOnly, cacheAdded} = load;
  const groups = [...load.groups.values()].filter(g => g.count > 1).sort((a,b) => b.count - a.count);
  const requestTypes = structuredClone(load.requestTypes);
  return {id, page, pageStatus, pageTiming, start, end, total, repeats, skipped, apiOnly, cacheAdded, requestTypes, groups, errors:load.errors.slice()};
}

function responseTiming(at, started) {
  if (!Number.isFinite(at) || !Number.isFinite(started)) return null;
  return {at, ms:Math.max(0, Math.round(at - started))};
}

export function recordStatus(row, pending, status, at) {
  if (!Number.isInteger(status) || status < 100 || status > 599) return false;
  if (pending.document) {
    row.pageStatus = status;
    row.pageTiming = responseTiming(at, pending.started);
    return true;
  }
  if (pending.groupId == null) return false;
  const group = row.groups instanceof Map ? row.groups.get(pending.key)
    : row.groups.find(g => g.groupId === pending.groupId);
  if (!group) return false;
  group.statuses[pending.index] = status;
  // Responses can arrive out of order, even after the capture window closes.
  group.timings ??= [];
  group.timings[pending.index] = responseTiming(at, pending.started);
  return group.count > 1;
}

export function httpFailure(event, started) {
  const {statusCode, timeStamp, method, url, type} = event;
  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode >= 600) return null;
  return {
    status:statusCode, method, url:masked(url),
    initiator:type !== 'main_frame' && /^https?:/.test(event.initiator)
      ? new URL(event.initiator).origin : null,
    type:type === 'xmlhttprequest' ? 'Fetch / XHR' : type,
    ...responseTiming(timeStamp, started)
  };
}

export function matchesStatus(error, filter, query = '') {
  const code = String(error.status);
  return (!filter || filter === 'errors' || code.startsWith(filter)) &&
    (!isStatusQuery(query) || code === query);
}

export const isStatusQuery = query => /^[45]\d{2}$/.test(query);

// Keep page totals intact, but select individual requests just once for
// the history counters, the open card and CSV. The upper time bound is exclusive.
export function selectLoad(load, {search = '', only = false, status = '', from, until} = {}) {
  if ((from != null && load.start < from) || (until != null && load.start >= until) ||
      (only && !load.repeats)) return null;
  const {groups = [], errors = [], copyUrl, ...row} = load;
  const query = search.trim().toLowerCase();
  const code = isStatusQuery(query);
  const httpOnly = !!status || code;
  const pageMatch = !query || code || row.page.toLowerCase().includes(query);
  const matchesRequest = request => pageMatch ||
    [request.status, request.method, request.url].join(' ').toLowerCase().includes(query);
  const selectedGroups = httpOnly ? [] : groups.filter(matchesRequest);
  if (only && !httpOnly && !selectedGroups.length) return null;

  // Combined filters mean a page with duplicates AND matching HTTP errors.
  // A text match on an unrelated duplicate must never bring back other errors.
  const groupMap = new Map(groups.map(g => [g.groupId, g]));
  const selectedErrors = [];
  for (const error of errors) {
    if (!matchesStatus(error, status, query) || !matchesRequest(error)) continue;
    const group = error.groupId == null ? null : groupMap.get(error.groupId);
    if (only && !httpOnly && (!group || !matchesRequest(group))) continue;
    selectedErrors.push(group ? {...error, groupCalls:group.count, startMs:group.times[error.index]} : error);
  }
  if (httpOnly && !selectedErrors.length) return null;
  if (!pageMatch && !selectedGroups.length && !selectedErrors.length) return null;
  return {row, copyUrl, groups:selectedGroups, errors:selectedErrors};
}

export function localMinute(ms) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
}

export function quickRange(period, now = Date.now()) {
  if (period === 'all') return {from:null, until:null};
  if (period === 'today' || period === 'yesterday') {
    const midnight = new Date(now);
    midnight.setHours(0,0,0,0);
    if (period === 'today') return {from:+midnight, until:now + 1};
    // Calendar days can be shorter or longer than 24 hours.
    const until = +midnight;
    midnight.setDate(midnight.getDate() - 1);
    return {from:+midnight, until};
  }
  return {from:now - Number(period) * 60000, until:now + 1};
}

// datetime-local values are wall times. Include the entire final minute,
// even for webRequest timestamps with fractional milliseconds.
export function timeRange(start, end, now = Date.now()) {
  const from = start ? Date.parse(start) : null;
  const to = end ? Date.parse(end) : null;
  if (Number.isNaN(from) || Number.isNaN(to) || from > now || to > now ||
      (from != null && to != null && from > to)) return null;
  return {from, until:to == null ? null : to + 60000};
}

export function errorCounts(errors = []) {
  const client = errors.filter(e => e.status < 500).length;
  return {client, server:errors.length - client};
}

export function nextRun(time, now = Date.now()) {
  const date = new Date(now);
  const [hours, minutes] = time.split(':').map(Number);
  date.setHours(hours, minutes, 0, 0);
  if (+date <= now) {
    date.setDate(date.getDate() + 1);
    date.setHours(hours, minutes, 0, 0);
  }
  return +date;
}

export function validate(options) {
  const {language = 'auto', domains, seconds, time, retention, enabled, apiOnly} = options;
  if ((language !== 'auto' && !Object.hasOwn(languages, language)) || ![5,10,15,30].includes(seconds) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    ![-1,0,1,3,7,14,30,90].includes(retention) || typeof enabled !== 'boolean' ||
    typeof apiOnly !== 'boolean' || !Array.isArray(domains) ||
    domains.some(d => domain(d) !== d)) throw Error('invalidSettings');
  return {language, domains: [...new Set(domains)], seconds, time, retention, enabled, apiOnly};
}
