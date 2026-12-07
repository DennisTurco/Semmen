/**
 * sw.js — service worker dell'app installabile (PWA).
 *
 * - Pagine, CSS e JS del sito: prima la rete (così dopo un deploy si
 *   vede subito la versione nuova), la copia in cache solo offline.
 * - Immagini e font: prima la cache, poi la rete.
 * - Librerie dai CDN: copia in cache aggiornata in background.
 * - Le chiamate a Supabase (dati, login) non passano mai dalla cache.
 *
 * - Notifiche push (nuovi eventi, capitoli D&D, sessioni, "tocca a te"):
 *   le manda la Edge Function semmen-notifica, qui si mostrano e al tocco
 *   si apre la pagina giusta.
 *
 * VERSIONE la riscrive il deploy (scripts/build-config.js) con il commit:
 * ogni rilascio butta le cache vecchie da solo.
 */
const VERSIONE = 'semmen-v2';
const STATICA  = `${VERSIONE}-statica`;
const RUNTIME  = `${VERSIONE}-runtime`;

const PRECACHE = [
  './', 'index.html', 'offline.html', 'js/pagine/offline.js', 'eventi.html', 'dettaglio-evento.html',
  'dnd.html', 'dnd-scheda.html', 'wiki.html',
  'css/style.css', 'css/theme.css', 'css/dnd.css',
  'js/main.js', 'js/supabase-client.js', 'js/push.js', 'js/novita.js', 'js/pagine/home-1.js', 'js/pagine/home-2.js', 'js/eventi.js', 'js/dettaglio-evento.js', 'js/wiki.js',
  'js/dnd-common.js', 'js/dnd.js', 'js/dnd-scheda.js', 'js/dnd-sessione.js', 'js/dnd-tavolo.js',
  'js/dnd-tesoro.js', 'js/dnd-compendio.js', 'js/dnd-cronologia.js', 'js/dnd-mappa.js',
  'favicon.svg', 'manifest.webmanifest',
  'img/app/icon-192.png', 'img/app/icon-512.png',
];

const CDN = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com', 'unpkg.com'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(STATICA)
      // Un file mancante non deve bloccare l'installazione
      .then(c => Promise.all(PRECACHE.map(u => c.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(chiavi => Promise.all(chiavi.filter(k => !k.startsWith(VERSIONE)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function primaRete(req) {
  const cache = await caches.open(RUNTIME);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const copia = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (copia) return copia;
    if (req.mode === 'navigate') return caches.match('offline.html');
    throw err;
  }
}

async function primaCache(req) {
  const copia = await caches.match(req);
  if (copia) return copia;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') (await caches.open(RUNTIME)).put(req, res.clone());
  return res;
}

async function aggiornaInBackground(req) {
  const cache = await caches.open(RUNTIME);
  const copia = await cache.match(req);
  const rete = fetch(req).then(res => {
    if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
    return res;
  }).catch(() => copia);
  return copia || rete;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    // Le anteprime per WhatsApp (/e/, /c/, /s/, /p/) e le API vanno sempre in rete
    if (url.pathname.startsWith('/api/') || /^\/[ecsp]\//.test(url.pathname)) return;
    if (req.mode === 'navigate' || /\.(html|css|js|webmanifest)$/.test(url.pathname)) {
      e.respondWith(primaRete(req));
    } else if (/\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp3)$/.test(url.pathname)) {
      e.respondWith(primaCache(req));
    }
    return;
  }

  if (CDN.includes(url.hostname)) e.respondWith(aggiornaInBackground(req));
  // Tutto il resto (Supabase, EmailJS, Google...) passa senza cache
});

/* ── Notifiche push ──────────────────────────────────────────────
   Il messaggio è un JSON { titolo, testo, url, tag, immagine }. */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { testo: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.titolo || 'La Setta del Semmen', {
    body: d.testo || '',
    icon: 'img/app/icon-192.png',
    badge: 'img/app/icon-192.png',
    image: d.immagine || undefined,
    tag: d.tag || undefined,          // stessa etichetta = sostituisce la precedente
    renotify: !!d.tag,
    lang: 'it',
    data: { url: d.url || './' },
  }));
});

// Al tocco: se il sito è già aperto lo si porta davanti sulla pagina
// giusta, altrimenti si apre una finestra nuova
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const dest = new URL(e.notification.data?.url || './', self.registration.scope);
  if (dest.origin !== self.location.origin) return;
  e.waitUntil((async () => {
    const finestre = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of finestre) {
      if ('focus' in w) { await w.focus(); if ('navigate' in w) return w.navigate(dest.href); return; }
    }
    return self.clients.openWindow(dest.href);
  })());
});
