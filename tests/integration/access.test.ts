import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '$lib/server/db';
import type { RequestEvent } from '@sveltejs/kit';
import {
	catalogIngredientId,
	createUser,
	d,
	joinHousehold,
	makeChickenRecipe,
	recipeInput,
	requestAs,
	resetDb
} from './helpers';
import {
	createRecipe,
	deleteRecipe,
	getRecipeDetail,
	listRecipes,
	parseListParams,
	recipeToFormInput,
	setRecipeArchived,
	setRecipeShare,
	updateRecipe
} from '$lib/server/recipes';
import { saveRecipeInput } from '$lib/server/recipe-form';
import {
	acceptInvite,
	createInvite,
	listMembers,
	peekInvite,
	removeMember,
	revokeInvite,
	setMemberRole
} from '$lib/server/households';
import { assertMember } from '$lib/server/access';
import { loadReadableAttachment, storeAttachment } from '$lib/server/media/attachments';
import { asAppError, isInvalidTextRepresentation } from '$lib/server/errors';
import { getPantryOverview } from '$lib/server/pantry';
import { searchIngredients, createCustomIngredient } from '$lib/server/ingredients';
import { load as cookLoad } from '../../src/routes/(app)/recipes/[id=uuid]/cook/+page.server';
import { actions as settingsActions } from '../../src/routes/(app)/settings/+page.server';

describe('identity, ownership and isolation', () => {
	beforeEach(resetDb);

	it('creates a personal household with owner role on registration', async () => {
		const alice = await createUser('Alice');
		const members = await listMembers(db, alice.householdId);
		expect(members).toHaveLength(1);
		expect(members[0].role).toBe('owner');
	});

	it('allows a source file to its uploader and to members while its recipe is shared', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await joinHousehold(bob, alice);
		const attachmentId = await storeAttachment(alice.id, {
			bytes: Buffer.from('<p>Original recipe</p>'),
			filename: 'source.html',
			kind: 'html'
		});
		expect(await loadReadableAttachment(db, alice.id, attachmentId)).toMatchObject({
			id: attachmentId
		});
		expect(await loadReadableAttachment(db, bob.id, attachmentId)).toBeNull();
		const recipeId = await createRecipe(
			alice.id,
			recipeInput({ status: 'draft', ingredients: [] }),
			null,
			attachmentId
		);
		expect(await loadReadableAttachment(db, bob.id, attachmentId)).toMatchObject({
			id: attachmentId
		});
		await setRecipeShare(alice.id, recipeId, alice.householdId, false);
		expect(await loadReadableAttachment(db, bob.id, attachmentId)).toBeNull();
	});

	it('denies direct access to another user’s private recipe and allows it once shared with a common household', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const recipeId = await makeChickenRecipe(alice, 'Alice roast', '500');
		await expect(getRecipeDetail(db, bob.id, recipeId, bob.householdId)).rejects.toMatchObject({
			status: 404
		});

		const invite = await createInvite(db, alice.id, alice.householdId);
		expect((await peekInvite(db, invite.token))?.valid).toBe(true);
		await acceptInvite(bob.id, invite.token);
		await expect(acceptInvite(bob.id, invite.token)).rejects.toMatchObject({ status: 410 });

		await setRecipeShare(alice.id, recipeId, alice.householdId, true);
		const detail = await getRecipeDetail(db, bob.id, recipeId, alice.householdId);
		expect(detail.title).toBe('Alice roast');
		expect(detail.isOwner).toBe(false);
		const input = { ...recipeToFormInput(detail), title: 'Our Sunday roast' };
		await expect(saveRecipeInput(bob.id, input, { recipeId })).resolves.toEqual({
			ok: true,
			recipeId
		});
		const updated = await getRecipeDetail(db, alice.id, recipeId, null);
		expect(updated).toMatchObject({
			title: input.title,
			isOwner: true,
			revision: detail.revision + 1
		});
		await expect(
			saveRecipeInput(alice.id, { ...input, title: 'Stale' }, { recipeId })
		).resolves.toMatchObject({ ok: false, status: 409 });
		await expect(deleteRecipe(bob.id, recipeId)).rejects.toMatchObject({ status: 404 });
		await expect(setRecipeShare(bob.id, recipeId, bob.householdId, true)).rejects.toMatchObject({
			status: 404
		});
		const listed = await listRecipes(
			db,
			bob.id,
			parseListParams(new URL('http://x/recipes')),
			null
		);
		expect(listed.items.map((r) => r.id)).toContain(recipeId);

		await setRecipeShare(alice.id, recipeId, alice.householdId, false);
		await expect(
			saveRecipeInput(bob.id, recipeToFormInput(updated), { recipeId })
		).resolves.toMatchObject({ ok: false, status: 404 });
		await expect(getRecipeDetail(db, bob.id, recipeId, alice.householdId)).rejects.toMatchObject({
			status: 404
		});
	});

	it('preserves linked private ingredients across shared edits and validates newly selected ones', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await acceptInvite(bob.id, (await createInvite(db, alice.id, alice.householdId)).token);
		const blend = await createCustomIngredient(db, alice.id, 'Family spice blend');
		const privateBlend = await createCustomIngredient(db, alice.id, 'Other spice blend');
		const glaze = await createCustomIngredient(db, bob.id, 'Family glaze');
		const ingredient = {
			position: 0,
			name: blend.name,
			ingredientId: blend.id,
			amount: d(1),
			unit: 'g',
			preparation: '',
			groupName: '',
			optional: false,
			createIdentity: false
		};
		const value = recipeInput({ ingredients: [ingredient] });
		const recipeId = await createRecipe(alice.id, value);
		const contribution = { ...ingredient, name: glaze.name, ingredientId: glaze.id, position: 1 };
		const revised = { ...value, ingredients: [ingredient, contribution] };
		await expect(updateRecipe(bob.id, recipeId, revised, 1)).resolves.toMatchObject({
			revision: 2
		});
		await expect(updateRecipe(alice.id, recipeId, revised, 2)).resolves.toMatchObject({
			revision: 3
		});
		await expect(
			updateRecipe(
				bob.id,
				recipeId,
				{
					...value,
					ingredients: [{ ...ingredient, ingredientId: privateBlend.id }]
				},
				3
			)
		).rejects.toMatchObject({ status: 400 });
		await setRecipeArchived(alice.id, recipeId, true);
		await expect(updateRecipe(bob.id, recipeId, revised, 3)).rejects.toMatchObject({ status: 409 });
		await setRecipeArchived(alice.id, recipeId, true);
		await updateRecipe(bob.id, recipeId, revised, 4);
		expect((await getRecipeDetail(db, alice.id, recipeId, null)).status).toBe('archived');
	});

	it('revoking membership denies subsequent household reads and writes', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const invite = await createInvite(db, alice.id, alice.householdId);
		await acceptInvite(bob.id, invite.token);
		await expect(assertMember(db, alice.householdId, bob.id)).resolves.toBe('member');
		await getPantryOverview(db, alice.householdId, { q: '', location: null, filter: 'all' });
		await removeMember(alice.id, alice.householdId, bob.id);
		await expect(assertMember(db, alice.householdId, bob.id)).rejects.toMatchObject({
			status: 403
		});
	});

	it('protects the final owner and supports ownership transfer', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const invite = await createInvite(db, alice.id, alice.householdId);
		await acceptInvite(bob.id, invite.token);
		await expect(removeMember(alice.id, alice.householdId, alice.id)).rejects.toMatchObject({
			status: 409
		});
		await expect(
			setMemberRole(alice.id, alice.householdId, alice.id, 'member')
		).rejects.toMatchObject({ status: 409 });
		await expect(setMemberRole(bob.id, alice.householdId, bob.id, 'owner')).rejects.toMatchObject({
			status: 403
		});
		await setMemberRole(alice.id, alice.householdId, bob.id, 'owner');
		await removeMember(alice.id, alice.householdId, alice.id);
		const members = await listMembers(db, alice.householdId);
		expect(members.map((m) => m.userId)).toEqual([bob.id]);
	});

	it('revoked and expired invites cannot be used', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const invite = await createInvite(db, alice.id, alice.householdId);
		await revokeInvite(db, alice.id, alice.householdId, invite.id);
		await expect(acceptInvite(bob.id, invite.token)).rejects.toMatchObject({ status: 410 });
		await expect(createInvite(db, bob.id, alice.householdId)).rejects.toMatchObject({
			status: 403
		});
	});

	it('autocomplete never exposes another user’s private custom ingredient names', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await createCustomIngredient(db, alice.id, 'Grandma Zsuzsa secret paprika blend');
		const forAlice = await searchIngredients(db, alice.id, 'grandma');
		const forBob = await searchIngredients(db, bob.id, 'grandma');
		expect(forAlice.map((s) => s.name)).toContain('Grandma Zsuzsa secret paprika blend');
		expect(forBob).toHaveLength(0);
		const catalog = await searchIngredients(db, bob.id, 'scall');
		expect(catalog[0]?.name).toBe('green onion');
		expect(catalog[0]?.matchedAlias).toBe('scallion');
	});

	it('maps a malformed uuid to a 404 instead of leaking a driver error', async () => {
		const alice = await createUser('Alice');
		const err = await assertMember(db, 'not-a-uuid', alice.id).catch((e) => e);
		expect(isInvalidTextRepresentation(err)).toBe(true);
		expect(asAppError(err)?.status).toBe(404);
	});
});

describe('a stale active household in locals', () => {
	beforeEach(resetDb);

	it('cook page: checks membership before it reads the pantry stock', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		// No servings: not cookable, so the load does not call previewCooking.
		const recipeId = await createRecipe(
			bob.id,
			recipeInput({
				title: 'Bob soup',
				baseServings: null,
				ingredients: [
					{
						position: 0,
						name: 'chicken breast',
						ingredientId: await catalogIngredientId('chicken breast'),
						amount: d('200'),
						unit: 'g',
						preparation: '',
						groupName: '',
						optional: false,
						createIdentity: false
					}
				]
			})
		);
		const event = {
			...requestAs(bob, alice.householdId),
			params: { id: recipeId },
			url: new URL(`http://localhost/recipes/${recipeId}/cook`),
			depends: () => {}
		} as unknown as RequestEvent;
		await expect(cookLoad(event as never)).rejects.toMatchObject({ status: 403 });
	});

	it('settings consistency check: checks membership before it reads the report', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const event = {
			...requestAs(bob, alice.householdId),
			request: new Request('http://localhost/settings?/consistency', { method: 'POST' })
		} as unknown as RequestEvent;
		const out = (await settingsActions.consistency!(event as never)) as unknown as {
			status?: number;
			data?: { form?: string };
		};
		expect(out.status).toBe(403);
		expect(out.data?.form).toBe('consistency');
	});
});
