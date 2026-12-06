import { expect, test, type Page } from '@playwright/test';
import { startChatStub } from '../helpers/chat-stub';
import { createRecipe, register } from './helpers';

let stub: Awaited<ReturnType<typeof startChatStub>>;

test.beforeEach(async () => {
	stub = await startChatStub();
});

test.afterEach(async () => {
	await stub.close();
});

async function openCookingChat(page: Page) {
	await register(page, 'ChatLifecycle');
	const recipeId = await createRecipe(page, {
		title: 'Chat lifecycle chicken',
		servings: '2',
		ingredient: { amount: '200', unit: 'g', name: 'chicken breast', match: 'chicken breast' },
		step: 'Bake gently.'
	});
	await page.goto(`/recipes/${recipeId}/cook`);
	const ask = page.getByRole('button', { name: 'Ask', exact: true });
	await ask.click();
	const dialog = page.getByRole('dialog', { name: 'Ask the assistant' });
	return {
		recipeId,
		ask,
		dialog,
		conversation: dialog.getByRole('log', { name: 'Conversation with the assistant' }),
		input: dialog.getByLabel('Your question')
	};
}

test('typed cooking chat keeps the draft and saves an answer that arrives while closed', async ({
	page
}) => {
	const { recipeId, ask, dialog, conversation, input } = await openCookingChat(page);

	await input.fill('Can I use thighs instead?');
	await input.press('Enter');
	await expect.poll(() => stub.requests.length).toBe(1);
	const draft = 'How long should they cook?';
	await input.fill(draft);
	await page.keyboard.press('Escape');
	await expect(dialog).not.toBeVisible();
	const answer = 'Yes, thighs work in this recipe.';
	await stub.release(answer);
	await expect
		.poll(() => page.evaluate((key) => sessionStorage.getItem(key), `recipe-chat:${recipeId}`))
		.toContain(answer);
	await ask.click();
	await expect(conversation).toContainText(answer);
	await expect(input).toHaveValue(draft);

	await page.reload();
	await ask.click();
	await expect(conversation).toContainText(answer);
});

test('clearing cooking chat discards a late answer while the replacement is pending', async ({
	page
}) => {
	const { dialog, conversation, input } = await openCookingChat(page);
	await input.fill('Can I cook this on the stove?');
	await input.press('Enter');
	await expect.poll(() => stub.requests.length).toBe(1);
	await dialog.getByRole('button', { name: 'Clear chat' }).click();
	const replacement = 'Can I freeze the leftovers?';
	await input.fill(replacement);
	await dialog.getByRole('button', { name: 'Send', exact: true }).click();
	const thinking = dialog.getByRole('button', { name: 'Thinking…' });
	await expect(thinking).toBeDisabled();

	const staleAnswer = 'Use a heavy pan.';
	await stub.release(staleAnswer);
	await expect.poll(() => stub.requests.length).toBe(2);
	await expect(thinking).toBeDisabled();
	await stub.release('Yes, freeze the leftovers.');
	await expect(conversation).toContainText('Yes, freeze the leftovers.');
	await expect(conversation).toContainText(replacement);
	await expect(conversation).not.toContainText(staleAnswer);
	await expect(input).toBeEmpty();
});
