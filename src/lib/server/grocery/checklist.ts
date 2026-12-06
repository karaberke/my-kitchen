import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { assertMember, memberRowOf, revisionsOf, type ActorContext } from '$lib/server/access';
import { db, type Tx } from '$lib/server/db';
import {
	groceryLines,
	groceryLists,
	householdMembers,
	households,
	inventoryEvents,
	purchaseAllocations
} from '$lib/server/db/schema';
import { AppError, forbidden, notFound } from '$lib/server/errors';
import { bumpHouseholdRevisions, lockHousehold } from '$lib/server/inventory';
import { runOperation, withTransaction } from '$lib/server/operations';
import { ingredientNameError, validateIngredientName } from '$lib/server/ingredients';
import { undoLockedEvent } from '$lib/server/undo';
import type { Dec } from '$lib/shared/decimal';
import { parseGroceryEntry } from '$lib/shared/ingredient-line';
import type { GroceryCategory } from '$lib/shared/grocery-categories';
import { GROCERY_LINE_NAME_MAX } from '$lib/shared/text';
import { isUnitId, normalizeUnitInput } from '$lib/shared/units';
import { aisleInput, chooseAisle, classifyAisle, shownAisles } from './aisles';
import { purchaseChecklistItem } from './shopping';
import { match as isUuid } from '../../../params/uuid';

/** Called with the household locked so the list and its original contents appear together. */
async function ensureChecklist(tx: Tx, ctx: ActorContext) {
	const [existing] = await tx
		.select({ id: groceryLists.id })
		.from(groceryLists)
		.where(
			and(eq(groceryLists.householdId, ctx.householdId), eq(groceryLists.status, 'checklist'))
		);
	if (existing) return existing.id;
	const [list] = await tx
		.insert(groceryLists)
		.values({
			householdId: ctx.householdId,
			name: 'Grocery list',
			status: 'checklist',
			createdBy: ctx.userId
		})
		.returning({ id: groceryLists.id });
	// Historical lines own purchase allocations and recipe sources. Copy the displayed
	// items so checking or removing them cannot change a previous trip or its undo.
	await tx.execute(sql`
		insert into ${groceryLines}
			(list_id, kind, name, ingredient_id, category, unit, target_amount, created_at, position)
		select ${list.id}, 'manual', line.name, line.ingredient_id, line.category, nullif(btrim(line.unit), ''),
			case when trip.status = 'shopping' and line.target_amount is not null
				then greatest(0, line.target_amount - line.purchased_amount)
				else coalesce(line.target_amount, nullif(line.demand_amount, 0)) end,
			line.created_at, line.position
		from ${groceryLines} as line
		join ${groceryLists} as trip on trip.id = line.list_id
		where trip.household_id = ${ctx.householdId} and trip.status in ('draft', 'shopping')
			and line.status = 'pending' and (line.target_amount is null or line.target_amount > line.purchased_amount)
	`);
	return list.id;
}

async function readChecklist(ctx: ActorContext) {
	const rows = await db
		.select({
			listId: groceryLists.id,
			pantryRevision: households.pantryRevision,
			groceryRevision: households.groceryRevision,
			planRevision: households.planRevision,
			item: {
				id: groceryLines.id,
				name: groceryLines.name,
				ingredientId: groceryLines.ingredientId,
				category: groceryLines.category,
				status: groceryLines.status,
				quantity: groceryLines.targetAmount,
				unit: groceryLines.unit,
				revision: groceryLines.revision
			}
		})
		.from(householdMembers)
		.innerJoin(households, eq(households.id, householdMembers.householdId))
		.leftJoin(
			groceryLists,
			and(eq(groceryLists.householdId, households.id), eq(groceryLists.status, 'checklist'))
		)
		.leftJoin(
			groceryLines,
			and(eq(groceryLines.listId, groceryLists.id), isNull(groceryLines.removedAt))
		)
		.where(memberRowOf(ctx.householdId, ctx.userId))
		.orderBy(asc(groceryLines.createdAt), asc(groceryLines.position), asc(groceryLines.id));
	const household = rows[0];
	if (!household) throw forbidden('You are not a member of this household');
	const lines = rows.flatMap(({ item }) => (item ? [item] : []));
	const aisles = await shownAisles(db, ctx.householdId, lines);
	return {
		listId: household.listId,
		revisions: revisionsOf(household),
		items: lines.map((item, i) => {
			const { status, ingredientId, ...fields } = item;
			const requestedUnit = item.unit?.trim() || null;
			const unit = requestedUnit && normalizeUnitInput(requestedUnit);
			return {
				...fields,
				category: aisles[i],
				unit: unit ?? requestedUnit,
				checked: status === 'purchased',
				needsPantryName: !ingredientId && !!ingredientNameError(item.name),
				needsPantryUnit: requestedUnit !== null && unit === null
			};
		})
	};
}

export async function getChecklist(ctx: ActorContext) {
	const current = await readChecklist(ctx);
	if (current.listId) return current;
	await withTransaction(async (tx) => {
		await lockHousehold(tx, ctx.householdId, {}, ctx.userId);
		await ensureChecklist(tx, ctx);
	});
	return readChecklist(ctx);
}

export type ChecklistItem = Awaited<ReturnType<typeof getChecklist>>['items'][number];

interface AddItemInput {
	name: string;
	quantity?: Dec | null;
	unit?: string | null;
	operationId: string;
}

function checklistMeasure(quantity: Dec | null, unit: string | null, existingUnit?: string | null) {
	if (quantity && !quantity.isPositive()) throw new AppError(400, 'Enter a positive quantity');
	if (unit && unit !== existingUnit?.trim() && !isUnitId(unit))
		throw new AppError(400, 'Choose a unit');
	return { targetAmount: quantity?.toDb() ?? null, unit };
}

export async function addChecklistItem(ctx: ActorContext, input: AddItemInput) {
	if (input.name.length > GROCERY_LINE_NAME_MAX)
		throw new AppError(400, `Use ${GROCERY_LINE_NAME_MAX} characters or fewer`);
	const enteredUnit = input.unit?.trim() || null;
	const typed = !input.quantity && !enteredUnit ? parseGroceryEntry(input.name) : null;
	const name = validateIngredientName(typed?.name ?? input.name);
	const quantity = input.quantity ?? typed?.amount ?? null;
	const measure = checklistMeasure(quantity, enteredUnit ?? typed?.unit ?? null);
	await assertMember(db, ctx.householdId, ctx.userId);
	return runOperation(
		{
			operationId: input.operationId,
			userId: ctx.userId,
			kind: 'grocery_add_item',
			payload: {
				householdId: ctx.householdId,
				name,
				quantity: quantity?.toString() ?? null,
				unit: measure.unit
			}
		},
		async (tx) => {
			await lockHousehold(tx, ctx.householdId, { grocery: true }, ctx.userId);
			const listId = await ensureChecklist(tx, ctx);
			const category = await classifyAisle(tx, ctx.householdId, name);
			const [item] = await tx
				.insert(groceryLines)
				.values({ listId, kind: 'manual', name, category, ...measure })
				.returning({ itemId: groceryLines.id });
			return item;
		}
	);
}

type ItemRevision = { itemId: string; expectedRevision: number };

async function currentItem(tx: Tx, householdId: string, itemId: string) {
	if (!isUuid(itemId)) throw notFound('Grocery item not found');
	const [item] = await tx
		.select({ line: groceryLines })
		.from(groceryLines)
		.innerJoin(groceryLists, eq(groceryLists.id, groceryLines.listId))
		.where(
			and(
				eq(groceryLines.id, itemId),
				eq(groceryLists.householdId, householdId),
				eq(groceryLists.status, 'checklist'),
				isNull(groceryLines.removedAt)
			)
		);
	if (!item) throw notFound('Grocery item not found');
	return item.line;
}

function checkRevision(revision: number, expected: number) {
	if (revision !== expected)
		throw new AppError(409, 'This item changed. Refresh the list and try again.');
}

export async function editChecklistItem(
	ctx: ActorContext,
	input: ItemRevision & {
		name: string;
		quantity?: Dec | null;
		unit?: string | null;
		category?: string | null;
	}
) {
	const chosen = aisleInput(input.category);
	return withTransaction(async (tx) => {
		await lockHousehold(tx, ctx.householdId, { grocery: true }, ctx.userId);
		const item = await currentItem(tx, ctx.householdId, input.itemId);
		checkRevision(item.revision, input.expectedRevision);
		if (item.status !== 'pending') throw new AppError(409, 'Uncheck this item before editing it');
		const name = input.name === item.name ? item.name : validateIngredientName(input.name);
		const measure = checklistMeasure(input.quantity ?? null, input.unit?.trim() || null, item.unit);
		let category: GroceryCategory | undefined;
		if (chosen && chosen !== (await classifyAisle(tx, ctx.householdId, item.name, item.category))) {
			category = chosen;
			await chooseAisle(tx, ctx.householdId, item, name, chosen);
		} else if (name !== item.name) {
			category = await classifyAisle(tx, ctx.householdId, name);
		}
		await tx
			.update(groceryLines)
			.set({
				name,
				ingredientId: name === item.name ? item.ingredientId : null,
				category,
				...measure,
				revision: item.revision + 1,
				updatedAt: sql`now()`
			})
			.where(eq(groceryLines.id, item.id));
	});
}

export async function checkChecklistItem(
	ctx: ActorContext,
	input: ItemRevision & {
		checked: boolean;
		operationId: string;
		pantryName?: string;
		pantryUnit?: string;
	}
) {
	await assertMember(db, ctx.householdId, ctx.userId);
	const { operationId, ...change } = input;
	return runOperation(
		{
			operationId,
			userId: ctx.userId,
			kind: 'grocery_check_item',
			payload: { householdId: ctx.householdId, ...change }
		},
		async (tx) => {
			await lockHousehold(tx, ctx.householdId, {}, ctx.userId);
			const item = await currentItem(tx, ctx.householdId, input.itemId);
			if ((item.status === 'purchased') === input.checked) return { eventId: null };
			checkRevision(item.revision, input.expectedRevision);
			if (input.checked) {
				const eventId = await purchaseChecklistItem(tx, ctx, item, input);
				await bumpHouseholdRevisions(tx, ctx.householdId, { pantry: true, grocery: true });
				return { eventId };
			}
			const [purchase] = await tx
				.select({ eventId: inventoryEvents.id })
				.from(purchaseAllocations)
				.innerJoin(inventoryEvents, eq(inventoryEvents.id, purchaseAllocations.eventId))
				.where(
					and(
						eq(purchaseAllocations.lineId, item.id),
						eq(inventoryEvents.kind, 'purchase'),
						isNull(inventoryEvents.reversedByEventId)
					)
				);
			if (!purchase) throw new AppError(409, 'The purchase for this item could not be found');
			const { undoEventId } = await undoLockedEvent(tx, ctx, {
				operationId,
				eventId: purchase.eventId
			});
			return { eventId: undoEventId };
		}
	);
}

export async function removeChecklistItem(ctx: ActorContext, input: ItemRevision) {
	return withTransaction(async (tx) => {
		await lockHousehold(tx, ctx.householdId, { grocery: true }, ctx.userId);
		const item = await currentItem(tx, ctx.householdId, input.itemId);
		checkRevision(item.revision, input.expectedRevision);
		await tx
			.update(groceryLines)
			.set({ removedAt: sql`now()` })
			.where(eq(groceryLines.id, item.id));
	});
}

export async function removeCheckedItems(
	ctx: ActorContext,
	input: { expectedRevision: number; operationId: string }
) {
	await assertMember(db, ctx.householdId, ctx.userId);
	return runOperation(
		{
			operationId: input.operationId,
			userId: ctx.userId,
			kind: 'grocery_remove_checked',
			payload: { householdId: ctx.householdId, expectedRevision: input.expectedRevision }
		},
		async (tx) => {
			const { groceryRevision } = await lockHousehold(tx, ctx.householdId, {}, ctx.userId);
			if (groceryRevision !== input.expectedRevision)
				throw new AppError(
					409,
					'The grocery list changed. Review the checked items and try again.'
				);
			const result = await tx
				.update(groceryLines)
				.set({ removedAt: sql`now()` })
				.from(groceryLists)
				.where(
					and(
						eq(groceryLines.listId, groceryLists.id),
						eq(groceryLists.householdId, ctx.householdId),
						eq(groceryLists.status, 'checklist'),
						eq(groceryLines.status, 'purchased'),
						isNull(groceryLines.removedAt)
					)
				);
			if (result.count) await bumpHouseholdRevisions(tx, ctx.householdId, { grocery: true });
			return { removed: result.count };
		}
	);
}
