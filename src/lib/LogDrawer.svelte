<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import Checkbox from './Checkbox.svelte';
	import { listen, type UnlistenFn } from '@tauri-apps/api/event';
	import { onMount, tick, untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { dialogOrigin, morph } from './dialogMorph';
	import { portal } from './portal';
	import type { Container, LogEvent, LogStreamName, StreamEnded } from './types';

	/**
	 * Live output from one container.
	 *
	 * stdout and stderr arrive interleaved and are shown interleaved, because that is the order
	 * the container wrote them in; the stream each line came from is marked rather than used to
	 * split them into two panes that would no longer agree about what happened first.
	 *
	 * The buffer is bounded. A container logging a megabyte a second would otherwise grow the
	 * webview's memory without limit, and the drawer says when it has dropped lines instead of
	 * quietly showing a window that pretends to be the whole log.
	 */
	interface Props {
		container: Container;
		onClose: () => void;
	}

	const { container, onClose }: Props = $props();

	/** Kept apart from the prop: the drawer is still closing when the prop has gone back to null. */
	const id = untrack(() => container.id);

	/** Roughly a screenful of scrollback many times over; past this the oldest lines go. */
	const MAX_LINES = 2000;

	interface Line {
		key: number;
		stream: LogStreamName;
		text: string;
	}

	let lines = $state<Line[]>([]);
	let dropped = $state(0);
	let ended = $state<string | null>(null);
	let error = $state<string | null>(null);
	let follow = $state(true);
	let viewport = $state<HTMLDivElement | null>(null);

	let nextKey = 0;

	function append(event: LogEvent) {
		if (event.id !== id) return;

		// The daemon frames output in chunks, not lines; splitting here keeps a partial line
		// visible rather than holding it back until the container writes a newline.
		for (const piece of event.text.split('\n')) {
			if (piece === '') continue;
			lines.push({ key: nextKey++, stream: event.stream, text: piece });
		}
		if (lines.length > MAX_LINES) {
			dropped += lines.length - MAX_LINES;
			lines = lines.slice(-MAX_LINES);
		}
	}

	/** What asked for the drawer: it opens out of that button. */
	const origin = dialogOrigin();
	let closeButton = $state<HTMLButtonElement | null>(null);

	onMount(() => {
		closeButton?.focus();
		let unlistenLog: UnlistenFn | null = null;
		let unlistenEnd: UnlistenFn | null = null;
		let closed = false;

		(async () => {
			unlistenLog = await listen<LogEvent>('docker://log', (event) => append(event.payload));
			unlistenEnd = await listen<StreamEnded>('docker://stream-ended', (event) => {
				const payload = event.payload;
				if (payload.kind !== 'logs' || payload.id !== id) return;
				// A stream the daemon ended is not a stream that is still live. Saying so is the
				// difference between "quiet container" and "nothing is being read any more".
				ended = payload.error ?? t('The daemon closed this log stream.');
			});
			if (closed) {
				// The cleanup below already ran and called both `unlisten*?.()` while these were
				// still `null` — this is the only place left that can release what this call just
				// registered; skipping it leaks both listeners for the rest of the session every
				// time the drawer closes before `listen()` settles.
				unlistenLog();
				unlistenEnd();
				return;
			}

			try {
				await invoke('follow_container_logs', { id });
			} catch (cause) {
				error = tb(cause);
			}
		})();

		return () => {
			closed = true;
			unlistenLog?.();
			unlistenEnd?.();
			invoke('stop_container_stream', { kind: 'logs', id }).catch(() => {
				// The stream ends when the app does, at the latest. Nothing to report.
			});
		};
	});

	$effect(() => {
		// Reading `lines.length` is what subscribes this effect to new output.
		lines.length;
		if (!follow || !viewport) return;
		tick().then(() => {
			if (viewport) viewport.scrollTop = viewport.scrollHeight;
		});
	});
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onClose()} />

<div
	class="backdrop"
	use:portal
	role="presentation"
	onclick={(e) => e.target === e.currentTarget && onClose()}
	transition:fade={{ duration: 150 }}
>
	<div class="drawer" role="dialog" aria-modal="true" aria-labelledby="log-title" transition:morph={{ origin }}>
		<div class="sheet overlay" data-sheet></div>
		<div class="content" data-content>
			<header>
				<h2 id="log-title">{container.name}</h2>
				<label class="follow">
					<Checkbox bind:checked={follow} />
					{t('Follow')}
				</label>
				<button type="button" class="btn btn-sm btn-ghost" bind:this={closeButton} onclick={onClose}>{t('Close')}</button>
			</header>

			{#if error}
				<p class="error" role="alert">{error}</p>
			{/if}
			{#if ended}
				<p class="ended" role="alert">{ended}</p>
			{/if}
			{#if dropped > 0}
				<p class="dropped">
					{tn(
						dropped,
						'{n} earlier line is not shown — this drawer keeps the most recent {max}.',
						'{n} earlier lines are not shown — this drawer keeps the most recent {max}.',
						{ max: MAX_LINES }
					)}
				</p>
			{/if}

			<div class="viewport" bind:this={viewport} data-testid="log-viewport">
				{#if lines.length === 0 && !error}
					<p class="empty">{t('Waiting for output…')}</p>
				{/if}
				{#each lines as line (line.key)}
					<div class="line" class:stderr={line.stream === 'stderr'} data-stream={line.stream}>
						{line.text}
					</div>
				{/each}
			</div>
		</div>
	</div>
</div>

<style>
	.backdrop {
		position: fixed;
		/* Phase 39B: matches the window's own rounded, inset shape — see `App.svelte`'s
		   `.app-shell`. A full-bleed `inset: 0` would square the corners off. This element is also
		   the reason no `container-type` may be declared on `main` or `.tab-panel` (Phase 39A):
		   containment would make an ancestor the containing block and this would stop covering the
		   window at all. */
		inset: var(--window-inset);
		border-radius: var(--window-radius);
		background: var(--color-scrim);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 10;
	}

	/* Phase 61E: the overlay material, rounded on every corner — it is centred like a dialog,
	   not docked to an edge — and padded like a dialog's head, so its title sits where theirs do. */
	.drawer {
		width: min(64rem, 100%);
		height: min(70vh, 40rem);
		position: relative;
		display: flex;
	}

	/* Phase 64: surface and content apart, so it opens out of the Logs button like every dialog. */
	.sheet {
		position: absolute;
		inset: 0;
		border-radius: var(--radius-xl);
	}

	.content {
		position: relative;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		border-radius: var(--radius-xl);
		display: flex;
		flex-direction: column;
		padding: var(--space-6);
		gap: var(--space-3);
	}

	header {
		display: flex;
		align-items: center;
		gap: var(--space-4);
	}

	h2 {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-lg);
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.follow {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.error,
	.ended,
	.dropped {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	/* A failed stream is a fact to read, not an action to take: amber, never the confirm red. */
	.error {
		color: var(--color-check-text);
	}

	.viewport {
		flex: 1;
		overflow-y: auto;
		border-radius: var(--radius-sm);
		background: color-mix(in srgb, var(--color-ink) 4%, transparent);
		padding: var(--space-2) var(--space-3);
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		line-height: var(--leading-normal);
		white-space: pre-wrap;
		word-break: break-word;
	}

	/* stderr is marked, not alarmed: plenty of programs log ordinary progress there. */
	.line.stderr {
		color: var(--color-check-text);
	}

	.empty {
		margin: 0;
		color: var(--color-ink-muted);
		font-family: inherit;
	}
</style>
