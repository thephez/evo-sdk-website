// Switches for tests that depend on work being built in parallel by other developers.
// The integrator flips these to `true` once that work is merged (or sets
// EVO_INTEGRATION=explorer,reference,... to try early). Each pending test calls
// `test.fixme(!ready('<feature>'), ...)`, so it shows as "fixme" in the report until switched on.
export const INTEGRATION = {
  explorer: false, // src/components/explorer/** island implementing the README DOM contract
  reference: false, // src/pages/reference/** one page per operation (<slug>/)
  llms: false, // /llms.txt and /llms-full.txt endpoints
  docsRedirect: false, // public/docs.html forwarding old docs.html#<operation> links
  search: false, // Pagefind indexing the reference pages (needs the reference pages)
};

const fromEnv = new Set((process.env.EVO_INTEGRATION || '').split(',').map((s) => s.trim()).filter(Boolean));

export function ready(feature) {
  if (!(feature in INTEGRATION)) throw new Error(`unknown integration feature: ${feature}`);
  return INTEGRATION[feature] || fromEnv.has(feature) || fromEnv.has('all');
}

export function pending(feature) {
  return `pending integration: ${feature} (flip INTEGRATION.${feature} in tests/e2e/support/integration.mjs)`;
}
