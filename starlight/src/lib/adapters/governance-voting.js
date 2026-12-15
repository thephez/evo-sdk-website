// Masternode votes: contested resources (generic and DPNS usernames) and decision proposals
// (yes/no and multiple choice). The vote is signed with the masternode's VOTING key, taken as a
// secret form input, not with the session signer. Ported from
// ../../../../public/src/transitions/voting-operations.js.
import { literal, prepareVoter, requireValue, voterRows, voterSource } from './shared-governance.js';

const DPNS_CONTRACT_ID = 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec';
const RESOURCE_CHOICES = ['abstain', 'lock', 'towardsIdentity'];

function resourceChoice(sdk, inputs) {
  switch (inputs.voteChoice) {
    case 'abstain': return sdk.ResourceVoteChoice.Abstain();
    case 'lock': return sdk.ResourceVoteChoice.Lock();
    case 'towardsIdentity': return sdk.ResourceVoteChoice.TowardsIdentity(requireValue(inputs.targetIdentity, 'Target identity ID'));
    default: throw new Error('Select a contested resource vote choice');
  }
}

const resourceChoiceText = (inputs) => ({
  abstain: 'Abstain',
  lock: 'Lock (nobody gets the resource)',
  towardsIdentity: `For identity ${inputs.targetIdentity ?? '(missing target identity)'}`,
}[inputs.voteChoice] || String(inputs.voteChoice));

const dpnsLabel = (inputs) => requireValue(inputs.contestedUsername, 'Contested username').replace(/\.dash$/i, '');

/** The contested resource the vote is for: a DPNS name, or a contract index given explicitly. */
async function resourcePoll(sdk, client, inputs, dpns) {
  if (dpns) {
    const normalizedLabel = await client.dpns.convertToHomographSafe(requireValue(dpnsLabel(inputs), 'Contested username'));
    return new sdk.VotePoll({ contractId: DPNS_CONTRACT_ID, documentTypeName: 'domain', indexName: 'parentNameAndLabel', indexValues: ['dash', normalizedLabel] });
  }
  if (!Array.isArray(inputs.indexValues) || !inputs.indexValues.length) throw new Error('Index values must be a non-empty JSON array');
  return new sdk.VotePoll({
    contractId: requireValue(inputs.contractId, 'Data contract ID'),
    documentTypeName: requireValue(inputs.documentTypeName, 'Document type'),
    indexName: requireValue(inputs.indexName, 'Contested index name'),
    indexValues: inputs.indexValues,
  });
}

function resourceVote(dpns) {
  return {
    confirm({ inputs }) {
      return [
        ...voterRows(inputs),
        dpns
          ? { label: 'Contested DPNS name', value: `${String(inputs.contestedUsername).replace(/\.dash$/i, '')}.dash` }
          : { label: 'Contested resource', value: `${inputs.contractId} / ${inputs.documentTypeName} / ${inputs.indexName} = ${JSON.stringify(inputs.indexValues)}` },
        { label: 'Vote', value: resourceChoiceText(inputs) },
        { label: 'Effect', value: "Casts this masternode's vote on the contest under the masternode's voting identity." },
      ];
    },
    async run({ sdk, client, inputs }) {
      if (!RESOURCE_CHOICES.includes(inputs.voteChoice)) throw new Error('Select a contested resource vote choice');
      const voteChoice = resourceChoice(sdk, inputs);
      const votePoll = await resourcePoll(sdk, client, inputs, dpns);
      const vote = await client.voting.masternodeVote({ ...prepareVoter(sdk, inputs), votePoll, voteChoice });
      return { status: 'broadcast and confirmed', masternodeProTxHash: inputs.masternodeProTxHash, vote };
    },
    code({ inputs, network }) {
      const choices = {
        abstain: 'ResourceVoteChoice.Abstain()',
        lock: 'ResourceVoteChoice.Lock()',
        towardsIdentity: `ResourceVoteChoice.TowardsIdentity(${literal(inputs.targetIdentity)})`,
      };
      const poll = dpns
        ? [
          `const label = ${literal(inputs.contestedUsername)}.replace(/\\.dash$/i, '');`,
          'const normalizedLabel = await sdk.dpns.convertToHomographSafe(label);',
          'const votePoll = new VotePoll({',
          `  contractId: '${DPNS_CONTRACT_ID}', documentTypeName: 'domain',`,
          "  indexName: 'parentNameAndLabel', indexValues: ['dash', normalizedLabel],",
          '});',
        ]
        : [
          'const votePoll = new VotePoll({',
          `  contractId: ${literal(inputs.contractId)},`,
          `  documentTypeName: ${literal(inputs.documentTypeName)},`,
          `  indexName: ${literal(inputs.indexName)},`,
          `  indexValues: ${literal(inputs.indexValues, 1)},`,
          '});',
        ];
      return [
        ...voterSource(inputs, network, ['ResourceVoteChoice', 'VotePoll']),
        '',
        ...poll,
        `const voteChoice = ${choices[inputs.voteChoice] || choices.abstain};`,
        'await sdk.voting.masternodeVote({ masternodeProTxHash, votePoll, voteChoice, votingKey, signer });',
      ].join('\n');
    },
  };
}

function proposalVote(multipleChoice) {
  const choices = multipleChoice ? ['choice', 'abstain', 'noneOfTheChoices'] : ['yes', 'no', 'abstain'];
  const sdkPath = multipleChoice ? 'decisionProposals.multipleChoice.vote' : 'decisionProposals.vote';
  const voteChoiceOf = (inputs) => {
    if (!choices.includes(inputs.voteChoice)) throw new Error('Select a proposal vote choice');
    return inputs.voteChoice === 'choice' ? { choiceId: requireValue(inputs.choiceId, 'Choice document ID') } : inputs.voteChoice;
  };
  return {
    confirm({ inputs }) {
      const vote = inputs.voteChoice === 'choice' ? `For choice ${inputs.choiceId ?? '(missing choice ID)'}`
        : { yes: 'Yes', no: 'No', abstain: 'Abstain', noneOfTheChoices: 'None of the choices' }[inputs.voteChoice] || String(inputs.voteChoice);
      return [
        ...voterRows(inputs),
        { label: 'Proposal', value: String(inputs.proposalId) },
        { label: 'Vote', value: vote },
        { label: 'Effect', value: "Casts this masternode's vote on the proposal." },
      ];
    },
    async run({ sdk, client, inputs }) {
      const voteChoice = voteChoiceOf(inputs);
      const proposalId = requireValue(inputs.proposalId, 'Proposal ID');
      const options = { ...prepareVoter(sdk, inputs), proposalId, voteChoice };
      const vote = multipleChoice ? await client.decisionProposals.multipleChoice.vote(options) : await client.decisionProposals.vote(options);
      return { status: 'broadcast and confirmed', masternodeProTxHash: inputs.masternodeProTxHash, proposalId, vote };
    },
    code({ inputs, network }) {
      const voteChoice = inputs.voteChoice === 'choice' ? `{ choiceId: ${literal(inputs.choiceId)} }` : literal(inputs.voteChoice);
      return [
        ...voterSource(inputs, network),
        '',
        `const proposalId = ${literal(inputs.proposalId)};`,
        `const voteChoice = ${voteChoice};`,
        `await sdk.${sdkPath}({ masternodeProTxHash, proposalId, voteChoice, votingKey, signer });`,
      ].join('\n');
    },
  };
}

export const adapters = {
  masternodeVote: resourceVote(false),
  dpnsUsername: resourceVote(true),
  decisionProposalVote: proposalVote(false),
  multipleChoiceProposalVote: proposalVote(true),
};
