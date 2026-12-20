// MAIN world, top frame only. Never pass request URLs, headers or bodies to the DOM.
(() => {
  const xhr = new WeakMap();
  const now = Date.now;
  const apply = Reflect.apply;
  const restore = [];
  let active = true;
  let remaining = 500;

  function stop() {
    if (!active) return;
    active = false;
    removeEventListener('request-lens-stop', stop);
    for (const reset of restore) reset();
  }

  function wrap(target, name, create) {
    const original = target[name];
    if (typeof original !== 'function') return;
    const wrapper = create(original);
    target[name] = wrapper;
    restore.push(() => {
      if (target[name] === wrapper) target[name] = original;
    });
  }

  function identify(input, method) {
    if (typeof input !== 'string' && !(input instanceof URL)) return;
    if (typeof method !== 'string') return;
    const url = new URL(input, document.baseURI);
    if (!/^https?:$/.test(url.protocol)) return;
    url.hash = url.username = url.password = '';
    // Transient correlation only. Keep in sync with stackKey in request-stacks.js.
    const value = method.toUpperCase() + ' ' + url.href;
    let key = 2166136261;
    for (let i = 0; i < value.length; i++) key = Math.imul(key ^ value.charCodeAt(i), 16777619);
    return key >>> 0;
  }

  function capture(key, wrapper, at) {
    if (key == null || !active || !remaining) return;
    remaining--;
    const error = {};
    const limit = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit');
    const extend = limit?.writable && limit.value > 0 && limit.value < 25;
    try {
      if (extend) Error.stackTraceLimit = 25;
      Error.captureStackTrace(error, wrapper);
    } finally {
      if (extend) Error.stackTraceLimit = limit.value;
    }
    const frames = [];
    for (const line of String(error.stack).split('\n', 26).slice(1)) {
      const match = /^\s*at (?:(.*?) \()?(?:async )?(https?:\/\/.+):(\d+):(\d+)\)?$/.exec(line);
      if (!match) continue;
      const url = new URL(match[2]);
      const source = url.origin + url.pathname;
      if (source.length > 512) continue;
      const name = /^[\p{L}\p{N}_.$<>\[\] -]{1,120}$/u.test(match[1] || '') ? match[1] : '';
      frames.push({name, source, line:+match[3], column:+match[4]});
    }
    const detail = JSON.stringify({key, at, frames});
    queueMicrotask(() => {
      if (active) window.dispatchEvent(new CustomEvent('request-lens-stack', {detail}));
    });
  }

  addEventListener('request-lens-stop', stop);
  setTimeout(stop, 30000);
  wrap(window, 'fetch', original => function fetch(input) {
    const at = now();
    const result = apply(original, this, arguments);
    try {
      if (active && remaining) {
        const request = input instanceof Request;
        const init = arguments[1];
        // Avoid invoking a page-defined method getter a second time.
        const descriptor = init && Object.getOwnPropertyDescriptor(init, 'method');
        if (descriptor?.get) return result;
        const method = descriptor?.value ?? (request ? input.method : 'GET');
        capture(identify(request ? input.url : input, method), fetch, at);
      }
    } catch { /* Stack collection must never affect the native result. */ }
    return result;
  });
  wrap(XMLHttpRequest.prototype, 'open', original => function open(method, url) {
    const result = apply(original, this, arguments);
    try {
      xhr.delete(this);
      if (active && remaining) xhr.set(this, identify(url, method));
    } catch { /* Unsupported URL argument. */ }
    return result;
  });
  wrap(XMLHttpRequest.prototype, 'send', original => function send() {
    const at = now();
    const key = xhr.get(this);
    const result = apply(original, this, arguments);
    try { capture(key, send, at); } catch { /* The page can customize Error.stack. */ }
    return result;
  });
})();
