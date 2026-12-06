<script module lang="ts">
	import type { ChecklistItem } from '$lib/server/grocery/checklist';
	import { Dec } from '$lib/shared/decimal';

	export type EditDraft = {
		householdId: string;
		itemId: string;
		name: string;
		quantity: string;
		unit: string | null;
		category: string;
		expectedRevision: number;
		message?: string;
		latest?: ChecklistItem | null;
	};

	export function draftFor(item: ChecklistItem, householdId: string): EditDraft {
		return {
			householdId,
			itemId: item.id,
			name: item.name,
			quantity: item.quantity ? Dec.from(item.quantity).toString() : '',
			unit: item.unit,
			category: item.category,
			expectedRevision: item.revision
		};
	}
</script>

<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { fmtQty } from '$lib/client/format';
	import Alert from '$lib/components/Alert.svelte';
	import GroceryMeasureFields from '$lib/components/GroceryMeasureFields.svelte';
	import SheetDialog from '$lib/components/SheetDialog.svelte';
	import { GROCERY_CATEGORIES } from '$lib/shared/grocery-categories';
	import { INGREDIENT_NAME_MAX } from '$lib/shared/text';
	import { isUnitId, unitLabel } from '$lib/shared/units';

	let {
		draft,
		current,
		inline = false,
		onclose
	}: {
		draft: EditDraft;
		current?: ChecklistItem;
		inline?: boolean;
		onclose: () => void;
	} = $props();

	const titleId = $props.id();
	const returnHref = $derived('/grocery#grocery-edit-' + draft.itemId);
	let saving = $state(false);
	let error = $state('');
	let refreshed = $state.raw<ChecklistItem | null>();
	const latest = $derived(refreshed === undefined ? draft.latest : refreshed);
	const unavailable = $derived(latest === null || latest?.checked === true);

	const submit: SubmitFunction = ({ cancel }) => {
		if (saving || unavailable) return cancel();
		saving = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'failure') {
					if (result.data?.reviewItem) {
						await invalidate('app:grocery');
						if (page.data.householdId !== draft.householdId) return await update({ reset: false });
						refreshed = current ?? null;
						error = '';
					} else {
						error = String(result.data?.message ?? 'Could not update the item.');
					}
					return;
				}
				await update({ reset: false });
				if (result.type === 'success') onclose();
			} finally {
				saving = false;
			}
		};
	};
</script>

{#snippet header(close?: () => void)}
	<div class="flex items-center justify-between gap-2 pt-[0.85rem] pr-4 pb-[0.4rem] pl-[1.3rem]">
		<h2 id={titleId} class="text-[1.65rem] leading-[1.15] tracking-[-0.025em]">Edit item</h2>
		{#if close}
			<button
				type="button"
				class="editor-close"
				data-sheet-close
				aria-label="Close"
				title="Close"
				onclick={close}>×</button
			>
		{:else}
			<a href={returnHref} class="editor-close" aria-label="Close" title="Close">×</a>
		{/if}
	</div>
{/snippet}

{#snippet fields()}
	<form method="post" action="?/edit" use:enhance={submit}>
		<fieldset
			disabled={saving || unavailable}
			class="grid gap-[0.9rem] px-[1.3rem] pt-2 pb-[1.15rem]"
		>
			{#if latest === null}
				<Alert kind="error">This item was removed. Your draft is shown below.</Alert>
			{:else if latest?.checked}
				<Alert kind="error">This item was checked off. Your draft is shown below.</Alert>
			{:else if latest}
				<Alert kind="warn">
					This item changed. The list now shows <strong>{latest.name}</strong>{latest.quantity
						? ' · ' + fmtQty(latest.quantity, latest.unit)
						: latest.unit
							? ' · ' + unitLabel(latest.unit)
							: ''} · {latest.category}. Review your draft before saving.
				</Alert>
			{/if}
			{#if error || (draft.message && latest === undefined)}
				<Alert kind="error">{error || draft.message}</Alert>
			{/if}
			<input type="hidden" name="householdId" value={draft.householdId} />
			<input type="hidden" name="itemId" value={draft.itemId} />
			<input
				type="hidden"
				name="expectedRevision"
				value={latest?.revision ?? draft.expectedRevision}
			/>
			<label>
				<span class="label">Item name</span>
				<input
					name="name"
					class="field text-base"
					maxlength={Math.max(INGREDIENT_NAME_MAX, draft.name.length)}
					required
					value={draft.name}
				/>
			</label>
			<div class="grid grid-cols-2 gap-3">
				<GroceryMeasureFields
					quantity={draft.quantity}
					unit={draft.unit ?? ''}
					originalUnit={draft.unit && !isUnitId(draft.unit) ? draft.unit : null}
				/>
			</div>
			<label>
				<span class="label">Aisle</span>
				<select name="category" class="field text-base">
					{#each GROCERY_CATEGORIES as category (category)}
						<option value={category} selected={category === draft.category}>{category}</option>
					{/each}
				</select>
			</label>
		</fieldset>
		<div
			class="flex flex-wrap items-center justify-end gap-2 border-t border-sand px-[1.2rem] py-[0.9rem] [@media(max-width:32rem)]:pb-[max(1rem,env(safe-area-inset-bottom))]"
		>
			{#if inline}
				<a class="btn-secondary touch-manipulation" href={returnHref}>Cancel</a>
			{:else}
				<button type="button" class="btn-secondary touch-manipulation" onclick={onclose}
					>Cancel</button
				>
			{/if}
			{#if !unavailable}
				<button type="submit" disabled={saving} class="btn-primary touch-manipulation">
					{latest ? 'Save reviewed changes' : 'Save changes'}
				</button>
			{/if}
		</div>
	</form>
{/snippet}

{#if inline}
	<section id="grocery-editor" class="card my-5 overflow-hidden" aria-labelledby={titleId}>
		{@render header()}
		{@render fields()}
	</section>
{:else}
	<SheetDialog
		open={true}
		labelledby={titleId}
		class="grocery-sheet backdrop:bg-ink/45"
		panelClass="grocery-panel border border-sand bg-card"
		{onclose}
	>
		{#snippet children(close)}
			{@render header(close)}
			{@render fields()}
		{/snippet}
	</SheetDialog>
{/if}

<style>
	:global(html):has(#grocery-editor) {
		scroll-behavior: auto;
	}
	.editor-close {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 2.75rem;
		height: 2.75rem;
		border-radius: 50%;
		color: var(--color-moss);
		font-size: 1.65rem;
		line-height: 1;
		touch-action: manipulation;
	}
	.editor-close:active {
		background: var(--color-linen);
	}
	@media (hover: hover) {
		.editor-close:hover {
			background: var(--color-linen);
		}
	}
	:global(.grocery-panel) {
		width: 100%;
		max-height: calc(100dvh - max(16px, env(safe-area-inset-top)));
		padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);
		border-radius: 1.2rem 1.2rem 0 0;
	}
	@media (width > 32rem) {
		:global(.grocery-sheet[open]) {
			align-items: center;
		}
		:global(.grocery-panel) {
			width: min(29rem, calc(100% - 2rem));
			max-height: calc(100dvh - 2rem);
			padding-inline: 0;
			border-radius: 1.2rem;
			box-shadow: 0 12px 50px rgb(37 46 34 / 25%);
		}
	}
</style>
