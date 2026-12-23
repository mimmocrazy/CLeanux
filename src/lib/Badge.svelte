<script lang="ts">
	/**
	 * A short state word, in a shape the eye can find without reading it.
	 *
	 * The app already had three unrelated implementations of the same object: the Safe /
	 * Check First classification pills in `ScanResultRow`, the container-state pill in
	 * `ContainerRow` (whose `running` variant pulled `--accent`, a variable Phase 19A
	 * deleted), and the global `.pill-tag`. Three spellings of one idea is how a badge for a
	 * *new* state ends up being a fourth.
	 *
	 * **The variant names describe consequence, not colour**, which is the point of a closed
	 * set. `DESIGN.md`'s Danger/Classification Split says that green and amber classify how
	 * much thought something needs, while red says an action cannot be undone — so a caller
	 * asking for `danger` is stating a consequence and not picking red, and a screen that
	 * wanted three tones of green could not get them from here.
	 *
	 * `neutral` is the default on purpose. A badge that means nothing in particular should be
	 * the cheapest one to reach for; a coloured one should take a deliberate keystroke.
	 *
	 * `dot` is the one thing here that is not a classification. A container is running or it is
	 * not, and that is a *measurement* — `DESIGN.md`'s split reserves the classification fills
	 * for how much thought an action needs, so liveness gets a 5px indicator instead of a fill.
	 * Green for a live thing is the one convention every tool in this space already shares
	 * (Docker, systemd, kubectl), and refusing it would cost scanability to protect a rule the
	 * dot does not actually break: the badge's own colour is still neutral.
	 */
	interface Props {
		/** Consequence, not colour. */
		variant?: 'neutral' | 'safe' | 'check-first' | 'danger';
		/**
		 * A *measurement*, for the tables where the badge reports what something is doing rather
		 * than what doing something to it would cost — Phase 22C.
		 *
		 * `listen` is not safer than `estab` and `time_wait` is not a warning, so none of these
		 * may borrow the classification fills above. They read from `--state-*` instead, a family
		 * that exists precisely so a kernel state can be findable without being graded.
		 *
		 * `stream` and `datagram` name a transport, not a socket state — Phase 23D. Still a
		 * categorical fact read from the same family: TCP is not "better than" UDP the way
		 * `estab` is not "better than" `time_wait`, so it belongs beside them, not in a new one.
		 */
		tone?: 'open' | 'active' | 'transient' | 'stream' | 'datagram';
		/** Liveness, not consequence: `live` is green, `idle` is faint, absent is no dot at all. */
		dot?: 'live' | 'idle';
		label: string;
		/** The longer reason, for the pointer. Never the only place a consequence is stated. */
		title?: string;
	}

	const { variant = 'neutral', tone, dot, label, title }: Props = $props();

	// One badge carries one colour. Nothing in the app is both a consequence and a measurement,
	// so a caller passing both is a mistake — and the safe way to resolve it is for the
	// consequence to win: "this cannot be undone" outranks "this is what the kernel reports".
	const fill = $derived(variant !== 'neutral' ? variant : (tone ?? 'neutral'));
</script>

<span class="badge {fill}" {title}>
	{#if dot}
		<span class="dot {dot}" aria-hidden="true"></span>
	{/if}
	{label}
</span>

<style>
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		flex-shrink: 0;
		padding: 0.05rem var(--space-2);
		border: 1px solid transparent;
		border-radius: var(--radius-pill);
		font-size: 0.72rem;
		font-weight: 500;
		/* Sized to sit *inside* a table row rather than to set its height — Phase 21B. At
		   line-height 1.5 the badge box came out roughly 0.25rem taller than the 0.82rem text
		   beside it, which is invisible in `SocketList`, where every row carries one, and
		   obvious in `DiskTree`, where only some do: the rows with a caveat stood proud of the
		   rows without one, so a list of folders had a ragged rhythm that meant nothing. */
		line-height: 1.3;
		white-space: nowrap;
	}

	.neutral {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
		border-color: color-mix(in srgb, var(--color-ink) 12%, transparent);
		color: var(--color-ink-muted);
	}

	.safe {
		background: var(--color-safe-bg);
		border-color: color-mix(in srgb, var(--color-safe-text) 35%, transparent);
		color: var(--color-safe-text);
	}

	.check-first {
		background: var(--color-check-bg);
		border-color: color-mix(in srgb, var(--color-check-text) 35%, transparent);
		color: var(--color-check-text);
	}

	/* No fill. A filled red badge on a dense table reads as an error the user has to clear,
	   and most of the rows carrying one are working exactly as intended. */
	.danger {
		border-color: color-mix(in srgb, var(--color-danger) 45%, transparent);
		color: var(--color-danger);
	}

	/* The measurement tones. Same shape as the classification fills — a wash, a hairline and the
	   hue as text — so a table mixing the two families has one badge, not two. The percentages
	   are lower than `.safe` and `.check-first` use on purpose: a state badge appears on every
	   row of a long table, where the classification badges appear on some rows of a short one. */
	.open {
		background: color-mix(in srgb, var(--state-open) 12%, transparent);
		border-color: color-mix(in srgb, var(--state-open) 32%, transparent);
		color: var(--state-open);
	}

	.active {
		background: color-mix(in srgb, var(--state-active) 12%, transparent);
		border-color: color-mix(in srgb, var(--state-active) 32%, transparent);
		color: var(--state-active);
	}

	.transient {
		background: color-mix(in srgb, var(--state-transient) 12%, transparent);
		border-color: color-mix(in srgb, var(--state-transient) 32%, transparent);
		color: var(--state-transient);
	}

	.stream {
		background: color-mix(in srgb, var(--state-stream) 12%, transparent);
		border-color: color-mix(in srgb, var(--state-stream) 32%, transparent);
		color: var(--state-stream);
	}

	.datagram {
		background: color-mix(in srgb, var(--state-datagram) 12%, transparent);
		border-color: color-mix(in srgb, var(--state-datagram) 32%, transparent);
		color: var(--state-datagram);
	}

	.dot {
		width: 5px;
		height: 5px;
		flex-shrink: 0;
		border-radius: var(--radius-pill);
	}

	.dot.live {
		background: var(--color-safe-text);
	}

	.dot.idle {
		background: var(--color-ink-faint);
	}
</style>
