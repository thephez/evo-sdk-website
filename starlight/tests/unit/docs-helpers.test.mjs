// Unit tests for the reference generators (src/components/reference/helpers.mjs).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  legacyFragment, buildRedirectMap, resolveFragment, renderForwarder, legacyTypeAnchor, buildTypeRedirectMap,
  callSnippet, exampleFor, toJs, linkifyType, buildTypeIndex, groupByCategory, categoryTitle, coverageTotals,
} from '../../src/components/reference/helpers.mjs';

const spec = JSON.parse(fs.readFileSync(new URL('../../src/generated/spec.json', import.meta.url), 'utf8'));
const legacy = JSON.parse(fs.readFileSync(new URL('../../../public/api-definitions.json', import.meta.url), 'utf8'));
const AsyncFunction = (async () => {}).constructor;
const op = (id) => spec.operations.find((o) => o.id === id);

describe('docs.html fragment map', () => {
  const map = buildRedirectMap(spec.operations);

  it('maps every operation fragment to its page', () => {
    for (const o of spec.operations) expect(map[legacyFragment(o)]).toBe(`${o.slug}/`);
    expect(map['query-getIdentityBalance']).toBe('reference/identity/get-identity-balance/');
    expect(map['transition-identityCreate']).toBe('reference/identity/identity-create/');
    expect(map['wallet-walletGenerateMnemonic']).toMatch(/^reference\/wallet\//);
  });

  it('covers every key the old generator rendered (api-definitions.json)', () => {
    // generate_docs.py: id = `${prefix}-${key}`; prefix query|wallet|transition, wallet = package-level namespace.
    const expected = [];
    for (const [cat, def] of Object.entries(legacy.queries)) {
      for (const key of Object.keys(def.queries)) expected.push(`${cat === 'wallet' ? 'wallet' : 'query'}-${key}`);
      expected.push(`${cat === 'wallet' ? 'wallet' : 'query'}-category-${cat}`);
    }
    for (const [cat, def] of Object.entries(legacy.transitions)) {
      for (const key of Object.keys(def.transitions)) expected.push(`transition-${key}`);
      expected.push(`transition-category-${cat}`);
    }
    expect(expected.filter((f) => !map[f])).toEqual([]);
  });

  it('resolves prefixed, bare, encoded, unknown and empty fragments', () => {
    expect(resolveFragment('#query-getIdentity', map, 'reference/')).toBe('reference/identity/get-identity/');
    expect(resolveFragment('#getIdentity', map, 'reference/')).toBe('reference/identity/get-identity/');
    expect(resolveFragment('#identityCreate', map, 'reference/')).toBe('reference/identity/identity-create/');
    expect(resolveFragment('%71uery-getIdentity', map, 'reference/')).toBe('reference/identity/get-identity/');
    expect(resolveFragment('#nope', map, 'reference/')).toBe('reference/');
    expect(resolveFragment('', map, 'reference/')).toBe('reference/');
  });

  it('renders a forwarder whose inline script redirects under a base path', () => {
    const html = renderForwarder({ title: 't', base: '/evo-sdk-website/', map, fallback: 'reference/', canonical: 'https://x/', message: 'm' });
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const run = (hash) => {
      let target;
      vm.runInNewContext(script, { location: { hash, replace: (url) => { target = url; } }, decodeURIComponent });
      return target;
    };
    expect(run('#query-getIdentityBalance')).toBe('/evo-sdk-website/reference/identity/get-identity-balance/');
    expect(run('')).toBe('/evo-sdk-website/reference/');
    expect(html).toContain('<noscript>');
    expect(html).toContain('noindex');
  });

  it('maps old TYPE_REFERENCE anchors to TypeDoc pages', () => {
    expect(legacyTypeAnchor('wasm.IdentifierLike')).toBe('type-identifierlike');
    expect(buildTypeRedirectMap({ IdentitySigner: 'types/classes/identitysigner' })).toEqual({ 'type-identitysigner': 'types/classes/identitysigner/' });
  });
});

describe('call snippets', () => {
  it('uses the testnet fixture for positional arguments', () => {
    expect(callSnippet(op('getIdentityBalance'))).toContain(
      "await sdk.identities.balance('5DbLwAxGBzUzo81VewMUwn4b5P4bpv9FNFybi25XB5Bk')",
    );
  });

  it('builds the options object, parsing JSON-text fixtures', () => {
    const code = callSnippet(op('getDocuments'));
    expect(code).toContain('sdk.documents.query({');
    expect(code).toContain("['normalizedParentDomainName', '==', 'dash']");
    expect(code).toContain('limit: 10');
  });

  it('lists SDK objects to build and uses bigint placeholders', () => {
    const code = callSnippet(op('tokenTransfer'));
    expect(code).toContain('// const signer = ...; // IdentitySigner');
    // A bigint literal: the 0n placeholder, or the example amount once the operation has a fixture.
    expect(code).toMatch(/amount: \d+n/);
    expect(code).toMatch(/^\s+signer,$/m);
  });

  it('awaits void transitions without a result variable', () => {
    const code = callSnippet(op('identityCreate'));
    expect(code).toContain('await sdk.identities.create({');
    expect(code).not.toContain('const result');
  });

  it('skips client setup for package-level wallet helpers', () => {
    const code = callSnippet({ ...op('walletGenerateMnemonic'), example: '' });
    expect(code).toContain("import { wallet } from '@dashevo/evo-sdk';");
    expect(code).not.toContain('connect()');
    expect(code).toContain('wallet.generateMnemonic(');
  });

  it('keeps positions when an optional argument is skipped', () => {
    const fake = {
      sdkPath: 'x.y', returnType: 'Promise<string>', fixtures: { testnet: [{ b: 'B' }] },
      parameters: [{ name: 'a', type: 'string', optional: true }, { name: 'b', type: 'string', optional: false }, { name: 'c', type: 'number', optional: true }],
    };
    expect(callSnippet(fake)).toContain("sdk.x.y(undefined, 'B')");
  });

  it('prefers the hand-written example, and generates one for every operation otherwise', () => {
    expect(exampleFor(op('walletGenerateMnemonic')).source).toBe('example');
    for (const o of spec.operations) {
      const { code } = exampleFor(o);
      expect(code.length).toBeGreaterThan(20);
      // Generated snippets must parse (imports dropped, body compiled as an async function).
      if (!o.example) expect(() => new AsyncFunction(code.replace(/^import .*$/gm, ''))).not.toThrow();
    }
  });

  it('renders JS literals', () => {
    expect(toJs({ a: 'it\'s', 'b-c': [1, 2n], d: true })).toBe("{ a: 'it\\'s', 'b-c': [1, 2n], d: true }");
  });
});

describe('type links and grouping', () => {
  it('links known type names and strips the wasm namespace', () => {
    const urlFor = (n) => (n === 'Identity' || n === 'IdentifierLike' ? `/types/${n}/` : undefined);
    const segs = linkifyType('Promise<wasm.Identity | undefined>', urlFor);
    expect(segs).toEqual([{ text: 'Promise<' }, { text: 'wasm.Identity', href: '/types/Identity/', name: 'Identity' }, { text: ' | undefined>' }]);
    expect(linkifyType('string', urlFor)).toEqual([{ text: 'string' }]);
  });

  it('indexes TypeDoc type pages but not functions', () => {
    expect(buildTypeIndex([
      { id: 'types/classes/identity', title: 'Identity' },
      { id: 'types/functions/fetch', title: 'fetch' },
      { id: 'types/dashevo/namespaces/wallet/functions/x', title: 'x' },
    ])).toEqual({ Identity: 'types/classes/identity' });
  });

  it('groups operations by URL category with kind sub-groups', () => {
    const groups = groupByCategory(spec.operations);
    const identity = groups.find((g) => g.slug === 'identity');
    expect(identity.title).toBe('Identity');
    expect(identity.groups.map((g) => g.label)).toEqual(['Queries', 'State transitions']);
    expect(groups.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.ops.length, 0), 0)).toBe(spec.operations.length);
    expect(categoryTitle('Token Transitions')).toBe('Token');
  });

  it('totals coverage tiers', () => {
    expect(coverageTotals([{ documented: true, runnable: true, tested: false }, { documented: false, runnable: false, tested: false }]))
      .toEqual({ total: 2, documented: 1, runnable: 1, tested: 0 });
  });
});
