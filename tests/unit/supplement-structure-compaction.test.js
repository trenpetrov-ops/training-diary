import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
    selectSupplementStructureCheckpoint
} = require('../../functions/supplement-structure.js');

describe('supplement structure compaction', () => {
    it('uses only a checkpoint that covers the oldest contiguous prefix', () => {
        const operations = [
            { id: 'doc-a', operationId: 'a', updatedAt: 1000 },
            { id: 'doc-b', operationId: 'b', updatedAt: 2000 }
        ];
        const incomplete = {
            id: 'incomplete',
            kind: 'structure-checkpoint-v3',
            checkpointMode: 'safe-prefix-v4',
            baseGeneration: 2,
            includedOperationIds: ['a'],
            prefixOperationIds: ['a'],
            replayState: {},
            plan: { supplements: [{ id: 'a' }] },
            updatedAt: 2000
        };
        const complete = {
            id: 'complete',
            kind: 'structure-checkpoint-v3',
            checkpointMode: 'safe-prefix-v4',
            baseGeneration: 2,
            includedOperationIds: ['a', 'b'],
            prefixOperationIds: ['a', 'b'],
            replayState: {},
            plan: { supplements: [{ id: 'a' }, { id: 'b' }] },
            updatedAt: 1000
        };

        const result = selectSupplementStructureCheckpoint({
            operations,
            checkpoints: [incomplete, complete],
            baseGeneration: 2,
            minimumOperationCount: 2
        });

        expect(result.checkpoint.id).toBe('complete');
        expect(result.operationIds).toEqual(['a', 'b']);
    });

    it('refuses a checkpoint from an older compacted generation', () => {
        const result = selectSupplementStructureCheckpoint({
            operations: [{ operationId: 'a' }],
            checkpoints: [{
                id: 'old',
                kind: 'structure-checkpoint-v3',
                checkpointMode: 'safe-prefix-v4',
                baseGeneration: 1,
                includedOperationIds: ['a'],
                prefixOperationIds: ['a'],
                replayState: {},
                plan: { supplements: [] }
            }],
            baseGeneration: 2,
            minimumOperationCount: 1
        });

        expect(result).toBeNull();
    });

    it('selects a bounded prefix when more than 300 operations exist', () => {
        const operations = Array.from({ length: 301 }, (_, index) => ({
            id: `doc-${index}`,
            operationId: `op-${String(index).padStart(3, '0')}`,
            updatedAt: index + 1
        }));
        const prefixOperationIds = operations
            .slice(0, 120)
            .map((operation) => operation.operationId);

        const result = selectSupplementStructureCheckpoint({
            operations,
            checkpoints: [{
                id: 'bounded-prefix',
                kind: 'structure-checkpoint-v3',
                checkpointMode: 'safe-prefix-v4',
                baseGeneration: 3,
                prefixOperationIds,
                includedOperationIds: prefixOperationIds,
                replayState: { conflicts: [] },
                plan: { supplements: [], data: [], doseMerges: [] }
            }],
            baseGeneration: 3,
            minimumOperationCount: 80
        });

        expect(result.operationIds).toHaveLength(120);
        expect(result.operationIds[0]).toBe('op-000');
        expect(result.operationIds.at(-1)).toBe('op-119');
    });

    it('rejects a checkpoint with a gap inside its prefix', () => {
        const operations = Array.from({ length: 4 }, (_, index) => ({
            operationId: `op-${index}`,
            updatedAt: index + 1
        }));

        const result = selectSupplementStructureCheckpoint({
            operations,
            checkpoints: [{
                kind: 'structure-checkpoint-v3',
                checkpointMode: 'safe-prefix-v4',
                baseGeneration: 1,
                prefixOperationIds: ['op-0', 'op-2'],
                replayState: {},
                plan: { supplements: [], data: [], doseMerges: [] }
            }],
            baseGeneration: 1,
            minimumOperationCount: 2
        });

        expect(result).toBeNull();
    });
});
