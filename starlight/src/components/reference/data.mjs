// Astro-side data access for the reference pages: the compiled spec, base-aware URLs and the
// TypeDoc type index (built from the `docs` collection entries starlight-typedoc generates).
import { getCollection } from 'astro:content';
import spec from '../../generated/spec.json';
import { buildTypeIndex } from './helpers.mjs';
import { withBase } from './base.mjs';

export { spec, withBase };

let typeIndexPromise;
/** { TypeName: 'types/classes/typename' } for every TypeDoc class/interface/alias/enum page. */
export function getTypeIndex() {
  typeIndexPromise ??= getCollection('docs', (entry) => entry.id.startsWith('types/')).then((entries) =>
    buildTypeIndex(entries.map((entry) => ({ id: entry.id, title: entry.data.title }))),
  );
  return typeIndexPromise;
}

/** `(name) => url | undefined`, for linkifyType. */
export async function getTypeUrlResolver() {
  const index = await getTypeIndex();
  return (name) => (index[name] ? withBase(`${index[name]}/`) : undefined);
}

/** Absolute-URL builder for machine-readable outputs: `abs('llms.txt')` -> https://site/base/llms.txt. */
export function absoluteUrlBuilder(site) {
  const origin = site ?? new URL('http://localhost/');
  return (path) => new URL(withBase(path), origin).href;
}

/** Type-name resolver producing absolute URLs (for Markdown outputs). */
export async function getAbsoluteTypeUrlResolver(site) {
  const index = await getTypeIndex();
  const abs = absoluteUrlBuilder(site);
  return (name) => (index[name] ? abs(`${index[name]}/`) : undefined);
}
