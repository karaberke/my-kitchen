<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		open = $bindable(false),
		labelledby,
		class: placement,
		panelClass,
		children,
		onclose
	}: {
		open?: boolean;
		labelledby: string;
		class: string;
		panelClass: string;
		children: Snippet<[() => void]>;
		onclose?: () => void;
	} = $props();

	let dialog: HTMLDialogElement;
	let pressedBackdrop = false;
	function syncOpen(node: HTMLDialogElement) {
		if (open && !node.open) {
			node.showModal();
			node.querySelector<HTMLElement>('[data-sheet-close]')?.focus({ preventScroll: true });
		}
		if (!open && node.open) node.close();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach syncOpen}
	class="sheet-dialog anim-fade m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 open:flex open:items-end open:justify-center {placement}"
	aria-labelledby={labelledby}
	onclose={(event) => {
		if (event.currentTarget.open) return;
		open = false;
		onclose?.();
	}}
	onpointerdown={(event) => (pressedBackdrop = event.target === event.currentTarget)}
	onclick={(event) => {
		if (pressedBackdrop && event.target === event.currentTarget) event.currentTarget.close();
		pressedBackdrop = false;
	}}
>
	<div
		class="anim-sheet overflow-y-auto overscroll-contain shadow-sheet {panelClass}"
		role="document"
	>
		{@render children(() => dialog.close())}
	</div>
</dialog>

<style>
	:global(body:has(.sheet-dialog[open])) {
		overflow: hidden;
	}
</style>
