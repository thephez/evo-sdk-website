// Own config so vitest does not pick up the legacy site's ../vitest.config.js.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/unit/**/*.test.{js,mjs,ts}'], environment: 'node' },
});
