<script lang="ts" generics="Row extends { key: number }">
	import type { Snippet } from 'svelte';
	import { move } from '$lib/client/rows';

	let {
		rows = $bindable(),
		rowName,
		onsettle,
		onremove,
		children,
		options
	}: {
		rows: Row[];
		rowName: 'ingredient' | 'step';
		onsettle: () => void;
		onremove: (index: number) => void;
		children: Snippet<[Row, number]>;
		options?: Snippet<[Row, number]>;
	} = $props();

	let dragging = $state<number | null>(null);

	function moveRow(from: number, to: number) {
		rows = move(rows, from, to);
		onsettle();
	}
</script>

<ol class="flex flex-col gap-2.5">
	{#each rows as row, i (row.key)}
		<li
			class="card p-3"
			class:opacity-50={dragging === i}
			ondragover={(e) => {
				if (dragging !== null) e.preventDefault();
			}}
			ondrop={(e) => {
				e.preventDefault();
				if (dragging !== null) moveRow(dragging, i);
				dragging = null;
			}}
		>
			<div class="flex items-start gap-2">
				<button
					type="button"
					class="icon-btn mt-6 cursor-grab touch-none"
					draggable="true"
					ondragstart={() => (dragging = i)}
					ondragend={() => (dragging = null)}
					aria-label="Drag to reorder {rowName} {i + 1}"
					title="Drag to reorder">⋮⋮</button
				>
				{@render children(row, i)}
			</div>
			<div
				class="mt-2 flex items-center gap-2 pl-11"
				class:justify-end={!options}
				class:flex-wrap={!!options}
			>
				{@render options?.(row, i)}
				<button
					type="button"
					class="icon-btn"
					onclick={() => moveRow(i, i - 1)}
					disabled={i === 0}
					aria-label="Move {rowName} {i + 1} up">↑</button
				>
				<button
					type="button"
					class="icon-btn"
					onclick={() => moveRow(i, i + 1)}
					disabled={i === rows.length - 1}
					aria-label="Move {rowName} {i + 1} down">↓</button
				>
				<button
					type="button"
					class="icon-btn text-brick-dark"
					onclick={() => onremove(i)}
					aria-label="Remove {rowName} {i + 1}">✕</button
				>
			</div>
		</li>
	{/each}
</ol>
