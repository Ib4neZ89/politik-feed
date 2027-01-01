// Holt die verschlüsselten Dateien, entschlüsselt sie auf dem Gerät und hält den letzten Stand für unterwegs vor.
const HUELLE = 'huelle-1', DATEN = 'daten-1';
const SCHALE = ['./', 'feed.html', 'manifest.webmanifest', 'symbol-192.png', 'symbol-512.png', 'symbol-180.png'];
const JSONS = ['stand.json', 'daten.json', 'youtube.json', 'themenvideos.json', 'news.json', 'themen.json', 'zahlen.json'];
const BASIS = new URL('./', self.location).pathname;
const text = new TextEncoder();
let schluessel = null;

// Der Schlüssel liegt in einer eigenen Datenbank. Den Zwischenspeicher (caches) teilen sich alle Seiten dieser Adresse,
// das Kochbuch leert ihn bei jeder neuen Version vollständig; dort bleibt nur eine Zweitkopie.
const tresor = (art, tat) => new Promise((ja, nein) => {
  const o = indexedDB.open('politik-feed', 1);
  o.onupgradeneeded = () => o.result.createObjectStore('tresor');
  o.onerror = () => nein(o.error);
  o.onsuccess = () => {
    const t = o.result.transaction('tresor', art), a = tat(t.objectStore('tresor'));
    t.oncomplete = () => { o.result.close(); ja(a.result); };
    t.onabort = t.onerror = () => { o.result.close(); nein(t.error); };
  };
});
const merke = async bits => {
  const wege = await Promise.allSettled([
    tresor('readwrite', s => s.put(bits, 'schluessel')),
    caches.open('tresor').then(c => c.put('schluessel', new Response(bits)))
  ]);
  if (wege.every(w => w.status === 'rejected')) throw wege[0].reason;
};
const gemerkt = async () => {
  const db = await tresor('readonly', s => s.get('schluessel')).catch(() => null);
  if (db) return db;
  const r = await caches.open('tresor').then(c => c.match('schluessel'));
  if (!r) return null;
  const bits = await r.arrayBuffer();
  await merke(bits).catch(() => {});
  return bits;
};

self.addEventListener('install', e => e.waitUntil(caches.open(HUELLE).then(c => c.addAll(SCHALE.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (/^(huelle|daten)-/.test(k) && ![HUELLE, DATEN].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => { if (e.data === 'schluessel') { schluessel = null; e.ports[0]?.postMessage('ok'); } });

const lade = () => schluessel ??= (async () => {
  const roh = await gemerkt();
  if (!roh) throw Error('Kein Schlüssel');
  return {
    enc: await crypto.subtle.importKey('raw', roh.slice(0, 32), 'AES-GCM', false, ['decrypt']),
    mac: await crypto.subtle.importKey('raw', roh.slice(32), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign'])
  };
})().catch(e => { schluessel = null; throw e; });

const netz = (u, ms) => fetch(u, {cache: 'no-cache', signal: AbortSignal.timeout(ms)}).then(r => { if (!r.ok) throw Error(u + ' ' + r.status); return r; });

async function hole(name) {
  const {enc, mac} = await lade();
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', mac, text.encode('name:' + name)));
  const u = BASIS + 'd/' + [...h.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('') + '.bin';
  const c = await caches.open(DATEN), json = name.endsWith('.json');
  const auf = async r => {
    const b = await r.arrayBuffer();
    return crypto.subtle.decrypt({name: 'AES-GCM', iv: b.slice(0, 12)}, enc, b.slice(12));
  };
  let r = json ? null : await c.match(u), klar;
  if (r) klar = await auf(r);
  else try {
    r = await netz(u, json ? 15000 : 30000);
    klar = await auf(r.clone());
    await c.put(u, r).catch(() => {});
  } catch (e) {
    const alt = await c.match(u);
    if (!alt) throw e;
    klar = await auf(alt);
  }
  if (name === 'stand.json') putze(c);
  return json
    ? new Response(new Blob([klar]).stream().pipeThrough(new DecompressionStream('gzip')), {headers: {'Content-Type': 'application/json'}})
    : new Response(klar, {headers: {'Content-Type': 'image/jpeg'}});
}

async function putze(c) {            // ältere Bilder verwerfen, sonst wächst der Speicher auf dem Gerät
  const k = await c.keys();
  if (k.length > 1500) await Promise.all(k.slice(0, k.length - 1000).map(x => c.delete(x)));
}

async function huelle(req, ersatz) {
  const c = await caches.open(HUELLE);
  try { const r = await netz(req.url.split('#')[0], 6000); await c.put(ersatz, r.clone()); return r; }
  catch (e) { return await c.match(ersatz) ?? Response.error(); }
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(BASIS)) return;
  const n = decodeURIComponent(u.pathname.slice(BASIS.length));
  if (JSONS.includes(n) || /^(news-)?bilder\/[\w-]+\.jpg$/.test(n)) e.respondWith(hole(n).catch(x => new Response(String(x), {status: 503})));
  else if (n === '' || n === 'index.html') e.respondWith(huelle(e.request, './'));
  else if (SCHALE.includes(n)) e.respondWith(huelle(e.request, n));
});
