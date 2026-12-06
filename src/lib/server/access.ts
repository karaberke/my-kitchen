import { and, eq, exists, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { RequestEvent } from '@sveltejs/kit';
import { redirect } from '@sveltejs/kit';
import type { DbOrTx, Tx } from '$lib/server/db';
import {
	householdMembers,
	households,
	recipeShares,
	recipes,
	userPreferences,
	type HouseholdRole
} from '$lib/server/db/schema';
import { AppError, forbidden, notFound } from '$lib/server/errors';

type Membership = App.Locals['memberships'][number];

/**
 * The active-household rule, the one place it is written: the stored
 * preference (`wanted`) while the user is still a member of it, otherwise the
 * first membership (oldest household first, as `sessionMemberships` orders
 * them). Null without memberships.
 */
export function pickActiveMembership<M extends { householdId: string }>(
	memberships: readonly M[],
	wanted: string | null
): M | null {
	return memberships.find((m) => m.householdId === wanted) ?? memberships[0] ?? null;
}

/**
 * Pick the active household with `pickActiveMembership`. Persist a repaired
 * preference lazily.
 */
export async function resolveActiveHousehold(
	db: DbOrTx,
	userId: string,
	memberships: Membership[],
	wanted: string | null
): Promise<App.Locals['household']> {
	const match = pickActiveMembership(memberships, wanted);
	if (!match) return null;
	if (match.householdId !== wanted) {
		await db
			.insert(userPreferences)
			.values({ userId, activeHouseholdId: match.householdId })
			.onConflictDoUpdate({
				target: userPreferences.userId,
				set: { activeHouseholdId: match.householdId, updatedAt: sql`now()` }
			});
	}
	return { id: match.householdId, name: match.name, role: match.role };
}

/** Redirect anonymous visitors to login; return the user otherwise. */
export function requireUser(event: RequestEvent) {
	if (!event.locals.user) {
		const next = event.url.pathname + event.url.search;
		throw redirect(303, `/login?next=${encodeURIComponent(next)}`);
	}
	return event.locals.user;
}

/** API variant: 401 instead of redirect. */
export function requireUserApi(event: RequestEvent) {
	if (!event.locals.user) throw new AppError(401, 'Sign in required');
	return event.locals.user;
}

export function requireHousehold(event: RequestEvent) {
	const user = requireUser(event);
	const household = event.locals.household;
	if (!household) throw new AppError(409, 'You are not a member of any household');
	return { user, household };
}

/** Who acts, and for which household: what every pantry/grocery/plan action passes to its domain function. */
export interface ActorContext {
	userId: string;
	actorName: string;
	householdId: string;
}

/** The `ActorContext` of the signed-in user in their active household. */
export function householdActor(event: RequestEvent): ActorContext {
	const { user, household } = requireHousehold(event);
	return { userId: user.id, actorName: user.name, householdId: household.id };
}

/** The `household_member` row of this user in this household. */
export function memberRowOf(householdId: string, userId: string) {
	return and(eq(householdMembers.householdId, householdId), eq(householdMembers.userId, userId));
}

/** The household columns `memberHousehold` and `loadHouseholdOrThrow` return. */
const householdColumns = {
	id: households.id,
	name: households.name,
	pantryRevision: households.pantryRevision,
	groceryRevision: households.groceryRevision,
	planRevision: households.planRevision
};

/**
 * Authoritative membership check against the database (not the request cache)
 * for every write and for every read of household data. Returns the role.
 */
export async function assertMember(
	db: DbOrTx,
	householdId: string,
	userId: string
): Promise<HouseholdRole> {
	const [row] = await db
		.select({ role: householdMembers.role })
		.from(householdMembers)
		.where(memberRowOf(householdId, userId))
		.limit(1);
	if (!row) throw forbidden('You are not a member of this household');
	return row.role;
}

export async function assertOwner(db: DbOrTx, householdId: string, userId: string): Promise<void> {
	const role = await assertMember(db, householdId, userId);
	if (role !== 'owner') throw forbidden('Only a household owner can do this');
}

/**
 * `assertMember` and `loadHouseholdOrThrow` in one query: the household row
 * with the caller's role, or a 403 when the user is not a member.
 */
export async function memberHousehold(db: DbOrTx, householdId: string, userId: string) {
	const [row] = await db
		.select({ ...householdColumns, role: householdMembers.role })
		.from(householdMembers)
		.innerJoin(households, eq(households.id, householdMembers.householdId))
		.where(memberRowOf(householdId, userId))
		.limit(1);
	if (!row) throw forbidden('You are not a member of this household');
	return row;
}

/** The load opening of a household page: the user, and their active household from `memberHousehold`. */
export async function requireMemberHousehold(db: DbOrTx, event: RequestEvent) {
	const { user, household } = requireHousehold(event);
	return { user, household: await memberHousehold(db, household.id, user.id) };
}

/** `requireHousehold`, then `assertMember` against the database. */
export async function requireMember(db: DbOrTx, event: RequestEvent) {
	const { user, household } = requireHousehold(event);
	await assertMember(db, household.id, user.id);
	return { user, household };
}

/** The `{ pantry, grocery, plan }` counters a page hands to `PollRevisions`. */
export function revisionsOf(h: {
	pantryRevision: number;
	groceryRevision: number;
	planRevision: number;
}) {
	return { pantry: h.pantryRevision, grocery: h.groceryRevision, plan: h.planRevision };
}

export async function loadHouseholdOrThrow(db: DbOrTx, householdId: string) {
	const [row] = await db
		.select(householdColumns)
		.from(households)
		.where(eq(households.id, householdId))
		.limit(1);
	if (!row) throw notFound('Household not found');
	return row;
}

/** Owners and members of a household the recipe is shared with can read and edit it. */
export function recipeReadableBy(userId: string) {
	return or(
		eq(recipes.ownerUserId, userId),
		exists(
			sql`(select 1 from ${recipeShares} rs join ${householdMembers} hm on hm.household_id = rs.household_id where rs.recipe_id = ${recipes.id} and hm.user_id = ${userId})`
		)
	);
}

export function recipeMediaReadableBy(userId: string, owner: AnyPgColumn, recipeReference: SQL) {
	return or(
		eq(owner, userId),
		exists(sql`(select 1 from ${recipes} where ${recipeReference} and ${recipeReadableBy(userId)})`)
	);
}

/** The recipe when this user may read it (else a 404), with the columns cooking and planning use. */
export async function assertRecipeReadable(db: DbOrTx, recipeId: string, userId: string) {
	const [row] = await db
		.select({
			id: recipes.id,
			ownerUserId: recipes.ownerUserId,
			status: recipes.status,
			revision: recipes.revision,
			title: recipes.title,
			baseServings: recipes.baseServings,
			convention: recipes.convention
		})
		.from(recipes)
		.where(and(eq(recipes.id, recipeId), recipeReadableBy(userId)))
		.limit(1);
	if (!row) throw notFound('Recipe not found');
	return row;
}

/** Hold the source steady while cooking or duplicating reads its children. */
export async function lockReadableRecipe(tx: Tx, recipeId: string, userId: string) {
	const [row] = await tx
		.select({ id: recipes.id })
		.from(recipes)
		.where(and(eq(recipes.id, recipeId), recipeReadableBy(userId)))
		.for('share');
	if (!row) throw notFound('Recipe not found');
}

export async function assertRecipeOwner(
	db: DbOrTx,
	recipeId: string,
	userId: string,
	lock?: 'update'
) {
	const query = db
		.select({
			id: recipes.id,
			revision: recipes.revision,
			status: recipes.status,
			imageId: recipes.imageId
		})
		.from(recipes)
		.where(and(eq(recipes.id, recipeId), eq(recipes.ownerUserId, userId)))
		.limit(1);
	const [row] = await (lock ? query.for(lock) : query);
	if (!row) throw notFound('Recipe not found');
	return row;
}

/** Hold the recipe and, for a collaborator, one share and membership granting this edit. */
export async function lockRecipeForEdit(tx: Tx, recipeId: string, userId: string) {
	const [recipe] = await tx
		.select({
			ownerUserId: recipes.ownerUserId,
			revision: recipes.revision,
			status: recipes.status,
			imageId: recipes.imageId
		})
		.from(recipes)
		.where(and(eq(recipes.id, recipeId), recipeReadableBy(userId)))
		.for('update');
	if (!recipe) throw notFound('Recipe not found');
	if (recipe.ownerUserId !== userId) {
		const [share] = await tx
			.select({ householdId: recipeShares.householdId })
			.from(recipeShares)
			.innerJoin(householdMembers, eq(householdMembers.householdId, recipeShares.householdId))
			.where(and(eq(recipeShares.recipeId, recipeId), eq(householdMembers.userId, userId)))
			.limit(1)
			.for('share');
		if (!share) throw notFound('Recipe not found');
	}
	return recipe;
}
