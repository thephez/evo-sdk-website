// The eleven token state transitions (sdk.tokens.*), one table row each on top of the shared
// implementation in shared-token.js. Forms are in overlay/token.yaml. Ported from the existing
// site's public/src/transitions/token-operations.js: same SDK options, same validation; the
// acting identity is the session signer instead of a form input.
import { Placeholder, jsLiteral } from '../codecs.js';
import { toU64, tokenAdapter } from './shared-token.js';

const TOKENS = 'tokens';
const CREDITS = 'credits';
const RECIPIENT = { name: 'recipientId', kind: 'id', label: 'Recipient identity' };
const FROZEN = { name: 'frozenIdentityId', kind: 'id' };
const amount = (label) => ({ name: 'amount', kind: 'amount', label, unit: TOKENS });

const blank = (value) => value === undefined || value === null || value === '';

// tokenConfigUpdate: the one change is an SDK class. Two kinds of change are supported, as on the
// existing site: the maximum supply (blank removes it) and whether minting may choose its destination.
function configurationChange({ sdk, inputs }) {
  const type = inputs.configItemType;
  const preview = sdk === null;
  if (type === 'minting_allow_choosing_destination') {
    const flag = inputs.allowChoosingDestination;
    if (!preview && typeof flag !== 'boolean') throw new Error('Specify whether minting can choose its destination');
    return {
      options: preview ? { configurationChangeItem: null } : { configurationChangeItem: sdk.TokenConfigurationChangeItem.MintingAllowChoosingDestinationItem(flag) },
      rows: [{ label: 'Configuration change', value: `Minting may choose its destination: ${typeof flag === 'boolean' ? flag : 'not specified'}` }],
      code: [`const configurationChangeItem = TokenConfigurationChangeItem.MintingAllowChoosingDestinationItem(${typeof flag === 'boolean' ? flag : "'<allowChoosingDestination>'"});`],
      imports: ['TokenConfigurationChangeItem'],
    };
  }
  if (type === 'max_supply' || preview) {
    const value = inputs.configValue;
    const supply = preview || blank(value) ? null : toU64(value, 'Max supply');
    const source = value instanceof Placeholder ? jsLiteral(value) : blank(value) ? 'null' : jsLiteral(value);
    return {
      options: { configurationChangeItem: preview ? null : sdk.TokenConfigurationChangeItem.MaxSupplyItem(supply) },
      rows: [{ label: 'Configuration change', value: blank(value) ? 'Remove the maximum supply (no limit)' : `Set the maximum supply to ${value} tokens` }],
      code: [`const configurationChangeItem = TokenConfigurationChangeItem.MaxSupplyItem(${source});`],
      imports: ['TokenConfigurationChangeItem'],
    };
  }
  throw new Error('Select a token configuration change');
}

export const TOKEN_TRANSITIONS = {
  tokenTransfer: {
    method: 'transfer', signerAs: 'senderId', inputs: [amount('Amount to transfer'), RECIPIENT],
    effect: 'Moves the tokens from the sender identity to the recipient. Only the recipient can send them back.',
  },
  tokenMint: {
    method: 'mint', signerAs: 'identityId',
    inputs: [amount('Amount to mint'), { name: 'recipientId', kind: 'optionalId', label: 'Issued to identity' }],
    effect: 'Creates new tokens and increases the total supply. Without a recipient they go to the destination set in the token configuration.',
  },
  tokenBurn: {
    method: 'burn', signerAs: 'identityId', inputs: [amount('Amount to burn')],
    effect: 'Irreversible: permanently destroys these tokens from the sender identity\'s balance.',
  },
  tokenFreeze: {
    method: 'freeze', signerAs: 'authorityId', inputs: [{ ...FROZEN, label: 'Identity to freeze' }],
    effect: 'Freezes that identity\'s balance of this token: it cannot transfer the token until it is unfrozen.',
  },
  tokenUnfreeze: {
    method: 'unfreeze', signerAs: 'authorityId', inputs: [{ ...FROZEN, label: 'Identity to unfreeze' }],
    effect: 'Unfreezes that identity\'s balance of this token: it can transfer the token again.',
  },
  tokenDestroyFrozen: {
    method: 'destroyFrozen', signerAs: 'authorityId', inputs: [{ ...FROZEN, label: 'Frozen identity' }],
    effect: 'Irreversible: permanently destroys ALL of that frozen identity\'s tokens.',
  },
  tokenSetPriceForDirectPurchase: {
    method: 'setPrice', signerAs: 'authorityId',
    inputs: [{ name: 'price', kind: 'nullableCredits', label: 'Price per token', unit: CREDITS }],
    effect: 'Sets the price anyone can buy this token for directly. With no price, direct purchase is turned off.',
  },
  tokenDirectPurchase: {
    method: 'directPurchase', signerAs: 'buyerId', note: false,
    inputs: [amount('Amount to purchase'), { name: 'maxTotalCost', kind: 'credits', label: 'Maximum total cost', unit: CREDITS }],
    effect: 'Buys the tokens at the configured price, paid in credits from the buyer identity. Fails if the cost is above the maximum.',
  },
  tokenClaim: {
    method: 'claim', signerAs: 'identityId', inputs: [{ name: 'distributionType', kind: 'choice', label: 'Distribution type' }],
    effect: 'Claims the tokens this identity is owed from that distribution. A claim cannot be undone.',
  },
  tokenEmergencyAction: {
    method: 'emergencyAction', signerAs: 'authorityId', inputs: [{ name: 'action', kind: 'choice', label: 'Emergency action' }],
    effect: 'pause stops every transfer of this token for all holders until it is resumed; resume lifts the pause.',
  },
  tokenConfigUpdate: {
    method: 'configUpdate', signerAs: 'identityId', build: configurationChange,
    effect: 'Changes the token\'s configuration for every holder.',
  },
};

export const adapters = Object.fromEntries(Object.entries(TOKEN_TRANSITIONS).map(([name, row]) => [name, tokenAdapter(row)]));
