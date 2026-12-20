// Resource Timing does not report the HTTP method or body for Fetch/XHR.
export const assetTypes = ['script','img','image','link','css','audio','video','track','input','icon'];

// Executed in the top frame's isolated world. Keep this function self-contained.
export function watchResources(id, origin, start, end, domains, assetTypes) {
  if (location.origin !== origin || Date.now() >= end || globalThis.requestLensLoad === id) return;
  globalThis.requestLensLoad = id;
  const types = new Set(assetTypes);
  let batch = [], timer;
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!batch.length) return;
    if (!chrome.runtime?.id) return stop();
    chrome.runtime.sendMessage({type:'resources', id, entries:batch}).then(ok => {
      if (!ok) stop();
    }, stop);
    batch = [];
  }
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(deadline);
    removeEventListener('pagehide', finish);
  }
  function read(entries) {
    for (const entry of entries) {
      if (!types.has(entry.initiatorType) || !/^https?:/.test(entry.name)) continue;
      const started = performance.timeOrigin + entry.startTime;
      if (started < start || started > end) continue;
      const url = new URL(entry.name);
      if (url.origin !== origin && !domains.some(d => d === url.hostname ||
          (d.startsWith('*.') && (url.hostname === d.slice(2) || url.hostname.endsWith(d.slice(1)))))) continue;
      url.hash = '';
      // Zero transfer size alone can mean that cross-origin timing is restricted.
      const cached = entry.deliveryType === 'cache' ||
        (entry.transferSize === 0 && entry.decodedBodySize > 0 && !entry.workerStart);
      batch.push({url:url.href, type:entry.initiatorType, started, cached,
        status:entry.responseStatus, at:entry.responseStart > 0 ? performance.timeOrigin + entry.responseStart : null});
      if (batch.length >= 100) flush();
    }
    if (batch.length && !timer) timer = setTimeout(flush, 75);
  }
  const observer = new PerformanceObserver(list => read(list.getEntries()));
  observer.observe({type:'resource', buffered:true});
  function finish() {
    read(observer.takeRecords());
    flush();
    stop();
  }
  const deadline = setTimeout(finish, Math.max(0, end - Date.now() - 100));
  addEventListener('pagehide', finish, {once:true});
}
