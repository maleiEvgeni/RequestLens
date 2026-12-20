// Match supplemental page data to real, already accepted webRequest calls.
// The fingerprint never participates in duplicate detection or storage.
export function stackKey(method, input) {
  const url = new URL(input);
  url.hash = url.username = url.password = '';
  const value = method.toUpperCase() + ' ' + url.href;
  let key = 2166136261;
  for (let i = 0; i < value.length; i++) key = Math.imul(key ^ value.charCodeAt(i), 16777619);
  return key >>> 0;
}

function cleanFrames(frames) {
  const result = [];
  for (const frame of frames) {
    if (typeof frame?.source !== 'string' || frame.source.length > 512 ||
        !Number.isSafeInteger(frame.line) || frame.line <= 0 ||
        !Number.isSafeInteger(frame.column) || frame.column <= 0) continue;
    let url;
    try { url = new URL(frame.source); } catch { continue; }
    if (!/^https?:$/.test(url.protocol)) continue;
    const name = typeof frame.name === 'string' && /^[\p{L}\p{N}_.$<>\[\] -]{1,120}$/u.test(frame.name)
      ? frame.name : '';
    result.push({name, source:url.origin + url.pathname, line:frame.line, column:frame.column});
  }
  return result;
}

// Messages and network events can arrive in either order. Consume each once,
// in order for concurrent calls to the same endpoint within one document.
function pair(load, key, item) {
  const queues = load.stackQueues ??= new Map();
  const queue = queues.get(key) || [];
  const index = queue.findIndex(other => !!item.frames !== !!other.frames &&
    Math.abs(other.at - item.at) <= 1000);
  if (index < 0) {
    queue.push(item);
    queues.set(key, queue);
    return false;
  }
  const [other] = queue.splice(index, 1);
  if (!queue.length) queues.delete(key);
  const {group, call} = item.frames ? other : item;
  const frames = item.frames || other.frames;
  if (!group || call >= 100 || !frames.length) return false;
  group.stacks ??= [];
  group.stacks[call] = frames;
  return group.count > 1;
}

export function networkCall(load, event) {
  const pending = load.pending.get(event.requestId);
  if (!pending || (load.stackCalls || 0) >= 500) return;
  load.stackCalls = (load.stackCalls || 0) + 1;
  pair(load, stackKey(event.method, event.url), {
    at:event.timeStamp, group:load.groups.get(pending.key), call:pending.index
  });
}

export function pageStack(load, data) {
  if (!Number.isInteger(data?.key) || data.key < 0 || data.key > 0xffffffff ||
      !Number.isFinite(data.at) || data.at < load.start - 1000 || data.at > load.end ||
      !Array.isArray(data.frames) || data.frames.length > 25) return false;
  const frames = cleanFrames(data.frames);
  const size = JSON.stringify(frames).length;
  if ((load.stackSize || 0) + size > 1_000_000) return false;
  load.stackSize = (load.stackSize || 0) + size;
  return pair(load, data.key, {at:data.at, frames});
}
