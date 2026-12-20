// Runs once per top-level document, including pages served by a service worker.
// The browser supplies the document ID in MessageSender.
(() => {
  if (globalThis.requestLensDocumentStarted) return;
  globalThis.requestLensDocumentStarted = true;
  const notify = type => chrome.runtime.sendMessage({type, url:location.href, navigationStart:performance.timeOrigin});
  const started = notify('documentStart');
  let remaining = 500;
  function stack(event) {
    if (!remaining || typeof event.detail !== 'string' || event.detail.length > 20000) return;
    remaining--;
    let data;
    try { data = JSON.parse(event.detail); } catch { return; }
    started.then(end => {
      if (end && chrome.runtime?.id && Date.now() <= end)
        chrome.runtime.sendMessage({type:'requestStack', data}).catch(stop);
    }, stop);
  }
  window.addEventListener('request-lens-stack', stack);
  function addressChanged() {
    if (!chrome.runtime?.id) return stop();
    notify('documentAddress').then(active => { if (!active) stop(); }, stop);
  }
  function stop() {
    window.removeEventListener('request-lens-stack', stack);
    window.dispatchEvent(new Event('request-lens-stop'));
    navigation.removeEventListener('currententrychange', addressChanged);
  }
  navigation.addEventListener('currententrychange', addressChanged);
  started.then(end => {
    if (!end) stop();
    else setTimeout(stop, Math.max(0, end - Date.now()));
  }, stop);
})();
