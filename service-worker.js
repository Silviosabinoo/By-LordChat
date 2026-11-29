
const CACHE_NAME = "bylordchat-v4";

const FILES_TO_CACHE = [
  "./",
  "./index.html",
  "./styles.css",
  "./chamada-extra.css",
  "./app.js",
  "./manifest.json",
  "./Designer.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(FILES_TO_CACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key =>
            key.startsWith("bylordchat-") &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // Não interceptar arquivos, imagens ou áudios externos.
  if (url.origin !== self.location.origin) return;

  // Navegação: tentar carregar a versão atual do aplicativo.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Arquivos do próprio aplicativo.
  event.respondWith(
    caches.match(event.request).then(cached => {
      return cached || fetch(event.request);
    })
  );
});
