// dpns.registerName: preorder + domain document for `<label>.dash`, owned by the session identity.
// A contested label joins a contest; contestFund caps what it pays in (blank: the SDK reads it).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, requireText } from './shared-document.js';

export default {
  confirm({ inputs }) {
    const rows = [{ label: 'Name', value: `${inputs.label}.dash` }];
    rows.push({ label: 'Maximum contest fund', value: inputs.contestFund === undefined ? 'read by the SDK if the name is contested' : `${inputs.contestFund} credits` });
    rows.push({ label: 'Effect', value: 'Registers the name for the sender identity and pays the registration fee. A contested name (3-19 letters, digits 0/1 only) enters a vote instead.' });
    return rows;
  },

  async run({ sdk, client, inputs, signer }) {
    const label = requireText(inputs.label, 'Username').replace(/\.dash$/i, '');
    if (inputs.contestFund !== undefined && inputs.contestFund < 0n) throw new Error('Contest fund must not be negative');
    const context = await authenticationContext({ sdk, client, signer });
    const options = { label, identity: context.identity, identityKey: context.identityKey, signer: context.signer };
    if (inputs.contestFund !== undefined) options.contestFund = inputs.contestFund;
    const result = await client.dpns.registerName(options);
    return {
      status: 'broadcast and confirmed',
      fullDomainName: result.fullDomainName,
      domainDocumentId: result.domainDocumentId,
      preorderDocumentId: result.preorderDocumentId,
    };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      'const result = await sdk.dpns.registerName({',
      `  label: ${jsLiteral(inputs.label)},`,
      '  identity,',
      '  identityKey,',
      '  signer,',
      ...(inputs.contestFund === undefined ? [] : [`  contestFund: ${jsLiteral(inputs.contestFund)},`]),
      '});',
    ].join('\n');
  },
};
