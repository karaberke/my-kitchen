import { expect, test, type Page } from '@playwright/test';
import { createRecipe, register } from './helpers';
import sharp from 'sharp';
import { stat } from 'node:fs/promises';

declare global {
	interface Window {
		__uploadBytes: number;
	}
}

async function bigPhoto(file: string) {
	const w = 4032;
	const h = 3024;
	const px = Buffer.alloc(w * h * 3);
	let i = 0;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const n = ((x * 7 + y * 13) % 32) - 16;
			px[i++] = Math.max(0, Math.min(255, ((x / w) * 255 + n) | 0));
			px[i++] = Math.max(0, Math.min(255, ((y / h) * 255 + n) | 0));
			px[i++] = Math.max(0, Math.min(255, (((x + y) / (w + h)) * 255 + n) | 0));
		}
	}
	return sharp(px, { raw: { width: w, height: h, channels: 3 } })
		.jpeg({ quality: 92 })
		.toFile(file);
}

/**
 * Playwright reports requestBodySize 0 for SvelteKit's fetch-based multipart submit,
 * so measure the blob actually handed to fetch instead.
 */
async function recordUploadedBytes(page: Page) {
	await page.addInitScript(() => {
		window.__uploadBytes = 0;
		const original = window.fetch;
		window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
			const body = init?.body;
			if (body instanceof FormData) {
				let total = 0;
				for (const [, value] of body.entries()) if (value instanceof Blob) total += value.size;
				window.__uploadBytes = Math.max(window.__uploadBytes, total);
			}
			return original(input, init);
		};
	});
}

async function uploadPhoto(page: Page, title: string, imagePath: string) {
	await createRecipe(page, {
		title,
		servings: '2',
		ingredient: { amount: '', unit: '', name: 'salt' },
		step: 'Season.',
		imagePath
	});
	return page.evaluate(() => window.__uploadBytes);
}

test('a phone-sized photo is downscaled in the browser before upload', async ({
	page
}, testInfo) => {
	const photo = testInfo.outputPath('phone-photo.jpg');
	const { size: original } = await bigPhoto(photo);
	expect(original).toBeGreaterThan(3_000_000);

	await recordUploadedBytes(page);
	await register(page, 'Uma');

	const sent = await uploadPhoto(page, 'Photographed', photo);
	expect(sent).toBeGreaterThan(0);
	expect(sent).toBeLessThan(original / 4);

	const src = (await page.locator('article img').first().getAttribute('src'))!;
	const detail = await page.request.get(src.replace('/thumb', '/detail'));
	expect(detail.status()).toBe(200);
	const meta = await sharp(await detail.body()).metadata();
	expect(meta.format).toBe('webp');
});

test('a small photo is left alone rather than re-encoded', async ({ page }) => {
	await recordUploadedBytes(page);
	await register(page, 'Ulf');
	const photo = 'tests/e2e/fixtures/photo.jpg';
	const small = (await stat(photo)).size;
	const sent = await uploadPhoto(page, 'Small photo', photo);
	expect(sent).toBeGreaterThanOrEqual(small);
});
