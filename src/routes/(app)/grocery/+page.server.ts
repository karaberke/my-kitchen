import { randomUUID } from 'node:crypto';
import { fail, type RequestEvent } from '@sveltejs/kit';
import { householdActor } from '$lib/server/access';
import { AppError } from '$lib/server/errors';
import {
	addChecklistItem,
	checkChecklistItem,
	editChecklistItem,
	removeCheckedItems,
	removeChecklistItem,
	getChecklist
} from '$lib/server/grocery/checklist';
import { actionError, expectedRevision, formText, guard } from '$lib/server/http';
import { parseAmount } from '$lib/shared/amount-parse';
import { operationIdFrom } from '$lib/server/operations';
import type { Actions, PageServerLoadEvent } from './$types';

export const load = guard(async (event: PageServerLoadEvent) => {
	event.depends('app:grocery');
	const ctx = householdActor(event);
	return {
		title: 'Grocery list',
		householdId: ctx.householdId,
		operationId: randomUUID(),
		removeCheckedOperationId: randomUUID(),
		...(await getChecklist(ctx))
	};
});

function formActor(event: RequestEvent, fd: FormData) {
	const ctx = householdActor(event);
	if (formText(fd, 'householdId') !== ctx.householdId)
		throw new AppError(409, 'Your active household changed. Reload the list and try again.');
	return ctx;
}

function itemQuantity(raw: string) {
	const amount = parseAmount(raw);
	if (!amount.ok) throw new AppError(400, amount.error);
	return amount.value;
}

export const actions = {
	add: async (event) => {
		const fd = await event.request.formData();
		const name = formText(fd, 'name');
		const quantity = formText(fd, 'quantity');
		const unit = formText(fd, 'unit');
		try {
			const ctx = formActor(event, fd);
			await addChecklistItem(ctx, {
				name,
				quantity: itemQuantity(quantity),
				unit,
				operationId: operationIdFrom(fd)
			});
			return { ok: true, action: 'add' };
		} catch (err) {
			const failure = actionError(err, 'add');
			return fail(failure.status, { ...failure.data, name, quantity, unit });
		}
	},
	edit: async (event) => {
		const fd = await event.request.formData();
		const fields = {
			householdId: formText(fd, 'householdId'),
			itemId: formText(fd, 'itemId'),
			expectedRevision: expectedRevision(fd),
			name: formText(fd, 'name'),
			quantity: formText(fd, 'quantity'),
			unit: formText(fd, 'unit'),
			category: formText(fd, 'category')
		};
		try {
			await editChecklistItem(formActor(event, fd), {
				...fields,
				quantity: itemQuantity(fields.quantity)
			});
			return { ok: true, action: 'edit' };
		} catch (err) {
			const failure = actionError(err, 'edit');
			return fail(failure.status, {
				...failure.data,
				...fields,
				reviewItem: failure.status === 409 || failure.status === 404
			});
		}
	},
	check: async (event) => {
		const fd = await event.request.formData();
		try {
			const ctx = formActor(event, fd);
			const checked = formText(fd, 'checked');
			if (checked !== 'true' && checked !== 'false')
				throw new AppError(400, 'Choose an item state');
			await checkChecklistItem(ctx, {
				operationId: operationIdFrom(fd),
				itemId: formText(fd, 'itemId'),
				expectedRevision: expectedRevision(fd),
				checked: checked === 'true',
				pantryName: formText(fd, 'pantryName'),
				pantryUnit: formText(fd, 'pantryUnit')
			});
			return { ok: true, action: 'check' };
		} catch (err) {
			return actionError(err, 'check');
		}
	},
	remove: async (event) => {
		const fd = await event.request.formData();
		try {
			await removeChecklistItem(formActor(event, fd), {
				itemId: formText(fd, 'itemId'),
				expectedRevision: expectedRevision(fd)
			});
			return { ok: true, action: 'remove' };
		} catch (err) {
			return actionError(err, 'remove');
		}
	},
	removeChecked: async (event) => {
		const fd = await event.request.formData();
		try {
			const { result } = await removeCheckedItems(formActor(event, fd), {
				expectedRevision: expectedRevision(fd),
				operationId: operationIdFrom(fd)
			});
			return { ok: true, action: 'removeChecked', removed: result.removed };
		} catch (err) {
			return actionError(err, 'removeChecked');
		}
	}
} satisfies Actions;
