import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbOrTx, Tx } from '$lib/server/db';
import { groceryBatches, groceryLists, type inventoryEvents } from '$lib/server/db/schema';
import { AppError } from '$lib/server/errors';
import { Dec } from '$lib/shared/decimal';
import { bumpList } from './index';

// Recipe batches belong to grocery trips created before household checklists.
const batchFields = {
	id: groceryBatches.id,
	listId: groceryBatches.listId,
	servings: groceryBatches.servings,
	fulfilledServings: groceryBatches.fulfilledServings
};

type Batch = Pick<typeof groceryBatches.$inferSelect, keyof typeof batchFields>;

function remainingServings(batch: Batch) {
	return Dec.max(Dec.zero, Dec.from(batch.servings).sub(Dec.from(batch.fulfilledServings)));
}

export async function listPlannedBatches(db: DbOrTx, householdId: string, recipeId: string) {
	const batches = await db
		.select({ ...batchFields, listName: groceryLists.name })
		.from(groceryBatches)
		.innerJoin(groceryLists, eq(groceryLists.id, groceryBatches.listId))
		.where(
			and(
				eq(groceryLists.householdId, householdId),
				eq(groceryBatches.recipeId, recipeId),
				eq(groceryBatches.status, 'planned'),
				inArray(groceryLists.status, ['draft', 'shopping'])
			)
		)
		.orderBy(asc(groceryBatches.createdAt));
	return batches.map((batch) => ({
		id: batch.id,
		listId: batch.listId,
		listName: batch.listName,
		servings: Dec.from(batch.servings).toString(),
		remainingServings: remainingServings(batch).toString()
	}));
}

async function setFulfilledServings(tx: Tx, batch: Batch, fulfilled: Dec) {
	await tx
		.update(groceryBatches)
		.set({
			fulfilledServings: fulfilled.toDb(),
			status: fulfilled.gte(Dec.from(batch.servings)) ? 'fulfilled' : 'planned'
		})
		.where(eq(groceryBatches.id, batch.id));
}

export async function fulfillPlannedBatch(
	tx: Tx,
	householdId: string,
	input: { recipeId: string; batchId: string | null; servings: Dec }
) {
	if (!input.batchId) return null;
	const [batch] = await tx
		.select(batchFields)
		.from(groceryBatches)
		.innerJoin(groceryLists, eq(groceryLists.id, groceryBatches.listId))
		.where(
			and(
				eq(groceryBatches.id, input.batchId),
				eq(groceryBatches.recipeId, input.recipeId),
				eq(groceryLists.householdId, householdId)
			)
		)
		.for('update', { of: groceryBatches });
	if (!batch) throw new AppError(404, 'Planned batch not found');
	const plannedServingsFulfilled = Dec.min(remainingServings(batch), input.servings);
	await setFulfilledServings(
		tx,
		batch,
		Dec.from(batch.fulfilledServings).add(plannedServingsFulfilled)
	);
	await bumpList(tx, batch.listId);
	return {
		batchId: batch.id,
		plannedServingsFulfilled,
		unplannedServings: input.servings.sub(plannedServingsFulfilled)
	};
}

export async function restorePlannedBatch(
	tx: Tx,
	event: Pick<typeof inventoryEvents.$inferSelect, 'kind' | 'batchId' | 'plannedServingsFulfilled'>
) {
	if (event.kind !== 'cook' || !event.batchId || !event.plannedServingsFulfilled) return null;
	const restore = Dec.from(event.plannedServingsFulfilled);
	if (!restore.isPositive()) return null;
	const [batch] = await tx
		.select(batchFields)
		.from(groceryBatches)
		.where(eq(groceryBatches.id, event.batchId))
		.for('update');
	if (!batch) return null;
	await setFulfilledServings(
		tx,
		batch,
		Dec.max(Dec.zero, Dec.from(batch.fulfilledServings).sub(restore))
	);
	return batch.listId;
}
