import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { ingredients } from '$lib/server/db/schema';
import { catalogIngredientId, createUser, d, opId, resetDb } from './helpers';
import { addStock } from '$lib/server/pantry';

describe('pantry add-lot ingredient matching', () => {
	beforeEach(resetDb);

	it('links a typed name through a curated alias instead of making a private identity', async () => {
		const user = await createUser('Alice');
		const greenOnion = await catalogIngredientId('green onion');

		const { result } = await addStock(user.ctx, {
			operationId: opId(),
			ingredientId: null,
			newIngredientName: 'Scallions',
			quantity: d(1),
			unit: 'bunch',
			location: '',
			expiresOn: null,
			note: ''
		});

		expect(result.ingredientId).toBe(greenOnion);
		const mine = await db
			.select({ id: ingredients.id })
			.from(ingredients)
			.where(eq(ingredients.ownerUserId, user.id));
		expect(mine).toHaveLength(0);
	});

	it.each(['Almond milk', 'milk (powder)', 'milk, powdered'])(
		'keeps the full pantry name %s',
		async (name) => {
			const user = await createUser('Alice');

			const { result } = await addStock(user.ctx, {
				operationId: opId(),
				ingredientId: null,
				newIngredientName: name,
				quantity: d(1),
				unit: 'l',
				location: '',
				expiresOn: null,
				note: ''
			});

			const [mine] = await db
				.select({ name: ingredients.name, ownerUserId: ingredients.ownerUserId })
				.from(ingredients)
				.where(eq(ingredients.id, result.ingredientId));
			expect(mine).toEqual({ name, ownerUserId: user.id });
		}
	);
});
