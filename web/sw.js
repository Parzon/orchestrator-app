// Lets the app open without a connection, so that it can say so and keep your words. It answers for the files of the
// app below and for nothing else on this address: not for /api, not for other pages that live here, such as /panel/.
// Always the newest file when the orchestrator answers; the kept copy only when it does not.

const KEPT = "app";
const FILES = ["./", "app.css", "home.css", "app.js", "captain.js", "controls.js", "page.js", "keep.js", "link.js", "mouth.js", "outbox.js", "app.webmanifest",
  "cue/cues.js", "cue/tones.js",
  "ear/ears.js", "ear/echo.js", "ear/endpoint.js", "ear/listener.js", "ear/net.js", "ear/resample.js", "ear/spectrum.js", "ear/wav.js", "ear/worklet.js", "ear/silero-6.3.safetensors",
  "home/card.js", "home/crew.js", "home/home.js", "home/ring.js", "home/watch.js",
  "screen/awake.js", "screen/globe.js", "screen/markdown.js", "screen/parts.js", "screen/shaders.js", "screen/view.js",
  "talk/entries.js", "talk/face.js", "talk/list.js", "talk/messenger.js", "talk/speaker.js", "talk/talk.js",
  "fonts/B612-400.woff2", "fonts/B612-700.woff2", "fonts/B612Mono-400.woff2", "icons/icon-180.png", "icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(KEPT).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const PATHS = new Set(FILES.map((file) => new URL(file, self.registration.scope).pathname));
const LASTING = /\.(safetensors|woff2)$/;                   // big, and never changed under the same name

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== location.origin || !PATHS.has(pathname)) return;
  event.respondWith(LASTING.test(pathname) ? kept(pathname).then((copy) => copy ?? newest(request, pathname)) : newest(request, pathname));
});

const kept = async (pathname) => (await caches.open(KEPT)).match(pathname);

async function newest(request, pathname) {
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(4000) });
    if (response.status < 500) {
      if (response.ok) await (await caches.open(KEPT)).put(pathname, response.clone());      // a login page is not ok
      return response;
    }
  } catch { /* no connection: the kept copy below */ }
  return (await kept(pathname)) ?? new Response("The orchestrator cannot be reached.", { status: 503 });
}
