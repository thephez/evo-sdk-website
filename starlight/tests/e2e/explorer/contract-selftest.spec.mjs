// Self-test of the generated explorer cases against a fake explorer that implements the README
// DOM contract (served by page.route, no network). Proves that every mapped fixture lands in an
// existing control with the fixture's value, and that the proof/network switches are driven.
// When the real explorer is merged, generated.spec.mjs runs the same cases against it.
import { test, expect } from '@playwright/test';
import { buildExplorerCases, loadSpec } from '../../../scripts/generate-tests.mjs';
import { runExplorerCase } from '../support/explorer.mjs';
import { fakeExplorerHtml } from '../support/fake-explorer.mjs';

const spec = loadSpec();
const cases = buildExplorerCases(spec).filter((c) => !c.fixme);

const CHUNK = 25;
test('the generator yields the expected number of mappable cases', () => {
  expect(cases.length).toBeGreaterThan(150);
});

for (let start = 0; start < cases.length; start += CHUNK) {
  const chunk = cases.slice(start, start + CHUNK);
  test(`generated cases ${start + 1}-${start + chunk.length} drive a contract-conforming explorer`, async ({ page, baseURL }) => {
    const prefix = new URL(baseURL).pathname;
    await page.route('**/reference/**', (route) => {
      const slug = new URL(route.request().url()).pathname.slice(prefix.length).replace(/\/$/, '');
      const op = spec.operations.find((o) => o.slug === slug);
      return op ? route.fulfill({ contentType: 'text/html', body: fakeExplorerHtml(op) }) : route.continue();
    });
    for (const testCase of chunk) {
      await test.step(testCase.title, async () => {
        const { result } = await runExplorerCase(page, testCase);
        const echoed = JSON.parse(result);
        expect(echoed.proof).toBe(testCase.proof);
        expect(echoed.network).toBe(testCase.network);
        for (const input of testCase.inputs) {
          if (input.kind === 'checkbox') expect(Boolean(echoed.values[input.path])).toBe(input.value);
          else expect(echoed.values[input.path], `${testCase.operationId} ${input.path}`).toBe(input.value);
        }
      });
    }
  });
}
