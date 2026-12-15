# Operation explorer

`../OperationExplorer.astro` takes one spec entry (`operation`) and renders either a static
"documentation only" note (`status.runnable === 'no'`, no JavaScript) or the Preact island in
`Explorer.jsx`, hydrated with `client:idle`. Nothing here loads the SDK until the first Run.

| File | Role | Per-operation code? |
| --- | --- | --- |
| `src/lib/schema.js` | `inputSchema` (+ `legacyInputs` as hints) -> field tree, one control per property | no |
| `src/lib/codecs.js` | form values -> SDK arguments; SDK results -> JSON; arguments -> source | no |
| `src/lib/sdk-loader.js` | streamed download with real progress, Cache API, Blob URL import | no |
| `src/lib/client.js` | one connected `EvoSDK` per network (trusted quorums, proofs on) | no |
| `src/lib/execute.js` | generic executor: `sdk.<facade>.<method>(...args)` or its `WithProof` variant | no |
| `src/lib/code-preview.js` | code preview for generated operations | no |
| `src/lib/run.js` | validate, refuse, confirm rows, execute, preview | no |
| `src/lib/signer-session.js` | in-memory session signer | no |
| `src/lib/adapters/*.js` + `overlay/explorer.yaml` | reviewed adapters and their forms | **yes** |

## Controls

Every schema property gets exactly one control, `data-testid="explorer-input-<dot.path>"`, with a
`<label for>` and a `data-kind` that says how to drive it:

| `data-kind` | Element | Schema | Value |
| --- | --- | --- | --- |
| `string` | `input` (or `textarea` with `x-widget: textarea`; `type=password` for secrets) | `string`, any `format` | text |
| `number` | `input type=number` | `number` | text |
| `numeric` | `input` | `number \| bigint` union | digits; becomes a number, or BigInt above 2^53 |
| `boolean` | checkbox | required `boolean` | checked |
| `tristate` | `select` (`""`, `true`, `false`) | optional `boolean` | `""` = not sent, the SDK default applies |
| `enum` | `select` | `enum`, `format: network`, or a string the old form had options for | option value |
| `list` | `textarea` | array of scalars | one per line, comma-separated, or a JSON array |
| `json` | `textarea` | everything else: unions of objects, arrays of objects, untyped | JSON |
| `const` | read-only `input` | `const` | fixed |

Empty optional inputs are omitted from the call; an optional object left entirely empty is omitted.

## Additions to the DOM contract in `starlight/README.md`

- root: `data-hydrated="true"` once the island is interactive (wait for it before typing),
  `data-kind`, `data-runnable`
- `explorer-example`: fills the form from `fixtures.testnet[0]` (present when there is a fixture)
- `explorer-sdk-progress`: appears on the first Run and stays afterwards at `value === max`, with
  `data-source="network|cache|memory"` and `data-done`; `explorer-sdk-progress-text` beside it
- `explorer-result` holds the data only; with proof, `data-has-proof="true"` and the extra
  `explorer-result-metadata` and `explorer-result-proof` (inside a `<details>`)
- `explorer-offline` badge for operations that make no network connection
- `explorer-refusal`: why Run is disabled (a state transition on mainnet)
- `explorer-signer` (panel), `explorer-signer-forget` (button), `explorer-copy`
- `explorer-docs-only`: the note for operations that cannot run
- confirm rows are `dd[data-confirm="Network|Sender identity|…"]`

## Making one more operation runnable

**A query or wallet helper with plain inputs** needs nothing: if the compiler marks it
`status.runnable: generated`, the form, call, result and code preview all come from the spec. If it
runs locally, add `<id>: { offline: true }` to `overlay/explorer.yaml` (one line).

**An operation that signs or takes SDK classes** needs an adapter:

1. `src/lib/adapters/<name>.js` exporting `{ run, code, confirm? }` (30-45 lines; see
   `identity-credit-transfer.js`). `run` receives the loaded SDK module, the client, the encoded
   inputs and, for signing operations, the session signer.
2. One import and one entry in `src/lib/adapters/index.js`.
3. An entry in `overlay/explorer.yaml`: `adapter`, the adapter's `inputSchema` (the form), optional
   `fixtures`, and `kind: utility` / `offline: true` where they apply.

Signing operations are testnet only, need the session signer, and always go through the confirm
dialog; none of that is in the adapter. An operation with no identity signer (platform-address and
asset-lock transitions sign with keys the form takes as `format: secret` inputs) sets
`safety: { sessionSigner: false }` in its overlay entry: the signer panel is hidden and the adapter
gets `signer: null`, but it stays testnet only and still needs the confirm step.

## Keys

The session signer (`signer-session.js`) lives in module memory. It is never written to storage,
the URL, logs, results, error text (errors are scrubbed) or the code preview, the inputs are
`autocomplete="off"`, and it is cleared by "Forget keys", by a network switch and by a reload. The
only thing stored is the selected network (`sessionStorage`, key `evo-explorer:network`).
