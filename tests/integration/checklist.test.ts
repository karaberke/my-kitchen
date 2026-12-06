import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '$lib/server/db';
import {
	groceryLines,
	groceryLists,
	ingredients,
	inventoryEvents,
	inventoryMovements,
	purchaseAllocations,
	stockLots
} from '$lib/server/db/schema';
import {
	addChecklistItem,
	checkChecklistItem,
	editChecklistItem,
	getChecklist,
	removeCheckedItems,
	removeChecklistItem
} from '$lib/server/grocery/checklist';
import { wasteLot } from '$lib/server/pantry';
import { undoEvent } from '$lib/server/undo';
import { createUser, d, joinHousehold, opId, resetDb } from './helpers';

describe('household grocery checklist', () => {
	beforeEach(resetDb);

	it('assigns catalog aisles on entry and classifies existing pending items', async () => {
		const alice = await createUser('Alice');
		const [legacy] = await db
			.insert(groceryLists)
			.values({ householdId: alice.householdId, name: 'Old list', status: 'draft' })
			.returning({ id: groceryLists.id });
		await db.insert(groceryLines).values([
			{ listId: legacy.id, kind: 'manual', name: 'kitchen roll', category: 'Other' },
			{ listId: legacy.id, kind: 'manual', name: 'Bread', category: 'Frozen' }
		]);
		for (const name of ['2 lemons', 'canned tomatoes', 'frozen peas', 'peas, canned', 'Zindle']) {
			await addChecklistItem(alice.ctx, { name, operationId: opId() });
		}
		const { items } = await getChecklist(alice.ctx);
		expect(Object.fromEntries(items.map((item) => [item.name, item.category]))).toEqual({
			'kitchen roll': 'Household',
			Bread: 'Frozen',
			lemons: 'Produce',
			'canned tomatoes': 'Pantry',
			'frozen peas': 'Frozen',
			'peas, canned': 'Other',
			Zindle: 'Other'
		});
		expect(items.find((item) => item.name === 'lemons')?.quantity).toBe(d(2).toDb());
	});

	it.each([
		['milk (powder)', 'Other', 'milk (powder)', false],
		['milk, powdered', 'Other', 'milk, powdered', false],
		['whole milk', 'Dairy & eggs', 'milk', true]
	])(
		'uses the complete name of %s for both its aisle and purchase',
		async (name, aisle, pantryName, catalog) => {
			const alice = await createUser('Alice');
			const {
				result: { itemId }
			} = await addChecklistItem(alice.ctx, { name, operationId: opId() });
			const [item] = (await getChecklist(alice.ctx)).items;
			expect(item.category).toBe(aisle);
			await checkChecklistItem(alice.ctx, {
				itemId,
				expectedRevision: item.revision,
				checked: true,
				operationId: opId()
			});
			const lots = await db
				.select({ name: ingredients.name, owner: ingredients.ownerUserId })
				.from(stockLots)
				.innerJoin(ingredients, eq(ingredients.id, stockLots.ingredientId));
			expect(lots).toEqual([{ name: pantryName, owner: catalog ? null : alice.id }]);
		}
	);

	it('remembers a corrected aisle for the household and reclassifies an unrelated rename', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const shared = await joinHousehold(bob, alice);
		const first = await addChecklistItem(alice.ctx, { name: 'Bread', operationId: opId() });
		await addChecklistItem(shared, { name: 'BREAD', operationId: opId() });
		await editChecklistItem(shared, {
			itemId: first.result.itemId,
			expectedRevision: 1,
			name: 'Bread',
			category: 'Other'
		});
		const { items } = await getChecklist(alice.ctx);
		expect(items.map((item) => item.category)).toEqual(['Other', 'Other']);
		const duplicate = items.find((item) => item.id !== first.result.itemId)!;
		await expect(
			editChecklistItem(shared, { itemId: duplicate.id, expectedRevision: 1, name: 'Rolls' })
		).rejects.toMatchObject({ status: 409 });
		for (const item of items) {
			await removeChecklistItem(alice.ctx, { itemId: item.id, expectedRevision: item.revision });
		}
		const next = await addChecklistItem(alice.ctx, { name: 'bread', operationId: opId() });
		expect((await getChecklist(shared)).items).toMatchObject([{ category: 'Other' }]);
		await addChecklistItem(bob.ctx, { name: 'bread', operationId: opId() });
		expect((await getChecklist(bob.ctx)).items).toMatchObject([{ category: 'Bakery' }]);
		await editChecklistItem(shared, {
			itemId: next.result.itemId,
			expectedRevision: 1,
			name: 'canned tomatoes',
			category: 'Other'
		});
		expect((await getChecklist(alice.ctx)).items).toMatchObject([{ category: 'Pantry' }]);
	});

	it('keeps a shopping aisle correction separate from the pantry ingredient created at purchase', async () => {
		const alice = await createUser('Alice');
		const { result } = await addChecklistItem(alice.ctx, { name: 'Zindle', operationId: opId() });
		await editChecklistItem(alice.ctx, {
			itemId: result.itemId,
			expectedRevision: 1,
			name: 'Zindle',
			category: 'Beverages'
		});
		const [item] = (await getChecklist(alice.ctx)).items;
		await checkChecklistItem(alice.ctx, {
			itemId: item.id,
			expectedRevision: item.revision,
			checked: true,
			operationId: opId()
		});
		const [lot] = await db
			.select({ category: ingredients.category })
			.from(stockLots)
			.innerJoin(ingredients, eq(ingredients.id, stockLots.ingredientId))
			.where(eq(stockLots.householdId, alice.householdId));
		expect(lot.category).toBe('Other');
		expect((await getChecklist(alice.ctx)).items).toMatchObject([
			{ category: 'Beverages', checked: true }
		]);
		const duplicate = await addChecklistItem(alice.ctx, { name: 'Zindle', operationId: opId() });
		await editChecklistItem(alice.ctx, {
			itemId: duplicate.result.itemId,
			expectedRevision: 1,
			name: 'Zindle',
			category: 'Household'
		});
		const checked = (await getChecklist(alice.ctx)).items.find((line) => line.id === item.id)!;
		await checkChecklistItem(alice.ctx, {
			itemId: item.id,
			expectedRevision: checked.revision,
			checked: false,
			operationId: opId()
		});
		expect((await getChecklist(alice.ctx)).items).toMatchObject([
			{ category: 'Household', checked: false },
			{ category: 'Household', checked: false }
		]);
	});

	it('clears the checked items from the current list, preserving purchases and protecting later checks', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		async function add(ctx: typeof alice.ctx, name: string) {
			return (await addChecklistItem(ctx, { name, operationId: opId() })).result.itemId;
		}
		function buy(ctx: typeof alice.ctx, itemId: string) {
			return checkChecklistItem(ctx, {
				itemId,
				checked: true,
				expectedRevision: 1,
				operationId: opId()
			});
		}
		const first = await add(alice.ctx, 'Apples');
		const second = await add(alice.ctx, 'Pears');
		const later = await add(alice.ctx, 'Milk');
		const other = await add(bob.ctx, 'Rice');
		const receipt = await buy(alice.ctx, first);
		await buy(bob.ctx, other);
		const stale = (await getChecklist(alice.ctx)).revisions.grocery;
		await buy(alice.ctx, second);
		await expect(
			removeCheckedItems(alice.ctx, { operationId: opId(), expectedRevision: stale })
		).rejects.toMatchObject({ status: 409 });
		const before = await getChecklist(alice.ctx);
		expect(before.items.filter((i) => i.checked)).toHaveLength(2);
		const clear = { operationId: opId(), expectedRevision: before.revisions.grocery };
		await buy(alice.ctx, first);
		await expect(
			removeCheckedItems({ ...bob.ctx, householdId: alice.householdId }, clear)
		).rejects.toMatchObject({ status: 403 });
		const results = await Promise.all([
			removeCheckedItems(alice.ctx, clear),
			removeCheckedItems(alice.ctx, clear)
		]);
		expect(results.map((r) => r.result.removed)).toEqual([2, 2]);
		expect(results.filter((r) => r.replayed)).toHaveLength(1);
		const after = await getChecklist(alice.ctx);
		expect(after.items.map((i) => i.id)).toEqual([later]);
		expect(after.revisions).toMatchObject({
			pantry: before.revisions.pantry,
			grocery: before.revisions.grocery + 1
		});
		expect(
			(
				await removeCheckedItems(alice.ctx, {
					expectedRevision: after.revisions.grocery,
					operationId: opId()
				})
			).result.removed
		).toBe(0);
		expect((await getChecklist(alice.ctx)).revisions).toEqual(after.revisions);
		expect((await getChecklist(bob.ctx)).items).toMatchObject([{ id: other, checked: true }]);
		expect(await db.select().from(stockLots).where(eq(stockLots.quantity, '1'))).toHaveLength(3);
		await buy(alice.ctx, later);
		expect((await removeCheckedItems(alice.ctx, clear)).replayed).toBe(true);
		expect((await getChecklist(alice.ctx)).items).toMatchObject([{ id: later, checked: true }]);
		await undoEvent(alice.ctx, { eventId: receipt.result.eventId!, operationId: opId() });
		expect((await getChecklist(alice.ctx)).items.map((i) => i.id)).toEqual([later]);
	});

	it('copies outstanding quantities from every open list exactly once across simultaneous first visits', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const member = await joinHousehold(bob, alice);
		const [draft, trip, complete] = await db
			.insert(groceryLists)
			.values([
				{ name: 'Birthday', householdId: alice.householdId, status: 'draft' },
				{ name: 'Market', householdId: alice.householdId, status: 'shopping' },
				{ name: 'Last week', householdId: alice.householdId, status: 'completed' }
			])
			.returning();
		const legacy = await db
			.insert(groceryLines)
			.values([
				{ listId: draft.id, kind: 'recipe', name: 'Basil', targetAmount: null, note: 'fresh' },
				{
					listId: trip.id,
					kind: 'manual',
					name: 'Rice',
					targetAmount: '500',
					purchasedAmount: '300',
					unit: 'g'
				},
				{ listId: trip.id, kind: 'manual', name: 'Already bought', status: 'purchased' },
				{ listId: draft.id, kind: 'manual', name: 'Already covered', targetAmount: '0' },
				{ listId: complete.id, kind: 'manual', name: 'Old trip' }
			])
			.returning();
		const [a, b] = await Promise.all([getChecklist(alice.ctx), getChecklist(member)]);
		expect(a.items).toEqual(b.items);
		expect(a.items.map((i) => [i.name, i.quantity && Number(i.quantity), i.unit]).sort()).toEqual([
			['Basil', null, null],
			['Rice', 200, 'g']
		]);
		expect(
			await db
				.select()
				.from(groceryLists)
				.where(
					and(eq(groceryLists.householdId, alice.householdId), eq(groceryLists.status, 'checklist'))
				)
		).toHaveLength(1);
		expect((await getChecklist(bob.ctx)).items).toEqual([]);
		await removeChecklistItem(alice.ctx, {
			itemId: a.items[0].id,
			expectedRevision: a.items[0].revision
		});
		expect((await getChecklist(alice.ctx)).items).toHaveLength(1);
		const [historical] = await db
			.select()
			.from(groceryLines)
			.where(eq(groceryLines.id, legacy[0].id));
		expect(historical.note).toBe('fresh');
	});

	it('keeps old labels and asks for a pantry name or unit only when it needs one', async () => {
		const alice = await createUser('Alice');
		const [trip] = await db
			.insert(groceryLists)
			.values({ name: 'Market', householdId: alice.householdId, status: 'draft' })
			.returning();
		const longName = 'A'.repeat(100);
		await db.insert(groceryLines).values([
			{ listId: trip.id, kind: 'manual', name: longName, unit: 'scoops', targetAmount: '2' },
			{ listId: trip.id, kind: 'manual', name: '!!!', unit: ' ' },
			{ listId: trip.id, kind: 'manual', name: 'Rice', unit: 'Grams', targetAmount: '400' }
		]);
		const { items } = await getChecklist(alice.ctx);
		expect(items).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: '!!!',
					unit: null,
					needsPantryName: true,
					needsPantryUnit: false
				}),
				expect.objectContaining({
					name: 'Rice',
					unit: 'g',
					needsPantryName: false,
					needsPantryUnit: false
				})
			])
		);
		const item = items.find((i) => i.name === longName)!;
		expect(item).toMatchObject({ needsPantryName: true, needsPantryUnit: true, unit: 'scoops' });
		const change = {
			operationId: opId(),
			checked: true,
			expectedRevision: item.revision,
			itemId: item.id
		};
		await expect(checkChecklistItem(alice.ctx, change)).rejects.toMatchObject({ status: 400 });
		await expect(
			checkChecklistItem(alice.ctx, { ...change, pantryUnit: 'cup' })
		).rejects.toMatchObject({ status: 400 });
		await checkChecklistItem(alice.ctx, { ...change, pantryName: 'Flour', pantryUnit: 'cup' });
		const after = (await getChecklist(alice.ctx)).items.find((i) => i.id === item.id)!;
		expect(after).toMatchObject({
			name: longName,
			unit: 'cup',
			needsPantryName: false,
			needsPantryUnit: false,
			checked: true
		});
		const [lot] = await db.select().from(stockLots);
		expect(lot.unit).toBe('cup');
		expect(Number(lot.quantity)).toBe(2);
	});

	it('stocks one lot across simultaneous checks, reverses it and keeps receipts after removing the item', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const member = await joinHousehold(bob, alice);
		const add = { name: '2 cans (400 g) chickpeas', operationId: opId() };
		const {
			result: { itemId }
		} = await addChecklistItem(alice.ctx, add);
		expect((await addChecklistItem(alice.ctx, add)).replayed).toBe(true);
		const {
			items: [item],
			revisions
		} = await getChecklist(member);
		expect(item).toMatchObject({ name: 'chickpeas', unit: 'g', checked: false });
		expect(Number(item.quantity)).toBe(800);
		const buy = { itemId, checked: true, expectedRevision: item.revision, operationId: opId() };
		await Promise.all([
			checkChecklistItem(alice.ctx, buy),
			checkChecklistItem(member, { ...buy, operationId: opId() })
		]);
		expect((await checkChecklistItem(alice.ctx, buy)).replayed).toBe(true);
		const [lot] = await db.select().from(stockLots);
		expect(Number(lot.quantity)).toBe(800);
		const movements = await db
			.select({ delta: inventoryMovements.delta, unit: inventoryMovements.unit })
			.from(inventoryMovements);
		expect(movements).toEqual([{ delta: d(800).toDb(), unit: 'g' }]);
		expect(
			await db.select().from(inventoryEvents).where(eq(inventoryEvents.kind, 'purchase'))
		).toHaveLength(1);
		const checkedList = await getChecklist(alice.ctx);
		expect(checkedList.revisions).toEqual({
			...revisions,
			grocery: revisions.grocery + 1,
			pantry: revisions.pantry + 1
		});
		const [checked] = checkedList.items;
		await checkChecklistItem(member, {
			...buy,
			checked: false,
			expectedRevision: checked.revision,
			operationId: opId()
		});
		expect(
			Number((await db.select().from(stockLots).where(eq(stockLots.id, lot.id)))[0].quantity)
		).toBe(0);
		const [again] = (await getChecklist(alice.ctx)).items;
		expect(again.checked).toBe(false);
		const second = await checkChecklistItem(member, {
			...buy,
			expectedRevision: again.revision,
			operationId: opId()
		});
		await removeChecklistItem(alice.ctx, { itemId, expectedRevision: again.revision + 1 });
		await undoEvent(member, { eventId: second.result.eventId!, operationId: opId() });
		expect((await getChecklist(alice.ctx)).items).toEqual([]);
		expect((await db.select().from(stockLots)).map((l) => Number(l.quantity))).toEqual([0, 0]);
		expect(
			await db.select().from(purchaseAllocations).where(eq(purchaseAllocations.lineId, itemId))
		).toHaveLength(4);
	});

	it('reflects a history undo in the checklist and rejects unchecking a purchase that has been used', async () => {
		const alice = await createUser('Alice');
		const {
			result: { itemId }
		} = await addChecklistItem(alice.ctx, { name: 'Milk', operationId: opId() });
		const [item] = (await getChecklist(alice.ctx)).items;
		expect(item).toMatchObject({ unit: null, quantity: null, needsPantryUnit: false });
		const check = { itemId, checked: true, expectedRevision: item.revision, operationId: opId() };
		const purchase = await checkChecklistItem(alice.ctx, check);
		await undoEvent(alice.ctx, { eventId: purchase.result.eventId!, operationId: opId() });
		const [reopened] = (await getChecklist(alice.ctx)).items;
		expect(reopened.checked).toBe(false);
		await expect(
			checkChecklistItem(alice.ctx, { ...check, operationId: opId() })
		).rejects.toMatchObject({ status: 409 });
		await checkChecklistItem(alice.ctx, {
			...check,
			operationId: opId(),
			expectedRevision: reopened.revision
		});
		const [lot] = await db.select().from(stockLots).where(eq(stockLots.quantity, '1'));
		const waste = await wasteLot(alice.ctx, {
			lotId: lot.id,
			quantity: d('0.5'),
			reason: 'Spill',
			operationId: opId()
		});
		await expect(
			checkChecklistItem(alice.ctx, {
				...check,
				checked: false,
				expectedRevision: reopened.revision + 1,
				operationId: opId()
			})
		).rejects.toMatchObject({ status: 409 });
		expect((await getChecklist(alice.ctx)).items[0].checked).toBe(true);
		expect(
			Number((await db.select().from(stockLots).where(eq(stockLots.id, lot.id)))[0].quantity)
		).toBe(0.5);
		const beforeUndo = (await getChecklist(alice.ctx)).revisions;
		await undoEvent(alice.ctx, { eventId: waste.result.eventId, operationId: opId() });
		expect((await getChecklist(alice.ctx)).revisions).toEqual({
			...beforeUndo,
			pantry: beforeUndo.pantry + 1
		});
	});

	it('edits pending items, keeping a linked ingredient until the name changes', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const member = await joinHousehold(bob, alice);
		const name = 'Family flour';
		const {
			result: { itemId }
		} = await addChecklistItem(alice.ctx, { name, operationId: opId() });
		await db
			.update(groceryLines)
			.set({ note: 'Prior grocery note' })
			.where(eq(groceryLines.id, itemId));
		const buy = { itemId, checked: true, expectedRevision: 1, operationId: opId() };
		await checkChecklistItem(alice.ctx, buy);
		const [originalLot] = await db.select().from(stockLots);
		const edit = {
			itemId,
			name,
			expectedRevision: 2,
			quantity: d(2),
			unit: 'kg'
		};
		await expect(editChecklistItem(member, edit)).rejects.toMatchObject({ status: 409 });
		await checkChecklistItem(member, {
			...buy,
			checked: false,
			expectedRevision: 2,
			operationId: opId()
		});
		await editChecklistItem(member, { ...edit, expectedRevision: 3 });
		await expect(
			editChecklistItem(alice.ctx, { ...edit, name: 'Stale name', expectedRevision: 3 })
		).rejects.toMatchObject({ status: 409 });
		const [item] = (await getChecklist(alice.ctx)).items;
		expect(item).toMatchObject({ name, unit: 'kg' });
		expect(Number(item.quantity)).toBe(2);
		const [line] = await db.select().from(groceryLines).where(eq(groceryLines.id, itemId));
		expect(line.ingredientId).toBe(originalLot.ingredientId);
		expect(line.note).toBe('Prior grocery note');
		await editChecklistItem(member, {
			...edit,
			expectedRevision: item.revision,
			name: 'Different flour'
		});
		await checkChecklistItem(member, {
			...buy,
			operationId: opId(),
			expectedRevision: item.revision + 1
		});
		const [purchased] = await db.select().from(stockLots).where(eq(stockLots.quantity, '2'));
		expect(purchased).toMatchObject({ unit: 'kg', note: '' });
		expect(purchased.ingredientId).not.toBe(originalLot.ingredientId);
	});

	it('preserves each optional measure on the list and defaults each independently for the pantry', async () => {
		const alice = await createUser('Alice');
		const operationId = opId();
		const add = { name: 'Carrots', operationId };
		const {
			result: { itemId }
		} = await addChecklistItem(alice.ctx, add);
		expect((await addChecklistItem(alice.ctx, add)).replayed).toBe(true);
		await expect(
			addChecklistItem(alice.ctx, { ...add, quantity: d(1), unit: 'piece' })
		).rejects.toMatchObject({ status: 409 });
		const row = async () =>
			(await getChecklist(alice.ctx)).items.find((item) => item.id === itemId)!;
		const measureCases = [
			{ quantity: null, unit: 'kg', bought: 1, boughtUnit: 'kg' },
			{ quantity: d(3), unit: null, bought: 3, boughtUnit: 'piece' },
			{ quantity: null, unit: null, bought: 1, boughtUnit: 'piece' }
		];
		for (const { quantity, unit, bought, boughtUnit } of measureCases) {
			await editChecklistItem(alice.ctx, {
				itemId,
				expectedRevision: (await row()).revision,
				name: add.name,
				quantity,
				unit
			});
			const requested = { quantity: quantity?.toDb() ?? null, unit, needsPantryUnit: false };
			const edited = await row();
			expect(edited).toMatchObject(requested);
			const check = {
				itemId,
				expectedRevision: edited.revision,
				checked: true,
				operationId: opId()
			};
			await checkChecklistItem(alice.ctx, check);
			const checked = await row();
			expect(checked).toMatchObject({ ...requested, checked: true });
			const [lot] = await db
				.select()
				.from(stockLots)
				.where(eq(stockLots.quantity, String(bought)));
			expect(lot.unit).toBe(boughtUnit);
			await checkChecklistItem(alice.ctx, {
				...check,
				expectedRevision: checked.revision,
				checked: false,
				operationId: opId()
			});
			expect(await row()).toMatchObject({ ...requested, checked: false });
		}
		const typed = await addChecklistItem(alice.ctx, { name: '2 bananas', operationId: opId() });
		const unitOnly = await addChecklistItem(alice.ctx, {
			name: 'Rice',
			unit: 'bag',
			operationId: opId()
		});
		const listed = (await getChecklist(alice.ctx)).items;
		expect(listed.find((i) => i.id === typed.result.itemId)).toMatchObject({
			name: 'bananas',
			quantity: d(2).toDb(),
			unit: null
		});
		expect(listed.find((i) => i.id === unitOnly.result.itemId)).toMatchObject({
			quantity: null,
			unit: 'bag'
		});
	});

	it('scopes changes to the active household and validates new pantry quantities before saving', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const {
			result: { itemId }
		} = await addChecklistItem(alice.ctx, { name: 'Rice', operationId: opId() });
		const change = { itemId, expectedRevision: 1, checked: true, operationId: opId() };
		await expect(checkChecklistItem(bob.ctx, change)).rejects.toMatchObject({ status: 404 });
		await expect(removeChecklistItem(bob.ctx, change)).rejects.toMatchObject({ status: 404 });
		await expect(
			getChecklist({ ...bob.ctx, householdId: alice.householdId })
		).rejects.toMatchObject({ status: 403 });
		await expect(
			addChecklistItem(alice.ctx, { name: 'Rice', quantity: d(0), operationId: opId() })
		).rejects.toMatchObject({ status: 400 });
		await expect(
			addChecklistItem(alice.ctx, {
				name: 'Rice',
				quantity: d(1),
				unit: 'invalid',
				operationId: opId()
			})
		).rejects.toMatchObject({ status: 400 });
		expect((await getChecklist(alice.ctx)).items).toHaveLength(1);
	});
});
