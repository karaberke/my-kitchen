import { expect, it } from 'vitest';
import { isGroceryCategory } from './grocery-categories';

it('accepts pantry categories in their canonical spelling', () => {
	expect(isGroceryCategory('Frozen')).toBe(true);
	expect(isGroceryCategory('frozen')).toBe(false);
});
