// Unit tests for the llms.txt / llms-full.txt renderers (src/components/reference/markdown.mjs).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { llmsIndex, llmsFull, operationMarkdown } from '../../src/components/reference/markdown.mjs';

const spec = JSON.parse(fs.readFileSync(new URL('../../src/generated/spec.json', import.meta.url), 'utf8'));
const url = (p) => `https://example.test/base/${p}`;

describe('llms outputs', () => {
  it('llms.txt links every operation page and the spec', () => {
    const text = llmsIndex(spec, url);
    expect(text.startsWith('# ')).toBe(true);
    expect(text).toContain('https://example.test/base/spec/evo-sdk-operations.v1.json');
    for (const op of spec.operations) expect(text).toContain(`](https://example.test/base/${op.slug}/)`);
  });

  it('llms-full.txt has every signature and example', () => {
    const text = llmsFull(spec, url, () => undefined);
    for (const op of spec.operations) expect(text).toContain(op.signature);
    expect(text.match(/^### /gm).length).toBe(spec.operations.length);
  });

  it('renders parameter tables with escaped pipes and linked types', () => {
    const op = spec.operations.find((o) => o.id === 'identityCreate');
    const md = operationMarkdown(op, url, (n) => (n === 'Identity' ? 'https://t/Identity' : undefined));
    expect(md).toContain('| `options.identity` | `Identity` | yes |');
    expect(md).toContain('[Identity](https://t/Identity)');
    expect(operationMarkdown({ ...op, parameters: [{ name: 'x', type: 'a | b', optional: false, description: '' }] }, url))
      .toContain('`a \\| b`');
  });
});
