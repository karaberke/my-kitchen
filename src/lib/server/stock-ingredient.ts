import { and, eq } from 'drizzle-orm';
import type { Tx } from '$lib/server/db';
import { ingredients } from '$lib/server/db/schema';
import { AppError } from '$lib/server/errors';
import { resolveIngredientNames, type IdentityHit } from '$lib/server/ingredient-match';
import {
	catalogOrOwnedBy,
	createCustomIngredient,
	ingredientsUnavailable
} from '$lib/server/ingredients';
import { match as isUuid } from '../../params/uuid';

export function validateStockIngredientId(id: string | null) {
	if (id !== null && !isUuid(id)) throw ingredientsUnavailable();
}

/** Only a link read from the locked grocery line or household barcode can carry another member's ingredient. */
export async function selectStockIngredient(
	tx: Tx,
	userId: string,
	choice: { ingredientId: string | null; newIngredientName: string | null; category?: string },
	linkedIngredientId: string | null
): Promise<IdentityHit> {
	if (choice.ingredientId) {
		const id = choice.ingredientId.toLowerCase();
		const [ingredient] = await tx
			.select({ ingredientId: ingredients.id, name: ingredients.name })
			.from(ingredients)
			.where(
				and(
					eq(ingredients.id, id),
					id === linkedIngredientId ? undefined : catalogOrOwnedBy(userId)
				)
			);
		if (!ingredient) throw ingredientsUnavailable();
		return ingredient;
	}

	const requestedName = choice.newIngredientName;
	if (!requestedName) throw new AppError(400, 'Choose an ingredient or name a new one');
	const match = (await resolveIngredientNames(tx, userId, [requestedName])).get(requestedName);
	if (match) return match;
	const { id, name } = await createCustomIngredient(tx, userId, requestedName, choice.category);
	return { ingredientId: id, name };
}
