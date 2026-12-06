<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { fmtQty } from '$lib/client/format';
	import { newOperationId } from '$lib/client/ids';
	import type { ChecklistItem } from '$lib/server/grocery/checklist';
	import { INGREDIENT_NAME_MAX } from '$lib/shared/text';
	import { unitLabel, UNITS } from '$lib/shared/units';

	let {
		item,
		householdId,
		operationId,
		onedit
	}: {
		item: ChecklistItem;
		householdId: string;
		operationId: string;
		onedit: (item: ChecklistItem) => void;
	} = $props();
	let pending = $state(false);
	let checkOperation: string | null = null;
	const measure = $derived(item.quantity ? fmtQty(item.quantity, item.unit) : unitLabel(item.unit));

	const submit: SubmitFunction = ({ formData, submitter, cancel }) => {
		if (pending) return cancel();
		pending = true;
		const checking = submitter?.getAttribute('role') === 'checkbox';
		const restoreFocus =
			document.activeElement === submitter && submitter?.matches(':focus-visible');
		if (checking) {
			checkOperation ??= newOperationId();
			formData.set('operationId', checkOperation);
		}
		return async ({ result, update }) => {
			try {
				await update({ reset: false });
				if (result.type === 'failure') await invalidate('app:grocery');
				if (result.type === 'success') checkOperation = null;
				if (restoreFocus && document.activeElement === document.body) {
					const target =
						document.getElementById(`grocery-check-${item.id}`) ??
						document.getElementById('grocery-name');
					target?.focus({ preventScroll: true });
				}
			} finally {
				pending = false;
			}
		};
	};
</script>

{#snippet body()}
	<span
		class={['min-w-0 flex-1 text-base wrap-anywhere', item.checked ? 'font-medium' : 'font-[650]']}
		class:line-through={item.checked}
		class:text-moss={item.checked}>{item.name}</span
	>
	{#if measure}
		<span
			id={'grocery-qty-' + item.id}
			class="max-w-[45%] min-w-0 text-[0.9rem] wrap-anywhere text-moss tabular-nums">{measure}</span
		>
	{/if}
{/snippet}

<li
	class="grid min-h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center border-b border-linen pr-2 pl-[5px] last:border-b-0 max-[32rem]:pr-1 max-[32rem]:pl-0.5"
>
	<form method="post" action="?/check" use:enhance={submit} class="contents">
		<input type="hidden" name="householdId" value={householdId} />
		<input type="hidden" name="operationId" value={operationId} />
		<input type="hidden" name="itemId" value={item.id} />
		<input type="hidden" name="expectedRevision" value={item.revision} />
		<button
			type="submit"
			role="checkbox"
			aria-checked={item.checked}
			aria-label={item.name}
			aria-describedby={measure ? 'grocery-qty-' + item.id : undefined}
			name="checked"
			value={String(!item.checked)}
			disabled={pending}
			id={'grocery-check-' + item.id}
			class="toggle grid min-h-[54px] min-w-[46px] touch-manipulation place-items-center rounded-[0.65rem] active:bg-leaf-soft"
		>
			<span
				class="box flex size-[22px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] text-sm leading-none font-bold"
				aria-hidden="true"
			>
				{#if item.checked}✓{/if}
			</span>
		</button>
		{#if item.checked}
			<span class="item-body">{@render body()}</span>
		{:else}
			<a
				href={'/grocery?edit=' + item.id + '#grocery-editor'}
				id={'grocery-edit-' + item.id}
				aria-label={'Edit ' + item.name}
				aria-haspopup="dialog"
				class="item-body edit-link touch-manipulation active:bg-linen"
				onclick={(event) => {
					if (
						event.metaKey ||
						event.ctrlKey ||
						event.shiftKey ||
						event.altKey ||
						event.button !== 0
					)
						return;
					event.preventDefault();
					onedit(item);
				}}
				>{@render body()}<span
					class="no-print ml-[0.2rem] shrink-0 px-[0.48rem] py-[0.4rem] text-[0.82rem] font-[650] text-leaf-dark"
					>Edit</span
				></a
			>
		{/if}
		<button
			type="submit"
			formaction="?/remove"
			formnovalidate
			disabled={pending}
			aria-label={'Remove ' + item.name}
			title={'Remove ' + item.name}
			class="remove no-print flex min-h-[46px] shrink-0 touch-manipulation items-center justify-center rounded-[0.5rem] px-2 text-[0.82rem] font-[650] text-brick-dark select-none active:bg-brick-soft"
		>
			Remove
		</button>
		{#if !item.checked && (item.needsPantryName || item.needsPantryUnit)}
			<fieldset class="col-span-full grid gap-2.5 px-2 pb-3">
				<legend class="mb-1.5 text-sm text-moss">Choose how to stock this item.</legend>
				{#if item.needsPantryName}
					<label
						><span class="label">Pantry name</span><input
							class="field text-base"
							name="pantryName"
							maxlength={INGREDIENT_NAME_MAX}
							required
						/></label
					>
				{/if}
				{#if item.needsPantryUnit}
					<label
						><span class="label">Pantry unit</span><select
							class="field text-base"
							name="pantryUnit"
							required
						>
							<option value="">Choose a unit</option>
							{#each UNITS as unit (unit.id)}<option value={unit.id}>{unit.singular}</option>{/each}
						</select></label
					>
				{/if}
			</fieldset>
		{/if}
	</form>
</li>

<style>
	.item-body {
		display: flex;
		min-width: 0;
		min-height: 56px;
		align-items: center;
		gap: 0.65rem;
		border-radius: 0.6rem;
		padding: 0.55rem 0.45rem;
		text-align: left;
	}
	@media (max-width: 32rem) {
		.item-body {
			gap: 0.35rem;
		}
	}
	.toggle .box {
		border-color: var(--color-sage);
	}
	.toggle[aria-checked='true'] .box {
		background: var(--color-leaf-dark);
		border-color: var(--color-leaf-dark);
		color: var(--color-cream);
	}
	@media (hover: hover) and (pointer: fine) {
		.toggle:hover,
		.edit-link:hover {
			background: var(--color-linen);
		}
		.remove:hover {
			background: var(--color-brick-soft);
			color: var(--color-brick-dark);
		}
	}
</style>
