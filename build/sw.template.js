const CACHE = "path-planner-__VERSION__";
const ASSETS = __ASSETS__;
const NAVIGATION_TIMEOUT_MS = 3000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("path-planner-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 页面优先取网络，保证联网时总是最新版；断网或超时则用缓存。
async function navigation(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match("./index.html", { ignoreVary: true });
  const network = fetch(request);
  if (!cached) return network;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT_MS));
  return Promise.race([network.then((r) => (r.status >= 500 ? cached : r)).catch(() => cached), timeout]);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  // 大模型接口等跨域请求一律不拦截、不缓存。
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(navigation(request));
    return;
  }
  // 带 Vary: Origin 的服务器会让预缓存的脚本匹配不上，所以忽略 Vary。
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(request, { ignoreVary: true }))
      .then((hit) => hit ?? fetch(request)),
  );
});
