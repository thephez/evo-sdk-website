// Playground page controller (bundled by Astro into the page). Owns the editor, the example picker,
// the network selector, the lazy SDK download and the sandboxed iframe that runs user code.
import sandboxRuntime from './sandbox-runtime.js?raw';
import { encodeCode, readUrlState, retargetNetwork } from './url-state.js';

const BASE = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
const SDK_PATH = `${BASE}sdk/evo-sdk.module.js`;

function $(root, testid) {
  return root.querySelector(`[data-testid="${testid}"]`);
}

// --- SDK download (once per page, only when Run is first pressed) --------------------------------
let sdkPromise = null;

async function fetchSdk(onProgress, expectedBytes) {
  const response = await fetch(SDK_PATH);
  if (!response.ok) throw new Error(`Could not download the SDK (${response.status} ${response.statusText})`);
  const total = Number(response.headers.get('content-length')) || expectedBytes || 0;
  if (!response.body) {
    const blob = await response.blob();
    onProgress(blob.size, blob.size);
    return blob;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  onProgress(0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded, total);
  }
  return new Blob(chunks, { type: 'text/javascript' });
}

function loadSdk(onProgress, expectedBytes) {
  if (!sdkPromise) sdkPromise = fetchSdk(onProgress, expectedBytes).catch((err) => { sdkPromise = null; throw err; });
  return sdkPromise;
}

// --- Sandbox ---------------------------------------------------------------------------------------
function createSandbox(host) {
  const iframe = document.createElement('iframe');
  // allow-scripts only: opaque origin, no same-origin access, no forms, popups or top navigation.
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('title', 'Playground sandbox');
  iframe.setAttribute('data-testid', 'playground-sandbox');
  iframe.hidden = true;
  const ready = new Promise((resolve) => {
    const onMessage = (event) => {
      if (event.source === iframe.contentWindow && event.data?.pg === 1 && event.data.type === 'ready') {
        window.removeEventListener('message', onMessage);
        resolve();
      }
    };
    window.addEventListener('message', onMessage);
  });
  iframe.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><script>${sandboxRuntime.replace(/<\/script/gi, '<\\/script')}</script></head><body></body></html>`;
  host.appendChild(iframe);
  return { iframe, ready };
}

function formatBytes(bytes) {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

export function initPlayground(root) {
  const data = JSON.parse(root.querySelector('script[data-playground-data]').textContent);
  const editor = $(root, 'playground-editor');
  const runButton = $(root, 'playground-run');
  const stopButton = $(root, 'playground-stop');
  const clearButton = $(root, 'playground-clear');
  const shareButton = $(root, 'playground-share');
  const output = $(root, 'playground-output');
  const status = $(root, 'playground-status');
  const progress = $(root, 'playground-sdk-progress');
  const progressLabel = root.querySelector('[data-progress-label]');
  const exampleSelect = $(root, 'playground-example');
  const networkSelect = $(root, 'playground-network');
  const sandboxHost = root.querySelector('[data-sandbox-host]');
  const examplesById = new Map(data.examples.map((example) => [example.id, example]));

  let sandbox = null;
  let runSeq = 0;
  let activeRun = null;

  function setState(state, text) {
    status.dataset.state = state;
    status.textContent = text;
    runButton.disabled = state === 'loading-sdk' || state === 'running';
    stopButton.disabled = !(state === 'loading-sdk' || state === 'running');
  }

  function appendLine(text, kind) {
    const line = document.createElement('div');
    line.className = `pg-line pg-${kind}`;
    line.dataset.kind = kind;
    line.textContent = text;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
  }

  function clearOutput() {
    output.textContent = '';
  }

  function setCode(code) {
    editor.value = retargetNetwork(code, networkSelect.value);
  }

  // Initial content: #code=… beats ?example=… beats the default script.
  const urlState = readUrlState(window.location);
  if (urlState.network) networkSelect.value = urlState.network;
  if (urlState.code != null) {
    setCode(urlState.code);
  } else if (urlState.example && examplesById.has(urlState.example)) {
    exampleSelect.value = urlState.example;
    setCode(examplesById.get(urlState.example).code);
  } else {
    setCode(data.defaultScript);
  }
  if (urlState.error) appendLine(urlState.error, 'error');
  if (urlState.example && !examplesById.has(urlState.example)) appendLine(`Unknown example "${urlState.example}".`, 'warn');

  exampleSelect.addEventListener('change', () => {
    const example = examplesById.get(exampleSelect.value);
    if (!example) return;
    setCode(example.code);
    const url = new URL(window.location.href);
    url.searchParams.set('example', example.id);
    url.hash = '';
    history.replaceState(null, '', url);
  });

  networkSelect.addEventListener('change', () => {
    editor.value = retargetNetwork(editor.value, networkSelect.value);
  });

  editor.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (!runButton.disabled) run();
    } else if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Indent instead of leaving the editor; Esc then Tab still moves focus (see the hint text).
      if (editor.dataset.tabTrap === 'off') return;
      event.preventDefault();
      editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
    } else if (event.key === 'Escape') {
      editor.dataset.tabTrap = 'off';
    }
  });
  editor.addEventListener('blur', () => { delete editor.dataset.tabTrap; });

  function resetSandbox() {
    if (sandbox) sandbox.iframe.remove();
    sandbox = null;
  }

  function stop() {
    if (!activeRun) return;
    activeRun.cancelled = true;
    activeRun = null;
    // A running module cannot be interrupted; throwing the whole sandbox away is the only stop.
    resetSandbox();
    appendLine('Stopped.', 'warn');
    setState('idle', 'Stopped');
  }

  async function run() {
    const runId = ++runSeq;
    const current = { id: runId, cancelled: false };
    activeRun = current;
    clearOutput();
    try {
      setState('loading-sdk', 'Loading SDK…');
      progress.hidden = false;
      const sdk = await loadSdk((loaded, total) => {
        if (total) { progress.max = total; progress.value = Math.min(loaded, total); } else { progress.removeAttribute('value'); }
        progressLabel.textContent = total ? `${formatBytes(loaded)} of ${formatBytes(total)}` : formatBytes(loaded);
      }, data.sdkBytes);
      progress.hidden = true;
      progressLabel.textContent = '';
      if (current.cancelled) return;

      if (!sandbox) sandbox = createSandbox(sandboxHost);
      const { iframe, ready } = sandbox;
      await ready;
      if (current.cancelled) return;

      const finished = new Promise((resolve) => {
        const onMessage = (event) => {
          if (event.source !== iframe.contentWindow) return;
          const message = event.data;
          if (message?.pg !== 1 || message.runId !== runId) return;
          if (current.cancelled) { window.removeEventListener('message', onMessage); resolve(null); return; }
          if (message.type === 'phase' && message.phase === 'running') setState('running', 'Running…');
          else if (message.type === 'console') appendLine(message.text, message.level === 'error' ? 'error' : message.level === 'warn' ? 'warn' : 'log');
          else if (message.type === 'result') appendLine(message.text, 'result');
          else if (message.type === 'done') { window.removeEventListener('message', onMessage); resolve(message); }
        };
        window.addEventListener('message', onMessage);
      });
      const absoluteSdk = new URL(SDK_PATH, window.location.href).href;
      iframe.contentWindow.postMessage({
        pg: 1, type: 'run', runId, code: editor.value, sdk, sdkUrls: [absoluteSdk],
        formatter: data.formatterSource, network: networkSelect.value,
      }, '*');
      const done = await finished;
      if (!done || current.cancelled) return;
      activeRun = null;
      if (done.ok) {
        if (!output.childElementCount) appendLine('Finished with no output.', 'info');
        setState('success', 'Done');
      } else {
        appendLine(done.error, 'error');
        setState('error', 'Error');
      }
    } catch (err) {
      if (current.cancelled) return;
      activeRun = null;
      progress.hidden = true;
      appendLine(String(err?.message || err), 'error');
      setState('error', 'Error');
    }
  }

  runButton.addEventListener('click', run);
  stopButton.addEventListener('click', stop);
  clearButton.addEventListener('click', clearOutput);
  shareButton.addEventListener('click', async () => {
    const url = new URL(window.location.href);
    url.search = '';
    const hash = new URLSearchParams({ code: encodeCode(editor.value) });
    if (networkSelect.value !== 'testnet') hash.set('network', networkSelect.value);
    url.hash = hash.toString();
    history.replaceState(null, '', url);
    try { await navigator.clipboard.writeText(url.href); shareButton.textContent = 'Link copied'; } catch { shareButton.textContent = 'Link in address bar'; }
    setTimeout(() => { shareButton.textContent = 'Copy link'; }, 1500);
  });
  setState('idle', 'Ready');
}
