// EvoSDK client lifecycle for the explorer: one connected client per network, per page.
// Browsers cannot verify quorum keys through Core, so the client runs in trusted-quorums mode
// with proof verification on, exactly like the existing site.

const clients = new Map(); // network -> Promise<EvoSDK>

export function clientOptions(network) {
  return { network, trusted: true, proofs: true };
}

export function connectClient(sdk, network) {
  if (!clients.has(network)) {
    const promise = (async () => {
      const client = new sdk.EvoSDK(clientOptions(network));
      await client.connect();
      return client;
    })();
    clients.set(network, promise);
    promise.catch(() => { if (clients.get(network) === promise) clients.delete(network); });
  }
  return clients.get(network);
}

/**
 * Client for operations that only use the local wasm runtime. Their facade methods initialize
 * wasm themselves and never touch the connection, so no Platform connection is opened.
 */
export function localClient(sdk, network) {
  return new sdk.EvoSDK(clientOptions(network));
}

export function isConnected(network) {
  return clients.has(network);
}
