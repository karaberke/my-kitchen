import { describe, expect, it } from 'vitest';
import config from '../../../svelte.config.js';

/**
 * A social sign-in is a form POST to ?/social whose response is a 303 to the
 * provider. Chrome and Safari check `form-action` against the *redirect* target
 * as well as the form's own action, so a provider origin missing here makes the
 * button do nothing at all — no error, no navigation. Firefox does not check
 * redirects, which is why this can look like it works on a desktop and fail on
 * every phone.
 */
const AUTHORIZE_ORIGINS: Record<string, string> = {
	google: 'https://accounts.google.com',
	microsoft: 'https://login.microsoftonline.com',
	apple: 'https://appleid.apple.com'
};

const formAction = (config.kit?.csp?.directives?.['form-action'] ?? []) as string[];
const scriptSrc = (config.kit?.csp?.directives?.['script-src'] ?? []) as string[];

describe('csp form-action', () => {
	it('still allows the app to post to itself', () => {
		expect(formAction).toContain('self');
	});

	it.each(Object.entries(AUTHORIZE_ORIGINS))('allows the redirect to %s', (_provider, origin) => {
		expect(formAction).toContain(origin);
	});
});

describe('csp script-src', () => {
	it('lets the barcode reader compile its WebAssembly', () => {
		// Without this Chrome refuses the compile and the scanner never starts,
		// while Safari carries on, so the failure looks device-specific.
		expect(scriptSrc).toContain('wasm-unsafe-eval');
	});

	it('still refuses arbitrary script origins', () => {
		expect(scriptSrc).toContain('self');
		expect(scriptSrc).not.toContain('unsafe-eval');
		expect(scriptSrc).not.toContain('unsafe-inline');
	});
});

describe('permissions policy', () => {
	it.each(['/pantry', '/recipes/0b5f4a52-7a3e-4c1d-9e2f-3a4b5c6d7e8f/cook'])(
		'allows only the same-origin camera on %s',
		async (path) => {
			const { applyResponsePolicy } = await import('./http');
			const url = new URL(path, 'https://kitchen.example.test');
			const policy = applyResponsePolicy({ url }, new Response()).headers.get('permissions-policy');
			expect(policy).toContain('camera=(self)');
			expect(policy).toContain('microphone=()');
			expect(policy).toContain('geolocation=()');
		}
	);
});
