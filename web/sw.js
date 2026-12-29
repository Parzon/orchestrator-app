// Lets the app open without a connection, so that it can say so and keep your words. Always the newest file when the
// orchestrator answers; the kept copy only when it does not. Never touches /api: answers are never kept here.

const KEPT = "app";
const FILES = ["./", "app.css", "app.js", "controls.js", "keep.js", "link.js", "mouth.js", "outbox.js", "app.webmanifest",
  "cue/cues.js", "cue/tones.js",
  "ear/ears.js", "ear/echo.js", "ear/endpoint.js", "ear/listener.js", "ear/net.js", "ear/resample.js", "ear/spectrum.js", "ear/wav.js", "ear/worklet.js", "ear/silero-6.3.safetensors",
  "screen/awake.js", "screen/globe.js", "screen/markdown.js", "screen/shaders.js", "screen/view.js",
  "talk/entries.js", "talk/face.js", "talk/list.js", "talk/messenger.js", "talk/speaker.js", "talk/talk.js",
  "fonts/B612-400.woff2", "fonts/B612-700.woff2", "fonts/B612Mono-400.woff2", "icons/icon-180.png", "icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(KEPT).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname === "/health") return;
  event.respondWith(newest(request));
});

async function newest(request) {
  const cache = await caches.open(KEPT);
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(4000) });
    if (response.status < 500) {
      if (response.ok) await cache.put(new URL(request.url).pathname, response.clone());
      return response;
    }
  } catch { /* no connection: the kept copy below */ }
  return (await cache.match(new URL(request.url).pathname)) ?? new Response("The orchestrator cannot be reached.", { status: 503 });
}
