import { eq, sql } from 'drizzle-orm';
import type { Tx } from '$lib/server/db';
import { groceryLists } from '$lib/server/db/schema';

/** Bump a list's revision and `updated_at`; returns the new revision. */
export async function bumpList(tx: Tx, listId: string) {
	const [row] = await tx
		.update(groceryLists)
		.set({ revision: sql`${groceryLists.revision} + 1`, updatedAt: sql`now()` })
		.where(eq(groceryLists.id, listId))
		.returning({ revision: groceryLists.revision });
	return row.revision;
}
