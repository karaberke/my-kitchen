import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '$lib/server/db';
import { groceryLines, groceryLists } from '$lib/server/db/schema';
import { createCustomIngredient } from '$lib/server/ingredients';
import { addChecklistItem, checkChecklistItem, getChecklist } from '$lib/server/grocery/checklist';
import { getPantryOverview } from '$lib/server/pantry';
import { catalogIngredientId, createUser, d, joinHousehold, opId, resetDb } from './helpers';

describe('stock from household grocery items', () => {
	beforeEach(resetDb);

	it('stocks a typed alias under its catalog ingredient', async () => {
		const alice = await createUser('Alice');
		const { result: item } = await addChecklistItem(alice.ctx, {
			name: 'Scallions',
			quantity: d(1),
			unit: 'bunch',
			operationId: opId()
		});
		await checkChecklistItem(alice.ctx, {
			itemId: item.itemId,
			expectedRevision: 1,
			checked: true,
			operationId: opId()
		});
		const pantry = await getPantryOverview(db, alice.householdId, {
			q: '',
			location: null,
			filter: 'all'
		});
		expect(pantry.groups).toMatchObject([
			{
				ingredientId: await catalogIngredientId('green onion'),
				totals: [{ quantity: '1', unit: 'bunch' }]
			}
		]);
	});

	it('stocks a migrated line under the ingredient its household already linked', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const member = await joinHousehold(bob, alice);
		const linked = await createCustomIngredient(db, alice.id, 'Family spice blend');
		const [trip] = await db
			.insert(groceryLists)
			.values({
				householdId: alice.householdId,
				name: 'Previous list',
				status: 'shopping'
			})
			.returning({ id: groceryLists.id });
		await db.insert(groceryLines).values({
			listId: trip.id,
			name: 'Spices',
			kind: 'manual',
			ingredientId: linked.id,
			targetAmount: '100',
			unit: 'g'
		});
		const {
			items: [item]
		} = await getChecklist(member);
		await checkChecklistItem(member, {
			itemId: item.id,
			expectedRevision: item.revision,
			checked: true,
			operationId: opId()
		});
		const pantry = await getPantryOverview(db, alice.householdId, {
			q: '',
			location: null,
			filter: 'all'
		});
		expect(pantry.groups).toMatchObject([
			{
				ingredientId: linked.id,
				totals: [{ quantity: '100', unit: 'g' }]
			}
		]);
	});
});
