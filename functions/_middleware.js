// Edge cache for homepage documents and static assets.
// The cache key carries the deployment commit so a new deploy never reuses an old build.
const DOCS = new Set(['/', '/index.html', '/zh/', '/zh/index.html', '/zh']);
const CACHE_VERSION = '2026-12-26.1';
const CLIENT_DOC = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400';
const CLIENT_ASSET = 'public, max-age=300, s-maxage=31536000, stale-while-revalidate=604800';
const isAsset = path => path.startsWith('/assets/') || /\.(?:css|js|svg|png|ico|webmanifest|woff2?)$/i.test(path);

export async function onRequest(context) {
  const { request, next, env } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/functions/')) return next();
  const doc = DOCS.has(url.pathname);
  if (!doc && !isAsset(url.pathname)) return next();
  if (!('caches' in globalThis) || !caches.default) return next();

  const version = (env.CF_PAGES_COMMIT_SHA || env.CF_PAGES_BRANCH || 'live') + '-' + CACHE_VERSION;
  const key = new Request(url.origin + url.pathname + '?__deploy=' + encodeURIComponent(version), { method: 'GET' });
  const cache = caches.default;
  try {
    const hit = await cache.match(key);
    if (hit) {
      const etag = hit.headers.get('ETag');
      if (etag && request.headers.get('If-None-Match') === etag) {
        return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': doc ? CLIENT_DOC : CLIENT_ASSET } });
      }
      const headers = new Headers(hit.headers);
      headers.set('Cache-Control', doc ? CLIENT_DOC : CLIENT_ASSET);
      headers.set('X-Edge-Cache', 'HIT');
      return new Response(request.method === 'HEAD' ? null : hit.body, { status: hit.status, headers });
    }

    const res = await next();
    if (res.status !== 200) return res;
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', doc ? CLIENT_DOC : CLIENT_ASSET);
    headers.set('X-Edge-Cache', 'MISS');
    if (!headers.has('Content-Type')) headers.set('Content-Type', doc ? 'text/html; charset=utf-8' : 'application/octet-stream');
    const out = new Response(request.method === 'HEAD' ? null : res.body, { status: 200, statusText: res.statusText, headers });
    if (request.method === 'GET') {
      const cacheHeaders = new Headers(headers);
      cacheHeaders.set('Cache-Control', doc ? 'public, max-age=3600' : 'public, max-age=31536000, immutable');
      const cached = new Response(out.clone().body, { status: 200, statusText: res.statusText, headers: cacheHeaders });
      const put = cache.put(key, cached).catch(() => {});
      if (context.waitUntil) context.waitUntil(put);
    }
    return out;
  } catch (e) {
    return next();
  }
}
