import {defaults, domain, validate, matches, masked, origins, newLoad, collect, snapshot, nextRun, httpFailure, recordStatus, missingCachedAsset, recordCacheHit} from './core.js';
import {watchResources, assetTypes} from './resource-timing.js';
import * as db from './database.js';
import {protectUrl} from './copy-url.js';
import {networkCall, pageStack} from './request-stacks.js';

const active = new Map();
const latest = new Map();
const dirty = new Set();
// After capture ends, keep just the IDs and timestamps of in-flight requests.
const late = new Map();
const saveLate = () => chrome.storage.session.set({late: [...late]});
async function forgetLate(predicate) {
  const size = late.size;
  for (const [key, pending] of late) if (predicate(pending)) late.delete(key);
  if (size !== late.size) await saveLate();
}
const alarmName = 'history-cleanup';
let config, due, flushTimer;
let queue = Promise.resolve();
// Keep navigation, request hashing, history writes and user actions in arrival order.
function enqueue(task) {
  const job = queue.then(task);
  queue = job.catch(error => {
    console.error(error);
    chrome.action.setBadgeText({text: '!'});
  });
  return job;
}

function badge(tabId, repeats = 0) {
  chrome.action.setBadgeText({tabId, text: repeats ? String(repeats) : ''}).catch(() => {});
}

async function remember(tabId, load) {
  if (load) latest.set(tabId, {id:load.id, start:load.start, documentId:load.documentId,
    awaitingUntil:load.requestId && !load.documentId ? load.end : null});
  else {
    latest.delete(tabId);
    badge(tabId);
  }
  await chrome.storage.session.set({latest: [...latest]});
}

async function flush() {
  for (const load of dirty) {
    await db.save({...snapshot(load), copyUrl:load.copyUrl});
    dirty.delete(load);
    badge(load.tabId, load.repeats);
  }
  chrome.runtime.sendMessage({type: 'refresh'}).catch(() => {});
}

function changed(load) {
  dirty.add(load);
  if (!flushTimer) flushTimer = setTimeout(() => {
    flushTimer = null;
    enqueue(flush);
  }, 250);
}

async function finish(tabId, timestamp = Date.now()) {
  const load = active.get(tabId);
  if (!load) return;
  active.delete(tabId);
  clearTimeout(load.timer);
  if (timestamp < load.end) {
    load.end = Math.max(load.start, timestamp);
    dirty.add(load);
  }
  await flush();
  if (load.pending.size) {
    for (const [key, pending] of load.pending) {
      const {started, document, groupId, index, bucket, recorded} = pending;
      const duplicate = load.groups.get(pending.key)?.count > 1;
      late.set(key, {tabId, id:load.id, started, start:load.start, document, bucket, recorded,
        ...(duplicate ? {groupId, index} : {})});
    }
    await saveLate();
  }
}

async function schedule(reset = false) {
  if (config.retention < 0) {
    due = null;
    await chrome.alarms.clear(alarmName);
  } else {
    const now = Date.now();
    if (!reset && due && due <= now) {
      // If the browser was closed, keep pages opened after the last scheduled run.
      const last = new Date(nextRun(config.time, now));
      last.setDate(last.getDate() - 1);
      const cutoff = +last - config.retention * 86400000;
      for (const [tab, load] of active) {
        if (load.start <= cutoff) {
          await finish(tab);
          badge(tab);
        }
      }
      await db.prune(cutoff);
      await forgetLate(item => item.start <= cutoff);
      for (const [tab, row] of latest) if (row.start <= cutoff) await remember(tab);
      chrome.runtime.sendMessage({type: 'refresh'}).catch(() => {});
    }
    due = nextRun(config.time, now);
    await chrome.alarms.create(alarmName, {when: due});
  }
  await chrome.storage.local.set({due});
}

async function syncDocumentScript(settings) {
  const scripts = [
    {id:'request-lens-document', js:['document-start.js'], world:'ISOLATED'},
    {id:'request-lens-stack', js:['capture-stack.js'], world:'MAIN'}
  ];
  const registered = await chrome.scripting.getRegisteredContentScripts({ids:scripts.map(s => s.id)});
  const matches = settings.enabled ? origins(settings.domains) : [];
  if (!matches.length) {
    if (registered.length) await chrome.scripting.unregisterContentScripts({ids:registered.map(s => s.id)});
    return;
  }
  for (const entry of scripts) {
    const current = registered.find(s => s.id === entry.id);
    const script = {...entry, matches, runAt:'document_start', allFrames:false};
    if (!current) await chrome.scripting.registerContentScripts([script]);
    else if (current.matches.join() !== matches.join()) await chrome.scripting.updateContentScripts([script]);
  }
}

async function configure(input, requiredDomains = input.domains) {
  const next = validate(input);
  if (requiredDomains.length && !await chrome.permissions.contains({origins: origins(requiredDomains)}))
    throw Error('accessError');
  const removed = config.domains.filter(d => !next.domains.includes(d));
  const reset = config.time !== next.time || config.retention !== next.retention;
  await syncDocumentScript(next);
  if (!next.enabled || removed.length || config.apiOnly !== next.apiOnly || config.seconds !== next.seconds) {
    for (const tab of active.keys()) await finish(tab);
  }
  if (!next.enabled || removed.length) await forgetLate(() => true);
  await chrome.storage.local.set({config: next});
  config = next;
  if (removed.length) await chrome.permissions.remove({origins: origins(removed)});
  await schedule(reset);
  chrome.runtime.sendMessage({type: 'refresh'}).catch(() => {});
  return {config, due};
}

enqueue(async () => {
  const session = await chrome.storage.session.get(['latest','late']);
  for (const [tab, row] of session.latest || []) latest.set(tab, row);
  for (const [key, row] of session.late || []) late.set(key, row);
  const stored = await chrome.storage.local.get(['config','due']);
  config = {...defaults, ...stored.config};
  due = stored.due;
  await chrome.action.setBadgeBackgroundColor({color: '#be452a'});
  await schedule();
  await syncDocumentScript(config);
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === alarmName) enqueue(() => schedule());
});
chrome.runtime.onStartup.addListener(() => enqueue(() => schedule()));

function tracked(url) {
  return config.enabled && /^https?:/.test(url) && matches(new URL(url).hostname, config.domains);
}

async function begin(tabId, url, start, requestId, documentId) {
  await finish(tabId, start);
  badge(tabId);
  const load = newLoad(tabId, url, start, config);
  load.copyUrl = await protectUrl(url, load.page).catch(() => null);
  load.requestId = requestId;
  if (requestId) load.pending.set(requestId, {started:start, document:true});
  load.documentId = documentId;
  active.set(tabId, load);
  await remember(tabId, load);
  load.timer = setTimeout(() => enqueue(async () => {
    if (active.get(tabId) === load) await finish(tabId);
  }), Math.max(0, load.end - Date.now()));
  changed(load);
  return load;
}

async function destination(load, url) {
  load.page = masked(url);
  load.origin = new URL(url).origin;
  load.copyUrl = await protectUrl(url, load.page).catch(() => null);
  changed(load);
}

function observeAssets(load) {
  if (!load?.documentId || load.apiOnly || Date.now() >= load.end) return;
  chrome.scripting.executeScript({
    target:{tabId:load.tabId, documentIds:[load.documentId]}, world:'ISOLATED', injectImmediately:true,
    func:watchResources, args:[load.id, load.origin, load.start, load.end, config.domains, assetTypes]
  }).catch(() => {}); // A navigation or revoked grant can invalidate the target.
}

async function addRequest(load, event) {
  const before = load.total + load.skipped;
  const duplicate = await collect(load, event, config.domains);
  if (event.type === 'xmlhttprequest' && load.total + load.skipped !== before &&
      (!event.documentId || !load.documentId || event.documentId === load.documentId))
    networkCall(load, event);
  if (duplicate) duplicate.copyUrl = await protectUrl(event.url, duplicate.url).catch(() => null);
  if (load.total + load.skipped !== before) changed(load);
}

async function supplementAssets(message, sender) {
  const load = active.get(sender.tab?.id);
  if (!load || load.apiOnly || message.id !== load.id || sender.frameId !== 0 || sender.documentId !== load.documentId ||
      sender.tab.incognito || !tracked(sender.url) || new URL(sender.url).origin !== load.origin ||
      !Array.isArray(message.entries) || message.entries.length > 100) return false;
  for (const entry of message.entries) {
    if (!assetTypes.includes(entry.type) || !Number.isFinite(entry.started) || !tracked(entry.url)) continue;
    const asset = missingCachedAsset(load, entry);
    if (!asset) continue;
    const requestId = 'cache-' + load.cacheAdded;
    const event = {requestId, url:asset.url, method:'GET', type:asset.type,
      timeStamp:asset.started, initiator:load.origin, frameId:0};
    await addRequest(load, event);
    const pending = load.pending.get(requestId);
    if (!pending) continue;
    load.pending.delete(requestId);
    load.cacheAdded++;
    recordCacheHit(load, pending);
    await recordResponse(load, pending, {...event, statusCode:asset.status, timeStamp:asset.at});
  }
  return true;
}

chrome.webRequest.onBeforeRequest.addListener(event => {
  if (event.tabId < 0 || event.frameId !== 0 || event.incognito) return;
  enqueue(async () => {
    const {tabId, url, timeStamp, type, requestId} = event;
    if (!tracked(url)) return;
    const load = active.get(tabId);
    if (type === 'main_frame') {
      if (load?.requestId === requestId) await destination(load, url);
      else await begin(tabId, url, timeStamp, requestId);
      return;
    }
    if (!load) return;
    await addRequest(load, event);
  });
}, {urls: ['http://*/*','https://*/*']}, ['requestBody']);

async function recordResponse(row, pending, event) {
  if (!tracked(event.url)) return false;
  const updated = recordStatus(row, pending, event.statusCode, event.timeStamp);
  if (pending.document && row.apiOnly) return updated;
  const error = httpFailure(event, pending.started);
  if (!error) return updated;
  if (pending.groupId != null) {
    error.groupId = pending.groupId;
    error.index = pending.index;
  }
  error.copyUrl = await protectUrl(event.url, error.url).catch(() => null);
  (row.errors ??= []).push(error);
  return true;
}

function response(event, headersOnly = false) {
  if (event.tabId < 0 || event.frameId !== 0 || event.incognito) return;
  enqueue(async () => {
    const {tabId, requestId} = event;
    const load = active.get(tabId);
    const live = load?.pending.has(requestId);
    const pending = live ? load.pending.get(requestId) : late.get(requestId);
    if (!pending || (!live && pending.tabId !== tabId)) return;
    // Headers provide the timestamp first. Only the subsequent response
    // event tells us if Chrome used its disk cache.
    const needsStatus = !pending.recorded;
    if (headersOnly && pending.bucket) pending.recorded = true;
    else (live ? load.pending : late).delete(requestId);
    if (!live) await saveLate();
    const hit = !headersOnly && event.fromCache && pending.bucket && tracked(event.url);
    const needsResponse = needsStatus && (pending.document || pending.groupId != null ||
      (event.statusCode >= 400 && event.statusCode < 600));
    if (!hit && !needsResponse) return;
    const row = live ? load : await db.get(pending.id);
    if (!row) return; // Cleanup may already have removed this load.
    const counted = hit && recordCacheHit(row, pending);
    const updated = needsResponse && await recordResponse(row, pending, event);
    if (!counted && !updated) return;
    if (live) return changed(load);
    await db.save(row);
    chrome.runtime.sendMessage({type:'refresh'}).catch(() => {});
  });
}

const httpUrls = {urls:['http://*/*','https://*/*']};
// Read the status as soon as possible, including responses with a failed body.
// The status is recorded once even when both headers and completion arrive.
chrome.webRequest.onHeadersReceived.addListener(event => {
  // Keep redirects pending until the final response.
  if ((event.statusCode >= 200 && event.statusCode < 300) ||
      (event.statusCode >= 400 && event.statusCode < 600)) response(event, true);
}, httpUrls);
chrome.webRequest.onResponseStarted.addListener(event => {
  if (event.statusCode < 300 || event.statusCode >= 400) response(event);
}, httpUrls);
chrome.webRequest.onCompleted.addListener(response, httpUrls);
chrome.webRequest.onErrorOccurred.addListener(response, httpUrls);
chrome.webRequest.onBeforeRedirect.addListener(event => {
  // There may be no terminal event visible to us after an external redirect.
  enqueue(() => {
    if (!tracked(event.redirectUrl)) return discardRedirect(event);
  });
}, httpUrls);

async function discardRedirect({tabId, requestId}) {
  active.get(tabId)?.pending.delete(requestId);
  if (late.delete(requestId)) await saveLate();
}

async function leave(tab) {
  await finish(tab);
  if (latest.has(tab)) await remember(tab);
}
chrome.tabs.onRemoved.addListener(tab => enqueue(async () => {
  await leave(tab);
  await forgetLate(item => item.tabId === tab);
}));
// A tab may report "loading" repeatedly for a single document. Only a
// main_frame request or a new document can start a capture.
async function documentEvent(message, sender, now) {
  const {tab, frameId, documentId} = sender;
  if (!tab || tab.incognito || frameId !== 0 || !documentId || !tracked(sender.url) ||
      !tracked(message.url) || new URL(message.url).origin !== new URL(sender.url).origin) return false;
  const tabId = tab.id;
  let load = active.get(tabId);
  if (message.type === 'documentAddress') {
    if (load?.documentId !== documentId || now > load.end) return false;
    await destination(load, message.url);
    return true;
  }
  const previous = latest.get(tabId);
  if (previous?.documentId === documentId) return load?.end;
  if (!load && previous?.awaitingUntil && message.navigationStart <= previous.awaitingUntil) {
    // The main document can arrive after the capture timer has expired.
    // Keep the original record closed instead of creating an empty second one.
    await remember(tabId, {...previous, documentId});
    return false;
  }
  if (load && !load.documentId) {
    // Attach the document to the existing main_frame request and its timer.
    load.documentId = documentId;
    await destination(load, message.url);
    await remember(tabId, load);
  } else {
    // A site service worker can serve the page without a main_frame event.
    load = await begin(tabId, message.url, now, undefined, documentId);
  }
  observeAssets(load);
  return load.end;
}

chrome.tabs.onUpdated.addListener((tabId, change, info) => {
  if (change.status !== 'complete' || info.incognito) return;
  enqueue(async () => {
    if (!tracked(info.url)) {
      if (latest.has(tabId)) await leave(tabId);
      return;
    }
    const load = active.get(tabId);
    if (load && !load.documentId) {
      // Registration may have finished after this document started, e.g.
      // immediately after an extension update. Bind only an existing capture.
      chrome.scripting.executeScript({
        target:{tabId, frameIds:[0]}, files:['document-start.js']
      }).catch(() => {});
    } else {
      observeAssets(load);
    }
  });
});

// A permission sheet can close the popup before request() resolves. Listen
// independently of that page and never hold the network queue while waiting.
const pendingStarts = new Map();
chrome.permissions.onAdded.addListener(({origins: added}) => {
  if (added?.length) for (const pending of pendingStarts.values()) pending.check();
});
chrome.tabs.onRemoved.addListener(tabId => pendingStarts.get(tabId)?.finish(false));

function waitForAccess(tabId, host, documentId) {
  pendingStarts.get(tabId)?.finish(false);
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(false), 120000);
    function finish(granted) {
      if (pendingStarts.get(tabId)?.finish !== finish) return;
      clearTimeout(timer);
      pendingStarts.delete(tabId);
      resolve(granted);
    }
    function check() {
      chrome.permissions.contains({origins: origins([host])})
        .then(allowed => { if (allowed) finish(true); }, () => finish(false));
    }
    pendingStarts.set(tabId, {host, documentId, finish, check});
    // Already granted, or onAdded arrived before the message.
    check();
  });
}

async function startAnalysis({tabId, host}, documentId) {
  if (!Number.isInteger(tabId) || tabId < 0 || typeof host !== 'string' ||
      host.includes('*') || domain(host) !== host) throw Error('invalidDomain');

  if (!await waitForAccess(tabId, host, documentId)) throw Error('accessError');

  return enqueue(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const url = tab?.pendingUrl || tab?.url;
    if (tab?.incognito || !/^https?:/.test(url) || domain(new URL(url).hostname) !== host)
      throw Error('reloadError');
    // Merge into the latest settings. A revoked grant for another domain
    // must not prevent starting analysis for this site.
    const domains = matches(host, config.domains) ? config.domains : [...config.domains, host];
    await configure({...config, domains, enabled: true}, [host]);
    await chrome.tabs.reload(tabId).catch(() => { throw Error('reloadError'); });
    return true;
  });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === 'refresh' || sender.id !== chrome.runtime.id) return;
  if (message.type === 'documentStart' || message.type === 'documentAddress') {
    const now = Date.now();
    enqueue(() => documentEvent(message, sender, now)).then(respond, () => respond(false));
    return true;
  }
  if (message.type === 'resources') {
    enqueue(() => supplementAssets(message, sender)).then(respond, () => respond(false));
    return true;
  }
  if (message.type === 'requestStack') {
    enqueue(() => {
      const load = active.get(sender.tab?.id);
      if (!load || sender.tab.incognito || sender.frameId !== 0 || !sender.documentId ||
          sender.documentId !== load.documentId || !tracked(sender.url) ||
          new URL(sender.url).origin !== load.origin) return;
      if (pageStack(load, message.data)) changed(load);
    }).then(() => respond(true), () => respond(false));
    return true;
  }
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  if (message.type === 'startAnalysis' || message.type === 'permissionResult') {
    if (sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (message.type === 'permissionResult') {
      const pending = pendingStarts.get(message.tabId);
      if (pending && pending.documentId === sender.documentId && pending.host === message.host)
        pending.finish(message.granted === true);
      respond({data:true});
      return;
    }
    startAnalysis(message, sender.documentId).then(data => respond({data}), error => respond({error: error.message}));
    return true;
  }
  enqueue(async () => {
    switch (message.type) {
      case 'config': {
        const missing = config.domains.length > 0 &&
          !await chrome.permissions.contains({origins: origins(config.domains)});
        return {config, due, missing};
      }
      case 'configure': return configure(message.config);
      case 'list': return db.list(message);
      case 'get': return db.get(message.id);
      case 'live': {
        const load = active.get(message.tab);
        if (load) return snapshot(load);
        const row = latest.get(message.tab);
        return row && db.get(row.id);
      }
      case 'clear':
      case 'remove': {
        await forgetLate(item => message.type === 'clear' || item.id === message.id);
        for (const [tab, load] of active) {
          if (message.type === 'clear' || load.id === message.id) {
            clearTimeout(load.timer);
            active.delete(tab);
            dirty.delete(load);
            badge(tab);
          }
        }
        for (const [tab, row] of latest) {
          if (message.type === 'clear' || row.id === message.id) await remember(tab);
        }
        if (message.type === 'clear') await db.clear();
        else await db.remove(message.id);
        chrome.runtime.sendMessage({type: 'refresh'}).catch(() => {});
        return true;
      }
      default: throw Error('error');
    }
  }).then(data => respond({data}), error => respond({error: error.message}));
  return true;
});
