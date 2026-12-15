import { describe, expect, it } from 'vitest';
import { loadLegacyPlayground } from '../../src/playground/legacy-examples.mjs';

describe('legacy playground examples', () => {
  it('are read from public/src/playground.js without leaving a document global behind', async () => {
    const legacy = await loadLegacyPlayground();
    expect(legacy.examples.length).toBeGreaterThanOrEqual(7);
    for (const example of legacy.examples) {
      expect(example).toMatchObject({ id: expect.any(String), category: expect.any(String), title: expect.any(String) });
      expect(example.code).toMatch(/from '@dashevo\/evo-sdk'/);
    }
    expect(legacy.defaultScript).toContain(legacy.examples.find((e) => e.id === 'identity-retrieve').code);
    expect(legacy.formatterSource).toMatch(/export function formatResult/);
    expect('document' in globalThis).toBe(false);
  });
});
