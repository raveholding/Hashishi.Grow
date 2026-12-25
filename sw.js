// Service worker de Hashishi Grow: instalación, modo offline y alertas de riego.
// Subí CACHE_VERSION cada vez que cambies archivos para forzar la actualización.
const CACHE_VERSION = 'hashishi-grow-v16';
const DATA_CACHE = 'hashishi-data'; // copia de los datos para revisar el riego en segundo plano
const APP_SHELL = [
  './',
  './index.html',
  './riego.js',
  './ciclo.js',
  './cuidados.js',
  './cuidados-ui.js',
  './plantas-db.js',
  './nube.js',
  './asistente.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/logo-mark.png',
  './icons/favicon-32.png',
  './icons/favicon-64.png',
  './icons/apple-touch-icon.png'
];

importScripts('./riego.js', './cuidados.js', './ciclo.js');

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' }))))
  );
});

// La versión nueva espera hasta que la persona toca "Actualizar" (así no se recarga mientras carga datos)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION && k !== DATA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Servicios que nunca se cachean (siempre datos frescos)
const NO_CACHE_HOSTS = [
  'generativelanguage.googleapis.com',
  'api.open-meteo.com',
  'geocoding-api.open-meteo.com'
];

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (NO_CACHE_HOSTS.includes(url.hostname)) return;
  // Nube (Firebase: ingreso y base de datos): nunca pasa por el caché del service worker
  if (/(^|\.)googleapis\.com$|(^|\.)firebaseapp\.com$|(^|\.)google\.com$|(^|\.)gstatic\.com$/.test(url.hostname) && !url.pathname.startsWith('/firebasejs/')) return;
  if (url.pathname.endsWith('/__hashishi-state.json')) return;

  // Archivos de la app (página y scripts propios): primero red, revalidando, para recibir siempre la última versión.
  const propio = url.origin === self.location.origin;
  if (request.mode === 'navigate' || (propio && /\.(js|html|webmanifest)$/.test(url.pathname))) {
    const cacheKey = request.mode === 'navigate' ? './index.html' : request;
    event.respondWith(
      fetch(request.mode === 'navigate' ? new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(request, { cache: 'no-cache' }))
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(cacheKey, copy));
          }
          return res;
        })
        .catch(() => caches.match(cacheKey).then((r) => r || caches.match('./index.html')))
    );
    return;
  }

  // Resto (librerías CDN, fuentes, íconos): primero caché, y se guarda lo nuevo.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(request, copy));
        }
        return res;
      });
    })
  );
});

// ---------- Alertas de riego en segundo plano ----------
// Chrome/Android con la app instalada puede despertar al service worker periódicamente.
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'riego-check') event.waitUntil(revisarRiegoEnSegundoPlano());
});

async function revisarRiegoEnSegundoPlano() {
  const R = self.HashishiRiego;
  const cache = await caches.open(DATA_CACHE);
  const res = await cache.match('./__hashishi-state.json');
  if (!res) return;
  const { state, notifOn } = await res.json();
  if (!notifOn || !state) return;

  // Eventos del ciclo de cultivo, post-cosecha y vencimientos
  try {
    const CI = self.HashishiCiclo;
    const logCiRes = await cache.match('./__hashishi-ciclo-log.json');
    const logCi = logCiRes ? await logCiRes.json() : {};
    const { nuevos: evs, registro: regCi } = CI.avisosPorNotificar(state, logCi);
    await cache.put('./__hashishi-ciclo-log.json', new Response(JSON.stringify(regCi), { headers: { 'Content-Type': 'application/json' } }));
    for (const ev of evs.slice(0, 6)) {
      await self.registration.showNotification(ev.titulo, { body: ev.cuerpo, tag: 'ciclo-' + ev.clave, icon: 'icons/icon-192.png', badge: 'icons/favicon-64.png', renotify: true, data: { url: ev.url || './' } });
    }
  } catch (e) { /* seguimos */ }

  // Recordatorios de cuidado vencidos
  try {
    const CU = self.HashishiCuidados;
    const logCuRes = await cache.match('./__hashishi-cuidados-log.json');
    const logCu = logCuRes ? await logCuRes.json() : {};
    const { nuevos, registro: regCu } = CU.recordatoriosPorNotificar(state, logCu);
    await cache.put('./__hashishi-cuidados-log.json', new Response(JSON.stringify(regCu), { headers: { 'Content-Type': 'application/json' } }));
    for (const r of nuevos) {
      const { titulo, cuerpo } = CU.textoRecordatorio(r, state);
      await self.registration.showNotification(titulo, { body: cuerpo, tag: 'cuidado-' + r.id, icon: 'icons/icon-192.png', badge: 'icons/favicon-64.png', renotify: true, data: { url: './#cuidados' } });
    }
  } catch (e) { /* seguimos con el riego */ }

  const weatherByKey = {};
  for (const sala of state.salas || []) {
    if (sala.tipoEspacio !== 'exterior' || sala.lat == null) continue;
    const key = R.locationKey(sala.lat, sala.lon);
    if (weatherByKey[key]) continue;
    try { weatherByKey[key] = await R.fetchWeather(sala.lat, sala.lon); } catch (e) { /* sin conexión */ }
  }

  const resultados = R.evaluarTodo(state, weatherByKey).filter((r) => r.esExterior);
  const logRes = await cache.match('./__hashishi-notif-log.json');
  const logPrevio = logRes ? await logRes.json() : {};
  const { nuevas, registro } = R.alertasANotificar(resultados, logPrevio);
  await cache.put('./__hashishi-notif-log.json', new Response(JSON.stringify(registro), { headers: { 'Content-Type': 'application/json' } }));

  for (const r of nuevas) {
    const { titulo, cuerpo } = R.textoNotificacion(r);
    await self.registration.showNotification(titulo, {
      body: cuerpo,
      tag: 'riego-' + r.loteId,
      icon: 'icons/icon-192.png',
      badge: 'icons/favicon-64.png',
      renotify: true,
      data: { url: './#riego' }
    });
  }
}

// Al tocar una notificación: abrir (o enfocar) la app en Clima & Riego.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
