<script lang="ts">
	import { untrack } from 'svelte';
	import IngredientAutocomplete from '$lib/components/IngredientAutocomplete.svelte';
	import type { UnlinkedGroup } from '$lib/server/ingredient-links';
	import type { IngredientSuggestion } from '$lib/server/ingredients';

	let {
		group,
		index,
		suggestion = null,
		onchoice
	}: {
		group: UnlinkedGroup;
		index: number;
		/** the assistant's pick; it prefills an empty row and still waits for the Link button */
		suggestion?: IngredientSuggestion | null;
		onchoice: (key: string, picked: boolean) => void;
	} = $props();

	// The keyed row owns its selection after mount.
	const initial = untrack(() => group);
	let ingredientId = $state<string | null>(initial.proposal?.ingredientId ?? null);
	let identityLabel = $state<string | null>(initial.proposal?.name ?? null);
	let createIdentity = $state(false);
	let search = $state(initial.name);

	// Only an empty row takes the assistant's pick; a choice of the user stays.
	let suggested = $state(false);
	$effect(() => {
		if (!suggestion || ingredientId || createIdentity) return;
		ingredientId = suggestion.id;
		identityLabel = suggestion.name;
		suggested = true;
	});

	$effect(() => {
		onchoice(group.key, !!ingredientId || createIdentity);
	});
</script>

<li class="card p-3.5">
	<input type="hidden" name="link.{index}.name" value={group.name} />
	<div class="flex flex-wrap items-baseline justify-between gap-2">
		<span class="text-[14px] font-bold">{group.name}</span>
		<span class="text-[11.5px] text-sage">
			{group.rowCount}
			{group.rowCount === 1 ? 'row' : 'rows'} · {group.recipeTitles.join(', ')}
		</span>
	</div>
	{#if group.proposal}
		<p class="mt-1 text-[11.5px] text-sage">
			Proposed: <strong>{group.proposal.name}</strong>
			{#if group.proposal.matchedOn === 'alias'}· through the other name “{group.proposal
					.matchedText}”{/if}
		</p>
	{/if}
	{#if suggested && suggestion && ingredientId === suggestion.id}
		<p class="mt-1 text-[11.5px] text-sage">
			Suggested by the assistant: <strong>{suggestion.name}</strong>
		</p>
	{/if}
	<div class="mt-2">
		<label class="sr-only" for="link-{index}">Pantry ingredient for {group.name}</label>
		<IngredientAutocomplete
			bind:name={search}
			bind:ingredientId
			bind:identityLabel
			bind:createIdentity
			inputId="link-{index}"
			fieldName="link.{index}.match.name"
			placeholder="Search the pantry catalog"
		/>
	</div>
</li>
