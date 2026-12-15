// Generated explorer tests: one per (runnable operation, testnet fixture), plus a proof variant.
// Cases come from scripts/generate-tests.mjs at collection time; inputs are mapped by
// tests/e2e/support/fixture-mapping.mjs. Pending until the explorer island is merged.
import { test } from '@playwright/test';
import { buildExplorerCases, loadSpec } from '../../../scripts/generate-tests.mjs';
import { runExplorerCase } from '../support/explorer.mjs';
import { pending, ready } from '../support/integration.mjs';

const cases = buildExplorerCases(loadSpec());

// Fixtures from ../tests/e2e/fixtures/test-data.js that testnet itself rejects (the legacy site's
// call shape returns the same error). Kept visible as fixme rather than dropped.
const TESTNET_DATA_ISSUES = {
  getDocumentSum: 'fixture contract has no summable index',
  getDocumentAverage: 'fixture contract has no summable + countable index',
  getTokenPriceByContract: 'fixture token has no pricing schedule on testnet',
};

test.describe('explorer: generated from spec fixtures', () => {
  for (const testCase of cases) {
    test(`${testCase.title} ${testCase.tags.join(' ')}`, async ({ page }) => {
      test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
      test.fixme(Boolean(testCase.fixme), testCase.fixme || '');
      test.fixme(Boolean(TESTNET_DATA_ISSUES[testCase.operationId]), `testnet data: ${TESTNET_DATA_ISSUES[testCase.operationId]}`);
      await runExplorerCase(page, testCase);
    });
  }
});
