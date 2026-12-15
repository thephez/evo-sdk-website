// Encrypted-field and DashPay private contact request utilities. None of them broadcasts:
// envelope is local, seal builds an entry locally (it may fetch the two identities), scan reads a
// page of the private contact request store. Ported from ../../../../public/src/utility-operations.js.
import { clientSetup } from '../code-preview.js';
import { latestPlatformVersion, toDataContract, toDocument, toPrivateKey } from './shared.js';
import {
  bytesToBase64, decodeSizedBytes, identifierString, literal, requireInteger, requireValue, resolveIdentity,
} from './shared-governance.js';
import { bytesToHex } from '../codecs.js';

const isBlank = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** One key bundle of a scan: identity ID, key ID and private key together, or none of them. */
function scanKeyBundle(sdk, inputs, prefix, labelPrefix, keyField) {
  const parts = [inputs[`${prefix}IdentityId`], inputs[`${prefix}KeyId`], inputs[`${prefix}PrivateKeyWif`]];
  const present = parts.filter((part) => !isBlank(part)).length;
  if (present === 0) return undefined;
  if (present !== 3) throw new Error(`${labelPrefix}: provide the identity ID, key ID and private key together, or leave all three empty`);
  return [{
    identityId: parts[0],
    [keyField]: [{ keyId: requireInteger(parts[1], `${labelPrefix} key ID`), privateKey: toPrivateKey(sdk, parts[2], `${labelPrefix.toLowerCase()} private key`) }],
  }];
}

const identitySource = (name, value) => (String(value ?? '').trim().startsWith('{')
  ? `const ${name} = Identity.fromJSON({ $formatVersion: '0', balance: 0, revision: 0, ...${value.trim()} });`
  : `const ${name} = await sdk.identities.fetch(${literal(value)});`);

export const adapters = {
  getEncryptedPropertyEnvelope: {
    async run({ sdk, client, inputs }) {
      const platformVersion = await latestPlatformVersion(sdk);
      const envelope = await client.encryptedFor.envelope({
        dataContract: toDataContract(sdk, inputs.dataContract, platformVersion),
        document: toDocument(sdk, inputs.document, platformVersion),
        property: requireValue(inputs.property, 'Property'),
      });
      // EncryptedPropertyEnvelope has prototype getters only; read it out explicitly.
      return {
        recipientId: identifierString(envelope.recipientId),
        recipientKeyId: envelope.recipientKeyId,
        senderId: identifierString(envelope.senderId),
        senderKeyId: envelope.senderKeyId,
      };
    },
    code({ inputs, network }) {
      return [
        "import { EvoSDK, DataContract, Document, PlatformVersion, ensureInitialized } from '@dashevo/evo-sdk';",
        '',
        ...clientSetup(network, { connect: false }).map((line) => `${line} // local: no connect needed`),
        'await ensureInitialized();',
        'const platformVersion = PlatformVersion.latest();',
        '',
        'const envelope = await sdk.encryptedFor.envelope({',
        `  dataContract: DataContract.fromJSON(${literal(inputs.dataContract, 1)}, true, platformVersion),`,
        `  document: Document.fromJSON(${literal(inputs.document, 1)}, platformVersion),`,
        `  property: ${literal(inputs.property)},`,
        '});',
        'const { recipientId, recipientKeyId, senderId, senderKeyId } = envelope;',
      ].join('\n');
    },
  },

  sealPrivateContactRequest: {
    async run({ sdk, client, inputs }) {
      const senderIdentity = await resolveIdentity(sdk, client, inputs.senderIdentity, 'Sender identity');
      const recipientIdentity = await resolveIdentity(sdk, client, inputs.recipientIdentity, 'Recipient identity');
      const signer = new sdk.IdentitySigner();
      signer.addKey(toPrivateKey(sdk, inputs.signingPrivateKeyWif, 'sender signing private key'));
      const request = {
        accountReference: requireInteger(inputs.accountReference, 'Account reference'),
        extendedPublicKey: decodeSizedBytes(requireValue(inputs.extendedPublicKey, 'Extended public key'), 'Extended public key', 69),
      };
      if (!isBlank(inputs.accountLabel)) request.accountLabel = inputs.accountLabel.trim();
      if (!isBlank(inputs.autoAcceptProof)) request.autoAcceptProof = decodeSizedBytes(inputs.autoAcceptProof, 'Auto-accept proof');
      if (!isBlank(inputs.shieldedAddress)) request.shieldedAddress = decodeSizedBytes(inputs.shieldedAddress, 'Shielded address', 43);
      const entry = await client.privateDocuments.sealContactRequest({
        senderIdentity,
        senderEncryptionKeyId: requireInteger(inputs.senderEncryptionKeyId, 'Sender encryption key ID'),
        senderEncryptionPrivateKey: toPrivateKey(sdk, inputs.senderEncryptionPrivateKeyWif, 'sender encryption private key'),
        signer,
        recipientIdentity,
        recipientKeyId: requireInteger(inputs.recipientKeyId, 'Recipient key ID'),
        request,
      });
      return { size: entry.length, base64: bytesToBase64(entry), hex: bytesToHex(entry) };
    },
    code({ inputs, network }) {
      const request = { accountReference: inputs.accountReference, extendedPublicKey: inputs.extendedPublicKey, accountLabel: inputs.accountLabel, autoAcceptProof: inputs.autoAcceptProof, shieldedAddress: inputs.shieldedAddress };
      return [
        "import { EvoSDK, Identity, IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
        '',
        ...clientSetup(network),
        '',
        identitySource('senderIdentity', inputs.senderIdentity),
        identitySource('recipientIdentity', inputs.recipientIdentity),
        'const signer = new IdentitySigner();',
        "signer.addKeyFromWif(signingPrivateKeyWif); // the sender's HIGH/CRITICAL authentication key",
        '',
        '// Nothing is broadcast: the result is the sealed entry bytes.',
        'const entry = await sdk.privateDocuments.sealContactRequest({',
        '  senderIdentity,',
        `  senderEncryptionKeyId: ${literal(inputs.senderEncryptionKeyId)},`,
        '  senderEncryptionPrivateKey: PrivateKey.fromWIF(senderEncryptionPrivateKeyWif), // keep it out of source control',
        '  signer,',
        '  recipientIdentity,',
        `  recipientKeyId: ${literal(inputs.recipientKeyId)},`,
        `  request: ${literal(request, 1)}, // byte fields as Uint8Array`,
        '});',
      ].join('\n');
    },
  },

  scanPrivateContactRequests: {
    async run({ sdk, client, inputs }) {
      const options = { startPosition: isBlank(inputs.startPosition) ? 0n : inputs.startPosition };
      const recipients = scanKeyBundle(sdk, inputs, 'recipient', 'Recipient', 'keys');
      if (recipients) options.recipients = recipients;
      const senders = scanKeyBundle(sdk, inputs, 'sender', 'Sender', 'encryptionKeys');
      if (senders) options.senders = senders;
      return client.privateDocuments.scanContactRequests(options);
    },
    code({ inputs, network }) {
      const bundle = (prefix, keyField) => (inputs[`${prefix}IdentityId`] === undefined ? [] : [
        `  ${prefix}s: [{`,
        `    identityId: ${literal(inputs[`${prefix}IdentityId`])},`,
        `    ${keyField}: [{ keyId: ${literal(inputs[`${prefix}KeyId`])}, privateKey: PrivateKey.fromWIF(${prefix}PrivateKeyWif) }],`,
        '  }],',
      ]);
      return [
        "import { EvoSDK, PrivateKey } from '@dashevo/evo-sdk';",
        '',
        ...clientSetup(network),
        '',
        'const page = await sdk.privateDocuments.scanContactRequests({',
        `  startPosition: ${literal(inputs.startPosition ?? 0n)},`,
        ...bundle('recipient', 'keys'),
        ...bundle('sender', 'encryptionKeys'),
        '});',
      ].join('\n');
    },
  },
};
