'use strict';

function normalizeIdList(value) {
  return Array.from(new Set(
    (Array.isArray(value) ? value : [])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
  )).sort();
}

function normalizeOrderedIdList(value) {
  const seen = new Set();
  const output = [];
  (Array.isArray(value) ? value : []).forEach((item) => {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    output.push(id);
  });
  return output;
}

function operationId(entry) {
  return String(entry?.operationId || entry?.id || '').trim();
}

function operationScore(entry) {
  const serverMs = typeof entry?.updatedAt?.toMillis === 'function'
    ? entry.updatedAt.toMillis()
    : Number(entry?.updatedAt || 0);
  const clientMs = Number(entry?.clientUpdatedAt || 0);
  return serverMs || clientMs || 0;
}

function sortOperations(operations) {
  return (Array.isArray(operations) ? operations : [])
    .filter((entry) => operationId(entry))
    .slice()
    .sort((left, right) => {
      const scoreDifference = operationScore(left) - operationScore(right);
      if (scoreDifference) return scoreDifference;
      return operationId(left).localeCompare(operationId(right));
    });
}

function checkpointScore(entry) {
  const serverMs = typeof entry?.updatedAt?.toMillis === 'function'
    ? entry.updatedAt.toMillis()
    : Number(entry?.updatedAt || 0);
  const clientMs = Number(entry?.clientUpdatedAt || 0);
  return serverMs || clientMs || 0;
}

function selectSupplementStructureCheckpoint({
  operations = [],
  checkpoints = [],
  baseGeneration = 0,
  minimumOperationCount = 80
} = {}) {
  const orderedOperations = sortOperations(operations);
  if (orderedOperations.length < minimumOperationCount) return null;

  const candidates = checkpoints
    .filter((entry) => entry?.kind === 'structure-checkpoint-v3')
    .filter((entry) => entry?.checkpointMode === 'safe-prefix-v4')
    .filter((entry) => Number(entry.baseGeneration || 0) === Number(baseGeneration || 0))
    .filter((entry) => entry.plan && typeof entry.plan === 'object')
    .filter((entry) => entry.replayState && typeof entry.replayState === 'object')
    .filter((entry) => {
      const prefixIds = normalizeOrderedIdList(entry.prefixOperationIds);
      if (prefixIds.length < minimumOperationCount) return false;
      const expectedIds = orderedOperations
        .slice(0, prefixIds.length)
        .map(operationId);
      return (
        expectedIds.length === prefixIds.length
        && expectedIds.every((id, index) => id === prefixIds[index])
      );
    })
    .sort((left, right) => {
      const scoreDifference = checkpointScore(right) - checkpointScore(left);
      if (scoreDifference) return scoreDifference;
      return String(right.id || '').localeCompare(String(left.id || ''));
    });

  if (!candidates.length) return null;
  const operationIds = normalizeOrderedIdList(candidates[0].prefixOperationIds);
  return {
    checkpoint: candidates[0],
    operationIds,
    operationIdSet: new Set(operationIds)
  };
}

module.exports = {
  normalizeIdList,
  normalizeOrderedIdList,
  selectSupplementStructureCheckpoint
};
