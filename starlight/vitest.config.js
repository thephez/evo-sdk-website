// Without this file vitest walks up and loads the existing site's ../vitest.config.js.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ['tests/unit/**/*.test.js'],
    environment: 'node',
  },
});
