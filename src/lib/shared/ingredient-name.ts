import { normalizeName } from './text';

/** "olives" -> "olive", "berries" -> "berry", "tomatoes" -> "tomato"; "cress" stays. */
export function singular(name: string): string | null {
	if (/(^|\s)\S*ies$/.test(name)) return name.replace(/ies$/, 'y');
	if (/(ch|sh|s|x|z)es$/.test(name)) return name.replace(/es$/, '');
	if (/oes$/.test(name)) return name.replace(/es$/, '');
	if (/[^s]s$/.test(name)) return name.replace(/s$/, '');
	return null;
}

export type IngredientNameForm = 'recipe-line' | 'whole-name';

/**
 * The names to look up for one recipe ingredient, best first. Each rule only
 * removes wording the catalog never carries; nothing splits a name, so a line
 * that holds a choice ("sugar or honey") stays unmatched on purpose.
 *
 * Whole names keep bracket and comma qualifiers as part of the name, so only
 * the whole normalized name and its singular are offered: a grocery item
 * "milk (powder)" is not ordinary milk.
 */
export function matchCandidates(raw: string, form: IngredientNameForm = 'recipe-line'): string[] {
	const base = normalizeName(raw);
	if (!base) return [];
	const names =
		form === 'whole-name'
			? [base]
			: [
					base,
					normalizeName(raw.replace(/\([^)]*\)/g, ' ')),
					normalizeName(raw.split(',')[0]),
					normalizeName(raw.replace(/\([^)]*\)/g, ' ').split(',')[0])
				];
	const out: string[] = [];
	for (const name of names) {
		if (name && !out.includes(name)) out.push(name);
	}
	for (const name of [...out]) {
		const one = singular(name);
		if (one && !out.includes(one)) out.push(one);
	}
	return out;
}
