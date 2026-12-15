// The known-answer vectors, through the explorer UI (pending the explorer island).
// Inputs are given by inputSchema path directly (hand-written, independent of the fixture mapping).
import { test, expect } from '@playwright/test';
import { fillInputs, openOperation, runAndWait } from '../support/explorer.mjs';
import { pending, ready } from '../support/integration.mjs';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { VECTORS, pickExpected } from '../support/vectors.mjs';

const spec = loadSpec();

function parseResult(text) {
  try { return JSON.parse(text); } catch { return text.replace(/^"|"$/g, ''); }
}

for (const vector of VECTORS) {
  test(`explorer vector: ${vector.id} @offline`, async ({ page }) => {
    test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
    const operation = spec.operations.find((op) => op.id === vector.operationId);
    expect(operation, vector.operationId).toBeTruthy();
    const root = await openOperation(page, { slug: operation.slug, operationId: operation.id });
    await root.getByTestId('explorer-network').selectOption('testnet');
    await fillInputs(root, Object.entries(vector.inputs).map(([path, value]) => ({ path, kind: 'text', value })));
    const { state, result, error } = await runAndWait(root);
    expect(state, error).toBe('success');
    let value = parseResult(result);
    if (vector.operationId === 'walletMnemonicToSeed' && typeof value !== 'string') value = Buffer.from(Object.values(value)).toString('hex');
    expect(pickExpected(vector, value)).toEqual(vector.expected);
  });
}
