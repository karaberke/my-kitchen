<script lang="ts">
	import type { Snippet } from 'svelte';
	import SheetDialog from './SheetDialog.svelte';

	let {
		open = $bindable(false),
		title,
		description = '',
		children: content,
		onclose
	}: {
		open?: boolean;
		title: string;
		description?: string;
		children: Snippet;
		onclose?: () => void;
	} = $props();
	const titleId = $props.id();
</script>

<SheetDialog
	bind:open
	labelledby={titleId}
	class="backdrop:bg-ink/35 sm:open:items-center"
	panelClass="max-h-[90dvh] w-full rounded-t-[24px] bg-cream px-5 pt-3 pb-[calc(22px+env(safe-area-inset-bottom))] sm:max-w-lg sm:rounded-[20px] sm:px-6 sm:pb-6"
	{onclose}
>
	{#snippet children(close)}
		<div class="mx-auto mb-3 h-1 w-9 rounded-full bg-fog sm:hidden" aria-hidden="true"></div>
		<div class="flex items-start justify-between gap-3">
			<div>
				<h2 id={titleId} class="text-[17px]">{title}</h2>
				{#if description}<p class="mt-1 text-[12.5px] leading-relaxed text-sage">
						{description}
					</p>{/if}
			</div>
			<button
				type="button"
				class="icon-btn -mt-1 -mr-2 size-11 flex-none touch-manipulation active:bg-linen-dark"
				data-sheet-close
				aria-label="Close"
				onclick={close}>×</button
			>
		</div>
		<div class="mt-4">{@render content()}</div>
	{/snippet}
</SheetDialog>
