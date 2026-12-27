<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { untrack } from 'svelte';
	import { measureWidth } from './measureWidth';
	import { missingCount, scaleFor, segments, smoothLine, type SparkPoint } from './sparkline';
	import { reducedMotion } from './spring';

	/**
	 * Phase 64 — the last readings of one instrument, as one silhouette: a line through every
	 * reading, the quantity under it, and a dot on the one being read now.
	 *
	 * It replaces the gridded line charts of Phase 61D.3. With `bottom` the shape has two halves around an
	 * axis — reading and writing, download and upload — against **one** ceiling, because two halves
	 * that each scaled to their own peak would draw a trickle and a torrent the same height.
	 *
	 * What it does with a sample that was never taken is the part that matters. The shape stops
	 * there and starts again after it: a slope drawn across the gap would say "it was somewhere
	 * between these two", and nobody knows that. How much of the window is missing is said in words.
	 *
	 * The shape is `aria-hidden`; the figures are in the text beside it and `label` states the rest.
	 */
	interface Props {
		top: SparkPoint[];
		bottom?: SparkPoint[];
		/** A fixed ceiling where one is meaningful — 100 for a percentage. */
		max?: number;
		/** The lowest a data-driven ceiling may go, so a quiet link is drawn quiet. */
		minCeiling?: number;
		/** Names the ceiling when it came from the data and the height alone means nothing. */
		format?: (value: number) => string;
		height?: number;
		/** What the left edge is ("1 min ago"), and the right one ("now"). */
		from?: string | null;
		to?: string;
		label: string;
	}

	const { top, bottom, max, minCeiling = 0, format, height = 76, from = null, to = 'now', label }: Props = $props();

	/** Zero until measured, and always in a test DOM, where a nominal width stands in. */
	let boxWidth = $state(0);
	const width = $derived(boxWidth > 0 ? boxWidth : 300);
	/** A lone reading between two gaps still has to be visible. */
	const LONE = 3;
	const AXIS_GAP = 2;
	/** Half the line's width and a hair: a reading at the ceiling is drawn whole. */
	const EDGE = 2;

	/** What a reading at the ceiling measures, from the axis out. */
	const room = $derived((bottom ? (height - AXIS_GAP) / 2 : height) - EDGE);
	const scale = $derived.by(() => {
		const shared = scaleFor(bottom ? [...top, ...bottom] : top, max);
		return { ...shared, ceiling: Math.max(shared.ceiling, minCeiling) };
	});

	interface Run {
		line: string;
		area: string;
	}

	/** One shape per unbroken run, standing on the axis (`up`) or hanging from it. */
	function shapes(values: SparkPoint[], up: boolean): Run[] {
		const y0 = up ? EDGE + room : height - EDGE - room;
		return segments(values, width, room, scale).map((run) => {
			let points = run.split(' ').map((pair) => pair.split(',').map(Number) as [number, number]);
			if (points.length === 1) {
				const [x, y] = points[0];
				const at = Math.min(Math.max(x - LONE / 2, 0), width - LONE);
				points = [
					[at, y],
					[at + LONE, y]
				];
			}
			points = points.map(([x, y]) => [x, up ? EDGE + y : height - EDGE - y]);
			const [first, last] = [points[0], points[points.length - 1]];
			const line = `M${first[0]} ${first[1]}${smoothLine(points)}`;
			return { line, area: `${line}L${last[0]} ${y0}L${first[0]} ${y0}Z` };
		});
	}

	const above = $derived(shapes(top, true));
	const below = $derived(bottom ? shapes(bottom, false) : []);

	/** Where the newest reading stands. `null` when the newest sample was not taken. */
	const now = $derived.by(() => {
		const value = top[top.length - 1];
		if (top.length < 2 || value === null || value === undefined || !Number.isFinite(value)) return null;
		return EDGE + room * (1 - Math.min(Math.max(value / scale.ceiling, 0), 1));
	});

	const missing = $derived(missingCount(top));
	const measured = $derived(top.length - missing);
	const caption = $derived(
		measured === 0
			? t('nothing measured')
			: missing > 0
				? t('{n} of {total} not measured', { n: missing, total: top.length })
				: format && max === undefined
					? t('up to {figure}', { figure: format(scale.ceiling) })
					: null
	);

	/**
	 * A new reading slides the window along instead of snapping to it. While the window is still
	 * filling, the whole shape gives way by one slot; once full, it moves left by one.
	 */
	let shape = $state<SVGGElement | null>(null);
	let before = { length: untrack(() => top.length), last: untrack(() => top) };
	$effect(() => {
		const values = top;
		const n = values.length;
		const was = before;
		before = { length: n, last: values };
		if (values === was.last || n < 3 || !shape || reducedMotion()) return;
		const grew = n === was.length + 1;
		if (!grew && n !== was.length) return;
		const start = grew ? `scaleX(${(n - 1) / (n - 2)})` : `translateX(${untrack(() => width) / (n - 1)}px)`;
		shape.animate([{ transform: start }, { transform: 'none' }], {
			duration: 700,
			easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)'
		});
	});
</script>

<div
	class="silhouette"
	data-testid={bottom ? 'mirror-chart' : 'sparkline'}
	data-measured={measured}
	data-missing={missing}
	data-ceiling={scale.ceiling}
	{@attach measureWidth((w) => (boxWidth = w))}
>
	<div class="plot">
		<svg {height} viewBox="0 0 {width} {height}" preserveAspectRatio="none" aria-hidden="true" focusable="false">
			<g bind:this={shape}>
				{#each above as run, i (i)}
					<path class="area" d={run.area} />
					<path class="line" d={run.line} />
				{/each}
				{#each below as run, i (i)}
					<path class="area quiet" d={run.area} />
					<path class="line quiet" d={run.line} />
				{/each}
			</g>
		</svg>
		<!-- Outside the sliding group: it stays at "now" and only rises and falls. -->
		{#if now !== null}<i class="dot" style:transform="translateY({now}px)" aria-hidden="true"></i>{/if}
	</div>
	<p class="foot" aria-hidden="true">
		<span>{from ?? ''}</span>
		{#if caption}<span class="caption">{caption}</span>{/if}
		<span>{to}</span>
	</p>
	<span class="sr-only">{label}{caption ? `, ${caption}` : ''}</span>
</div>

<style>
	.silhouette {
		color: var(--spark-ink, var(--color-ink-muted));
	}

	/* The window slides under its own edges, so what slides out is cut and not seen leaving. */
	svg {
		display: block;
		width: 100%;
		overflow: hidden;
	}

	g {
		transform-box: view-box;
		transform-origin: 0 0;
	}

	.area {
		fill: currentColor;
		fill-opacity: 0.16;
	}

	.line {
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	/* The same stream in the other direction: the same hue, quieter. */
	.area.quiet {
		fill-opacity: 0.09;
	}

	.line.quiet {
		stroke-opacity: 0.5;
	}

	.plot {
		position: relative;
	}

	.dot {
		position: absolute;
		top: -4px;
		right: -4px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: currentColor;
		outline: 3px solid var(--color-canvas);
		transition: transform var(--motion-flow) var(--ease-flow);
	}

	@media (prefers-reduced-motion: reduce) {
		.dot {
			transition: none;
		}
	}

	.foot {
		display: flex;
		justify-content: space-between;
		gap: var(--space-2);
		margin: var(--space-2) 0 0;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
		color: var(--color-ink-faint);
		white-space: nowrap;
	}

	.foot span:empty {
		display: none;
	}

	/* What is missing from the window is a fact about the reading, said a step louder. */
	.caption {
		color: var(--color-ink-muted);
	}
</style>
