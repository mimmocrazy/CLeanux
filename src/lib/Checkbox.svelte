<script lang="ts">
	/**
	 * A checkbox that is a checkbox.
	 *
	 * `DESIGN.md` lists raw native form chrome as an anti-reference — a GTK checkbox appearing
	 * next to a styled control breaks the "installed software" illusion the moment it renders.
	 * Nine components were drawing one, styled with nothing but `accent-color`.
	 *
	 * **The real `<input type="checkbox">` stays in the DOM and stays the interactive element.**
	 * It is `appearance: none` and drawn in CSS, with the tick overlaid on top and inert to the
	 * pointer. Nothing is hidden, nothing is proxied through a `<div role="checkbox">`, so the
	 * keyboard behaviour, the form semantics and the twenty-one existing
	 * `getByRole('checkbox')` assertions across the suite all keep working — which is the point
	 * of doing it this way rather than the easy way.
	 *
	 * It deliberately renders **no label of its own**. Every caller already wraps it in one
	 * (`ScanResultRow`'s `.pick`, `UnitsList`'s filter row), and a `<label>` nested inside a
	 * `<label>` is invalid. Standalone callers pass `ariaLabel`.
	 *
	 * Phase 29 replaced the two instantly-swapped `lucide` icons with one inline SVG that draws
	 * itself in, but translated the reference through DESIGN.md's Inverted Fill Rule rather than
	 * reproducing it — the box stayed a solid ink fill with the tick cut out of it, unlike the
	 * source's own stroke-only outline. Phase 31B reverses that translation on explicit developer
	 * instruction ("Hai alterato il design. DEVI usare ESATTAMENTE il markup SVG e le regole CSS
	 * di stroke-dashoffset fornite"): the box itself is now the reference's own stroke-outlined
	 * `<path>`, not a filled `<input>`, and the tick is its `<polyline>`, exact `d`/`points` and
	 * `stroke-dasharray`/`stroke-dashoffset` values included. This is now a second, documented
	 * exception to the Inverted Fill Rule alongside the Smart Scan button (`HomeView.svelte`) —
	 * see `DESIGN.md`. The colour substitutions against the source, per the developer's own
	 * instruction, are its two literal greys for the dark theme's ink tokens (the resting stroke,
	 * hex c8ccd4, becomes `--color-ink-faint`; the hover/checked stroke, hex ffffff, becomes
	 * `--color-ink`) plus the invisible hover halo's white-at-3%-alpha, which is expressed as
	 * `color-mix(in srgb, var(--color-ink) 3%, transparent)` rather than a literal fixed-white
	 * function call — the same "percentage of the foreground, not a fixed colour" substitution
	 * `app.css` already makes everywhere else (see `tests/phase-19a/tokens.test.ts`'s own
	 * reasoning), so the halo stays a *haze*, not a wash of white the light theme would render
	 * invisible.
	 *
	 * Two deviations from the literal source, both structural necessities rather than aesthetic
	 * choices:
	 * - The source hides `#cbx` (`display: none`) and puts a `<label for="cbx">` around the SVG,
	 *   so the label is what receives hover/pointer/focus. A `display: none` input drops out of
	 *   the accessibility tree and the tab order in most browsers, which would break the exact
	 *   keyboard/`getByRole` guarantee this component exists to provide (see above) — so the
	 *   `<input>` stays visually transparent (`appearance: none`, no border/fill of its own)
	 *   but present, focusable and pointer-active, with the SVG as an inert sibling overlay driven
	 *   by the input's own pseudo-classes via `+`, the same mechanism the source uses one element
	 *   further out.
	 * - The source has no `indeterminate` concept at all — a state this component's callers
	 *   genuinely need (`CleanupView`'s four "select all" checkboxes). A third shape, `.tick-dash`,
	 *   is added following the same stroke-dasharray/dashoffset technique as the source's own
	 *   polyline, not a new mechanism.
	 *
	 * Phase 64 keeps that drawing — the outline unwinds, the tick draws itself — and adds what the
	 * approved mockup has: a chosen box is filled. `--check-fill` is the colour of the thing being
	 * chosen where the list has one (the Cleaner sets its slab's own colour, so a row and its piece
	 * of the disk are visibly one thing); without it a box fills with ink. The tick is drawn smaller
	 * inside the fill, in `--check-ink`.
	 */
	interface Props {
		checked?: boolean;
		/** Some, but not all, of a group — drawn as a dash, never as an empty box. */
		indeterminate?: boolean;
		disabled?: boolean;
		/** Only for a checkbox with no surrounding `<label>` to name it. */
		ariaLabel?: string;
		onCheckedChange?: (value: boolean) => void;
	}

	let {
		checked = $bindable(false),
		indeterminate = false,
		disabled = false,
		ariaLabel,
		onCheckedChange
	}: Props = $props();
</script>

<span class="checkbox" class:disabled>
	<input
		type="checkbox"
		bind:checked
		{indeterminate}
		{disabled}
		aria-label={ariaLabel}
		onchange={(event) => onCheckedChange?.(event.currentTarget.checked)}
	/>
	<svg class="check" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
		<path
			d="M1,9 L1,3.5 C1,2 2,1 3.5,1 L14.5,1 C16,1 17,2 17,3.5 L17,14.5 C17,16 16,17 14.5,17 L3.5,17 C2,17 1,16 1,14.5 L1,9 Z"
		></path>
		<polyline points="1 9 7 14 15 4"></polyline>
		<line class="tick-dash" x1="4" y1="9" x2="14" y2="9" />
	</svg>
</span>

<style>
	/*
	 * Phase 31B — the Uiverse reference checkbox (`Desktop/uiverse_components`, "Per le
	 * checkbox"), reproduced verbatim: the box is the source's own rounded-square `<path>`
	 * outline (`stroke-dasharray: 60`), the tick is its `<polyline>` (`stroke-dasharray: 22`),
	 * and the invisible 48px hover halo is its `:before` — moved onto `.checkbox` rather than a
	 * `.check` label for the accessibility reason documented above the markup, but every
	 * measurement (`-15px`/`48px`/`0.03` alpha) is the source's own. The only substitutions are
	 * colour (see the script comment above for the greys and the halo), plus the added
	 * `.tick-dash` shape for `indeterminate`, which the source has no equivalent of.
	 */
	.checkbox {
		position: relative;
		display: inline-flex;
		width: 1.25rem;
		height: 1.25rem;
		flex-shrink: 0;
		-webkit-tap-highlight-color: transparent;
	}

	.checkbox::before {
		content: '';
		position: absolute;
		top: -15px;
		left: -15px;
		width: 48px;
		height: 48px;
		border-radius: 50%;
		background: color-mix(in srgb, var(--color-ink) 3%, transparent);
		opacity: 0;
		transition: opacity var(--motion-base) var(--ease-standard);
		pointer-events: none;
	}

	.checkbox:hover::before {
		opacity: 1;
	}

	input {
		position: absolute;
		inset: 0;
		margin: 0;
		appearance: none;
		-webkit-appearance: none;
		border: none;
		background: transparent;
		cursor: pointer;
	}

	input:focus-visible + .check {
		outline: 2px solid var(--color-ink-muted);
		outline-offset: 2px;
	}

	.check {
		position: relative;
		width: 100%;
		height: 100%;
		z-index: 1;
		fill: none;
		stroke-linecap: round;
		stroke-linejoin: round;
		stroke: var(--color-ink-faint);
		stroke-width: 1.5;
		pointer-events: none;
		transition: all var(--motion-base) var(--ease-standard);
	}

	.check path {
		stroke-dasharray: 60;
		stroke-dashoffset: 0;
		fill: transparent;
	}

	/*
	 * Phase 31D gave the tick `stroke-linecap: butt` (see the history below) reasoning that a
	 * round cap on a zero-length dash paints a stray dot at the seam. Reported live as still
	 * visible — the dash's real hidden length is never exactly zero (the hand-picked `22`
	 * approximates the polyline's own ~20.6-unit path length, and browsers disagree with each
	 * other, and with this guess, in the hundredths), so a sliver of stroke can still peek out
	 * and render regardless of cap style. Phase 31E stops trying to hide the shape by geometry
	 * at all: `.check polyline` and `.tick-dash` (below) are `opacity: 0` at rest — a real,
	 * total, engine-independent hide, nothing left to leak a pixel of — and only turn
	 * `opacity: 1` under the exact pseudo-class each one draws for. `stroke-linecap: butt` stays
	 * as the correct cap for an open-ended dash regardless; it just isn't load-bearing for
	 * hiding the shape any more.
	 */
	.check polyline {
		stroke-dasharray: 22;
		stroke-dashoffset: 66;
		stroke-linecap: butt;
		/* Hidden by default — not just "when unchecked", but in every state that isn't the one
		   reveal rule below, so a checked-and-then-made-indeterminate box (or any other
		   combination) can't fall through to an opacity-1, dash-hidden polyline and reintroduce
		   the artifact this phase exists to remove. */
		opacity: 0;
		transform: scale(0.3);
		transform-origin: center;
		transition: opacity var(--motion-base) var(--ease-standard);
	}

	.checkbox:hover .check {
		stroke: var(--color-ink);
	}

	input:checked + .check,
	input:indeterminate + .check {
		stroke: var(--color-ink);
	}

	input:checked + .check path,
	input:indeterminate + .check path {
		stroke-dashoffset: 60;
		fill: var(--check-fill, var(--color-ink));
		transition:
			stroke-dashoffset var(--motion-slow) linear,
			fill var(--motion-fast) var(--ease-standard);
	}

	/* Indeterminate wins when a caller manages to set both — matching the old `{#if
	   indeterminate}…{:else if checked}` precedence exactly, just expressed in CSS now. */
	input:checked:not(:indeterminate) + .check polyline {
		stroke-dashoffset: 42;
		opacity: 1;
		transform: scale(0.66);
		stroke: var(--check-ink, var(--color-canvas));
		stroke-width: 2.6;
		transition: stroke-dashoffset var(--motion-base) linear, opacity var(--motion-fast) var(--ease-standard), transform var(--motion-spring) var(--ease-spring);
		transition-delay: var(--motion-tick);
	}

	/* Not in the source (no indeterminate state to draw) but the same technique as its own
	   polyline: a third shape, hidden by offsetting its own length, revealed by the sibling
	   input's pseudo-class rather than by Svelte state — the space bar and a programmatic
	   `.click()` animate exactly the same way a pointer click does.
	   Phase 31E: hidden by `opacity: 0` at rest, same as `.check polyline` above and for the same
	   reason — `stroke-dashoffset`/`stroke-linecap: butt` still draw the shape correctly once
	   it's visible, they just no longer carry the hiding on their own. */
	.tick-dash {
		stroke-dasharray: 9;
		stroke-dashoffset: 9;
		stroke-linecap: butt;
		opacity: 0;
		transition: stroke-dashoffset var(--motion-base) linear, opacity var(--motion-base) var(--ease-standard);
	}

	input:indeterminate + .check .tick-dash {
		stroke-dashoffset: 0;
		opacity: 1;
		stroke: var(--check-ink, var(--color-canvas));
		stroke-width: 2;
		transition: stroke-dashoffset var(--motion-base) linear, opacity var(--motion-base) var(--ease-standard);
	}

	.checkbox.disabled {
		opacity: 0.45;
	}

	.checkbox.disabled input {
		cursor: not-allowed;
	}

	@media (prefers-reduced-motion: reduce) {
		.checkbox::before {
			transition: none;
		}

		.check,
		.check path,
		.check polyline,
		.tick-dash {
			transition: none;
		}
	}
</style>
