import { invalidate } from '$app/navigation';
import type { SubmitFunction } from '@sveltejs/kit';
import { pushToast } from './toast.svelte';

export const keepForm: SubmitFunction =
	() =>
	({ update }) =>
		update({ reset: false });

export function onSuccess(
	message: string | undefined,
	options: {
		reset?: boolean;
		then?: (data: Record<string, unknown> | undefined) => void;
		invalidate?: string;
		/** Reload this key when the server rejected the change. */
		invalidateOnFailure?: string;
	} = {}
): SubmitFunction {
	return () =>
		async ({ result, update }) => {
			await update({ reset: options.reset ?? false });
			if (result.type === 'success') {
				options.then?.(result.data);
				if (message) pushToast(message, { kind: 'success' });
				if (options.invalidate) await invalidate(options.invalidate);
			} else if (result.type === 'failure' && options.invalidateOnFailure) {
				await invalidate(options.invalidateOnFailure);
			}
		};
}
