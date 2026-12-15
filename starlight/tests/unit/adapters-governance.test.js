// Argument shaping of the governance family adapters (src/lib/adapters/governance-*.js), against a
// mock SDK module and client. No network, no real keys.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { describe, expect, it, vi } from 'vitest';
import { adapters } from '../../src/lib/adapters/index.js';
import { MODERATION_METHODS, moderationOptions } from '../../src/lib/adapters/governance-moderation.js';
import { parseReason } from '../../src/lib/adapters/shared-governance.js';
import { buildExplorerCases } from '../../scripts/generate-tests.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const overlay = YAML.parse(fs.readFileSync(path.join(ROOT, 'overlay/governance.yaml'), 'utf8')).operations;

const QUERIES = ['getDocumentHistory', 'getYesNoVotePollState', 'getMasternodeYesNoVote', 'getGroupMembers', 'getIdentityGroups'];
const UTILITIES = ['getEncryptedPropertyEnvelope', 'sealPrivateContactRequest', 'scanPrivateContactRequests'];
const VOTES = ['dpnsUsername', 'masternodeVote', 'decisionProposalVote', 'multipleChoiceProposalVote'];
const MODERATION = Object.keys(MODERATION_METHODS);
const HASH = 'ab'.repeat(20);
const SECRET = 'cSECRETWIFNEVERSHOWN';

function fakeSdk() {
  return {
    PrivateKey: { fromWIF: (wif) => { if (wif === 'bad') throw new Error(`bad key ${wif}`); return { wif, getPublicKeyHash: () => HASH }; } },
    IdentitySigner: class { constructor() { this.keys = []; } addKey(key) { this.keys.push(key); } },
    IdentityPublicKey: class { constructor(options) { Object.assign(this, options); } },
    Purpose: { VOTING: 'VOTING' },
    SecurityLevel: { HIGH: 'HIGH' },
    KeyType: { ECDSA_HASH160: 'ECDSA_HASH160' },
    VotePoll: class { constructor(options) { this.options = options; } static fromJSON(json) { return { fromJSON: json }; } },
    ResourceVoteChoice: { Abstain: () => 'ABSTAIN', Lock: () => 'LOCK', TowardsIdentity: (id) => ({ towards: id }) },
    Identity: { fromJSON: (json) => ({ fromJSON: json }) },
    Document: { fromBase64: vi.fn((base64, contract, type, version) => ({ base64, contract, type, version })) },
  };
}

describe('governance registration', () => {
  it('registers every operation of the family and each overlay entry names its adapter', () => {
    for (const id of [...QUERIES, ...UTILITIES, ...VOTES, ...MODERATION]) {
      expect(adapters[id], id).toBeDefined();
      expect(overlay[id]?.adapter, id).toBe(id);
    }
    expect(MODERATION).toHaveLength(12);
  });

  it('marks every signing operation unverified with a note, and never puts it in generated cases', () => {
    for (const id of [...VOTES, ...MODERATION]) {
      expect(overlay[id].verified, id).toBe(false);
      expect(overlay[id].verificationNote, id).toBeTruthy();
      expect(typeof adapters[id].confirm, id).toBe('function');
    }
    const specFile = path.join(ROOT, 'src/generated/spec.json');
    if (!fs.existsSync(specFile)) return;
    const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
    const generated = new Set(buildExplorerCases(spec).map((c) => c.operationId));
    for (const id of [...VOTES, ...MODERATION]) expect(generated.has(id), id).toBe(false);
    for (const id of [...QUERIES, ...UTILITIES]) expect(generated.has(id), id).toBe(true);
  });

  it('declares voting keys and private-document keys as secrets', () => {
    for (const id of VOTES) expect(overlay[id].inputSchema.properties.votingKeyWif.format).toBe('secret');
    expect(overlay.sealPrivateContactRequest.inputSchema.properties.signingPrivateKeyWif.format).toBe('secret');
    expect(overlay.sealPrivateContactRequest.inputSchema.properties.senderEncryptionPrivateKeyWif.format).toBe('secret');
    expect(overlay.scanPrivateContactRequests.inputSchema.properties.recipientPrivateKeyWif.format).toBe('secret');
  });
});

describe('class-input queries', () => {
  it('getDocumentHistory builds the query, pairs the startAfter cursor and switches to the proof method', async () => {
    const client = { documents: { history: vi.fn(async (q) => q), historyWithProof: vi.fn(async () => 'proof') } };
    const inputs = { dataContractId: 'c', documentTypeName: 'review', documentId: 'd', startAfterTimeMs: 5n, startAfterRevision: 2n, limit: 5 };
    expect(await adapters.getDocumentHistory.run({ sdk: {}, client, inputs })).toEqual({
      dataContractId: 'c', documentTypeName: 'review', documentId: 'd', startAfter: { timeMs: 5n, revision: 2n }, limit: 5,
    });
    expect(await adapters.getDocumentHistory.run({ sdk: {}, client, inputs, withProof: true })).toBe('proof');
    await expect(adapters.getDocumentHistory.run({ sdk: {}, client, inputs: { ...inputs, startAfterRevision: undefined } })).rejects.toThrow(/both a time/);
    expect(adapters.getDocumentHistory.code({ inputs, network: 'testnet', withProof: true })).toContain('sdk.documents.historyWithProof({');
  });

  it('vote-poll queries build a VotePoll from JSON and keep an absent masternode vote as data: null', async () => {
    const sdk = fakeSdk();
    const votePoll = { $type: 'yesNoVotePoll' };
    const client = { voting: {
      yesNoVotePollState: vi.fn(async (poll) => poll),
      masternodeYesNoVote: vi.fn(async (hash, poll) => ({ hash, poll })),
      masternodeYesNoVoteWithProof: vi.fn(async () => ({ data: undefined, metadata: 'm', proof: 'p' })),
    } };
    expect(await adapters.getYesNoVotePollState.run({ sdk, client, inputs: { votePoll } })).toEqual({ fromJSON: votePoll });
    expect(await adapters.getMasternodeYesNoVote.run({ sdk, client, inputs: { proTxHash: ' 14 ', votePoll } })).toEqual({ hash: '14', poll: { fromJSON: votePoll } });
    expect(await adapters.getMasternodeYesNoVote.run({ sdk, client, inputs: { proTxHash: '14', votePoll }, withProof: true })).toEqual({ data: null, metadata: 'm', proof: 'p' });
    await expect(adapters.getYesNoVotePollState.run({ sdk, client, inputs: { votePoll: [] } })).rejects.toThrow(/VotePoll JSON object/);
    expect(adapters.getMasternodeYesNoVote.code({ inputs: { proTxHash: '14', votePoll }, network: 'testnet' })).toContain('VotePoll.fromJSON(');
  });

  it('group queries omit empty lists and validate the position', async () => {
    const client = { group: { members: vi.fn(async (q) => q), identityGroups: vi.fn(async (q) => q) } };
    expect(await adapters.getGroupMembers.run({ sdk: {}, client, inputs: { dataContractId: 'c', groupContractPosition: 0, memberIds: [], limit: 100 } }))
      .toEqual({ dataContractId: 'c', groupContractPosition: 0, limit: 100 });
    await expect(adapters.getGroupMembers.run({ sdk: {}, client, inputs: { dataContractId: 'c', groupContractPosition: 1.5 } })).rejects.toThrow(/integer/);
    expect(await adapters.getIdentityGroups.run({ sdk: {}, client, inputs: { identityId: 'i', ownerDataContracts: ['a', 'b'] } }))
      .toEqual({ identityId: 'i', ownerDataContracts: ['a', 'b'] });
  });
});

describe('private-document utilities', () => {
  it('envelope reads the getter-only result', async () => {
    const sdk = { ensureInitialized: async () => {}, PlatformVersion: { latest: () => 'v' }, DataContract: { fromJSON: (j) => j }, Document: { fromJSON: (j) => j } };
    const client = { encryptedFor: { envelope: async () => ({ recipientId: { toString: () => 'R' }, recipientKeyId: 4, senderId: { toString: () => 'S' }, senderKeyId: 3 }) } };
    expect(await adapters.getEncryptedPropertyEnvelope.run({ sdk, client, inputs: { dataContract: {}, document: {}, property: 'message' } }))
      .toEqual({ recipientId: 'R', recipientKeyId: 4, senderId: 'S', senderKeyId: 3 });
  });

  it('seal resolves identities (JSON or fetched), decodes the xpub and returns the entry bytes', async () => {
    const sdk = fakeSdk();
    let options;
    const client = {
      identities: { fetch: vi.fn(async (id) => ({ fetched: id })) },
      privateDocuments: { sealContactRequest: vi.fn(async (o) => { options = o; return new Uint8Array([1, 2, 255]); }) },
    };
    const inputs = {
      senderIdentity: '{"id":"S"}', recipientIdentity: 'RECIPIENT', senderEncryptionKeyId: 2, recipientKeyId: 1, accountReference: 0,
      senderEncryptionPrivateKeyWif: 'cENC', signingPrivateKeyWif: 'cSIGN', extendedPublicKey: `00${'07'.repeat(68)}`, accountLabel: ' E2E ',
    };
    expect(await adapters.sealPrivateContactRequest.run({ sdk, client, inputs })).toEqual({ size: 3, base64: 'AQL/', hex: '0102ff' });
    expect(options.senderIdentity).toEqual({ fromJSON: { $formatVersion: '0', balance: 0, revision: 0, id: 'S' } });
    expect(options.recipientIdentity).toEqual({ fetched: 'RECIPIENT' });
    expect(options.request.extendedPublicKey).toHaveLength(69);
    expect(options.request.accountLabel).toBe('E2E');
    expect(options.signer.keys[0].wif).toBe('cSIGN');
    await expect(adapters.sealPrivateContactRequest.run({ sdk, client, inputs: { ...inputs, extendedPublicKey: '0011' } })).rejects.toThrow(/69 bytes/);
    await expect(adapters.sealPrivateContactRequest.run({ sdk, client, inputs: { ...inputs, signingPrivateKeyWif: 'bad' } })).rejects.toThrow(/^Invalid sender signing private key: not a valid WIF/);
  });

  it('scan sends complete key bundles only', async () => {
    const sdk = fakeSdk();
    const client = { privateDocuments: { scanContactRequests: vi.fn(async (o) => o) } };
    expect(await adapters.scanPrivateContactRequests.run({ sdk, client, inputs: {} })).toEqual({ startPosition: 0n });
    const full = await adapters.scanPrivateContactRequests.run({ sdk, client, inputs: { startPosition: 9n, recipientIdentityId: 'r', recipientKeyId: 1, recipientPrivateKeyWif: 'cR' } });
    expect(full.recipients).toEqual([{ identityId: 'r', keys: [{ keyId: 1, privateKey: expect.objectContaining({ wif: 'cR' }) }] }]);
    await expect(adapters.scanPrivateContactRequests.run({ sdk, client, inputs: { senderIdentityId: 's' } })).rejects.toThrow(/together/);
  });
});

describe('masternode votes', () => {
  const voter = { masternodeProTxHash: '143d', votingKeyWif: SECRET };

  it('builds the VOTING key from the private key hash and signs with it', async () => {
    const sdk = fakeSdk();
    const client = { dpns: { convertToHomographSafe: vi.fn(async (label) => label.toLowerCase().replace(/o/g, '0')) }, voting: { masternodeVote: vi.fn(async () => 'vote') } };
    const result = await adapters.dpnsUsername.run({ sdk, client, inputs: { ...voter, contestedUsername: 'Bob.dash', voteChoice: 'towardsIdentity', targetIdentity: 'T' } });
    expect(result).toEqual({ status: 'broadcast and confirmed', masternodeProTxHash: '143d', vote: 'vote' });
    const options = client.voting.masternodeVote.mock.calls[0][0];
    expect(options.votingKey).toMatchObject({ keyId: 0, purpose: 'VOTING', securityLevel: 'HIGH', keyType: 'ECDSA_HASH160', isReadOnly: true });
    expect(Array.from(options.votingKey.data)).toEqual(new Array(20).fill(0xab));
    expect(options.signer.keys[0].wif).toBe(SECRET);
    expect(options.voteChoice).toEqual({ towards: 'T' });
    expect(options.votePoll.options).toEqual({ contractId: 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec', documentTypeName: 'domain', indexName: 'parentNameAndLabel', indexValues: ['dash', 'b0b'] });
  });

  it('validates the choice and the contested resource before signing', async () => {
    const sdk = fakeSdk();
    const client = { voting: { masternodeVote: vi.fn() } };
    await expect(adapters.masternodeVote.run({ sdk, client, inputs: { ...voter, voteChoice: 'towardsIdentity', contractId: 'c', documentTypeName: 'd', indexName: 'i', indexValues: ['x'] } })).rejects.toThrow(/Target identity/);
    await expect(adapters.masternodeVote.run({ sdk, client, inputs: { ...voter, voteChoice: 'lock', contractId: 'c', documentTypeName: 'd', indexName: 'i', indexValues: [] } })).rejects.toThrow(/non-empty/);
    await expect(adapters.masternodeVote.run({ sdk, client, inputs: { ...voter, votingKeyWif: 'bad', voteChoice: 'lock', contractId: 'c', documentTypeName: 'd', indexName: 'i', indexValues: ['x'] } })).rejects.toThrow(/^Invalid masternode voting key: not a valid WIF/);
    expect(client.voting.masternodeVote).not.toHaveBeenCalled();
    await adapters.masternodeVote.run({ sdk, client: { voting: { masternodeVote: client.voting.masternodeVote.mockResolvedValue('v') } }, inputs: { ...voter, voteChoice: 'lock', contractId: 'c', documentTypeName: 'd', indexName: 'i', indexValues: ['dash', 'x'] } });
    expect(client.voting.masternodeVote.mock.calls[0][0]).toMatchObject({ voteChoice: 'LOCK', votePoll: { options: { contractId: 'c', indexValues: ['dash', 'x'] } } });
  });

  it('proposal votes pass yes/no/abstain names or a choice object', async () => {
    const sdk = fakeSdk();
    const client = { decisionProposals: { vote: vi.fn(async () => 'v1'), multipleChoice: { vote: vi.fn(async () => 'v2') } } };
    await adapters.decisionProposalVote.run({ sdk, client, inputs: { ...voter, proposalId: 'P', voteChoice: 'no' } });
    expect(client.decisionProposals.vote.mock.calls[0][0]).toMatchObject({ masternodeProTxHash: '143d', proposalId: 'P', voteChoice: 'no' });
    await adapters.multipleChoiceProposalVote.run({ sdk, client, inputs: { ...voter, proposalId: 'P', voteChoice: 'choice', choiceId: 'C' } });
    expect(client.decisionProposals.multipleChoice.vote.mock.calls[0][0]).toMatchObject({ voteChoice: { choiceId: 'C' } });
    await expect(adapters.multipleChoiceProposalVote.run({ sdk, client, inputs: { ...voter, proposalId: 'P', voteChoice: 'choice' } })).rejects.toThrow(/Choice document ID/);
    await expect(adapters.decisionProposalVote.run({ sdk, client, inputs: { ...voter, proposalId: 'P', voteChoice: 'choice' } })).rejects.toThrow(/vote choice/);
  });

  it('confirm rows name the masternode, the poll and the vote; code never contains the key', () => {
    for (const id of VOTES) {
      const inputs = { ...voter, contestedUsername: 'bob', voteChoice: 'abstain', proposalId: 'P', contractId: 'c', documentTypeName: 'd', indexName: 'i', indexValues: ['x'] };
      const rows = adapters[id].confirm({ inputs });
      expect(rows.find((row) => row.label === 'Voting masternode (ProTxHash)').value).toBe('143d');
      expect(rows.some((row) => row.label === 'Vote')).toBe(true);
      expect(JSON.stringify(rows)).not.toContain(SECRET);
      expect(adapters[id].code({ inputs: { ...inputs, votingKeyWif: undefined }, network: 'testnet', signer: { identityId: 'x' } })).not.toContain(SECRET);
    }
  });
});

describe('contract moderation', () => {
  const reason = { text: 'spam', code: 1 };
  const inputsFor = {
    banUser: { identityId: 'T', reason },
    unbanUser: { identityId: 'T' },
    suspendUser: { identityId: 'T', until: 1_900_000_000_000n, reason },
    unsuspendUser: { identityId: 'T' },
    warnUser: { identityId: 'T', reason },
    clearUserWarnings: { identityId: 'T' },
    moderatorDeleteDocument: { documentTypeName: 'post', documentId: 'D' },
    moderatorDeleteSettledDocument: { documentTypeName: 'post', documentId: 'D', reason: { text: '', reasonDocumentId: 'R' } },
    moderatorApproveTeamAction: { actionId: 'A' },
    moderatorRestoreDocument: { documentTypeName: 'post', documentSnapshot: ' AAEC ' },
    moderatorChangeDocumentFields: { documentTypeName: 'post', documentId: 'D', fields: { hidden: true } },
    claimFees: { pot: 'moderators' },
  };
  const criticalKey = { purpose: 'AUTHENTICATION', securityLevel: 'CRITICAL', disabledAt: null, getPublicKeyHash: () => HASH };
  const mockClient = (publicKeys = [criticalKey]) => ({
    identities: { fetch: vi.fn(async (id) => ({ id, publicKeys })) },
    contracts: {
      fetch: vi.fn(async (id) => ({ contract: id })),
      ...Object.fromEntries(MODERATION.map((method) => [method, vi.fn(async (options) => ({ method, options }))])),
    },
    version: () => 'pv',
  });
  const signer = { identityId: 'MOD', privateKeyWif: SECRET };

  it.each(MODERATION)('%s sends the contract, its inputs, the moderator identity and signer', async (method) => {
    const sdk = fakeSdk();
    const client = mockClient();
    const result = await adapters[method].run({ sdk, client, inputs: { contractId: 'C', ...inputsFor[method] }, signer });
    expect(result.status).toBe('broadcast and confirmed');
    const options = client.contracts[method].mock.calls[0][0];
    expect(options.contractId).toBe('C');
    expect(options.identity).toEqual({ id: 'MOD', publicKeys: [criticalKey] });
    expect(options.signer.keys[0].wif).toBe(SECRET);
    const { documentSnapshot, ...plain } = inputsFor[method];
    expect(options).toMatchObject(plain);
    if (method === 'moderatorRestoreDocument') {
      expect(options.document).toEqual({ base64: 'AAEC', contract: { contract: 'C' }, type: 'post', version: 'pv' });
    }
    const rows = adapters[method].confirm({ inputs: { contractId: 'C', ...inputsFor[method] } });
    expect(rows.find((row) => row.label === 'Data contract').value).toBe('C');
    expect(rows.find((row) => row.label === 'Effect').value).toBe(MODERATION_METHODS[method].effect);
    const code = adapters[method].code({ inputs: { contractId: 'C', ...inputsFor[method] }, network: 'testnet', signer: { identityId: 'MOD' } });
    expect(code).toContain(`sdk.contracts.${method}({`);
    expect(code).not.toContain(SECRET);
  });

  it('validates inputs before fetching the identity or signing', async () => {
    const sdk = fakeSdk();
    const client = mockClient();
    const cases = [
      ['banUser', { contractId: 'C', identityId: 'T' }, /reason is required/],
      ['suspendUser', { contractId: 'C', identityId: 'T', reason, until: 0n }, /Suspension end time/],
      ['moderatorDeleteSettledDocument', { contractId: 'C', documentTypeName: 'p', documentId: 'D', reason: { text: '' } }, /reasonDocumentId/],
      ['moderatorChangeDocumentFields', { contractId: 'C', documentTypeName: 'p', documentId: 'D', fields: {} }, /non-empty/],
      ['claimFees', { contractId: 'C', pot: 'everyone' }, /fee pot/],
      ['unbanUser', { identityId: 'T' }, /Data contract ID is required/],
    ];
    for (const [method, inputs, error] of cases) await expect(adapters[method].run({ sdk, client, inputs, signer })).rejects.toThrow(error);
    expect(client.identities.fetch).not.toHaveBeenCalled();
  });

  it('refuses a signer key that is not an enabled CRITICAL authentication key', async () => {
    const client = mockClient([{ ...criticalKey, securityLevel: 'HIGH' }]);
    await expect(adapters.unbanUser.run({ sdk: fakeSdk(), client, inputs: { contractId: 'C', identityId: 'T' }, signer })).rejects.toThrow(/CRITICAL authentication key/);
    expect(client.contracts.unbanUser).not.toHaveBeenCalled();
  });

  it('parseReason enforces the size, code and citation rules', () => {
    expect(parseReason({ text: '' })).toEqual({ text: '' });
    expect(() => parseReason({ text: 'x'.repeat(1025) })).toThrow(/1024/);
    expect(() => parseReason({ text: '', code: 70000 })).toThrow(/65535/);
    const doc = { documentTypeName: 't', documentId: 'd' };
    expect(() => parseReason({ text: '', documents: [doc, doc] })).toThrow(/twice/);
    expect(moderationOptions('moderatorDeleteDocument', { contractId: 'C', documentTypeName: 't', documentId: 'd' })).toEqual({ contractId: 'C', documentTypeName: 't', documentId: 'd' });
  });
});
