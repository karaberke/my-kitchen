import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbOrTx } from '$lib/server/db';
import { recipeIngredients, recipeSteps, recipes, user } from '$lib/server/db/schema';
import { recipeReadableBy } from '$lib/server/access';
import { getIngredientMeta } from '$lib/server/ingredients';
import { notFound } from '$lib/server/errors';
import { Dec } from '$lib/shared/decimal';
import { UNITS } from '$lib/shared/units';
import { ingredientLine } from '$lib/shared/ingredient-line';
import { scaleAmount } from '$lib/shared/scaling';
import { prepareStepIngredients, scaledStepLine } from '$lib/shared/step-amounts';
import { recipeColumns, recipeRevisionColumns, type RecipeContent } from './detail';

/* ---------------------------- export ---------------------------- */

export const EXPORT_SCHEMA_VERSION = 1;

export async function exportRecipes(
	dbx: DbOrTx,
	userId: string,
	opts: { recipeIds?: string[]; scope: 'mine' | 'all' }
) {
	const conds = [recipeReadableBy(userId)];
	if (opts.scope === 'mine') conds.push(eq(recipes.ownerUserId, userId));
	if (opts.recipeIds) conds.push(inArray(recipes.id, opts.recipeIds));
	const rows = await dbx
		.select({ ...recipeColumns, ...recipeRevisionColumns })
		.from(recipes)
		.innerJoin(user, eq(user.id, recipes.ownerUserId))
		.where(and(...conds))
		.orderBy(asc(recipes.createdAt), asc(recipes.id))
		.limit(2000);
	const ids = rows.map((r) => r.id);
	if (opts.recipeIds && ids.length !== new Set(opts.recipeIds).size)
		throw notFound('Recipe not found');
	const [ingRows, stepRows] = ids.length
		? await Promise.all([
				dbx
					.select({
						recipeId: recipeIngredients.recipeId,
						position: recipeIngredients.position,
						groupName: recipeIngredients.groupName,
						ingredientId: recipeIngredients.ingredientId,
						name: recipeIngredients.name,
						amount: recipeIngredients.amount,
						unit: recipeIngredients.unit,
						preparation: recipeIngredients.preparation,
						optional: recipeIngredients.optional
					})
					.from(recipeIngredients)
					.where(inArray(recipeIngredients.recipeId, ids))
					.orderBy(asc(recipeIngredients.recipeId), asc(recipeIngredients.position)),
				dbx
					.select({
						recipeId: recipeSteps.recipeId,
						position: recipeSteps.position,
						sectionTitle: recipeSteps.sectionTitle,
						text: recipeSteps.text
					})
					.from(recipeSteps)
					.where(inArray(recipeSteps.recipeId, ids))
					.orderBy(asc(recipeSteps.recipeId), asc(recipeSteps.position))
			])
		: [[], []];
	const meta = await getIngredientMeta(
		dbx,
		ingRows.map((i) => i.ingredientId).filter((x): x is string => !!x)
	);
	const byRecipeIng = new Map<string, typeof ingRows>();
	for (const i of ingRows)
		(byRecipeIng.get(i.recipeId) ?? byRecipeIng.set(i.recipeId, []).get(i.recipeId)!).push(i);
	const byRecipeStep = new Map<string, typeof stepRows>();
	for (const s of stepRows)
		(byRecipeStep.get(s.recipeId) ?? byRecipeStep.set(s.recipeId, []).get(s.recipeId)!).push(s);

	return {
		schemaVersion: EXPORT_SCHEMA_VERSION,
		application: 'my-kitchen',
		exportedAt: new Date().toISOString(),
		exportedBy: userId,
		notes: [
			'Amounts are decimal strings; null means the recipe gives no amount.',
			'Units are canonical ids from the units table below; conversions follow the recipe convention (metric or us).',
			'ingredients and steps are ordered by position (0-based).'
		],
		units: UNITS.map((u) => ({
			id: u.id,
			dimension: u.dimension,
			singular: u.singular,
			plural: u.plural,
			toBase: u.toBase ?? null
		})),
		recipes: rows.map((r) => ({
			id: r.id,
			title: r.title,
			description: r.description,
			baseServings: r.baseServings ? Dec.from(r.baseServings).toString() : null,
			yieldNote: r.yieldNote,
			prepMinutes: r.prepMinutes,
			cookMinutes: r.cookMinutes,
			source: r.source,
			notes: r.notes,
			tags: r.tags,
			convention: r.convention,
			status: r.status,
			revision: r.revision,
			owner: r.ownerUserId === userId ? 'me' : r.ownerName,
			sourceAttribution: r.sourceAttribution,
			createdAt: r.createdAt,
			updatedAt: r.updatedAt,
			ingredients: (byRecipeIng.get(r.id) ?? []).map((i) => ({
				position: i.position,
				group: i.groupName,
				name: i.name,
				identity: i.ingredientId
					? {
							id: i.ingredientId,
							name: meta.get(i.ingredientId)?.name ?? null,
							category: meta.get(i.ingredientId)?.category ?? null
						}
					: null,
				amount: i.amount ? Dec.from(i.amount).toString() : null,
				unit: i.unit,
				preparation: i.preparation,
				optional: i.optional
			})),
			steps: (byRecipeStep.get(r.id) ?? []).map((s) => ({
				position: s.position,
				section: s.sectionTitle,
				text: s.text
			}))
		}))
	};
}

export function recipeToPlainText(recipe: RecipeContent, servings?: Dec): string {
	const base = recipe.baseServings ? Dec.from(recipe.baseServings) : null;
	const scale =
		base?.isPositive() && servings?.isPositive()
			? { base, target: servings, ingredients: prepareStepIngredients(recipe.ingredients) }
			: null;
	const lines = [recipe.title.toUpperCase(), ''];
	if (recipe.description) lines.push(recipe.description, '');

	const meta: string[] = [];
	if (base) {
		const yieldNote = recipe.yieldNote ? ` (${recipe.yieldNote})` : '';
		meta.push(`Serves ${(scale?.target ?? base).toHuman()}${yieldNote}`);
	}
	if (recipe.prepMinutes) meta.push(`Prep ${recipe.prepMinutes} min`);
	if (recipe.cookMinutes) meta.push(`Cook ${recipe.cookMinutes} min`);
	if (meta.length) lines.push(meta.join(' · '), '');

	lines.push('INGREDIENTS');
	let group = '';
	for (const ingredient of recipe.ingredients) {
		if (ingredient.groupName && ingredient.groupName !== group) {
			group = ingredient.groupName;
			lines.push(`  ${group}:`);
		}
		const amount = ingredient.amount ? Dec.from(ingredient.amount) : null;
		const shown = scale ? scaleAmount(amount, scale.base, scale.target) : amount;
		const quantity = shown ? [shown.toHuman(), ingredient.unit].filter(Boolean).join(' ') : '';
		const line = ingredientLine({ ...ingredient, quantity });
		lines.push(`  - ${line}${ingredient.optional ? ' (optional)' : ''}`);
	}

	lines.push('', 'STEPS');
	let section = '';
	recipe.steps.forEach((step, index) => {
		if (step.sectionTitle && step.sectionTitle !== section) {
			section = step.sectionTitle;
			lines.push(`  ${section}:`);
		}
		const text = scale
			? scaledStepLine(step.text, scale.ingredients, scale.base, scale.target)
			: step.text;
		lines.push(`  ${index + 1}. ${text}`);
	});
	if (recipe.notes) lines.push('', 'NOTES', recipe.notes);
	if (recipe.source) lines.push('', `Source: ${recipe.source}`);
	if (recipe.sourceAttribution) lines.push(recipe.sourceAttribution);
	return lines.join('\n') + '\n';
}
