import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import preact from '@astrojs/preact';
import { sidebar } from './src/sidebar.mjs';

// BASE lets the same build be served from a sub-path (GitHub Pages project site) or the root.
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  site: process.env.SITE_URL || 'https://evo-sdk.dash.org',
  base,
  integrations: [
    starlight({
      title: 'Evo SDK',
      description: 'Runnable reference for the Dash Platform Evo JS SDK.',
      sidebar,
      pagefind: true,
    }),
    preact(),
  ],
  vite: {
    // The 15 MB SDK is a static asset under public/sdk and is fetched at run time; never bundle it.
    build: { rollupOptions: { external: [/\/sdk\/evo-sdk\.module\.js$/] } },
  },
});
