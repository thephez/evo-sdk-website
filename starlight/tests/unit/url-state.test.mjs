import { describe, expect, it } from 'vitest';
import { decodeCode, encodeCode, playgroundHref, readUrlState, retargetNetwork } from '../../src/playground/url-state.js';

describe('playground URL state', () => {
  it('round-trips code through base64url, including non-ASCII', () => {
    const code = "// héllo ✓ 🚀\nconsole.log(`a+b/c`);\n";
    const encoded = encodeCode(code);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(encoded).toBe(Buffer.from(code, 'utf8').toString('base64url'));
    expect(decodeCode(encoded)).toBe(code);
  });

  it('builds links the playground reads back', () => {
    const href = playgroundHref('/evo-sdk-website', { code: 'console.log(1)', network: 'mainnet' });
    expect(href.startsWith('/evo-sdk-website/playground/#code=')).toBe(true);
    const url = new URL(href, 'https://example.test');
    expect(readUrlState(url)).toEqual({ code: 'console.log(1)', network: 'mainnet' });
    expect(playgroundHref('/', { example: 'system-status' })).toBe('/playground/?example=system-status');
  });

  it('reads ?example, ignores unknown networks and reports undecodable code', () => {
    expect(readUrlState({ search: '?example=name-resolve', hash: '' })).toEqual({ example: 'name-resolve' });
    expect(readUrlState({ search: '', hash: '#network=devnet' })).toEqual({});
    expect(readUrlState({ search: '', hash: '#code=%%%' }).error).toMatch(/could not be decoded/);
    expect(readUrlState({ search: '', hash: `#code=${Buffer.from([0xff, 0xfe]).toString('base64url')}` }).error).toBeTruthy();
  });

  it('retargets SDK network constructors and option literals only', () => {
    const code = "const a = EvoSDK.testnetTrusted();\nconst b = EvoSDK.testnet();\nnew EvoSDK({ network: 'testnet' });\nconst s = 'testnet';";
    expect(retargetNetwork(code, 'mainnet')).toBe("const a = EvoSDK.mainnetTrusted();\nconst b = EvoSDK.mainnet();\nnew EvoSDK({ network: 'mainnet' });\nconst s = 'testnet';");
    expect(retargetNetwork(retargetNetwork(code, 'mainnet'), 'testnet')).toBe(code);
    expect(retargetNetwork(code, 'devnet')).toBe(code);
  });
});
