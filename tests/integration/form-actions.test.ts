import { expect, it } from 'vitest';

const pages = import.meta.glob<{ actions?: Record<string, unknown> }>(
	'../../src/routes/**/+page.server.ts'
);

it('keeps every page form submittable through SvelteKit', async () => {
	// SvelteKit accepts this mix at build time but rejects every POST to that page.
	const mixed = [];
	for (const [path, load] of Object.entries(pages)) {
		const { actions } = await load();
		if (actions && 'default' in actions && Object.keys(actions).length > 1) mixed.push(path);
	}
	expect(mixed).toEqual([]);
});
