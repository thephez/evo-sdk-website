// Page helpers for the explorer island, written strictly to the README "Explorer DOM contract".
import { expect } from '@playwright/test';

export function explorer(page, operationId) {
  return page.locator(`[data-testid="explorer"][data-operation="${operationId}"]`);
}

export async function openOperation(page, { slug, operationId }) {
  await page.goto(`${slug}/`);
  const root = explorer(page, operationId);
  await expect(root).toBeVisible();
  // The island is interactive only after hydration (explorer README, DOM contract additions).
  if ((await root.getAttribute('data-runnable')) !== 'no') await expect(root).toHaveAttribute('data-hydrated', 'true');
  return root;
}

/** Fill controls from mapFixture().inputs. The only place that knows how a control kind is set. */
export async function fillInputs(root, inputs) {
  for (const input of inputs) {
    const control = root.getByTestId(`explorer-input-${input.path}`);
    await expect(control, `control explorer-input-${input.path}`).toHaveCount(1);
    // The real control says how it is driven (`data-kind`); fall back to the schema-derived kind.
    const kind = await control.getAttribute('data-kind');
    if (kind === 'boolean') await control.setChecked(input.value === true || input.value === 'true');
    else if (kind === 'tristate' || kind === 'enum') await control.selectOption(String(input.value));
    else if (kind) await control.fill(String(input.value));
    else if (input.kind === 'checkbox') await control.setChecked(input.value);
    else if (input.kind === 'select') await control.selectOption(input.value);
    else await control.fill(input.value);
  }
}

/** Run and wait for a terminal state. Returns { state, result, error }. */
export async function runAndWait(root, { timeout = 90_000 } = {}) {
  await root.getByTestId('explorer-run').click();
  const status = root.getByTestId('explorer-status');
  await expect(status).toHaveAttribute('data-state', /^(success|error)$/, { timeout });
  const state = await status.getAttribute('data-state');
  const read = async (id) => ((await root.getByTestId(id).count()) ? (await root.getByTestId(id).innerText()).trim() : '');
  return { state, result: await read('explorer-result'), error: await read('explorer-error') };
}

/** Everything a generated case does: open, pick network, fill, (proof), run, assert success. */
export async function runExplorerCase(page, testCase) {
  const root = await openOperation(page, testCase);
  await root.getByTestId('explorer-network').selectOption(testCase.network);
  await fillInputs(root, testCase.inputs);
  if (testCase.proof) await root.getByTestId('explorer-proof').check();
  const outcome = await runAndWait(root);
  expect(outcome.state, outcome.error).toBe('success');
  expect(outcome.result).not.toBe('');
  // A proof run must actually show proof and metadata, not just any result.
  if (testCase.proof) {
    await expect(root.getByTestId('explorer-result')).toHaveAttribute('data-has-proof', 'true');
    await expect(root.getByTestId('explorer-result-metadata')).not.toBeEmpty();
  }
  return outcome;
}
