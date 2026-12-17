import { SDK_OPERATION_INDEX } from '../generated/sdk-operation-index.js';

// Query registry (pilot). Each entry only maps form values to the SDK call's
// arguments; everything else comes from elsewhere, stated once:
// - which SDK method runs, and its `*WithProof` sibling: the generated
//   operation index (api-definitions.json sdk_method + the installed SDK
//   declarations);
// - whether the query is offered and gets a proof toggle: SUPPORTED_QUERIES and
//   PROOF_CAPABLE, derived from the same index in definitions-data.js.
// callEvo() runs these before its switch, like the transition registry and
// utilityOperations.
//
// Entry shape:
//   args(values) -> array of SDK call arguments (values: inputs by name)
//   result?(raw) -> display conversion of the SDK result

const INDEX_BY_KEY = new Map(SDK_OPERATION_INDEX.map(operation => [operation.key, operation]));

// The wasm query deserializers reject explicit undefined (sent as null) for
// non-optional fields, so omit unset keys entirely.
function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

// Optional `unknown[]` bound: unset stays undefined; a JSON string (from the
// playground or extra args) is parsed; anything else must be an array.
function optionalValueArray(value, label) {
  if (value === undefined || value === null || value === '') return undefined;
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      throw new Error(`${label} must be a JSON array`);
    }
  }
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array, e.g. ["dash"]`);
  return parsed;
}

export const queryOperations = Object.freeze({
  // VotePollsByDocumentTypeQuery
  getContestedResources: {
    args: values => [compact({
      dataContractId: values.dataContractId || values.contractId,
      documentTypeName: values.documentTypeName,
      indexName: values.indexName,
      startIndexValues: optionalValueArray(values.startIndexValues, 'Start index values'),
      endIndexValues: optionalValueArray(values.endIndexValues, 'End index values'),
      startAtValue: values.startAtValue ?? undefined,
      limit: values.limit ?? undefined,
      orderAscending: values.orderAscending ?? undefined,
    })],
  },
  getDecisionProposalPollId: {
    args: values => [values.proposalId],
  },
});

export function getQueryOperation(operationKey) {
  return Object.hasOwn(queryOperations, operationKey) ? queryOperations[operationKey] : null;
}

// The SDK method path a registered query calls, honouring the proof toggle.
export function resolveQueryMethod(operationKey, useProof) {
  const indexed = INDEX_BY_KEY.get(operationKey);
  if (!indexed) throw new Error(`Operation ${operationKey} is missing from the SDK operation index; run yarn generate`);
  return useProof && indexed.proofMethod ? indexed.proofMethod : indexed.sdkMethod;
}

export async function executeQueryOperation(operationKey, values, client, useProof) {
  const operation = getQueryOperation(operationKey);
  if (!operation) return { handled: false, result: undefined };
  const path = resolveQueryMethod(operationKey, useProof).split('.');
  const method = path.pop();
  const facade = path.reduce((node, part) => node?.[part], client);
  if (typeof facade?.[method] !== 'function') {
    throw new Error(`SDK method ${[...path, method].join('.')} is not available in this SDK build`);
  }
  const raw = await facade[method](...operation.args(values));
  return { handled: true, result: operation.result ? operation.result(raw) : raw };
}
