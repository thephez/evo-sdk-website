// Playground URL state, shared by the page and by other pages that link here
// (for example the explorer's "Open in playground").
//
// Format (all optional, read once on page load):
//   <base>playground/?example=<id>                 load a built-in example by id
//   <base>playground/#code=<base64url>             pre-fill the editor with this code
//   <base>playground/#code=<base64url>&network=mainnet
//
// <base64url> is the UTF-8 bytes of the code, base64url-encoded (RFC 4648 §5, no padding).
// The code lives in the fragment so it never reaches the server or its logs.
// `#code` wins over `?example` when both are present.

export function encodeCode(code) {
  const bytes = new TextEncoder().encode(code);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCode(encoded) {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)));
}

const NETWORKS = new Set(['testnet', 'mainnet']);

/** Build the URL (relative to the site base) that opens the playground with `code`. */
export function playgroundHref(base, { code, example, network } = {}) {
  const root = base.endsWith('/') ? base : `${base}/`;
  const query = example ? `?example=${encodeURIComponent(example)}` : '';
  const hash = new URLSearchParams();
  if (code != null) hash.set('code', encodeCode(code));
  if (network && NETWORKS.has(network)) hash.set('network', network);
  const fragment = hash.toString();
  return `${root}playground/${query}${fragment ? `#${fragment}` : ''}`;
}

/** Read { code?, example?, network?, error? } from a location-like { search, hash }. */
export function readUrlState({ search = '', hash = '' }) {
  const state = {};
  const query = new URLSearchParams(search);
  if (query.get('example')) state.example = query.get('example');
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const network = fragment.get('network') || query.get('network');
  if (network && NETWORKS.has(network)) state.network = network;
  const code = fragment.get('code');
  if (code) {
    try { state.code = decodeCode(code); } catch { state.error = 'The code in the link could not be decoded.'; }
  }
  return state;
}

/**
 * Point SDK network constructors in `code` at `network`, so the selector and the visible code
 * never disagree: EvoSDK.testnetTrusted() <-> EvoSDK.mainnetTrusted(), EvoSDK.testnet() <->
 * EvoSDK.mainnet(), and `network: 'testnet'` option literals.
 */
export function retargetNetwork(code, network) {
  if (!NETWORKS.has(network)) return code;
  return code
    .replace(/\bEvoSDK\.(?:testnet|mainnet)(Trusted)?\(/g, (_, trusted = '') => `EvoSDK.${network}${trusted}(`)
    .replace(/\bnetwork(\s*:\s*)(['"])(?:testnet|mainnet)\2/g, (_, sep, q) => `network${sep}${q}${network}${q}`);
}
