import { normalizeName } from './text';

/** "olives" -> "olive", "berries" -> "berry", "tomatoes" -> "tomato"; "cress" stays. */
export function singular(name: string): string | null {
	if (/(^|\s)\S*ies$/.test(name)) return name.replace(/ies$/, 'y');
	if (/(ch|sh|s|x|z)es$/.test(name)) return name.replace(/es$/, '');
	if (/oes$/.test(name)) return name.replace(/es$/, '');
	if (/[^s]s$/.test(name)) return name.replace(/s$/, '');
	return null;
}

function withSingularForms(rawNames: string[]): string[] {
	const names = new Set(rawNames.map(normalizeName).filter(Boolean));
	for (const name of [...names]) {
		const one = singular(name);
		if (one) names.add(one);
	}
	return [...names];
}

/** Stock names keep qualifiers such as the "powder" in "milk (powder)". */
export function wholeNameCandidates(name: string): string[] {
	return withSingularForms([name]);
}

/** Recipe lines may append preparation in parentheses or after a comma. */
export function recipeNameCandidates(raw: string): string[] {
	const unbracketed = raw.replace(/\([^)]*\)/g, ' ');
	return withSingularForms([raw, unbracketed, raw.split(',')[0], unbracketed.split(',')[0]]);
}
