// /llms-full.txt: the full operation reference as one Markdown document, generated from the spec.
import type { APIRoute } from 'astro';
import { spec, absoluteUrlBuilder, getAbsoluteTypeUrlResolver } from '../components/reference/data.mjs';
import { llmsFull } from '../components/reference/markdown.mjs';

export const GET: APIRoute = async ({ site }) =>
  new Response(llmsFull(spec, absoluteUrlBuilder(site), await getAbsoluteTypeUrlResolver(site)), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
