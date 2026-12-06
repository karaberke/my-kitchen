import type { Actions, PageServerLoadEvent } from './$types';
import { guard } from '$lib/server/http';
import { requireUser } from '$lib/server/access';
import { handleRecipeSubmit } from '$lib/server/recipe-form';
import { emptyRecipeFormInput } from '$lib/shared/recipe-input';

export const load = guard((event: PageServerLoadEvent) => {
	requireUser(event);
	return { title: 'New recipe', initial: emptyRecipeFormInput() };
});

export const actions: Actions = {
	default: async (event) => {
		requireUser(event);
		return handleRecipeSubmit(event, null);
	}
};
