// Known-answer vectors executed through the playground sandbox (offline: local wasm only).
// The same vectors run through the explorer in tests/e2e/explorer/vectors.spec.mjs once merged.
import { test, expect } from '@playwright/test';
import { openPlayground, runForValue } from '../support/playground.mjs';
import { VECTORS, pickExpected, vectorsModule } from '../support/vectors.mjs';

test('wallet and utility vectors match test-data.js through the playground sandbox', async ({ page }) => {
  await openPlayground(page);
  const results = await runForValue(page, vectorsModule());
  for (const vector of VECTORS) {
    expect.soft(pickExpected(vector, results[vector.id]), vector.id).toEqual(vector.expected);
  }
});
