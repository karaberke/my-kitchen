<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { untrack } from 'svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Alert from './Alert.svelte';
	import GroceryMeasureFields from './GroceryMeasureFields.svelte';
	import { GROCERY_LINE_NAME_MAX } from '$lib/shared/text';

	let {
		householdId,
		operationId,
		initial,
		entry = $bindable()
	}: {
		householdId: string;
		operationId: string;
		initial?: { name?: string; quantity?: string; unit?: string; message?: string };
		entry?: HTMLInputElement;
	} = $props();

	const seed = untrack(() => initial);
	let name = $state(seed?.name ?? '');
	let quantity = $state(seed?.quantity ?? '');
	let unit = $state(seed?.unit ?? '');
	let measureOpen = $state(!!(seed?.quantity || seed?.unit));
	let error = $state(seed?.message ?? '');
	let adding = $state(false);

	const addItem: SubmitFunction = ({ formElement, formData, cancel }) => {
		if (adding) return cancel();
		adding = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'failure') {
					error = String(result.data?.message ?? 'Could not add the item.');
					return;
				}
				if (result.type !== 'success') return await update();
				await invalidate('app:grocery');
				error = '';
				if (
					name === formData.get('name') &&
					quantity === formData.get('quantity') &&
					unit === formData.get('unit')
				) {
					name = '';
					quantity = '';
					unit = '';
					measureOpen = false;
					if (formElement.contains(document.activeElement)) entry?.focus({ preventScroll: true });
				}
			} finally {
				adding = false;
			}
		};
	};
</script>

<form method="post" action="?/add" use:enhance={addItem} class="no-print">
	<input type="hidden" name="householdId" value={householdId} />
	<input type="hidden" name="operationId" value={operationId} />
	<div class="flex items-center gap-2">
		<label class="sr-only" for="grocery-name">Add item</label>
		<input
			id="grocery-name"
			name="name"
			class="field min-w-0 flex-1 text-base"
			placeholder="Add an item…"
			required
			maxlength={GROCERY_LINE_NAME_MAX}
			autocomplete="off"
			enterkeyhint="done"
			bind:this={entry}
			bind:value={name}
		/>
		<button
			type="submit"
			disabled={adding}
			class="btn-primary touch-manipulation active:bg-leaf-dark">Add</button
		>
	</div>
	<details bind:open={measureOpen}>
		<summary
			class="min-h-11 w-fit cursor-pointer touch-manipulation rounded-lg py-3 text-[0.85rem] font-semibold text-moss select-none hover:bg-linen active:bg-linen"
			>Quantity and unit</summary
		>
		<div class="grid max-w-sm grid-cols-2 gap-3 pt-0.5 pb-2.5">
			<GroceryMeasureFields bind:quantity bind:unit />
		</div>
	</details>
</form>

{#if error}<Alert class="mb-3" kind="error">{error}</Alert>{/if}
