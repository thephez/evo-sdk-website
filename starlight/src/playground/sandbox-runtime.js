// Runs INSIDE the playground's sandboxed iframe (sandbox="allow-scripts", no allow-same-origin),
// so this document has an opaque origin: it cannot touch the parent page, its storage or cookies.
// Inlined as a classic script into the iframe's srcdoc (imported with ?raw).
//
// Protocol (all messages carry `pg: 1`):
//   parent -> sandbox  { type: 'run', runId, code, sdk: Blob, sdkUrls: string[], formatter: string, network }
//   sandbox -> parent  { type: 'ready' }
//                      { type: 'phase', runId, phase: 'running' }
//                      { type: 'console', runId, level, text }
//                      { type: 'result', runId, text }          (only when the module has a default export)
//                      { type: 'done', runId, ok: boolean, error?: string }
//
// Why the SDK arrives as a Blob: a module import from an opaque origin is a CORS request with
// `Origin: null`. GitHub Pages answers with `Access-Control-Allow-Origin: *`, but `astro preview`
// (and many static hosts) send no CORS headers, so a direct `import('/sdk/evo-sdk.module.js')`
// fails there. The parent fetches the bundle itself (which also gives real byte progress) and
// posts the Blob; this document turns it into its own blob: URL and points an import map at it,
// so user code can keep writing `import { EvoSDK } from '@dashevo/evo-sdk'`.
(function () {
  'use strict';
  var parentWindow = window.parent;
  var send = function (message) { message.pg = 1; parentWindow.postMessage(message, '*'); };
  var sdkUrl = null;
  var formatResult = null;
  var currentRun = null;

  function relabel(text) {
    return String(text).replace(/blob:\S*?\/[0-9a-f-]{8,}/gi, 'your code');
  }
  function formatError(err) {
    if (err && (err.stack || err.message)) {
      var stack = String(err.stack || '');
      var message = String(err.message || '');
      return relabel(stack.indexOf(message) === -1 ? message + '\n' + stack : stack || message);
    }
    return relabel(String(err));
  }
  function formatArg(arg) {
    if (arg instanceof Error) return formatError(arg);
    if (typeof arg === 'string') return relabel(arg);
    try { return formatResult ? formatResult(arg) : String(arg); } catch (_) {
      try { return String(arg); } catch (__) { return '[unprintable]'; }
    }
  }

  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
    var original = console[level];
    console[level] = function () {
      var args = Array.prototype.slice.call(arguments);
      try { original.apply(console, args); } catch (_) { /* ignore */ }
      if (currentRun == null) return;
      send({ type: 'console', runId: currentRun, level: level, text: args.map(formatArg).join(' ') });
    };
  });

  // Errors thrown asynchronously after the module finished (timers, un-awaited promises).
  window.addEventListener('error', function (event) {
    if (currentRun != null) send({ type: 'console', runId: currentRun, level: 'error', text: formatError(event.error || event.message) });
  });
  window.addEventListener('unhandledrejection', function (event) {
    if (currentRun != null) send({ type: 'console', runId: currentRun, level: 'error', text: 'Unhandled rejection: ' + formatError(event.reason) });
  });

  function installImportMap(urls) {
    var imports = {};
    imports['@dashevo/evo-sdk'] = sdkUrl;
    // Also map the absolute bundle URL(s) the user might paste from the docs.
    urls.forEach(function (url) { imports[url] = sdkUrl; });
    var script = document.createElement('script');
    script.type = 'importmap';
    script.textContent = JSON.stringify({ imports: imports });
    document.head.appendChild(script);
  }

  function moduleUrl(source) {
    return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  }

  async function run(message) {
    currentRun = message.runId;
    var runId = message.runId;
    try {
      if (!sdkUrl) {
        sdkUrl = URL.createObjectURL(message.sdk);
        installImportMap(message.sdkUrls || []);
        // Load the SDK (and compile its wasm) before user code, so errors in this step are
        // reported as SDK errors, and so the import map is settled before any other import.
        await import(sdkUrl);
        formatResult = (await import(moduleUrl(message.formatter))).formatResult;
      }
      globalThis.PLAYGROUND = Object.freeze({ network: message.network });
      send({ type: 'phase', runId: runId, phase: 'running' });
      var url = moduleUrl(message.code);
      var mod;
      try { mod = await import(url); } finally { URL.revokeObjectURL(url); }
      if (mod && 'default' in mod) {
        var value = await mod['default'];
        send({ type: 'result', runId: runId, text: formatArg(value) });
      }
      send({ type: 'done', runId: runId, ok: true });
    } catch (err) {
      send({ type: 'done', runId: runId, ok: false, error: formatError(err) });
    }
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parentWindow) return;
    var message = event.data;
    if (!message || message.pg !== 1 || message.type !== 'run') return;
    run(message);
  });
  send({ type: 'ready' });
})();
