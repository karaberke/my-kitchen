<script lang="ts">
	import { onMount, tick } from 'svelte';
	import Alert from '$lib/components/Alert.svelte';
	import { remoteErrorMessage } from '$lib/client/remote';
	import { askRecipe } from '$lib/remote/recipes.remote';
	import {
		LLM_CHAT_ANSWER_MAX_CHARS,
		LLM_CHAT_MAX_TURNS,
		LLM_QUESTION_MAX_CHARS
	} from '$lib/shared/assistant-limits';
	import type { RecipeChatTurn } from '$lib/shared/recipe-input';

	let {
		recipeId,
		step,
		servings,
		storageKey,
		active = true
	}: {
		recipeId: string;
		step?: number;
		servings?: string;
		storageKey?: string;
		active?: boolean;
	} = $props();

	const uid = $props.id();

	let turns = $state<RecipeChatTurn[]>([]);
	let input = $state('');
	let pending = $state(false);
	let error = $state('');
	let listEl = $state<HTMLElement>();
	/** Bumped by "Clear chat" so an answer that arrives afterwards is dropped. */
	let epoch = 0;

	function loadTurns(): RecipeChatTurn[] {
		if (!storageKey) return [];
		try {
			const parsed: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
			if (!Array.isArray(parsed)) return [];
			const out: RecipeChatTurn[] = [];
			for (const turn of parsed) {
				if (typeof turn?.question !== 'string' || typeof turn?.answer !== 'string') continue;
				out.push({
					question: turn.question.slice(0, LLM_QUESTION_MAX_CHARS),
					answer: turn.answer.slice(0, LLM_CHAT_ANSWER_MAX_CHARS)
				});
			}
			return out.slice(-LLM_CHAT_MAX_TURNS);
		} catch {
			return [];
		}
	}

	function saveTurns() {
		if (!storageKey) return;
		try {
			if (turns.length) sessionStorage.setItem(storageKey, JSON.stringify(turns));
			else sessionStorage.removeItem(storageKey);
		} catch {
			// storage full or blocked: the chat still works for this visit
		}
	}

	async function scrollToNewest() {
		await tick();
		if (listEl) listEl.scrollTop = listEl.scrollHeight;
	}

	onMount(() => {
		turns = loadTurns();
		scrollToNewest();
		return () => {
			epoch++;
		};
	});

	async function send() {
		const question = input.trim();
		if (!active || pending || !question) return;
		const mine = epoch;
		pending = true;
		error = '';
		scrollToNewest();
		try {
			const { answer } = await askRecipe({
				recipeId,
				question,
				history: turns.slice(-LLM_CHAT_MAX_TURNS).map((t) => ({
					question: t.question,
					answer: t.answer.slice(0, LLM_CHAT_ANSWER_MAX_CHARS)
				})),
				...(step ? { step } : {}),
				...(servings ? { servings: String(servings) } : {})
			});
			if (mine !== epoch) return;
			turns = [...turns, { question, answer }].slice(-LLM_CHAT_MAX_TURNS);
			if (input.trim() === question) input = '';
			saveTurns();
		} catch (err) {
			if (mine !== epoch) return;
			// The question stays in the box so the cook can send it again.
			error = remoteErrorMessage(err);
		} finally {
			if (mine === epoch) {
				pending = false;
				scrollToNewest();
			}
		}
	}

	function clearChat() {
		epoch++;
		turns = [];
		error = '';
		pending = false;
		saveTurns();
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
		e.preventDefault();
		send();
	}
</script>

<div class="flex flex-col gap-3">
	<div
		bind:this={listEl}
		class="flex max-h-[40dvh] min-h-16 flex-col gap-2.5 overflow-y-auto pr-1"
		role="log"
		aria-label="Conversation with the assistant"
	>
		{#if !turns.length && !pending}
			<p class="text-[12.5px] text-sage">
				Ask about this recipe, for example: Can I swap the butter for oil?
			</p>
		{/if}
		{#each turns as turn, i (i)}
			<p
				class="max-w-[85%] self-end rounded-[14px] bg-linen px-3 py-2 text-[13.5px] leading-relaxed whitespace-pre-line text-ink"
			>
				<span class="sr-only">You: </span>{turn.question}
			</p>
			<p
				class="max-w-[92%] self-start rounded-[14px] border border-sand bg-card px-3 py-2 text-[13.5px] leading-relaxed whitespace-pre-line text-ink-soft"
			>
				<span class="sr-only">Assistant: </span>{turn.answer}
			</p>
		{/each}
	</div>

	<div aria-live="polite">
		{#if pending}
			<p class="text-[12.5px] text-sage">Thinking… this can take a minute.</p>
		{/if}
		{#if error}<Alert kind="error">{error}</Alert>{/if}
	</div>

	<form
		class="flex flex-col gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			send();
		}}
	>
		<label class="label" for="{uid}-question">Your question</label>
		<textarea
			class="field min-h-20 py-2.5"
			id="{uid}-question"
			bind:value={input}
			maxlength={LLM_QUESTION_MAX_CHARS}
			rows="2"
			enterkeyhint="send"
			onkeydown={onKeydown}
			placeholder="Ask a question. Enter sends, Shift+Enter adds a line."></textarea>
		<div class="flex flex-wrap items-center gap-2">
			<button
				type="submit"
				class="btn-primary"
				disabled={!active || pending || !input.trim()}
				aria-busy={pending}
			>
				{pending ? 'Thinking…' : 'Send'}
			</button>
			<button
				type="button"
				class="btn-ghost ml-auto"
				disabled={!turns.length && !pending}
				onclick={clearChat}
			>
				Clear chat
			</button>
		</div>
	</form>

	<p class="text-[11.5px] text-sage-soft">Answers come from the assistant and can be wrong.</p>
</div>
