<script lang="ts" module>
	import type { RecipeIngredientInput } from '$lib/shared/recipe-input';

	export interface IngredientRow extends RecipeIngredientInput {
		key: number;
		identityLabel: string | null;
		proposed: boolean;
	}

	let seq = 0;
	/** A row from stored recipe data; `identityLabels` names the linked ingredients. */
	export const rowFrom = (
		i: RecipeIngredientInput,
		identityLabels: Record<string, string>
	): IngredientRow => ({
		key: ++seq,
		name: i.name,
		ingredientId: i.ingredientId,
		identityLabel: i.ingredientId ? (identityLabels[i.ingredientId] ?? i.name) : null,
		createIdentity: !!i.createIdentity,
		proposed: !!i.proposed,
		amount: i.amount,
		unit: i.unit,
		preparation: i.preparation,
		group: i.group,
		optional: i.optional
	});
	export const blankIngredient = (group = ''): IngredientRow => ({
		key: ++seq,
		name: '',
		ingredientId: null,
		identityLabel: null,
		createIdentity: false,
		proposed: false,
		amount: '',
		unit: '',
		preparation: '',
		group,
		optional: false
	});
</script>

<script lang="ts">
	import IngredientAutocomplete from './IngredientAutocomplete.svelte';
	import Alert from './Alert.svelte';
	import RecipeRowList from './RecipeRowList.svelte';
	import { parseAmount } from '$lib/shared/amount-parse';
	import { UNITS, normalizeUnitInput } from '$lib/shared/units';
	import { focusRow } from '$lib/client/rows';
	import type { FieldErrors } from '$lib/shared/recipe-input';

	/**
	 * The ingredient rows of the recipe form: fields, add, remove, move and drag.
	 * `onsettle` tells the form that the rows changed shape, so it compares for real.
	 */
	let {
		rows = $bindable(),
		errors,
		onsettle
	}: {
		rows: IngredientRow[];
		errors: FieldErrors;
		onsettle: () => void;
	} = $props();

	let amountErrors = $state<Record<number, string>>({});

	function addIngredient(after?: number) {
		const idx = after === undefined ? rows.length : after + 1;
		const group = rows[after ?? rows.length - 1]?.group ?? '';
		rows = [...rows.slice(0, idx), blankIngredient(group), ...rows.slice(idx)];
		focusRow('ing', idx, 'amount');
		onsettle();
	}
	function removeIngredient(i: number) {
		rows = rows.filter((_, idx) => idx !== i);
		if (!rows.length) rows = [blankIngredient()];
		focusRow('ing', Math.max(0, i - 1), 'name');
		onsettle();
	}
	function checkAmount(i: number) {
		const r = parseAmount(rows[i].amount);
		amountErrors[i] = r.ok ? '' : r.error;
	}
	function normaliseUnit(i: number) {
		const raw = rows[i].unit.trim();
		if (!raw) return;
		const norm = normalizeUnitInput(raw);
		if (norm) rows[i].unit = norm;
	}

	const unitOptions = UNITS.map((u) => ({
		id: u.id,
		label: u.plural === u.singular ? u.singular : `${u.singular} / ${u.plural}`
	}));
</script>

<section>
	<div class="mb-2 flex items-end justify-between">
		<h2 class="text-[17px]">Ingredients</h2>
		<span class="text-[11.5px] text-sage"
			>Amounts like 2, 1.5, 1/2 or 1 ½ · leave empty for “to taste”</span
		>
	</div>
	{#if errors.ingredients}<Alert class="mb-2" kind="error">{errors.ingredients}</Alert>{/if}
	<RecipeRowList bind:rows rowName="ingredient" {onsettle} onremove={removeIngredient}>
		{#snippet children(row, i)}
			<div class="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_1fr_1.6fr]">
				<div>
					<label class="label" for="ing-{i}-amount">Amount</label>
					<input
						class="field {errors[`ing.${i}.amount`] || amountErrors[i] ? 'field-error' : ''}"
						id="ing-{i}-amount"
						name="ing.{i}.amount"
						bind:value={row.amount}
						inputmode="decimal"
						placeholder="500"
						onblur={() => checkAmount(i)}
						aria-invalid={!!(errors[`ing.${i}.amount`] || amountErrors[i])}
					/>
					{#if errors[`ing.${i}.amount`] || amountErrors[i]}<p class="error-text">
							{errors[`ing.${i}.amount`] ?? amountErrors[i]}
						</p>{/if}
				</div>
				<div>
					<label class="label" for="ing-{i}-unit">Unit</label>
					<input
						class="field {errors[`ing.${i}.unit`] ? 'field-error' : ''}"
						id="ing-{i}-unit"
						name="ing.{i}.unit"
						bind:value={row.unit}
						list="unit-options"
						placeholder="g"
						onblur={() => normaliseUnit(i)}
						aria-invalid={!!errors[`ing.${i}.unit`]}
					/>
					{#if errors[`ing.${i}.unit`]}<p class="error-text">
							{errors[`ing.${i}.unit`]}
						</p>{/if}
				</div>
				<div>
					<label class="label" for="ing-{i}-name">Ingredient</label>
					<IngredientAutocomplete
						inputId="ing-{i}-name"
						fieldName="ing.{i}.name"
						bind:name={row.name}
						bind:ingredientId={row.ingredientId}
						bind:identityLabel={row.identityLabel}
						bind:createIdentity={row.createIdentity}
						bind:proposed={row.proposed}
						propose="recipe"
						onenter={() => focusRow('ing', i, 'preparation')}
					/>
					{#if errors[`ing.${i}.name`]}<p class="error-text">
							{errors[`ing.${i}.name`]}
						</p>{/if}
				</div>
				<div class="sm:col-span-2">
					<label class="label" for="ing-{i}-preparation">Preparation / original wording</label>
					<input
						class="field"
						id="ing-{i}-preparation"
						name="ing.{i}.preparation"
						bind:value={row.preparation}
						placeholder="diced, or “1 can (400 ml)”"
						onkeydown={(e) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								addIngredient(i);
							}
						}}
					/>
				</div>
				<div class="flex flex-col gap-1">
					<label class="label" for="ing-{i}-group"
						>Group <span class="font-normal text-sage">(optional)</span></label
					>
					<input
						class="field"
						id="ing-{i}-group"
						name="ing.{i}.group"
						bind:value={row.group}
						placeholder="Dough, Topping…"
						list="group-options"
					/>
				</div>
			</div>
		{/snippet}
		{#snippet options(row, i)}
			<label class="flex min-h-9 items-center gap-2 text-[12.5px]"
				><input
					type="checkbox"
					name="ing.{i}.optional"
					bind:checked={row.optional}
					class="h-4 w-4 accent-leaf"
				/> Optional</label
			>
			<span class="flex-1"></span>
		{/snippet}
	</RecipeRowList>
	<button type="button" class="btn-secondary btn-sm mt-2.5" onclick={() => addIngredient()}
		>+ Add ingredient</button
	>
	<datalist id="unit-options"
		>{#each unitOptions as u (u.id)}<option value={u.id}>{u.label}</option>{/each}</datalist
	>
	<datalist id="group-options"
		>{#each [...new Set(rows.map((r) => r.group).filter(Boolean))] as g (g)}<option value={g}
			></option>{/each}</datalist
	>
</section>
