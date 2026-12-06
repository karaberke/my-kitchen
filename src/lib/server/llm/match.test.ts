import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IngredientSuggestion } from '$lib/server/ingredients';
import { INGREDIENT_MATCH_MAX_NAMES } from '$lib/shared/assistant-limits';
import { stubLlm, unstubLlm } from '../../../../tests/llm-stub';
import {
	INGREDIENT_MATCH_BASE_TOKENS,
	INGREDIENT_MATCH_TOKENS_PER_NAME,
	checkPicks,
	cleanMatchNames,
	pickMatches
} from './match';
import { INGREDIENT_PICK_SYSTEM, INGREDIENT_PICK_TASK } from './prompts';

afterEach(unstubLlm);

const suggestion = (name: string, matchedAlias: string | null = null): IngredientSuggestion => ({
	id: `id-${name}`,
	name,
	category: 'Dairy & eggs',
	scope: 'catalog',
	matchedAlias
});

const milkCandidates = [suggestion('milk'), suggestion('milk powder'), suggestion('almond milk')];

describe('cleanMatchNames', () => {
	it('trims, removes blanks and repeats, and caps the count', () => {
		expect(cleanMatchNames([' whole  milk ', '', 'whole milk', 'eggs'])).toEqual([
			'whole milk',
			'eggs'
		]);
		const many = Array.from({ length: INGREDIENT_MATCH_MAX_NAMES + 3 }, (_, i) => `name ${i}`);
		expect(cleanMatchNames(many)).toHaveLength(INGREDIENT_MATCH_MAX_NAMES);
	});
});

describe('checkPicks', () => {
	const pick = (name: string, candidate: IngredientSuggestion) =>
		checkPicks(new Map([[name, [candidate]]]), [{ name, pick: 1 }])[name];

	const asked = new Map([
		['milk', milkCandidates],
		['oat drink', milkCandidates]
	]);

	it('keeps a pick in range and maps it to the candidate', () => {
		expect(checkPicks(asked, [{ name: 'milk', pick: 1 }])).toEqual({
			milk: milkCandidates[0],
			'oat drink': null
		});
	});

	it('makes an out-of-range pick, a null pick and an unknown name null', () => {
		expect(
			checkPicks(asked, [
				{ name: 'milk', pick: 4 },
				{ name: 'oat drink', pick: 0 },
				{ name: 'cream', pick: 1 }
			])
		).toEqual({ milk: null, 'oat drink': null });
		expect(checkPicks(asked, [{ name: 'milk', pick: null }]).milk).toBeNull();
	});

	it('keeps the first answer for a repeated name', () => {
		const out = checkPicks(asked, [
			{ name: 'milk', pick: null },
			{ name: 'milk', pick: 1 }
		]);
		expect(out.milk).toBeNull();
	});

	it.each([
		['whole milk', 'milk'],
		['red lentils', 'lentils'],
		['garlic powder', 'garlic'],
		['almond milk', 'milk'],
		['cherry tomatoes', 'tomatoes'],
		['salted butter', 'butter'],
		['lemon juice', 'lemon'],
		['skimmed milk', 'whole milk'],
		['flour, self raising', 'flour'],
		['milk (powder)', 'milk'],
		['flour (self raising)', 'flour'],
		['fresh basil', 'dried basil'],
		['chilli powder', 'chili powder'],
		['chillies', 'chili'],
		['sugar sugar', 'sugar'],
		['peas', 'pears']
	])('rejects a model pick that changes the food: %s -> %s', (name, candidateName) => {
		expect(pick(name, suggestion(candidateName))).toBeNull();
	});

	it.each([
		['tomatoes', 'tomato'],
		['red onions', 'red onion'],
		['flour, plain', 'plain flour'],
		['oats, rolled', 'rolled oats'],
		['yoghurts', 'yogurt'],
		['steel cut oats', 'steel-cut oats']
	])('keeps a safe spelling, plural or word-order variant: %s -> %s', (name, candidateName) => {
		const candidate = suggestion(candidateName);
		expect(pick(name, candidate)).toBe(candidate);
	});

	it('accepts a complete curated alias without dropping qualifiers from the request', () => {
		const chickpea = suggestion('chickpea', 'garbanzo bean');
		expect(pick('garbanzo beans', chickpea)).toBe(chickpea);
		expect(pick('red garbanzo beans', chickpea)).toBeNull();
	});

	it('requires a curated alias to equate ambiguous chilli and chili names', () => {
		const name = 'chilli powder';
		const chili = suggestion('chili powder', name);
		expect(pick(name, chili)).toBe(chili);
	});
});

describe('pickMatches', () => {
	it('rejects an unsafe model identity while keeping a safe pick from the same reply', async () => {
		stubLlm([
			JSON.stringify({
				picks: [
					{ name: 'whole milk', pick: 1 },
					{ name: 'tomatoes', pick: 1 }
				]
			})
		]);
		const tomato = suggestion('tomato');
		const out = await pickMatches(
			new Map([
				['whole milk', milkCandidates],
				['tomatoes', [tomato]]
			]),
			vi.fn()
		);
		expect(out).toEqual({ 'whole milk': null, tomatoes: tomato });
	});

	it('makes no request and claims no quota when no name has candidates', async () => {
		const { requests } = stubLlm([JSON.stringify({ picks: [] })]);
		const claim = vi.fn();
		const out = await pickMatches(new Map([['dragon fruit', []]]), claim);
		expect(out).toEqual({ 'dragon fruit': null });
		expect(claim).not.toHaveBeenCalled();
		expect(requests).toHaveLength(0);
	});

	it('asks only about names with candidates, with max_tokens set', async () => {
		const { requests } = stubLlm([JSON.stringify({ picks: [{ name: 'milk', pick: 1 }] })]);
		const claim = vi.fn();
		const out = await pickMatches(
			new Map([
				['milk', milkCandidates],
				['dragon fruit', []]
			]),
			claim
		);
		expect(claim).toHaveBeenCalledTimes(1);
		expect(out).toEqual({ milk: milkCandidates[0], 'dragon fruit': null });
		expect(requests).toHaveLength(1);
		expect(requests[0].max_tokens).toBe(
			INGREDIENT_MATCH_BASE_TOKENS + INGREDIENT_MATCH_TOKENS_PER_NAME
		);
		expect(requests[0].messages[0].content).toBe(INGREDIENT_PICK_SYSTEM);
		expect(requests[0].messages.at(-1)!.content).toBe(
			`${INGREDIENT_PICK_TASK}1. milk\n   1) milk\n   2) milk powder\n   3) almond milk`
		);
	});
});
