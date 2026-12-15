import { prepareAuthenticationSigning, renderAuthenticationSigning } from '../transition-auth.js';
import {
  buildCallOptions, invokeCall, mapCallValues, renderCallExample, renderCallLines,
} from './call-description.js';
import { hasValue, required, unsignedBigInt } from './inputs.js';

// dpnsRegister is the call-description pilot: this one statement of the
// registerName call drives execute, the form's code preview and the docs'
// sdk_example (see call-description.js).
export const registerNameCall = Object.freeze({
  sdkMethod: 'dpns.registerName',
  options: [
    { name: 'label', value: values => required(values.label, 'Username') },
    { name: 'identity' },
    { name: 'identityKey' },
    { name: 'signer' },
    {
      name: 'contestFund',
      value: values => (hasValue(values.contestFund) ? unsignedBigInt(values.contestFund, 'Contest fund') : undefined),
      code: 'maxContestFund',
      // typeof: contestFund is optional, so the docs example must not throw
      // a ReferenceError when the reader leaves it undeclared.
      prelude: "const maxContestFund = typeof contestFund === 'undefined' || contestFund === null || contestFund === '' ? undefined : BigInt(contestFund);",
    },
  ],
});

function renderSigningSetup(values) {
  return [
    "import { IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
    ...renderAuthenticationSigning(JSON.stringify(values.identityId || '<identityId>'), values.keyId),
    '',
  ];
}

const dpnsRegister = {
  sdkMethod: registerNameCall.sdkMethod,
  sdkExample: renderCallExample(registerNameCall),
  async prepare(values, sdk) {
    const mapped = mapCallValues(registerNameCall, values);
    const identityId = required(values.identityId, 'Identity ID');
    const prepared = await prepareAuthenticationSigning(sdk, identityId, values.privateKeyWif, values.keyId);
    return { options: buildCallOptions(registerNameCall, mapped, prepared) };
  },
  async execute({ options }, sdk) {
    return invokeCall(registerNameCall, sdk, options);
  },
  renderCode(values) {
    return [...renderSigningSetup(values), ...renderCallLines(registerNameCall)].join('\n');
  },
};

const methods = {
  dpnsDeleteName: 'deleteName',
  dpnsTombstoneName: 'tombstoneName',
};

export const dpnsTransitionOperations = {
  dpnsRegister,
  ...Object.fromEntries(Object.entries(methods).map(([key, method]) => {
    const tombstone = method === 'tombstoneName';
    return [key, {
      sdkMethod: `dpns.${method}`,
      async prepare(values, sdk) {
        const options = { name: required(values.name, 'DPNS name') };
        if (tombstone && values.confirmTombstone !== true) {
          throw new Error('Confirm that you want to permanently tombstone this name');
        }
        const identityId = required(values.identityId, 'Identity ID');
        const { identity, identityKey, signer } = await prepareAuthenticationSigning(
          sdk, identityId, values.privateKeyWif, values.keyId,
        );
        if (tombstone) options.identity = identity;
        return { options: { ...options, identityKey, signer } };
      },
      async execute({ options }, sdk) {
        return sdk.dpns[method](options);
      },
      renderCode(values) {
        const lines = [...renderSigningSetup(values)];
        if (tombstone) lines.push('// Irreversible. This deletes the name and blocks re-registration.');
        lines.push(`await sdk.dpns.${method}({ name, identityKey, signer${tombstone ? ', identity' : ''} });`);
        return lines.join('\n');
      },
    }];
  })),
};
