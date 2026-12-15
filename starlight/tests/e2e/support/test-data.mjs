// Loads the existing site's fixtures (../tests/e2e/fixtures/test-data.js) without copying them.
// That file starts with `require('dotenv').config(...)`, and dotenv is not installed under
// starlight/. Resolve `dotenv` to the spec compiler's no-op stub so no .env is ever read here;
// secrets are loaded only by tests/e2e/support/env-file.mjs, from EVO_TEST_ENV_FILE.
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STARLIGHT_ROOT = path.resolve(HERE, '../../..');
export const REPO_ROOT = path.resolve(process.env.EVO_REPO_ROOT || path.join(STARLIGHT_ROOT, '..'));
const DOTENV_STUB = path.join(STARLIGHT_ROOT, 'scripts/stubs/dotenv.cjs');
const FIXTURES = path.join(REPO_ROOT, 'tests/e2e/fixtures/test-data.js');

function loadTestData() {
  const require = createRequire(import.meta.url);
  // CommonJS resolution hook, scoped to this one load: Module._resolveFilename is what
  // `require()` inside test-data.js calls. Restored straight after.
  const original = Module._resolveFilename;
  Module._resolveFilename = function resolve(request, ...rest) {
    return request === 'dotenv' ? DOTENV_STUB : original.call(this, request, ...rest);
  };
  try {
    return require(FIXTURES).testData;
  } finally {
    Module._resolveFilename = original;
  }
}

export const testData = loadTestData();
