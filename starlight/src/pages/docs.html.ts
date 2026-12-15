// Legacy URL: forwards old docs.html#<prefix>-<operationId> links to the generated operation pages.
// The fragment map is built from the spec at build time (buildRedirectMap), never hand-kept.
import type { APIRoute } from 'astro';
import { spec, withBase, absoluteUrlBuilder } from '../components/reference/data.mjs';
import { buildRedirectMap, renderForwarder } from '../components/reference/helpers.mjs';

export const GET: APIRoute = ({ site }) =>
  new Response(
    renderForwarder({
      title: 'Evo SDK reference has moved',
      base: withBase(''),
      map: buildRedirectMap(spec.operations),
      fallback: 'reference/',
      canonical: absoluteUrlBuilder(site)('reference/'),
      message: 'The Evo SDK reference now has a page per operation.',
    }),
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
