<script lang="ts">
	import type { Snippet } from 'svelte';
	import { UNITS } from '$lib/shared/units';
	import { LOCATION_MAX_CHARS } from '$lib/shared/text';

	let {
		idPrefix,
		quantity = $bindable(''),
		unit = $bindable(''),
		quantityName = 'quantity',
		quantityLabel,
		unitPlaceholder,
		unitHint,
		locationPlaceholder,
		locationList,
		expiresHint,
		children
	}: {
		idPrefix: string;
		quantity?: string;
		unit?: string;
		quantityName?: string;
		quantityLabel: string;
		/** When set the unit must be chosen: this text is the disabled first option. */
		unitPlaceholder?: string;
		unitHint?: string;
		locationPlaceholder: string;
		/** The id of a `<datalist>` that suggests locations. */
		locationList?: string;
		expiresHint?: string;
		children?: Snippet;
	} = $props();
</script>

<div class="grid grid-cols-2 gap-3">
	<div>
		<label class="label" for="{idPrefix}-qty">{quantityLabel}</label>
		<input
			class="field"
			id="{idPrefix}-qty"
			name={quantityName}
			inputmode="decimal"
			required
			placeholder="500"
			bind:value={quantity}
		/>
	</div>
	<div>
		<label class="label" for="{idPrefix}-unit">Unit</label>
		<select
			class="field"
			id="{idPrefix}-unit"
			name="unit"
			required={!!unitPlaceholder}
			bind:value={unit}
		>
			{#if unitPlaceholder}<option value="" disabled>{unitPlaceholder}</option>{/if}
			{#each UNITS as u (u.id)}<option value={u.id}
					>{u.singular}{u.plural !== u.singular ? ` / ${u.plural}` : ''}</option
				>{/each}
		</select>
		{#if unitHint}<p class="hint">{unitHint}</p>{/if}
	</div>
	{@render children?.()}
	<div>
		<label class="label" for="{idPrefix}-loc">Location</label>
		<input
			class="field"
			id="{idPrefix}-loc"
			name="location"
			list={locationList}
			placeholder={locationPlaceholder}
			maxlength={LOCATION_MAX_CHARS}
		/>
	</div>
	<div>
		<label class="label" for="{idPrefix}-exp"
			>Use-by date <span class="font-normal text-sage">(optional)</span></label
		>
		<input class="field" id="{idPrefix}-exp" name="expiresOn" type="date" />
		{#if expiresHint}<p class="hint">{expiresHint}</p>{/if}
	</div>
</div>
