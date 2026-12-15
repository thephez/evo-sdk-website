// Playground behaviour. Offline tests use only the same-origin SDK bundle (no Platform calls);
// @live tests read from testnet.
import { test, expect } from '@playwright/test';
import { openPlayground, runCode, trackSdkRequests } from '../support/playground.mjs';

test.describe('playground (offline)', () => {
  test('page loads without fetching the SDK', async ({ page }) => {
    const sdk = trackSdkRequests(page);
    await openPlayground(page);
    await expect(page.getByTestId('playground-editor')).toHaveValue(/EvoSDK/);
    await expect(page.getByTestId('playground-network')).toHaveValue('testnet');
    await expect(page.getByTestId('playground-sdk-progress')).toBeHidden();
    await page.waitForLoadState('networkidle');
    expect(sdk).toEqual([]);
  });

  test('runs a trivial snippet in an opaque-origin sandbox, with byte progress', async ({ page }) => {
    const sdk = trackSdkRequests(page);
    await openPlayground(page);
    const states = [];
    await page.exposeFunction('__recordState', (state) => states.push(state));
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playground-status"]');
      new MutationObserver(() => window.__recordState(el.dataset.state)).observe(el, { attributes: true, attributeFilter: ['data-state'] });
      const progress = document.querySelector('[data-testid="playground-sdk-progress"]');
      new MutationObserver(() => { if (progress.value > 0 && progress.value < progress.max) window.__recordState('progress'); })
        .observe(progress, { attributes: true, attributeFilter: ['value'] });
    });
    const { state, text } = await runCode(page, [
      "console.log('sum', 1 + 2);",
      'let parentAccess;',
      'try { parentAccess = String(window.parent.document.title); } catch (e) { parentAccess = e.name; }',
      "console.log('origin', self.origin, 'parent', parentAccess);",
      "export default { ok: true, big: 10n };",
    ].join('\n'));
    expect(state, text).toBe('success');
    expect(text).toContain('sum 3');
    expect(text).toContain('origin null parent SecurityError');
    expect(text).toMatch(/"ok": true/);
    expect(states).toEqual(expect.arrayContaining(['loading-sdk', 'progress', 'running', 'success']));
    expect(sdk).toHaveLength(1);
    await expect(page.getByTestId('playground-sandbox')).toHaveAttribute('sandbox', 'allow-scripts');

    // Second run reuses the downloaded bundle.
    expect((await runCode(page, "console.log('again')")).text).toContain('again');
    expect(sdk).toHaveLength(1);
  });

  test('the SDK resolves from @dashevo/evo-sdk inside the sandbox', async ({ page }) => {
    await openPlayground(page);
    const { state, text } = await runCode(page, [
      "import { EvoSDK, wallet } from '@dashevo/evo-sdk';",
      "console.log(typeof EvoSDK.testnetTrusted, typeof wallet.mnemonicToSeed, PLAYGROUND.network);",
    ].join('\n'));
    expect(state, text).toBe('success');
    expect(text).toContain('function function testnet');
  });

  test('errors are shown with their message and the state turns to error', async ({ page }) => {
    await openPlayground(page);
    let { state, text } = await runCode(page, "console.log('before');\nthrow new Error('boom from the playground');");
    expect(state).toBe('error');
    expect(text).toContain('before');
    expect(text).toContain('boom from the playground');
    expect(text).not.toContain('blob:');

    ({ state, text } = await runCode(page, 'const = 1;'));
    expect(state).toBe('error');
    expect(text).toMatch(/SyntaxError|Unexpected token/);

    ({ state, text } = await runCode(page, "import { Nope } from '@dashevo/evo-sdk';"));
    expect(state).toBe('error');
    expect(text).toMatch(/Nope/);
  });

  test('Stop discards a running script and the next run starts clean', async ({ page }) => {
    await openPlayground(page);
    await page.getByTestId('playground-editor').fill("console.log('started'); await new Promise(() => {});");
    await page.getByTestId('playground-run').click();
    const status = page.getByTestId('playground-status');
    await expect(status).toHaveAttribute('data-state', 'running');
    await expect(page.getByTestId('playground-output')).toContainText('started');
    await page.getByTestId('playground-stop').click();
    await expect(status).toHaveAttribute('data-state', 'idle');
    await expect(page.getByTestId('playground-sandbox')).toHaveCount(0);
    const { state, text } = await runCode(page, "console.log('fresh')");
    expect(state).toBe('success');
    expect(text).toContain('fresh');
    expect(text).not.toContain('started');
  });

  test('?example= loads an example and the network selector retargets the code', async ({ page }) => {
    await openPlayground(page, '?example=system-status');
    const editor = page.getByTestId('playground-editor');
    await expect(page.getByTestId('playground-example')).toHaveValue('system-status');
    await expect(editor).toHaveValue(/sdk\.system\.status\(\)/);
    await expect(editor).toHaveValue(/EvoSDK\.testnetTrusted\(\)/);
    await page.getByTestId('playground-network').selectOption('mainnet');
    await expect(editor).toHaveValue(/EvoSDK\.mainnetTrusted\(\)/);
    await page.getByTestId('playground-example').selectOption('contract-retrieve');
    await expect(editor).toHaveValue(/sdk\.contracts\.fetch/);
    await expect(editor).toHaveValue(/EvoSDK\.mainnetTrusted\(\)/);
    expect(new URL(page.url()).searchParams.get('example')).toBe('contract-retrieve');
  });

  test('#code= pre-fills the editor and Copy link round-trips it', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const code = "// héllo ✓\nconsole.log('from the link');\n";
    const encoded = Buffer.from(code, 'utf8').toString('base64url');
    await openPlayground(page, `#code=${encoded}&network=mainnet`);
    await expect(page.getByTestId('playground-editor')).toHaveValue(code);
    await expect(page.getByTestId('playground-network')).toHaveValue('mainnet');
    await page.getByTestId('playground-editor').fill("console.log('edited ✓')");
    await page.getByTestId('playground-share').click();
    const shared = new URL(page.url());
    const params = new URLSearchParams(shared.hash.slice(1));
    expect(Buffer.from(params.get('code'), 'base64url').toString('utf8')).toBe("console.log('edited ✓')");
    expect(params.get('network')).toBe('mainnet');
  });
});

test.describe('playground (testnet) @live', () => {
  test('runs a real testnet read', async ({ page }) => {
    await openPlayground(page);
    const { state, text } = await runCode(page, [
      "import { EvoSDK } from '@dashevo/evo-sdk';",
      'const sdk = EvoSDK.testnetTrusted();',
      'await sdk.connect();',
      "export default await sdk.identities.balance('5DbLwAxGBzUzo81VewMUwn4b5P4bpv9FNFybi25XB5Bk');",
    ].join('\n'));
    expect(state, text).toBe('success');
    const result = await page.locator('[data-testid="playground-output"] [data-kind="result"]').innerText();
    expect(result).toMatch(/^"?\d+"?n?$/);
  });

  for (const id of ['system-status', 'identity-retrieve']) {
    test(`ported example "${id}" runs as-is`, async ({ page }) => {
      await openPlayground(page, `?example=${id}`);
      const { state, text } = await runCode(page, null);
      expect(state, text).toBe('success');
      expect(text).not.toBe('');
      expect(text).not.toContain('Finished with no output');
    });
  }
});
