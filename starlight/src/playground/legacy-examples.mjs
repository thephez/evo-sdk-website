// Build-time only (runs in Node from the page frontmatter). Reads the example snippets and the
// result formatter from the existing site instead of copying them:
//   ../public/src/playground.js     EXAMPLES, EXAMPLE_CATEGORIES, DEFAULT_SCRIPT
//   ../public/src/result-format.js  formatResult(), shipped as source text into the sandbox
//
// playground.js wires itself to the DOM with one top-level `document.addEventListener(
// 'DOMContentLoaded', ...)`; everything else at module scope is data. A throwaway `document`
// stub absorbs that call during the import and is removed again straight after.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function repoRoot() {
  // `astro build` / `astro dev` run with starlight/ as the working directory.
  const root = path.resolve(process.env.EVO_REPO_ROOT || path.join(process.cwd(), '..'));
  if (!fs.existsSync(path.join(root, 'public/src/playground.js'))) {
    throw new Error(`legacy-examples: public/src/playground.js not found under ${root} (set EVO_REPO_ROOT)`);
  }
  return root;
}

let cached;

export async function loadLegacyPlayground() {
  if (cached) return cached;
  const root = repoRoot();
  const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, 'document');
  const previous = globalThis.document;
  if (!hadDocument) globalThis.document = { addEventListener() {} };
  let mod;
  try {
    mod = await import(/* @vite-ignore */ pathToFileURL(path.join(root, 'public/src/playground.js')).href);
  } finally {
    if (!hadDocument) delete globalThis.document;
    else globalThis.document = previous;
  }
  const formatterSource = fs.readFileSync(path.join(root, 'public/src/result-format.js'), 'utf8');
  cached = {
    examples: mod.EXAMPLES.map(({ id, category, title, description, code }) => ({ id, category, title, description, code })),
    categories: [...mod.EXAMPLE_CATEGORIES],
    defaultScript: mod.DEFAULT_SCRIPT,
    formatterSource,
  };
  return cached;
}
