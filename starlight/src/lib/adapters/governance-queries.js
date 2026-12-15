// Read-only queries whose SDK input is a class (VotePoll) or a query object the generated form
// cannot build (Identifier arrays, a two-part startAfter cursor). Ported from the existing site's
// callEvo() cases in ../../../../public/src/operations.js. Proof variants are supported.
import { compact, literal, queryAdapter, requireInteger, requireValue, votePollFrom } from './shared-governance.js';

const list = (value) => (Array.isArray(value) && value.length ? value : undefined);

function documentHistoryQuery(inputs) {
  const hasAfterTime = inputs.startAfterTimeMs !== undefined;
  if (hasAfterTime !== (inputs.startAfterRevision !== undefined)) throw new Error('Start after needs both a time (ms) and a revision');
  return compact({
    dataContractId: requireValue(inputs.dataContractId, 'Data contract ID'),
    documentTypeName: requireValue(inputs.documentTypeName, 'Document type'),
    documentId: requireValue(inputs.documentId, 'Document ID'),
    startAtMs: inputs.startAtMs,
    startAtRevision: inputs.startAtRevision,
    revision: inputs.revision,
    startAfter: hasAfterTime ? { timeMs: inputs.startAfterTimeMs, revision: inputs.startAfterRevision } : undefined,
    limit: inputs.limit === undefined ? undefined : requireInteger(inputs.limit, 'Limit', { min: 1 }),
  });
}

const groupMembersQuery = (inputs) => compact({
  dataContractId: requireValue(inputs.dataContractId, 'Data contract ID'),
  groupContractPosition: requireInteger(inputs.groupContractPosition, 'Group contract position', { max: 65535 }),
  memberIds: list(inputs.memberIds),
  startAtMemberId: inputs.startAtMemberId,
  limit: inputs.limit === undefined ? undefined : requireInteger(inputs.limit, 'Limit', { min: 1 }),
});

const identityGroupsQuery = (inputs) => compact({
  identityId: requireValue(inputs.identityId, 'Identity ID'),
  memberDataContracts: list(inputs.memberDataContracts),
  ownerDataContracts: list(inputs.ownerDataContracts),
  moderatorDataContracts: list(inputs.moderatorDataContracts),
});

const votePollSource = (inputs) => ({
  imports: ['VotePoll'],
  setup: [`const votePoll = VotePoll.fromJSON(${literal(inputs.votePoll)});`],
});

export const adapters = {
  getDocumentHistory: queryAdapter({
    sdkPath: 'documents.history',
    build: (inputs) => [documentHistoryQuery(inputs)],
    source: (inputs) => ({ args: [literal(compact({
      ...inputs,
      startAfterTimeMs: undefined,
      startAfterRevision: undefined,
      startAfter: inputs.startAfterTimeMs !== undefined ? { timeMs: inputs.startAfterTimeMs, revision: inputs.startAfterRevision } : undefined,
    }))] }),
  }),

  getYesNoVotePollState: queryAdapter({
    sdkPath: 'voting.yesNoVotePollState',
    build: (inputs, sdk) => [votePollFrom(sdk, inputs.votePoll)],
    source: (inputs) => ({ ...votePollSource(inputs), args: ['votePoll'] }),
  }),

  getMasternodeYesNoVote: queryAdapter({
    sdkPath: 'voting.masternodeYesNoVote',
    build: (inputs, sdk) => [requireValue(inputs.proTxHash, 'Masternode ProTxHash'), votePollFrom(sdk, inputs.votePoll)],
    source: (inputs) => ({ ...votePollSource(inputs), args: [literal(inputs.proTxHash), 'votePoll'] }),
    // A masternode that has not voted gives a verified-absent proof whose data is undefined:
    // show it as data: null rather than dropping it (as the existing site does).
    transform: (result, { withProof }) => (withProof && result && typeof result === 'object' && 'proof' in result && result.data === undefined
      ? { data: null, metadata: result.metadata, proof: result.proof }
      : result),
  }),

  getGroupMembers: queryAdapter({
    sdkPath: 'group.members',
    build: (inputs) => [groupMembersQuery(inputs)],
    source: (inputs) => ({ args: [literal(inputs)] }),
  }),

  getIdentityGroups: queryAdapter({
    sdkPath: 'group.identityGroups',
    build: (inputs) => [identityGroupsQuery(inputs)],
    source: (inputs) => ({ args: [literal(inputs)] }),
  }),
};
