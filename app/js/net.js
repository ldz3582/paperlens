// 统一的网络请求：优先走本地服务代理（规避 CORS / 便于流式），失败则直连
let proxyPromise = null;

export async function ensureProxy() {
  if (proxyPromise) return proxyPromise;
  proxyPromise = (async () => {
    if (!location.protocol.startsWith('http')) return false;
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      if (!r.ok) return false;
      const j = await r.json();
      return !!j.proxy;
    } catch {
      return false;
    }
  })();
  return proxyPromise;
}

export async function apiFetch(url, opts = {}) {
  const useProxy = await ensureProxy();
  if (!useProxy) return fetch(url, opts);
  const payload = {
    url,
    method: opts.method || 'GET',
    headers: opts.headers || {},
    body: typeof opts.body === 'string' ? opts.body : (opts.body == null ? null : String(opts.body)),
  };
  const r = await fetch('/api/proxy', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: opts.signal,
  });
  return r;
}
