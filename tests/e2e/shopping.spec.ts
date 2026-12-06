import { expect, test } from '@playwright/test';
import { register } from './helpers';

test('household members share a checklist and can reverse a purchase on a phone', async ({
	browser,
	page
}) => {
	await register(page, 'Jo');
	await page.goto('/household');
	await page.getByRole('link', { name: /Jo's kitchen/ }).click();
	await page.getByRole('button', { name: 'Create invitation link' }).click();
	const invitation = await page.getByLabel('Invitation link').inputValue();

	const phone = await browser.newContext({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true
	});
	const shopper = await phone.newPage();
	try {
		await register(shopper, 'Mo');
		await shopper.goto(invitation);
		await shopper.getByRole('button', { name: /Join/ }).click();
		await expect(shopper).toHaveURL(/\/household\/[0-9a-f-]{36}$/);

		await page.goto('/grocery');
		await page.getByRole('textbox', { name: 'Add item' }).fill('Lemons');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.getByRole('checkbox', { name: 'Lemons', exact: true })).toBeVisible();

		await shopper.goto('/grocery');
		const lemons = shopper.getByRole('checkbox', { name: 'Lemons', exact: true });
		const allChecked = shopper.getByText('Everything is checked off.', { exact: true });
		await lemons.click();
		await expect(lemons).toBeChecked();
		await expect(allChecked).toBeVisible();
		await page.reload();
		await expect(page.getByRole('checkbox', { name: 'Lemons', exact: true })).toBeChecked();

		await lemons.click();
		await expect(lemons).not.toBeChecked();
		await expect(allChecked).toHaveCount(0);
		await shopper.getByRole('button', { name: 'Remove Lemons' }).tap();
		await expect(lemons).toHaveCount(0);
		await expect(shopper.getByText('Your grocery list is empty.', { exact: true })).toBeVisible();
		await page.reload();
		await expect(page.getByRole('checkbox', { name: 'Lemons', exact: true })).toHaveCount(0);
	} finally {
		await phone.close();
	}
});

test.describe('grocery item editor on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test('dismisses an invalid draft with X and saves only the next edit', async ({ page }) => {
		await register(page, 'Pat');
		await page.goto('/grocery');
		await page.getByRole('textbox', { name: 'Add item' }).fill('Lemons');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		const edit = page.getByRole('link', { name: 'Edit Lemons' });
		const dialog = page.getByRole('dialog', { name: 'Edit item' });
		await edit.tap();
		await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
		await dialog.getByLabel('Item name').fill('');
		await dialog.getByLabel('Quantity').fill('9');
		await dialog.getByRole('button', { name: 'Close' }).tap();
		await expect(dialog).not.toBeVisible();
		await expect(edit).toBeFocused();

		await edit.tap();
		await expect(dialog.getByLabel('Item name')).toHaveValue('Lemons');
		await expect(dialog.getByLabel('Quantity')).toBeEmpty();
		await dialog.getByLabel('Item name').fill('Meyer lemons');
		await dialog.getByLabel('Quantity').fill('3');
		await dialog.getByRole('button', { name: 'Save changes' }).tap();
		await expect(dialog).not.toBeVisible();
		await page.reload();
		await expect(page.getByRole('checkbox', { name: 'Meyer lemons' })).toHaveAccessibleDescription(
			'3'
		);
		await page.getByRole('link', { name: 'Edit Meyer lemons' }).tap();
		await expect(dialog.getByLabel('Quantity')).toHaveValue('3');
		await page.keyboard.press('Escape');
		await expect(dialog).not.toBeVisible();
	});
});

test.describe('grocery list without JavaScript', () => {
	test.use({ javaScriptEnabled: false });

	test('collapses a grocery aisle and returns unchecked items to their chosen aisle', async ({
		page
	}) => {
		await register(page, 'Ari');
		await page.goto('/grocery');
		await page.getByRole('textbox', { name: 'Add item' }).fill('Bread');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		const bakery = page.locator('summary').filter({ hasText: 'Bakery' });
		const bread = page.getByRole('checkbox', { name: 'Bread', exact: true });
		await expect(bakery).toBeVisible();
		await bakery.click();
		await expect(bread).toBeHidden();
		await bakery.click();
		await page.getByRole('link', { name: 'Edit Bread' }).click();
		const editor = page.getByRole('region', { name: 'Edit item' });
		await editor.getByRole('combobox', { name: 'Aisle', exact: true }).selectOption('Frozen');
		await editor.getByRole('button', { name: 'Save changes' }).click();
		const frozen = page.locator('summary').filter({ hasText: 'Frozen' });
		await expect(frozen).toBeVisible();
		await expect(bakery).toHaveCount(0);
		await bread.click();
		await expect(frozen).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Remove checked items' })).toBeVisible();
		await bread.click();
		await expect(frozen).toBeVisible();
		await expect(bread).not.toBeChecked();
	});

	test('removes all checked items and keeps the pending items', async ({ page }) => {
		await register(page, 'Kai');
		await page.goto('/grocery');
		const removeChecked = page.getByRole('button', { name: 'Remove checked items', exact: true });
		for (const name of ['Peaches', 'Bananas', 'Pears']) {
			await page.getByRole('textbox', { name: 'Add item' }).fill(name);
			await page.getByRole('button', { name: 'Add', exact: true }).click();
		}
		await expect(removeChecked).toHaveCount(0);
		for (const name of ['Peaches', 'Bananas']) {
			await page.getByRole('checkbox', { name, exact: true }).click();
		}
		await expect(page.getByRole('list', { name: 'Checked off' }).getByRole('checkbox')).toHaveCount(
			2
		);
		await removeChecked.click();
		await expect(removeChecked).toHaveCount(0);
		await page.goto('/grocery');
		await expect(page.getByRole('checkbox')).toHaveCount(1);
		await expect(page.getByRole('checkbox', { name: 'Pears' })).not.toBeChecked();
	});

	test('saves a unit on its own and can clear both fields', async ({ page }) => {
		await register(page, 'Kim');
		await page.goto('/grocery');
		await page.getByRole('textbox', { name: 'Add item' }).fill('Limes');
		await page.getByText('Quantity and unit', { exact: true }).click();
		await page.getByRole('combobox', { name: 'Unit', exact: true }).selectOption('bag');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		const item = page.getByRole('checkbox', { name: 'Limes' });
		await expect(item).toHaveAccessibleDescription('bag');

		const edit = page.getByRole('link', { name: 'Edit Limes' });
		const editor = page.getByRole('region', { name: 'Edit item' });
		const unit = editor.getByRole('combobox', { name: 'Unit', exact: true });
		await edit.click();
		await expect(editor.getByLabel('Quantity')).toBeEmpty();
		await expect(unit).toHaveValue('bag');
		await editor.getByLabel('Quantity').fill('2');
		await editor.getByRole('button', { name: 'Save changes' }).click();
		await expect(item).toHaveAccessibleDescription('2 bags');

		await edit.click();
		await editor.getByLabel('Quantity').fill('');
		await unit.selectOption('');
		await editor.getByRole('button', { name: 'Save changes' }).click();
		await expect(editor).not.toBeVisible();
		await page.goto('/grocery');
		await expect(item).toHaveAccessibleDescription('');
		await edit.click();
		await expect(editor.getByLabel('Quantity')).toBeEmpty();
		await expect(unit).toHaveValue('');
	});
});

for (const javaScriptEnabled of [true, false]) {
	test.describe(`concurrent grocery edits with JavaScript ${javaScriptEnabled ? 'on' : 'off'}`, () => {
		test.use({ javaScriptEnabled });

		test('reviews the current item, retries the draft, and keeps it when the item goes away', async ({
			context,
			page
		}) => {
			await register(page, 'Sam');
			await page.goto('/grocery');
			await page.getByLabel('Add item').fill('Limes');
			await page.getByRole('button', { name: 'Add', exact: true }).click();
			const edit = page.getByRole('link', { name: 'Edit Limes', exact: true });
			await edit.click();
			const role = javaScriptEnabled ? 'dialog' : 'region';
			const editor = page.getByRole(role, { name: 'Edit item' });
			await editor.getByLabel('Quantity').fill('3');

			const otherTab = await context.newPage();
			await otherTab.goto('/grocery');
			await otherTab.getByRole('link', { name: 'Edit Limes', exact: true }).click();
			const otherEditor = otherTab.getByRole(role, { name: 'Edit item' });
			await otherEditor.getByLabel('Item name').fill('Key limes');
			await otherEditor.getByRole('button', { name: 'Save changes' }).click();
			await expect(otherEditor).toBeHidden();

			await editor.getByRole('button', { name: 'Save changes' }).click();
			await expect(editor.getByRole('status')).toContainText('Key limes');
			await expect(editor.getByLabel('Quantity')).toHaveValue('3');
			await editor.getByLabel('Item name').fill('Key limes');
			await editor.getByRole('button', { name: 'Save reviewed changes' }).click();
			await expect(editor).toBeHidden();
			await expect(page.getByRole('checkbox', { name: 'Key limes' })).toHaveAccessibleDescription(
				'3'
			);

			await page.getByRole('link', { name: 'Edit Key limes' }).click();
			await editor.getByLabel('Quantity').fill('7');
			await otherTab.reload();
			if (javaScriptEnabled) {
				const checkbox = otherTab.getByRole('checkbox', { name: 'Key limes' });
				await checkbox.click();
				await expect(checkbox).toBeChecked();
			} else {
				await otherTab.getByRole('button', { name: 'Remove Key limes' }).click();
				await expect(otherTab.getByRole('checkbox', { name: 'Key limes' })).toHaveCount(0);
			}
			await editor.getByRole('button', { name: 'Save changes' }).click();
			await expect(editor.getByRole('alert')).toContainText(
				javaScriptEnabled ? 'checked off' : 'removed'
			);
			await expect(editor.getByLabel('Quantity')).toHaveValue('7');
			await expect(editor.getByRole('button', { name: /Save/ })).toHaveCount(0);
			await editor.getByRole(javaScriptEnabled ? 'button' : 'link', { name: 'Close' }).click();
			await expect(editor).toBeHidden();
		});
	});
}

test('adding an item keeps a newer quantity entered while the request is pending', async ({
	page
}) => {
	await register(page, 'Mel');
	await page.goto('/grocery');
	await page.getByLabel('Add item').fill('Milk');
	await page.getByText('Quantity and unit', { exact: true }).click();
	const quantity = page.getByLabel('Quantity', { exact: true });
	await quantity.fill('1');

	const hold = Promise.withResolvers<void>();
	let pending = false;
	await page.route('**/grocery**', async (route) => {
		if (route.request().method() === 'POST') {
			pending = true;
			await hold.promise;
		}
		await route.continue();
	});
	try {
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await expect.poll(() => pending).toBe(true);
		await quantity.fill('2');
	} finally {
		hold.resolve();
	}
	await expect(page.getByRole('checkbox', { name: 'Milk' })).toHaveAccessibleDescription('1');
	await expect(page.getByLabel('Add item')).toHaveValue('Milk');
	await expect(quantity).toHaveValue('2');
});
