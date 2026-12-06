import { eq, sql } from 'drizzle-orm';
import type { ActorContext } from '$lib/server/access';
import type { Tx } from '$lib/server/db';
import { groceryLines, purchaseAllocations } from '$lib/server/db/schema';
import { createLot, insertEvent } from '$lib/server/inventory';
import { selectStockIngredient } from '$lib/server/stock-ingredient';
import { Dec } from '$lib/shared/decimal';
import { normalizeUnitInput } from '$lib/shared/units';
import { AppError } from '$lib/server/errors';
import { ingredientNameError, validateIngredientName } from '$lib/server/ingredients';

/** Stock one checklist item in the transaction that holds the household lock. */
export async function purchaseChecklistItem(
	tx: Tx,
	ctx: ActorContext,
	item: typeof groceryLines.$inferSelect,
	input: { operationId: string; pantryName?: string; pantryUnit?: string }
) {
	const quantity = Dec.from(item.targetAmount ?? 1);
	const requestedUnit = item.unit?.trim();
	const unit = requestedUnit
		? (normalizeUnitInput(requestedUnit) ?? normalizeUnitInput(input.pantryUnit ?? ''))
		: 'piece';
	if (!unit) throw new AppError(400, 'Choose a pantry unit for this item');
	const lineUnit = requestedUnit ? unit : null;
	const pantryName =
		!item.ingredientId && ingredientNameError(item.name)
			? validateIngredientName(input.pantryName ?? '')
			: item.name;
	// The line's category is the household's aisle, never a new identity's pantry category.
	const { ingredientId, name } = await selectStockIngredient(
		tx,
		ctx.userId,
		{ ingredientId: item.ingredientId, newIngredientName: pantryName },
		item.ingredientId,
		'whole-name'
	);
	const eventId = await insertEvent(tx, {
		householdId: ctx.householdId,
		kind: 'purchase',
		actorUserId: ctx.userId,
		actorName: ctx.actorName,
		operationId: input.operationId,
		groceryListId: item.listId,
		summary: `Bought ${quantity.toHuman()} ${unit} of ${name}`,
		details: {
			lineId: item.id,
			lineName: item.name,
			ingredientId,
			name,
			quantity: quantity.toString(),
			unit,
			credited: quantity.toString(),
			lineUnit,
			location: '',
			expiresOn: null
		}
	});
	await createLot(tx, {
		eventId,
		householdId: ctx.householdId,
		ingredientId,
		quantity,
		unit,
		location: '',
		expiresOn: null,
		note: ''
	});
	await tx
		.insert(purchaseAllocations)
		.values({ eventId, lineId: item.id, amount: quantity.toDb() });
	await tx
		.update(groceryLines)
		.set({
			ingredientId,
			unit: lineUnit,
			purchasedAmount: quantity.toDb(),
			status: 'purchased',
			revision: item.revision + 1,
			updatedAt: sql`now()`
		})
		.where(eq(groceryLines.id, item.id));
	return eventId;
}
