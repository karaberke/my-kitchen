import { and, eq, isNull, sql } from 'drizzle-orm';
import type { RequestEvent } from '@sveltejs/kit';
import { db, inPgArray, type DbOrTx } from '$lib/server/db';
import { requireUserApi } from '$lib/server/access';
import { ingredientAliases, ingredients } from '$lib/server/db/schema';
import { catalogOrOwnedBy, INGREDIENT_NAME_MAX } from '$lib/server/ingredients';
import { recipeNameCandidates, wholeNameCandidates } from '$lib/shared/ingredient-name';
import { isAttributeWord } from '$lib/shared/ingredient-attributes';
import { normalizeName } from '$lib/shared/text';

export interface IngredientMatch {
	ingredientId: string;
	name: string;
	matchedOn: 'name' | 'alias';
	/** the cleaned-up name that found the hit, for "matched through …" wording */
	matchedText: string;
}

/** Same words in any order, so "sea salt fine" reaches the alias "fine sea salt". */
const wordKey = (normalized: string) => normalized.split(' ').sort().join(' ');

type IdentityRow = Awaited<ReturnType<typeof loadIdentities>>[number];

/** An identity chosen for the user, with its canonical name. */
export interface IdentityHit {
	ingredientId: string;
	name: string;
}

/** A null user sees only the catalog. Exact lookups can restrict both indexed name columns. */
async function loadIdentities(dbx: DbOrTx, userId: string | null, texts?: string[]) {
	const scope = userId === null ? isNull(ingredients.ownerUserId) : catalogOrOwnedBy(userId);
	const identity = {
		id: ingredients.id,
		name: ingredients.name,
		category: ingredients.category,
		fromCatalog: sql<boolean>`${ingredients.ownerUserId} is null`
	};
	const names = dbx
		.select({
			...identity,
			text: ingredients.nameNormalized,
			matchedOn: sql<IngredientMatch['matchedOn']>`'name'`
		})
		.from(ingredients)
		.where(and(scope, texts && inPgArray(ingredients.nameNormalized, texts)));
	const aliases = dbx
		.select({
			...identity,
			text: ingredientAliases.aliasNormalized,
			matchedOn: sql<IngredientMatch['matchedOn']>`'alias'`
		})
		.from(ingredientAliases)
		.innerJoin(ingredients, eq(ingredients.id, ingredientAliases.ingredientId))
		.where(and(scope, texts && inPgArray(ingredientAliases.aliasNormalized, texts)));
	return names.unionAll(aliases);
}

/** A catalog entry beats a private one, and a name beats an alias. */
function better(a: IdentityRow, b: IdentityRow): IdentityRow {
	if (a.fromCatalog !== b.fromCatalog) return a.fromCatalog ? a : b;
	if (a.matchedOn !== b.matchedOn) return a.matchedOn === 'name' ? a : b;
	return a;
}

function add(index: Map<string, IdentityRow>, key: string, entry: IdentityRow) {
	if (!key) return;
	const held = index.get(key);
	index.set(key, held ? better(held, entry) : entry);
}

/** The catalog match proposed for one written name, or null; the remote `ingredientMatch` query. */
export async function matchIngredient(event: RequestEvent, arg: { name: string; stock?: boolean }) {
	const user = requireUserApi(event);
	const name = arg.stock ? arg.name : arg.name.slice(0, INGREDIENT_NAME_MAX);
	if (!name.trim()) return { match: null };
	const matches = arg.stock
		? await resolveIngredientNames(db, user.id, [name])
		: await matchIngredientNames(db, user.id, [name]);
	return { match: matches.get(name) ?? null };
}

/**
 * Looks each recipe ingredient name up in the shared catalog and in the
 * caller's own identities. Every comparison is exact on a cleaned-up name —
 * never a prefix, which would turn "chicken" into "chicken breast".
 *
 * `loadIdentities` reads the catalog whole, which is what allows the
 * word-order rule, which SQL cannot index for.
 */
export async function matchIngredientNames(
	dbx: DbOrTx,
	userId: string,
	names: string[]
): Promise<Map<string, IngredientMatch | null>> {
	const out = new Map<string, IngredientMatch | null>(names.map((n) => [n, null]));
	if (!names.length) return out;
	const exact = new Map<string, IdentityRow>();
	const byWords = new Map<string, IdentityRow>();
	for (const entry of await loadIdentities(dbx, userId)) {
		add(exact, entry.text, entry);
		add(byWords, wordKey(entry.text), entry);
	}

	for (const raw of names) {
		for (const candidate of recipeNameCandidates(raw)) {
			const hit = exact.get(candidate) ?? byWords.get(wordKey(candidate));
			if (!hit) continue;
			out.set(raw, {
				ingredientId: hit.id,
				name: hit.name,
				matchedOn: hit.matchedOn,
				matchedText: hit.text
			});
			break;
		}
	}
	return out;
}

/** Exact names or curated aliases must identify just one ingredient. Catalog matches take precedence per spelling. */
export async function resolveIngredientNames(
	dbx: DbOrTx,
	userId: string | null,
	names: string[],
	candidatesFor = wholeNameCandidates
) {
	const out = new Map<string, (IdentityHit & { category: string }) | null>(
		names.map((n) => [n, null])
	);
	const open = names
		.filter((n) => n.trim().length <= INGREDIENT_NAME_MAX)
		.map((n) => [n, candidatesFor(n)] as const);
	const texts = [...new Set(open.flatMap(([, candidates]) => candidates))];
	if (!texts.length) return out;
	const byText = Map.groupBy(await loadIdentities(dbx, userId, texts), (row) => row.text);
	for (const [name, candidates] of open) {
		const found = new Map<string, IdentityRow>();
		for (const candidate of candidates) {
			const equal = byText.get(candidate) ?? [];
			const catalog = equal.filter((r) => r.fromCatalog);
			for (const r of catalog.length ? catalog : equal) found.set(r.id, r);
		}
		if (found.size !== 1) continue;
		const [hit] = found.values();
		out.set(name, { ingredientId: hit.id, name: hit.name, category: hit.category });
	}
	return out;
}

/** Where `run` appears in `words` as a contiguous sequence, or -1. */
function indexOfRun(words: string[], run: string[]): number {
	for (let i = 0; i + run.length <= words.length; i++) {
		if (run.every((w, j) => words[i + j] === w)) return i;
	}
	return -1;
}

/** The title without the brand: the whole brand phrase if printed, else each brand word. */
function withoutBrand(title: string[], brand: string[]): string[] {
	if (!brand.length) return title;
	const at = indexOfRun(title, brand);
	if (at >= 0) return [...title.slice(0, at), ...title.slice(at + brand.length)];
	const drop = new Set(brand);
	return title.filter((w) => !drop.has(w));
}

/**
 * The identity a provider's product title names, as a proposal the user can
 * remove. The longest name or alias printed as a contiguous run in the title
 * (brand removed) is taken, and only when every other word is a harmless
 * attribute from `ingredient-attributes.ts`. Two different identities with an
 * equally long run make no proposal.
 */
export async function proposeFromProductTitle(
	dbx: DbOrTx,
	userId: string,
	title: string,
	brand: string
): Promise<IdentityHit | null> {
	const brandWords = normalizeName(brand).split(' ').filter(Boolean);
	const words = withoutBrand(normalizeName(title).split(' ').filter(Boolean), brandWords);
	if (!words.length) return null;

	let best: { row: IdentityRow; at: number; length: number } | null = null;
	let tied = false;
	for (const row of await loadIdentities(dbx, userId)) {
		const run = row.text.split(' ');
		const at = indexOfRun(words, run);
		if (at < 0) continue;
		if (!best || run.length > best.length) {
			best = { row, at, length: run.length };
			tied = false;
		} else if (run.length === best.length && row.id !== best.row.id) {
			const sameText = row.text === best.row.text;
			if (sameText && row.fromCatalog && !best.row.fromCatalog)
				best = { row, at, length: run.length };
			else if (!(sameText && best.row.fromCatalog)) tied = true;
		}
	}
	if (!best || tied) return null;

	const { row, at, length } = best;
	const rest = [...words.slice(0, at), ...words.slice(at + length)];
	if (!rest.every((w) => isAttributeWord(w, row.name))) return null;
	return { ingredientId: row.id, name: row.name };
}
