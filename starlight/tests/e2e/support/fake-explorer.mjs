// A stand-in explorer page implementing the README DOM contract, used only to self-test the
// generated-case machinery (mapping + fill + assertions) before the real island exists.
// It renders one control per inputSchema leaf and, on Run, echoes the entered values as the result.
import { schemaControls } from './fixture-mapping.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function fakeExplorerHtml(operation) {
  const controls = schemaControls(operation.inputSchema).map(({ path, schema }) => {
    const id = `explorer-input-${path}`;
    if (schema.type === 'boolean') return `<label>${esc(path)} <input type="checkbox" data-testid="${esc(id)}" data-path="${esc(path)}"></label>`;
    if (Array.isArray(schema.enum)) return `<label>${esc(path)} <select data-testid="${esc(id)}" data-path="${esc(path)}"><option value=""></option>${schema.enum.map((v) => `<option>${esc(v)}</option>`).join('')}</select></label>`;
    return `<label>${esc(path)} <input data-testid="${esc(id)}" data-path="${esc(path)}"></label>`;
  }).join('\n');
  const proof = operation.proof?.supported ? '<label>proof <input type="checkbox" data-testid="explorer-proof"></label>' : '';
  return `<!doctype html><meta charset="utf-8"><title>fake ${esc(operation.id)}</title>
<div data-testid="explorer" data-operation="${esc(operation.id)}" data-hydrated="true">
<select data-testid="explorer-network"><option>testnet</option><option>mainnet</option></select>
${controls}
${proof}
<button data-testid="explorer-run">Run</button>
<span data-testid="explorer-status" data-state="idle"></span>
<pre data-testid="explorer-result"></pre>
<pre data-testid="explorer-result-metadata"></pre>
</div>
<script>
document.querySelector('[data-testid="explorer-run"]').addEventListener('click', () => {
  const status = document.querySelector('[data-testid="explorer-status"]');
  status.dataset.state = 'running';
  const values = {};
  for (const el of document.querySelectorAll('[data-path]')) {
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (v !== '' && v !== false) values[el.dataset.path] = v;
  }
  const proof = document.querySelector('[data-testid="explorer-proof"]');
  setTimeout(() => {
    document.querySelector('[data-testid="explorer-result"]').textContent = JSON.stringify({ values, proof: !!(proof && proof.checked), network: document.querySelector('[data-testid="explorer-network"]').value });
    document.querySelector('[data-testid="explorer-result"]').dataset.hasProof = String(!!(proof && proof.checked));
    document.querySelector('[data-testid="explorer-result-metadata"]').textContent = proof && proof.checked ? '{"height":1}' : '';
    status.dataset.state = 'success';
  }, 10);
});
</script>`;
}
