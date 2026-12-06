import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { client, db } from '$lib/server/db';
import { finishCooking } from '$lib/server/cooking';
import { images, recipeAttachments, recipes, stockLots } from '$lib/server/db/schema';
import { addChecklistItem, checkChecklistItem } from '$lib/server/grocery/checklist';
import {
	acceptInvite,
	createInvite,
	listMembers,
	removeMember,
	setMemberRole
} from '$lib/server/households';
import { createCustomIngredient } from '$lib/server/ingredients';
import { addStock } from '$lib/server/pantry';
import { createRecipe, duplicateRecipe, updateRecipe } from '$lib/server/recipes';
import {
	cleanupUnreferencedImages,
	deleteImageIfUnreferenced,
	IMAGE_VARIANTS,
	storeRecipeImage,
	variantKey
} from '$lib/server/media/images';
import { cleanupUnreferencedAttachments, storeAttachment } from '$lib/server/media/attachments';
import { storage } from '$lib/server/media/storage';
import { actions as importActions } from '../../src/routes/(app)/recipes/import/+page.server';
import {
	createUser,
	d,
	holdDatabaseTransaction,
	makeChickenRecipe,
	opId,
	recipeInput,
	requestAs,
	resetDb,
	type TestUser
} from './helpers';

beforeEach(resetDb);

function saveReviewedImport(user: TestUser, attachmentId: string) {
	const url = new URL(`http://localhost/recipes/import?/save&attachment=${attachmentId}`);
	return importActions.save({
		...requestAs(user),
		route: { id: '/(app)/recipes/import' },
		url,
		request: new Request(url, {
			method: 'POST',
			body: new URLSearchParams({ title: 'Review draft', intent: 'draft' })
		})
	});
}

describe('household owner invariants under concurrent writes', () => {
	it.each([
		['demote', 'demote'],
		['leave', 'leave'],
		['demote', 'leave']
	] as const)('keeps an owner during concurrent %s and %s', async (first, second) => {
		expect(
			client.options.max,
			'concurrency tests need at least two app connections'
		).toBeGreaterThanOrEqual(2);
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await acceptInvite(bob.id, (await createInvite(db, alice.id, alice.householdId)).token);
		await setMemberRole(alice.id, alice.householdId, bob.id, 'owner');
		const gate = await holdDatabaseTransaction(
			(tx) => tx`lock table household_member in share mode`
		);
		const mutate = (id: string, action: 'demote' | 'leave') =>
			action === 'demote'
				? setMemberRole(id, alice.householdId, id, 'member')
				: removeMember(id, alice.householdId, id);
		const results = Promise.allSettled([mutate(alice.id, first), mutate(bob.id, second)]);
		try {
			await gate.waitForBlocked(2);
		} finally {
			await gate.release();
			await results;
		}
		const outcomes = await results;
		expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
		const failures = outcomes.filter((outcome) => outcome.status === 'rejected');
		expect(failures).toHaveLength(1);
		expect(failures[0].reason).toMatchObject({ status: 409 });
		expect(
			(await listMembers(db, alice.householdId)).filter((m) => m.role === 'owner')
		).toHaveLength(1);
	});
});

it('rejects a scan and purchase when the member is removed while both wait for the household lock', async () => {
	const alice = await createUser('Alice');
	const bob = await createUser('Bob');
	const householdId = alice.householdId;
	await acceptInvite(bob.id, (await createInvite(db, alice.id, householdId)).token);
	const bobInHousehold = { ...bob.ctx, householdId };
	const { id: ingredientId, name } = await createCustomIngredient(db, alice.id, 'Family blend');
	const lot = { ingredientId, newIngredientName: null, location: '', expiresOn: null, note: '' };
	const bought = { quantity: d(1), unit: 'g' };
	const barcode = {
		gtin: '04006381333931',
		displayName: name,
		brand: '',
		packageQuantity: bought.quantity,
		packageUnit: bought.unit,
		packageCount: 1,
		packageLabelText: '',
		origin: 'manual' as const
	};
	const scan = { ...lot, ...bought, barcode };
	const original = await addStock(alice.ctx, { ...scan, operationId: opId() });
	const { result: item } = await addChecklistItem(alice.ctx, {
		name,
		...bought,
		operationId: opId()
	});

	const gate = await holdDatabaseTransaction(async (tx) => {
		await tx`select id from household where id = ${householdId} for update`;
		await tx`delete from household_member where household_id = ${householdId} and user_id = ${bob.id}`;
	});
	const writes = Promise.allSettled([
		addStock(bobInHousehold, { ...scan, operationId: opId() }),
		checkChecklistItem(bobInHousehold, {
			itemId: item.itemId,
			checked: true,
			expectedRevision: 1,
			operationId: opId()
		})
	]);
	try {
		await gate.waitForBlocked(2);
	} finally {
		await gate.release();
		await writes;
	}
	for (const result of await writes)
		expect(result).toMatchObject({ status: 'rejected', reason: { status: 403 } });
	expect(
		await db
			.select({ id: stockLots.id })
			.from(stockLots)
			.where(eq(stockLots.householdId, householdId))
	).toEqual([{ id: original.result.lotId }]);
});

describe('recipe operations while source locks are in flight', () => {
	it('rejects a stale cooking preview when a recipe edit is committing', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await acceptInvite(bob.id, (await createInvite(db, alice.id, alice.householdId)).token);
		const recipeId = await makeChickenRecipe(alice, 'Roast', '500');
		const gate = await holdDatabaseTransaction(async (tx) => {
			await tx`update recipe set title = 'Soup', revision = revision + 1 where id = ${recipeId}`;
			await tx`update recipe_ingredient set name = 'carrots' where recipe_id = ${recipeId}`;
		});
		let completed = false;
		const cook = finishCooking(
			{ ...bob.ctx, householdId: alice.householdId },
			{
				operationId: opId(),
				recipeId,
				expectedRecipeRevision: 1,
				servings: d(4),
				batchId: null,
				items: [{ position: 0, mode: 'skip', ingredientId: null, allocations: [], note: '' }]
			}
		).finally(() => {
			completed = true;
		});
		const settled = Promise.allSettled([cook]);
		try {
			await gate.waitForBlocked(1, () => completed);
		} finally {
			await gate.release();
			await settled;
		}
		await expect(cook).rejects.toMatchObject({ status: 409, review: { currentRevision: 2 } });
	});

	it('checks the membership granting an edit when its removal is in progress', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await acceptInvite(bob.id, (await createInvite(db, alice.id, alice.householdId)).token);
		const recipeId = await makeChickenRecipe(alice, 'Sunday roast', '500');
		const gate = await holdDatabaseTransaction(
			(tx) =>
				tx`delete from household_member where household_id = ${alice.householdId} and user_id = ${bob.id}`
		);
		let completed = false;
		const edit = Promise.allSettled([
			updateRecipe(bob.id, recipeId, recipeInput({ ingredients: [] }), 1)
		]).then(([result]) => {
			completed = true;
			return result;
		});
		try {
			await gate.waitForBlocked(1, () => completed);
		} finally {
			await gate.release();
		}
		expect(await edit).toMatchObject({ status: 'rejected', reason: { status: 404 } });
	});

	it('refuses a copy after sharing is revoked while waiting for the source lock', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await acceptInvite(bob.id, (await createInvite(db, alice.id, alice.householdId)).token);
		const recipeId = await makeChickenRecipe(alice, 'Originally shared roast', '500');
		const gate = await holdDatabaseTransaction(async (tx) => {
			await tx`update recipe set title = 'PRIVATE COPY TITLE', revision = revision + 1
				where id = ${recipeId}`;
			await tx`delete from recipe_share where recipe_id = ${recipeId}`;
			await tx`update recipe_ingredient set name = 'PRIVATE COPY INGREDIENT',
				ingredient_id = null, amount = 99 where recipe_id = ${recipeId}`;
		});
		const copying = duplicateRecipe(bob.id, recipeId);
		const settled = Promise.allSettled([copying]);
		try {
			await gate.waitForBlocked();
		} finally {
			await gate.release();
			await settled;
		}
		await expect(copying).rejects.toMatchObject({ status: 404 });
	});
});

describe('media claimed while cleanup is in flight', () => {
	it('rolls back an imported recipe when claiming its source fails', async () => {
		const alice = await createUser('Alice');
		const attachmentId = await storeAttachment(alice.id, {
			bytes: Buffer.from('source'),
			filename: 'source.html',
			kind: 'html'
		});
		const gate = await holdDatabaseTransaction(
			(tx) => tx`select id from recipe_attachment where id = ${attachmentId} for update`
		);
		let finished = false;
		const settled = Promise.allSettled([saveReviewedImport(alice, attachmentId)]).then(
			([result]) => {
				finished = true;
				return result;
			}
		);
		try {
			await gate.waitForBlocked();
			const cancelled = await client`
				select pg_cancel_backend(pid) as ok from pg_stat_activity
				where ${gate.pid} = any(pg_blocking_pids(pid))`;
			expect(cancelled).toHaveLength(1);
			expect(cancelled[0].ok).toBe(true);
			await vi.waitUntil(() => finished, { timeout: 3000 });
		} finally {
			await gate.release();
			await settled;
		}
		expect(await settled).toMatchObject({
			status: 'rejected',
			reason: { cause: { code: '57014' } }
		});
		expect(
			await db.select({ id: recipes.id }).from(recipes).where(eq(recipes.ownerUserId, alice.id))
		).toHaveLength(0);
	});

	it('saves reviewed imports without a missing, malformed, or foreign source', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		const foreign = await storeAttachment(bob.id, {
			bytes: Buffer.from('source'),
			filename: 'source.html',
			kind: 'html'
		});
		for (const id of [crypto.randomUUID(), 'invalid', foreign]) {
			await expect(saveReviewedImport(alice, id)).rejects.toMatchObject({ status: 303 });
		}
		const saved = await db
			.select({ source: recipes.sourceAttachmentId })
			.from(recipes)
			.where(eq(recipes.ownerUserId, alice.id));
		expect(saved.map((recipe) => recipe.source)).toEqual([null, null, null]);
	});

	it.each(['delete', 'sweep'] as const)('keeps image data claimed during %s', async (kind) => {
		const alice = await createUser('Alice');
		const bytes = await sharp({
			create: { width: 8, height: 8, channels: 3, background: '#35875a' }
		})
			.png()
			.toBuffer();
		const imageId = await storeRecipeImage(
			alice.id,
			new File([new Uint8Array(bytes)], 'photo.png')
		);
		const [image] = await db.select().from(images).where(eq(images.id, imageId));
		await db
			.update(images)
			.set({ createdAt: sql`now() - interval '2 hours'` })
			.where(eq(images.id, imageId));
		const recipeId = await createRecipe(alice.id, recipeInput({ ingredients: [] }));
		const gate = await holdDatabaseTransaction(
			(tx) => tx`update recipe set image_id = ${imageId} where id = ${recipeId}`
		);
		let completed = false;
		const removal = (
			kind === 'delete'
				? deleteImageIfUnreferenced(alice.id, imageId)
				: cleanupUnreferencedImages(60)
		).finally(() => {
			completed = true;
		});
		const settled = Promise.allSettled([removal]);
		try {
			await gate.waitForBlocked(1, () => completed);
		} finally {
			await gate.release();
			await settled;
		}
		await expect(removal).resolves.toBe(kind === 'delete' ? false : 0);
		const [recipe] = await db.select().from(recipes).where(eq(recipes.id, recipeId));
		expect(recipe.imageId).toBe(imageId);
		expect(await db.select().from(images).where(eq(images.id, imageId))).toHaveLength(1);
		for (const variant of Object.keys(IMAGE_VARIANTS) as (keyof typeof IMAGE_VARIANTS)[]) {
			const object = await storage().get(variantKey(image.objectKey, variant));
			expect(object).not.toBeNull();
			if (object)
				expect((await new Response(object.stream).arrayBuffer()).byteLength).toBeGreaterThan(0);
		}
	});

	it('keeps an attachment claimed while its sweep is in flight', async () => {
		const alice = await createUser('Alice');
		const attachmentId = await storeAttachment(alice.id, {
			bytes: Buffer.from('<html>saved source</html>'),
			filename: 'source.html',
			kind: 'html'
		});
		const [attachment] = await db
			.select()
			.from(recipeAttachments)
			.where(eq(recipeAttachments.id, attachmentId));
		await db
			.update(recipeAttachments)
			.set({ createdAt: sql`now() - interval '2 hours'` })
			.where(eq(recipeAttachments.id, attachmentId));
		const recipeId = await createRecipe(alice.id, recipeInput({ ingredients: [] }));
		const gate = await holdDatabaseTransaction(
			(tx) => tx`update recipe set source_attachment_id = ${attachmentId} where id = ${recipeId}`
		);
		let completed = false;
		const removal = cleanupUnreferencedAttachments(60).finally(() => {
			completed = true;
		});
		const settled = Promise.allSettled([removal]);
		try {
			await gate.waitForBlocked(1, () => completed);
		} finally {
			await gate.release();
			await settled;
		}
		await expect(removal).resolves.toBe(0);
		const [recipe] = await db.select().from(recipes).where(eq(recipes.id, recipeId));
		expect(recipe.sourceAttachmentId).toBe(attachmentId);
		expect(
			await db.select().from(recipeAttachments).where(eq(recipeAttachments.id, attachmentId))
		).toHaveLength(1);
		const object = await storage().get(attachment.objectKey);
		expect(object).not.toBeNull();
		if (object) expect(await new Response(object.stream).text()).toBe('<html>saved source</html>');
	});

	it('does not delete missing, foreign, or already-referenced images', async () => {
		const alice = await createUser('Alice');
		const bob = await createUser('Bob');
		await expect(deleteImageIfUnreferenced(alice.id, crypto.randomUUID())).resolves.toBe(false);
		const [image] = await db
			.insert(images)
			.values({
				ownerUserId: alice.id,
				backend: 'local',
				objectKey: `images/test/${crypto.randomUUID()}`,
				mime: 'image/webp',
				sizeBytes: 100,
				width: 1,
				height: 1,
				variants: {}
			})
			.returning();
		await expect(deleteImageIfUnreferenced(bob.id, image.id)).resolves.toBe(false);
		const recipeId = await createRecipe(alice.id, recipeInput({ ingredients: [] }), image.id);
		const [recipe] = await db.select().from(recipes).where(eq(recipes.id, recipeId));
		expect(recipe.imageId).toBe(image.id);
		await expect(deleteImageIfUnreferenced(alice.id, image.id)).resolves.toBe(false);
		expect(await db.select().from(images).where(eq(images.id, image.id))).toHaveLength(1);
	});
});
