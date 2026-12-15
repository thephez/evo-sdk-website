// Session signer: the identity id and private key (WIF) used to sign state transitions.
// Held in this module's memory only. It is never written to storage, a URL, a log, the DOM
// outside its own password input, or the code preview, and it is gone on reload.
const empty = Object.freeze({ identityId: '', privateKeyWif: '' });
let current = empty;
const listeners = new Set();

function emit() {
  for (const listener of listeners) listener(current);
}

export const signerSession = {
  get() { return current; },
  set(patch) { current = Object.freeze({ ...current, ...patch }); emit(); },
  /** Forget the key and identity (the "Forget keys" button, and every network switch). */
  clear() { current = empty; emit(); },
  hasKey() { return current.privateKeyWif.trim() !== ''; },
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
};

/** Removes any secret the user typed from text that is about to be displayed. */
export function scrubSecrets(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    const value = typeof secret === 'string' ? secret.trim() : '';
    if (value.length >= 8) out = out.split(value).join('[redacted]');
  }
  return out;
}
