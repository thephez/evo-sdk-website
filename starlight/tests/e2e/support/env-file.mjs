// Reads testnet secrets for @signing tests from the file named by EVO_TEST_ENV_FILE.
// Values stay in the returned object: never copied into process.env, never logged.
import fs from 'node:fs';

export const ENV_FILE = process.env.EVO_TEST_ENV_FILE || '';

export function loadSecrets() {
  if (!ENV_FILE) return null;
  const secrets = {};
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    secrets[match[1]] = value;
  }
  return secrets;
}
