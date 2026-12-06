<script lang="ts">
	import { UNITS } from '$lib/shared/units';

	let {
		quantity = $bindable(''),
		unit = $bindable(''),
		originalUnit
	}: {
		quantity?: string;
		unit?: string;
		originalUnit?: string | null;
	} = $props();
</script>

<label>
	<span class="label">Quantity</span>
	<input
		name="quantity"
		class="field text-base"
		inputmode="decimal"
		placeholder="Optional"
		bind:value={quantity}
	/>
</label>
<label>
	<span class="label">Unit</span>
	<select name="unit" class="field text-base" bind:value={unit}>
		<option value="">No unit</option>
		{#if originalUnit}
			<option value={originalUnit}>{originalUnit} (original unit)</option>
		{/if}
		{#each UNITS as choice (choice.id)}
			<option value={choice.id}>{choice.singular}</option>
		{/each}
	</select>
</label>
