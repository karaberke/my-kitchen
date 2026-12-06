import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { inPgArray, type DbOrTx, type Tx } from '$lib/server/db';
import { groceryAislePreferences, groceryLines } from '$lib/server/db/schema';
import { AppError } from '$lib/server/errors';
import { resolveIngredientNames } from '$lib/server/ingredient-match';
import {
	groceryCategoryOrOther,
	isGroceryCategory,
	OTHER_CATEGORY,
	type GroceryCategory
} from '$lib/shared/grocery-categories';
import { normalizeName } from '$lib/shared/text';

export function aisleInput(raw: string | null | undefined): GroceryCategory | undefined {
	if (!raw) return undefined;
	if (!isGroceryCategory(raw)) throw new AppError(400, 'Choose an aisle');
	return raw;
}

/** Only pending items use household preferences and catalog matches. */
export async function shownAisles(
	dbx: DbOrTx,
	householdId: string,
	lines: { name: string; category: string; status: string }[]
): Promise<GroceryCategory[]> {
	const items = lines.map((line) => ({
		key: line.status === 'pending' ? normalizeName(line.name) : '',
		category: groceryCategoryOrOther(line.category)
	}));
	const keys = [...new Set(items.map((item) => item.key).filter(Boolean))];
	if (!keys.length) return items.map((item) => item.category);
	const rows = await dbx
		.select({
			key: groceryAislePreferences.nameNormalized,
			category: groceryAislePreferences.category
		})
		.from(groceryAislePreferences)
		.where(
			and(
				eq(groceryAislePreferences.householdId, householdId),
				inPgArray(groceryAislePreferences.nameNormalized, keys)
			)
		);
	const preferences = new Map(rows.map((row) => [row.key, row.category]));
	const unresolved: typeof items = [];
	for (const item of items) {
		const preferred = preferences.get(item.key);
		if (preferred) item.category = preferred;
		else if (item.key && item.category === OTHER_CATEGORY) unresolved.push(item);
	}
	const names = [...new Set(unresolved.map((item) => item.key))];
	const hits = await resolveIngredientNames(dbx, null, names);
	for (const item of unresolved) {
		const hit = hits.get(item.key);
		if (hit) item.category = groceryCategoryOrOther(hit.category);
	}
	return items.map((item) => item.category);
}

export async function classifyAisle(
	dbx: DbOrTx,
	householdId: string,
	name: string,
	category: string = OTHER_CATEGORY
) {
	const [aisle] = await shownAisles(dbx, householdId, [{ name, category, status: 'pending' }]);
	return aisle;
}

/** The caller holds the household lock and updates the edited line. */
export async function chooseAisle(
	tx: Tx,
	householdId: string,
	line: { id: string; listId: string },
	name: string,
	category: GroceryCategory
) {
	const key = normalizeName(name);
	if (!key) return;
	await tx
		.insert(groceryAislePreferences)
		.values({ householdId, nameNormalized: key, category })
		.onConflictDoUpdate({
			target: [groceryAislePreferences.householdId, groceryAislePreferences.nameNormalized],
			set: { category, updatedAt: sql`now()` }
		});
	const pending = await tx
		.select({ id: groceryLines.id, name: groceryLines.name })
		.from(groceryLines)
		.where(
			and(
				eq(groceryLines.listId, line.listId),
				eq(groceryLines.status, 'pending'),
				isNull(groceryLines.removedAt),
				ne(groceryLines.id, line.id)
			)
		);
	const ids = pending.filter((row) => normalizeName(row.name) === key).map((row) => row.id);
	if (!ids.length) return;
	await tx
		.update(groceryLines)
		.set({ category, revision: sql`${groceryLines.revision} + 1`, updatedAt: sql`now()` })
		.where(inPgArray(groceryLines.id, ids));
}
