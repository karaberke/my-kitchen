import { describe, expect, it } from 'vitest';
import { recipeNameCandidates } from './ingredient-name';

describe('recipeNameCandidates', () => {
	it('starts with the normalized name', () => {
		expect(recipeNameCandidates('Sea Salt')[0]).toBe('sea salt');
	});

	it('offers the name without the text in brackets', () => {
		expect(recipeNameCandidates('sea salt (fine)')).toContain('sea salt');
	});

	it('offers the name cut at the first comma', () => {
		expect(recipeNameCandidates('heavy cream, cold')).toContain('heavy cream');
	});

	it('offers the name with brackets and comma both removed', () => {
		expect(recipeNameCandidates('flour (plain), sifted')).toContain('flour');
	});

	it('offers the singular form', () => {
		expect(recipeNameCandidates('apples')).toContain('apple');
		expect(recipeNameCandidates('tomatoes')).toContain('tomato');
		expect(recipeNameCandidates('berries')).toContain('berry');
	});

	it('keeps a name that ends in double s', () => {
		expect(recipeNameCandidates('cress')).toEqual(['cress']);
	});

	it('gives no candidate for a name without letters or numbers', () => {
		expect(recipeNameCandidates('   ')).toEqual([]);
		expect(recipeNameCandidates('()')).toEqual([]);
	});

	it('lists each candidate one time only', () => {
		const out = recipeNameCandidates('milk');
		expect(out).toEqual([...new Set(out)]);
	});

	it('does not split a name that holds a choice', () => {
		expect(recipeNameCandidates('sugar or honey')).not.toContain('sugar');
	});
});
