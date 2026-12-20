import {getUrlKey} from './database.js';

// Keep the masked URL for display. An empty marker means the visible URL
// already contains the full address. Old masked records have no marker.
export async function protectUrl(raw, visible) {
  const url = new URL(raw);
  url.username = '';
  url.password = '';
  if (url.href === visible) return '';
  const key = await getUrlKey(true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(url.href);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, bytes);
  // Chrome extension messaging uses JSON. Encode binary data in bounded chunks.
  const data = new Uint8Array(iv.length + encrypted.byteLength);
  data.set(iv);
  data.set(new Uint8Array(encrypted), iv.length);
  let binary = '';
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}

export async function revealUrl(visible, protectedUrl) {
  if (protectedUrl === '') return visible;
  if (!protectedUrl) throw Error('Full URL unavailable');
  const data = Uint8Array.from(atob(protectedUrl), c => c.charCodeAt(0));
  const bytes = await crypto.subtle.decrypt(
    {name:'AES-GCM', iv:data.subarray(0,12)}, await getUrlKey(), data.subarray(12)
  );
  return new TextDecoder().decode(bytes);
}
