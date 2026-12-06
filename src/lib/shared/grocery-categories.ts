/** Categories available for pantry ingredients. */
export const GROCERY_CATEGORIES = [
	'Produce',
	'Meat & fish',
	'Dairy & eggs',
	'Bakery',
	'Pantry',
	'Spices',
	'Frozen',
	'Beverages',
	'Household',
	'Other'
] as const;

export type GroceryCategory = (typeof GROCERY_CATEGORIES)[number];

/** The catch-all aisle. */
export const OTHER_CATEGORY: GroceryCategory = 'Other';

export function isGroceryCategory(value: string): value is GroceryCategory {
	return (GROCERY_CATEGORIES as readonly string[]).includes(value);
}

export function groceryCategoryOrOther(category: string): GroceryCategory {
	return isGroceryCategory(category) ? category : OTHER_CATEGORY;
}
