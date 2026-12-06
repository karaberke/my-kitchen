<script lang="ts">
	import { enhance } from '$app/forms';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import type { PageProps } from './$types';
	import { onSuccess } from '$lib/client/enhance';
	import Alert from '$lib/components/Alert.svelte';
	import GroceryChecklistRow from '$lib/components/GroceryChecklistRow.svelte';
	import GroceryItemEditor, {
		draftFor,
		type EditDraft
	} from '$lib/components/GroceryItemEditor.svelte';
	import GroceryAddForm from '$lib/components/GroceryAddForm.svelte';
	import type { ChecklistItem } from '$lib/server/grocery/checklist';
	import PollRevisions from '$lib/components/PollRevisions.svelte';
	import { GROCERY_CATEGORIES } from '$lib/shared/grocery-categories';

	let { data, form }: PageProps = $props();
	let entry = $state<HTMLInputElement>();
	let enhanced = $state(false);
	let editing = $state.raw<EditDraft | null>(null);
	const editFailure = $derived(
		form?.form === 'edit' && form.householdId === data.householdId && form.itemId ? form : undefined
	);
	const inlineDraft: EditDraft | null = $derived.by(() => {
		if (editFailure) {
			const current = data.items.find((item) => item.id === editFailure.itemId);
			return { ...editFailure, latest: editFailure.reviewItem ? (current ?? null) : undefined };
		}
		const id = page.url.searchParams.get('edit');
		const requested = data.items.find((item) => !item.checked && item.id === id);
		return requested ? draftFor(requested, data.householdId) : null;
	});
	const shownDraft = $derived(
		enhanced ? (editing?.householdId === data.householdId ? editing : null) : inlineDraft
	);

	function openEditor(item: ChecklistItem) {
		editing = draftFor(item, data.householdId);
	}

	onMount(() => {
		editing = inlineDraft;
		enhanced = true;
	});

	async function closeEditor(draft: EditDraft) {
		if (editing !== draft) return;
		editing = null;
		if (page.url.searchParams.has('edit') || editFailure) replaceState('/grocery', page.state);
		await tick();
		const trigger = document.getElementById('grocery-edit-' + draft.itemId);
		const parentDetails = trigger?.closest('details');
		const target =
			trigger && (!parentDetails || parentDetails.open)
				? trigger
				: (parentDetails?.querySelector('summary') ?? entry);
		target?.focus({ preventScroll: true });
	}

	let aisleOpen = $state<Record<string, boolean>>({});
	const pendingAisles = $derived(
		GROCERY_CATEGORIES.map((category) => ({
			category,
			items: data.items.filter((item) => !item.checked && item.category === category)
		})).filter((aisle) => aisle.items.length > 0)
	);
	const checkedItems = $derived(data.items.filter((item) => item.checked));
</script>

<section
	class="grocery mx-auto w-full max-w-[43.5rem] pt-4 text-base leading-[1.45] md:pt-6"
	data-mobile-layout="inset"
	aria-label="Grocery list"
>
	{#key data.householdId}
		<GroceryAddForm
			householdId={data.householdId}
			operationId={data.operationId}
			initial={form?.form === 'add' ? form : undefined}
			bind:entry
		/>
	{/key}

	{#if form?.message && form.form !== 'add' && !editFailure}
		<Alert class="mb-3" kind="error">{form.message}</Alert>
	{/if}

	{#snippet itemList(label: string, items: ChecklistItem[])}
		<ul
			class="overflow-clip rounded-2xl border border-sand bg-card shadow-[0_2px_4px_#35472c07]"
			aria-label={label}
		>
			{#each items as item (item.id)}
				<GroceryChecklistRow
					{item}
					householdId={data.householdId}
					operationId={data.operationId}
					onedit={openEditor}
				/>
			{/each}
		</ul>
	{/snippet}

	{#each pendingAisles as aisle (aisle.category)}
		{@const key = `${data.householdId}:${aisle.category}`}
		<section class="aisle">
			<details
				class="group"
				open={aisleOpen[key] ?? true}
				ontoggle={(event) => (aisleOpen[key] = event.currentTarget.open)}
			>
				<summary
					class="min-h-11 w-fit cursor-pointer touch-manipulation rounded-[0.65rem] py-[0.35rem] pr-[0.65rem] pl-[0.2rem] select-none group-open:mb-[0.6rem] hover:bg-linen active:bg-linen"
				>
					<h2 class="aisle-heading inline-flex items-baseline gap-[0.55rem] align-middle">
						{aisle.category}
						<span class="count">{aisle.items.length}</span>
					</h2>
				</summary>
				{@render itemList(aisle.category, aisle.items)}
			</details>
		</section>
	{/each}
	{#if !pendingAisles.length}
		<p class="mt-[1.2rem] rounded-2xl border border-sand bg-card p-4 text-moss" role="status">
			{checkedItems.length ? 'Everything is checked off.' : 'Your grocery list is empty.'}
		</p>
	{/if}
	{#if checkedItems.length}
		<section class="aisle">
			<div class="mb-[0.6rem] flex flex-wrap items-baseline justify-between gap-[0.55rem]">
				<h2 class="aisle-heading flex items-baseline gap-[0.55rem]">
					Checked off <span class="count">{checkedItems.length}</span>
				</h2>
				<form
					method="post"
					action="?/removeChecked"
					class="no-print"
					use:enhance={onSuccess('Checked items removed.', {
						invalidateOnFailure: 'app:grocery'
					})}
				>
					<input type="hidden" name="householdId" value={data.householdId} />
					<input type="hidden" name="operationId" value={data.removeCheckedOperationId} />
					<input type="hidden" name="expectedRevision" value={data.revisions.grocery} />
					<button
						type="submit"
						class="min-h-[46px] cursor-pointer touch-manipulation rounded-lg px-2 text-[0.82rem] font-[650] text-brick-dark select-none hover:bg-brick-soft active:bg-brick-soft"
					>
						Remove checked items
					</button>
				</form>
			</div>
			{@render itemList('Checked off', checkedItems)}
		</section>
	{/if}

	{#if shownDraft}
		{@const draft = shownDraft}
		{#key draft}
			<GroceryItemEditor
				{draft}
				current={data.items.find((item) => item.id === draft.itemId)}
				inline={!enhanced}
				onclose={() => closeEditor(draft)}
			/>
		{/key}
	{/if}

	{#if enhanced}
		<footer
			class="no-print mt-[2.2rem] border-t border-sand pt-[0.8rem] [&_button]:min-h-11 [&_button]:cursor-pointer [&_button]:touch-manipulation [&_button]:rounded-lg [&_button]:text-[0.84rem] [&_button]:font-normal [&_button]:text-moss [&_button]:underline [&_button]:underline-offset-2 [&_button]:hover:bg-linen"
		>
			<PollRevisions
				householdId={data.householdId}
				watch={['grocery']}
				initial={data.revisions}
				intervalMs={data.pollMs}
				dependsOn="app:grocery"
				hasDirtyInput={() => !!entry?.value || !!editing}
			/>
		</footer>
	{/if}
</section>

<style>
	.aisle {
		margin-block-start: 1.2rem;
	}
	.aisle + .aisle {
		margin-block-start: 1.75rem;
	}
	.aisle-heading {
		font-size: 1.58rem;
		letter-spacing: -0.025em;
		line-height: 1.15;
	}
	.count {
		font: 400 0.85rem/1.45 var(--font-sans);
		font-variant-numeric: tabular-nums;
		letter-spacing: 0;
		color: var(--color-moss);
	}
	.grocery :global(.field) {
		min-height: 46px;
		min-width: 0;
		padding: 0.65rem 0.82rem;
		border-color: #bfb7a3;
		border-radius: 0.7rem;
		font-size: 1rem;
	}
	.grocery :global(.field::placeholder) {
		color: #67705f;
	}
	.grocery :global(.label) {
		margin-bottom: 0.35rem;
		font-size: 0.82rem;
		font-weight: 650;
	}
	.grocery :global(.btn-primary),
	.grocery :global(.btn-secondary) {
		min-height: 46px;
		padding: 0.55rem 1.05rem;
		border-radius: 0.72rem;
		font-size: 1rem;
		font-weight: 650;
		line-height: 1.45;
		touch-action: manipulation;
	}
	.grocery :global(.btn-primary) {
		background: var(--color-leaf-dark);
		color: white;
	}
	.grocery :global(.btn-secondary) {
		background: var(--color-card);
		border-color: #bfb7a3;
	}
	.grocery :global(:focus-visible) {
		outline: 3px solid var(--color-leaf-dark);
		outline-offset: 3px;
	}
	@media (hover: hover) and (pointer: fine) {
		.grocery :global(.btn-primary:hover) {
			background: #2d5233;
		}
		.grocery :global(.btn-secondary:hover) {
			background: var(--color-linen);
		}
	}
	.grocery :global(.btn-primary:active) {
		background: #284a2d;
	}
</style>
