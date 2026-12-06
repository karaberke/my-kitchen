import { expect, test, type Page } from '@playwright/test';
import { createRecipe, register } from './helpers';

async function stock(page: Page, name: string, quantity: string, unit: string) {
	await page.goto('/pantry');
	await page.getByRole('button', { name: '+ Add stock' }).click();
	await page.locator('#add-name').fill(name);
	await page
		.getByRole('option', { name: new RegExp(name, 'i') })
		.first()
		.click();
	await page.locator('#add-qty').fill(quantity);
	await page.locator('#add-unit').selectOption(unit);
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('adding a qualified pantry name after blur preserves its ingredient identity', async ({
	page
}) => {
	await register(page, 'Alex');
	await page.goto('/pantry');
	await page.getByRole('button', { name: '+ Add stock' }).click();
	const name = page.getByRole('combobox', { name: 'Ingredient', exact: true });
	const quantity = page.getByLabel('Quantity', { exact: true });
	await name.fill('milk');
	await quantity.click();
	await expect(page.getByText(/Proposed: milk/)).toBeVisible();

	await name.fill('milk (powder)');
	const proposal = page.waitForResponse((response) => response.url().includes('ingredientMatch'));
	await quantity.click();
	await (await proposal).finished();
	await quantity.fill('100');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(page.getByText('milk (powder)', { exact: true })).toBeVisible();
	await expect(page.getByText('milk', { exact: true })).toHaveCount(0);
});

test('a grocery purchase joins existing pantry stock under its catalog name', async ({ page }) => {
	await register(page, 'Nadia');
	await stock(page, 'chicken breast', '100', 'g');
	await page.goto('/grocery');
	await page.getByRole('textbox', { name: 'Add item' }).fill('chicken breast');
	await page.getByText('Quantity and unit', { exact: true }).click();
	await page.getByLabel('Quantity', { exact: true }).fill('100');
	await page.getByRole('combobox', { name: 'Unit' }).selectOption('g');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	const item = page.getByRole('checkbox', { name: 'chicken breast', exact: true });
	await item.click();
	await expect(item).toBeChecked();
	await page.goto('/pantry');
	await expect(page.getByText('200 g', { exact: true }).first()).toBeVisible();
	await expect(page.locator('main').getByText('chicken breast', { exact: true })).toHaveCount(1);
});

test('substitute allocations show the lot unit and deduct that amount from the lot', async ({
	page
}) => {
	await register(page, 'Omar');
	const recipeId = await createRecipe(page, {
		title: 'Small chicken supper',
		servings: '1',
		ingredient: { amount: '100', unit: 'g', name: 'chicken breast', match: 'chicken breast' },
		step: 'Cook the chicken.'
	});
	await stock(page, 'chicken thigh', '1', 'kg');
	await page.goto(`/recipes/${recipeId}/cook`);
	await page.getByRole('button', { name: 'Finish & update pantry' }).click();
	await expect(page.getByRole('combobox', { name: 'Planned batch' })).toHaveCount(0);
	await page.getByText('Substitute or note', { exact: true }).click();
	await page.getByLabel('Used a different ingredient').fill('chicken thigh');
	await page
		.getByRole('option', { name: /chicken thigh/i })
		.first()
		.click();
	await page.getByRole('button', { name: 'Use its pantry lots' }).click();
	const allocation = page.getByLabel('Amount to deduct from this lot');
	await expect(allocation).toHaveValue('0.1');
	await expect(allocation.locator('..').locator('span')).toHaveText('kg');
	await page.getByRole('button', { name: 'Deduct from pantry' }).click();
	await expect(page.getByText('Pantry updated: 1 deduction')).toBeVisible();
	await page.goto('/pantry');
	await expect(page.getByText(/^(?:0\.9 kg|900 g)$/).first()).toBeVisible();
	await page.goto('/pantry/history');
	await page.getByRole('button', { name: 'Undo' }).first().click();
	await expect(page.getByText('Undid: Cooked Small chicken supper')).toBeVisible();
	await page.goto('/pantry');
	await expect(page.getByText('1 kg', { exact: true }).first()).toBeVisible();
});
