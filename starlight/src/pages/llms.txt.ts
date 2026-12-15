// /llms.txt: index of the site for AI tools (https://llmstxt.org), generated from the spec.
import type { APIRoute } from 'astro';
import { spec, absoluteUrlBuilder } from '../components/reference/data.mjs';
import { llmsIndex } from '../components/reference/markdown.mjs';

export const GET: APIRoute = ({ site }) =>
  new Response(llmsIndex(spec, absoluteUrlBuilder(site)), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
