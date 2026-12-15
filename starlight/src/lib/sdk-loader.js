// Lazy SDK loader. The bundle is one ~15 MB ES module with the wasm inlined, so reference pages
// must not load it until the first Run, and that first load must show real progress.
//
// A bare `import()` reports nothing, so the bundle is fetched as a stream (bytes counted as they
// arrive), kept in the Cache API under its exact SDK version, and then imported from a Blob URL.
// The module never reads `import.meta.url` (the wasm is inlined), so a Blob URL import is safe.

const CACHE_NAME = 'evo-sdk-bundle';
let loaded = null; // { key, promise } for the lifetime of the page

/** Reads a Response body, reporting `(receivedBytes, totalBytes)` as chunks arrive. */
export async function readWithProgress(response, { expectedBytes = 0, onProgress } = {}) {
  // Content-Length counts encoded bytes; the stream yields decoded ones. Trust it only when the
  // body is not compressed, otherwise use the size recorded in the spec.
  const declared = Number(response.headers.get('content-length')) || 0;
  const encoded = (response.headers.get('content-encoding') || 'identity') !== 'identity';
  let total = !encoded && declared ? declared : expectedBytes || declared;
  let received = 0;
  const report = () => onProgress?.({ received, total: Math.max(total, received) });
  report();
  if (!response.body?.getReader) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    received = buffer.byteLength;
    total = received;
    report();
    return [buffer];
  }
  const reader = response.body.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    report();
  }
  total = received;
  report();
  return chunks;
}

async function openCache(cacheStorage) {
  try { return cacheStorage ? await cacheStorage.open(CACHE_NAME) : null; } catch { return null; }
}

/** Fetches the bundle bytes, from the Cache API when this exact version is already stored. */
export async function fetchBundle({ url, version, expectedBytes, onProgress, fetchImpl = globalThis.fetch, cacheStorage = globalThis.caches }) {
  // The version is part of the URL so both the Cache API entry and the HTTP cache are exact.
  const versionedUrl = version ? `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}` : url;
  const cache = await openCache(cacheStorage);
  let response = null;
  let source = 'network';
  if (cache) {
    try { response = (await cache.match(versionedUrl)) || null; } catch { response = null; }
    if (response) source = 'cache';
  }
  if (!response) {
    response = await fetchImpl(versionedUrl);
    if (!response.ok) throw new Error(`Could not download the SDK (${response.status} ${response.statusText || ''})`.trim());
  }
  const chunks = await readWithProgress(response, { expectedBytes, onProgress: (progress) => onProgress?.({ ...progress, source }) });
  const blob = new Blob(chunks, { type: 'text/javascript' });
  // Stored only after the module imports (a host answering 200 with HTML must not poison the cache).
  const store = async () => {
    if (!cache || source !== 'network') return;
    try {
      // Drop bundles of other SDK versions, then store this one. Failing to cache is not an error.
      for (const request of await cache.keys()) if (request.url !== new URL(versionedUrl, globalThis.location?.href).href) await cache.delete(request);
      await cache.put(versionedUrl, new Response(blob, { headers: { 'content-type': 'text/javascript', 'content-length': String(blob.size) } }));
    } catch { /* quota or private mode */ }
  };
  const evict = async () => { try { await cache?.delete(versionedUrl); } catch { /* ignore */ } };
  return { blob, source, bytes: blob.size, store, evict };
}

/**
 * Loads the SDK module once per page. `onProgress({ received, total, source })` reports real
 * bytes. Resolves to `{ module, source, bytes, ms }`.
 */
export function loadSdk({ url, version, expectedBytes, onProgress, importer = (href) => import(/* @vite-ignore */ href) } = {}) {
  const key = `${url}@${version || ''}`;
  if (loaded?.key === key) return loaded.promise.then((result) => ({ ...result, source: 'memory', ms: 0 }));
  const started = Date.now();
  const promise = (async () => {
    const { blob, source, bytes, store, evict } = await fetchBundle({ url, version, expectedBytes, onProgress });
    const href = URL.createObjectURL(blob);
    try {
      const module = await importer(href);
      await store();
      return { module, source, bytes, ms: Date.now() - started };
    } catch (error) {
      await evict(); // a bad cached copy must not be served again on retry
      throw error;
    } finally {
      URL.revokeObjectURL(href);
    }
  })();
  loaded = { key, promise };
  promise.catch(() => { if (loaded?.promise === promise) loaded = null; });
  return promise;
}

export function isSdkLoaded() {
  return loaded !== null;
}
