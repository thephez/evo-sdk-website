// Legacy URL: forwards old TYPE_REFERENCE.html#type-<name> links to the TypeDoc type pages.
import type { APIRoute } from 'astro';
import { withBase, absoluteUrlBuilder, getTypeIndex } from '../components/reference/data.mjs';
import { buildTypeRedirectMap, renderForwarder } from '../components/reference/helpers.mjs';

export const GET: APIRoute = async ({ site }) =>
  new Response(
    renderForwarder({
      title: 'Evo SDK type reference has moved',
      base: withBase(''),
      map: buildTypeRedirectMap(await getTypeIndex()),
      fallback: 'types/',
      canonical: absoluteUrlBuilder(site)('types/'),
      message: 'The Evo SDK type reference now has a page per type.',
    }),
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
