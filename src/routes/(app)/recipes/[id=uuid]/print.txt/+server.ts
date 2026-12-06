import type { RequestEvent } from './$types';
import { downloadResponse, guard } from '$lib/server/http';
import { db } from '$lib/server/db';
import { requireUserApi } from '$lib/server/access';
import { getRecipeContent, recipeToPlainText } from '$lib/server/recipes';

export const GET = guard(async (event: RequestEvent) => {
	const user = requireUserApi(event);
	const recipe = await getRecipeContent(db, user.id, event.params.id);
	return downloadResponse(recipeToPlainText(recipe), 'text/plain; charset=utf-8');
});
