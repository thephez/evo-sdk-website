// Base-path aware URLs. Separate from data.mjs so MDX pages can use it without content imports.
const BASE = import.meta.env.BASE_URL.replace(/\/?$/, '/');

/** Site-relative path (`reference/x/`) -> URL honouring the deploy base path. */
export function withBase(path = '') {
  return BASE + String(path).replace(/^\//, '');
}
