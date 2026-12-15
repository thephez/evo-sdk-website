// The explorer island: a form generated from the operation's inputSchema, a Run button that
// loads the SDK on first use, and result / error / code-preview panes.
// The DOM contract (data-testid names) is documented in starlight/README.md and ./README.md.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { connectClient, localClient } from '../../lib/client.js';
import { formatJson, splitProofResult } from '../../lib/codecs.js';
import { confirmRows, executeRun, grantApproval, isWalletOperation, needsNetwork, prepareRun, previewCode, refusal, usesSessionSigner } from '../../lib/run.js';
import { buildFields, initialValues, valuesFromFixture } from '../../lib/schema.js';
import { loadSdk } from '../../lib/sdk-loader.js';
import { scrubSecrets, signerSession } from '../../lib/signer-session.js';
import SchemaForm from './SchemaForm.jsx';
import './explorer.css';

const NETWORKS = ['testnet', 'mainnet'];
const NETWORK_KEY = 'evo-explorer:network'; // the network choice only; never any input value
const megabytes = (bytes) => (bytes / 1e6).toFixed(1);

function readStoredNetwork() {
  try {
    const stored = globalThis.sessionStorage?.getItem(NETWORK_KEY);
    return NETWORKS.includes(stored) ? stored : null;
  } catch {
    return null;
  }
}

function errorText(error) {
  if (typeof error === 'string') return error;
  return String(error?.message || error?.toString?.() || 'Unknown error');
}

function useSigner() {
  const [signer, setSigner] = useState(signerSession.get());
  useEffect(() => signerSession.subscribe(setSigner), []);
  return signer;
}

function ConfirmDialog({ id, rows, sessionSigner, onAccept, onCancel }) {
  const cancelRef = useRef(null);
  useEffect(() => { cancelRef.current?.focus(); }, []);
  return (
    <div class="explorer-confirm-backdrop" onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }}>
      <div class="explorer-confirm" data-testid="explorer-confirm" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-confirm-title`} aria-describedby={`${id}-confirm-body`}>
        <h3 id={`${id}-confirm-title`}>Sign and broadcast this state transition?</h3>
        <div id={`${id}-confirm-body`}>
          <dl>
            {rows.map((row) => (
              <div key={row.label} class="explorer-confirm-row">
                <dt>{row.label}</dt>
                <dd data-confirm={row.label}>{row.value}</dd>
              </div>
            ))}
          </dl>
          <p>Accepting signs with {sessionSigner ? 'your session key' : 'the keys entered in the form'} and broadcasts to the network. This cannot be undone.</p>
        </div>
        <div class="explorer-actions">
          <button type="button" ref={cancelRef} data-testid="explorer-confirm-cancel" onClick={onCancel}>Cancel</button>
          <button type="button" class="explorer-primary" data-testid="explorer-confirm-accept" onClick={onAccept}>Sign and broadcast</button>
        </div>
      </div>
    </div>
  );
}

function SignerPanel({ id, signer, disabled }) {
  return (
    <fieldset class="explorer-group explorer-signer" data-testid="explorer-signer">
      <legend>Session signer</legend>
      <p class="explorer-help">
        Used to sign this state transition. The key stays in this page's memory only: it is not stored, not put in the URL
        and not shown in the code preview, and it is forgotten on reload, on a network switch, or with the button below.
      </p>
      <div class="explorer-field">
        <label for={`${id}-signer-identity`}>Signer identity ID<span class="explorer-required" aria-hidden="true"> *</span></label>
        <input
          id={`${id}-signer-identity`} data-testid="explorer-signer-identity" type="text" autoComplete="off" autoCapitalize="off" spellcheck={false}
          aria-required="true" disabled={disabled} value={signer.identityId}
          onInput={(event) => signerSession.set({ identityId: event.currentTarget.value })}
        />
      </div>
      <div class="explorer-field">
        <label for={`${id}-signer-key`}>Private key (WIF)<span class="explorer-required" aria-hidden="true"> *</span></label>
        <input
          id={`${id}-signer-key`} data-testid="explorer-signer-key" type="password" autoComplete="off" autoCapitalize="off" spellcheck={false}
          aria-required="true" data-secret="true" disabled={disabled} value={signer.privateKeyWif}
          onInput={(event) => signerSession.set({ privateKeyWif: event.currentTarget.value })}
        />
      </div>
      <button type="button" data-testid="explorer-signer-forget" disabled={disabled} onClick={() => signerSession.clear()}>Forget keys</button>
    </fieldset>
  );
}

export default function Explorer({ operation, sdk }) {
  const id = `explorer-${operation.id}`;
  const fields = useMemo(() => buildFields(operation.inputSchema, operation.legacyInputs), [operation]);
  const example = operation.fixtures?.testnet?.[0] || null;
  const signs = Boolean(operation.safety?.signs);
  const sessionSigner = usesSessionSigner(operation);
  const online = needsNetwork(operation);

  const [hydrated, setHydrated] = useState(false);
  const [network, setNetwork] = useState('testnet');
  const [values, setValues] = useState(() => initialValues(fields, { network: 'testnet' }));
  const [withProof, setWithProof] = useState(false);
  const [status, setStatus] = useState({ state: 'idle', message: 'Ready.' });
  const [progress, setProgress] = useState(null); // { received, total, source, done, ms }
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [errorPath, setErrorPath] = useState(null);
  const [confirm, setConfirm] = useState(null); // { rows, resolve }
  const [copied, setCopied] = useState(false);
  const signer = useSigner();
  const rootRef = useRef(null);
  const lastProgressPaint = useRef(0);
  const runningRef = useRef(false);

  const busy = ['loading-sdk', 'connecting', 'running'].includes(status.state) || confirm !== null;

  const applyNetwork = (next, { fromUser }) => {
    setNetwork(next);
    setValues((current) => {
      const updated = { ...current };
      for (const [path, value] of Object.entries(initialValues(fields, { network: next }))) if (value && NETWORKS.includes(value)) updated[path] = value;
      return updated;
    });
    if (fromUser) {
      // A key entered for one network must never be reused on the other.
      signerSession.clear();
      try { globalThis.sessionStorage?.setItem(NETWORK_KEY, next); } catch { /* storage unavailable */ }
    }
  };

  useEffect(() => {
    const stored = readStoredNetwork();
    if (stored && stored !== network) applyNetwork(stored, { fromUser: false });
    setHydrated(true);
  }, []);

  const blocked = signs && network !== 'testnet' ? refusal(operation, { network, signer }) : null;

  const code = useMemo(
    () => previewCode(operation, fields, values, { network, withProof, signerIdentityId: signer.identityId }),
    [operation, fields, values, network, withProof, signer.identityId],
  );

  const onChange = (path, value) => {
    setValues((current) => ({ ...current, [path]: value }));
    if (errorPath === path) setErrorPath(null);
  };

  const fail = (failure, secrets) => {
    setError(scrubSecrets(errorText(failure), secrets));
    setStatus({ state: 'error', message: 'Failed.' });
  };

  const askConfirm = (rows) => new Promise((resolve) => setConfirm({ rows, resolve }));

  async function run(event) {
    event?.preventDefault();
    // `busy` is render state and lags by a turn; the ref is the synchronous lock against re-entry.
    if (busy || runningRef.current) return;
    runningRef.current = true;
    try { await runOnce(); } finally { runningRef.current = false; }
  }

  async function runOnce() {
    setError(null);
    setErrorPath(null);
    setResult(null);
    const session = signerSession.get();
    const secrets = [session.privateKeyWif, ...fields.flatMap(function collect(field) { return field.kind === 'group' ? field.children.flatMap(collect) : field.secret ? [values[field.path]] : []; })];

    let prepared;
    try {
      const refused = refusal(operation, { network, signer: session });
      if (refused) throw new Error(refused);
      prepared = prepareRun(operation, fields, values);
    } catch (failure) {
      if (failure?.path) {
        setErrorPath(failure.path);
        rootRef.current?.querySelector(`[name="${CSS.escape(failure.path)}"]`)?.focus();
      }
      fail(failure, secrets);
      return;
    }

    let approval = null;
    if (signs) {
      const accepted = await askConfirm(confirmRows(operation, prepared, { network, signer: session }));
      setConfirm(null);
      if (!accepted) {
        setStatus({ state: 'idle', message: 'Cancelled. Nothing was signed or sent.' });
        return;
      }
      approval = grantApproval(prepared, { network, signer: session });
    }

    try {
      setStatus({ state: 'loading-sdk', message: `Loading the SDK ${sdk.version}…` });
      const loaded = await loadSdk({
        url: sdk.url,
        version: sdk.version,
        expectedBytes: sdk.bytes,
        onProgress: (update) => {
          const now = Date.now();
          if (update.received < update.total && now - lastProgressPaint.current < 60) return;
          lastProgressPaint.current = now;
          setProgress({ ...update, done: false });
        },
      });
      setProgress((current) => ({ received: loaded.bytes, total: loaded.bytes, source: loaded.source === 'memory' ? current?.source || 'memory' : loaded.source, done: true, ms: loaded.source === 'memory' ? current?.ms ?? 0 : loaded.ms }));

      let client = null;
      if (online) {
        setStatus({ state: 'connecting', message: `Connecting to ${network}…` });
        client = await connectClient(loaded.module, network);
      } else if (!isWalletOperation(operation)) {
        client = localClient(loaded.module, network);
      }

      setStatus({ state: 'running', message: signs ? 'Signing and broadcasting…' : 'Running…' });
      const started = Date.now();
      const raw = await executeRun({ operation, prepared, sdk: loaded.module, client, network, withProof, signer: session, approval });
      setResult(splitProofResult(raw));
      setStatus({ state: 'success', message: `Done in ${((Date.now() - started) / 1000).toFixed(1)} s${online ? ` on ${network}` : ' (local, no network)'}.` });
    } catch (failure) {
      fail(failure, secrets);
    }
  }

  const fillExample = () => {
    const { values: fromFixture } = valuesFromFixture(fields, example);
    setValues({ ...initialValues(fields, { network }), ...fromFixture });
    setErrorPath(null);
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  const progressText = progress && (progress.done
    ? `SDK ${sdk.version} ready: ${megabytes(progress.received)} MB from ${progress.source}${progress.ms ? ` in ${(progress.ms / 1000).toFixed(1)} s` : ''}`
    : `Downloading the SDK: ${megabytes(progress.received)} / ${megabytes(progress.total)} MB`);

  return (
    <div
      class="explorer" ref={rootRef} data-testid="explorer" data-operation={operation.id} data-kind={operation.kind}
      data-runnable={operation.status?.runnable} data-hydrated={hydrated ? 'true' : 'false'}
    >
      <form class="explorer-form" onSubmit={run} noValidate autoComplete="off">
        <div class="explorer-toolbar">
          <div class="explorer-field explorer-inline">
            <label for={`${id}-network`}>Network</label>
            <select id={`${id}-network`} data-testid="explorer-network" value={network} disabled={busy} onChange={(event) => applyNetwork(event.currentTarget.value, { fromUser: true })}>
              {NETWORKS.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          {!online && <span class="explorer-badge" data-testid="explorer-offline">Runs locally · no network connection</span>}
          {signs && <span class="explorer-badge explorer-badge-warn">Signs and broadcasts · testnet only</span>}
          {example && <button type="button" data-testid="explorer-example" disabled={busy} onClick={fillExample}>Fill example</button>}
        </div>

        {sessionSigner && <SignerPanel id={id} signer={signer} disabled={busy} />}

        <SchemaForm fields={fields} idPrefix={id} values={values} onChange={onChange} disabled={busy} errorPath={errorPath} />

        {operation.proof?.supported && (
          <div class="explorer-field">
            <label for={`${id}-proof`} class="explorer-check">
              <input id={`${id}-proof`} data-testid="explorer-proof" type="checkbox" checked={withProof} disabled={busy} onChange={(event) => setWithProof(event.currentTarget.checked)} />
              <span>Return proof and metadata (<code>{operation.proof.sdkPath}</code>)</span>
            </label>
          </div>
        )}

        {blocked && <p class="explorer-refusal" data-testid="explorer-refusal" role="note">{blocked}</p>}

        <div class="explorer-actions">
          <button type="submit" class="explorer-primary" data-testid="explorer-run" disabled={busy || Boolean(blocked)}>
            {signs ? 'Review and sign…' : 'Run'}
          </button>
          <p class="explorer-status" data-testid="explorer-status" data-state={status.state} role="status" aria-live="polite">{status.message}</p>
        </div>

        {progress && (
          <div class="explorer-progress">
            <progress
              id={`${id}-progress`} data-testid="explorer-sdk-progress" value={progress.received} max={Math.max(progress.total, 1)}
              data-source={progress.source} data-done={progress.done ? 'true' : 'false'} aria-label="SDK download progress"
            />
            <span data-testid="explorer-sdk-progress-text">{progressText}</span>
          </div>
        )}
      </form>

      {confirm && <ConfirmDialog id={id} rows={confirm.rows} sessionSigner={sessionSigner} onAccept={() => confirm.resolve(true)} onCancel={() => confirm.resolve(false)} />}

      {error !== null && (
        <section class="explorer-pane explorer-pane-error" aria-label="Error">
          <h3>Error</h3>
          <pre data-testid="explorer-error" role="alert">{error}</pre>
        </section>
      )}

      {result !== null && (
        <section class="explorer-pane" aria-label="Result">
          <h3>Result</h3>
          <pre data-testid="explorer-result" data-has-proof={result.hasProof ? 'true' : 'false'} tabIndex={0}>{result.data === undefined ? 'undefined (the SDK returned no value)' : formatJson(result.data)}</pre>
          {result.hasProof && (
            <>
              <h4>Metadata</h4>
              <pre data-testid="explorer-result-metadata" tabIndex={0}>{formatJson(result.metadata)}</pre>
              <details>
                <summary>Proof</summary>
                <pre data-testid="explorer-result-proof" tabIndex={0}>{formatJson(result.proof)}</pre>
              </details>
            </>
          )}
        </section>
      )}

      <section class="explorer-pane" aria-label="Code">
        <div class="explorer-pane-head">
          <h3>Code</h3>
          <button type="button" data-testid="explorer-copy" onClick={copyCode}>{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <pre data-testid="explorer-code" tabIndex={0}><code>{code}</code></pre>
      </section>
    </div>
  );
}
