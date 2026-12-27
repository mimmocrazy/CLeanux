<script lang="ts">
	import { t, tn, decimals } from './i18n/index.svelte';
	import { onMount, untrack } from 'svelte';
	import Segmented from './Segmented.svelte';
	import { formatBytes, formatContainerCpu } from './format';
	import { Spring, clamp, mix, onFrame, smooth, wake } from './spring';
	import type { Container, StatsSample } from './types';
	import { css, contrast, mixRgb, parseColor, type Rgb } from './viz/color';
	import type { AppTone } from './viz/appTone';
	import { fitName, shortNames, steadyRows, yardFor, type Crate, type YardMetric } from './viz/containerYard';
	import { watchSurface } from './viz/surface';
	import { flow, tileAt, type Rect, type TileRow } from './viz/treemap';

	/**
	 * Phase 64 — the running containers as crates in a yard: each as large as what it uses now, in
	 * the colour of its image. They grow and shrink in place as the figures come in; the heading
	 * reads the one under the pointer. The canvas repeats the list below, so it is hidden from
	 * assistive technology.
	 */
	interface Props {
		running: Container[];
		samples: Record<string, StatsSample>;
		/** How many of them are read live; the rest never get a figure. */
		followed: number;
		tones: ReadonlyMap<string, AppTone>;
		hot?: string | null;
		onHot?: (id: string | null) => void;
		onPick?: (id: string) => void;
	}

	const { running, samples, followed, tones, hot = null, onHot = () => {}, onPick = () => {} }: Props = $props();

	const METRICS: { value: YardMetric; label: string }[] = [
		{ value: 'memory', label: t('Memory') },
		{ value: 'cpu', label: 'CPU' }
	];
	const GAP = 4;
	const RADIUS = 7;
	const WHITE: Rgb = [255, 255, 255];
	const BLACK: Rgb = [0, 0, 0];
	/** After this the crates take their sizes even if a container has not answered. */
	const PATIENCE = 3000;

	interface Drawn {
		crate: Crate;
		label: string;
		order: number;
		leaving: boolean;
		x: Spring;
		y: Spring;
		w: Spring;
		h: Spring;
		here: Spring;
		hover: Spring;
	}

	let metric = $state<YardMetric>('memory');
	let waited = $state(false);
	let host: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let ctx: CanvasRenderingContext2D | null = null;
	let ready = $state(false);
	let palette = new Map<string, Rgb>();
	let font = 'sans-serif';
	let size = { w: 0, h: 0 };
	let dirty = true;
	let rows: TileRow[] | null = null;
	let laid = '';
	const drawn = new Map<string, Drawn>();
	const anyHover = new Spring(0, 0.28);

	const answered = $derived(running.filter((container) => samples[container.id]).length);
	const level = $derived(answered === 0 || (!waited && answered < followed));
	const yard = $derived(yardFor(running, samples, metric, level));
	const say = (value: number | null) => (value === null ? t('not measured') : metric === 'memory' ? formatBytes(value) : formatContainerCpu(value));
	const over = $derived(hot === null ? undefined : yard.crates.find((crate) => crate.id === hot));
	/** Docker's per cent is of one core, so past a hundred it is said in cores. */
	const processor = $derived.by(() => {
		const cores = Math.max(0, ...running.map((container) => samples[container.id]?.online_cpus ?? 0));
		return cores > 0
			? t('{used} of {n} cores', { used: decimals(yard.total / 100, 1), n: cores })
			: t('{percent} of one core', { percent: formatContainerCpu(yard.total) });
	});
	const resting = $derived.by(() => {
		if (level) return tn(running.length, '{n} container running', '{n} containers running');
		return tn(running.length, '{n} container using {what}', '{n} containers using {what}', {
			what: metric === 'memory' ? t('{size} of memory', { size: formatBytes(yard.total) }) : processor
		});
	});
	const heading = $derived(!over ? resting : over.value === null ? over.name : `${over.name}, ${say(over.value)}`);
	const about = $derived(
		level ? t('Reading what each one uses…') : metric === 'memory' ? t('Sized by the memory each uses now, one colour per image.') : t('Sized by the processor time each uses now, one colour per image.')
	);
	const caption = $derived(over ? over.image : about);

	const springsOf = (d: Drawn) => [d.x, d.y, d.w, d.h, d.here, d.hover];
	const everything = () => [anyHover, ...[...drawn.values()].flatMap(springsOf)];

	function arrange(jump: boolean) {
		const { crates } = yard;
		const sizes = crates.map((crate) => crate.size);
		// New rows only for other containers, another question or another width, never because a
		// figure moved: rows made for a wide window leave the smallest crate a nameless sliver.
		const now = `${size.w}/${metric}/${level}/${crates.map((crate) => crate.id).join()}`;
		rows = steadyRows(now === laid ? rows : null, sizes, size.w, size.h);
		laid = now;
		const rects = flow(rows, sizes, { x: 0, y: 0, ...size });
		const first = drawn.size === 0;
		const staying = new Set(crates.map((crate) => crate.id));
		for (const d of drawn.values()) {
			if (staying.has(d.crate.id)) continue;
			d.leaving = true;
			d.here.go(0);
		}
		const labels = shortNames(crates.map((crate) => crate.name));
		crates.forEach((crate, i) => {
			const r = rects[i];
			let d = drawn.get(crate.id);
			if (!d) {
				const at = (x: number) => new Spring(x, 0.7, 0.95);
				d = { crate, label: '', order: i, leaving: false, x: at(r.x), y: at(r.y), w: at(r.w), h: at(r.h), here: new Spring(0, 0.55, 0.86), hover: new Spring(0, 0.26) };
				drawn.set(crate.id, d);
			}
			Object.assign(d, { crate, label: labels[i], order: i, leaving: false });
			for (const side of ['x', 'y', 'w', 'h'] as const) {
				if (jump) d[side].jump(r[side]);
				else d[side].go(r[side]);
			}
			if (jump) d.here.jump(1);
			else d.here.go(1, first ? Math.min(i, 14) * 0.045 : 0);
		});
		dirty = true;
		wake();
	}

	/** A crate comes down into its place, and goes back up when its container stops. */
	function boxOf(d: Drawn): Rect {
		const right = d.x.to + d.w.to >= size.w - 0.5 ? 0 : GAP;
		const foot = d.y.to + d.h.to >= size.h - 0.5 ? 0 : GAP;
		return { x: d.x.x, y: d.y.x - (1 - d.here.x) * 46, w: Math.max(0, d.w.x - right), h: Math.max(0, d.h.x - foot) };
	}

	const fitted = (text: string, width: number) => fitName(text, (part) => ctx!.measureText(part).width <= width);

	function paint(d: Drawn) {
		const c = ctx!;
		const r = boxOf(d);
		if (r.w < 0.5 || r.h < 0.5) return;
		c.save();
		c.globalAlpha = clamp(d.here.x) * (1 - anyHover.x * (1 - d.hover.x) * 0.5);
		const base = palette.get(tones.get(d.crate.image) ?? 'rest') ?? [128, 128, 128];
		c.beginPath();
		c.roundRect(r.x, r.y, r.w, r.h, Math.min(RADIUS, r.w / 4, r.h / 4));
		c.fillStyle = css(mixRgb(base, WHITE, d.hover.x * 0.1));
		c.fill();
		c.clip();

		const small = Math.min(r.w, r.h);
		const inset = mix(9, 16, smooth(small, 50, 160));
		const em = mix(13, 19, smooth(small, 60, 200));
		const ink = contrast(base, WHITE) >= 4.5 ? WHITE : (palette.get('ink') ?? BLACK);
		c.font = `600 ${em}px ${font}`;
		const name = fitted(d.label, r.w - inset * 2);
		const figure = d.crate.value === null ? '' : say(d.crate.value);
		const tall = r.h >= em * 2.5 + inset * 1.6 && figure !== '';
		const named = name !== '' && r.h >= em + inset * 1.2;
		const plate = named ? em * (tall ? 2.6 : 1.3) + inset * 1.5 : 0;

		// Too narrow for its name, tall enough to have it painted along its side.
		c.font = `600 13px ${font}`;
		const along = !named && r.w >= 22 && c.measureText(d.label).width + 20 <= r.h;
		if (along) {
			c.fillStyle = css(ink);
			c.textBaseline = 'middle';
			c.translate(r.x + r.w / 2, r.y + r.h - 10);
			c.rotate(-Math.PI / 2);
			c.fillText(d.label, 0, 1);
			c.restore();
			return;
		}

		// The corrugated side of a shipping container, above the plate with its name.
		const side = r.h - plate - inset;
		if (side > 26 && r.w > 26) {
			c.fillStyle = css(BLACK, 0.13);
			const room = r.w - inset * 2;
			const n = Math.max(2, Math.round(room / 13));
			const step = room / (n - 0.5);
			for (let i = 0; i < n; i++) {
				c.beginPath();
				c.roundRect(r.x + inset + i * step, r.y + inset, step * 0.5, side - (named ? 0 : inset), 2);
				c.fill();
			}
		}
		if (named) {
			const foot = r.y + r.h - inset;
			c.fillStyle = css(ink);
			c.font = `600 ${em}px ${font}`;
			c.fillText(name, r.x + inset, tall ? foot - em * 1.3 : foot - (plate - em * 1.3 - inset * 1.5) / 2);
			if (tall) {
				c.font = `460 ${mix(12, 15, smooth(small, 60, 200))}px ${font}`;
				c.fillText(fitted(figure, r.w - inset * 2), r.x + inset, foot);
			}
		}
		c.restore();
	}

	function draw() {
		if (!ctx || size.w <= 0) return;
		const ratio = window.devicePixelRatio || 1;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, size.w, size.h);
		[...drawn.values()].sort((a, b) => Number(b.leaving) - Number(a.leaving) || a.order - b.order).forEach(paint);
	}

	function frame() {
		for (const [id, d] of drawn) {
			if (!d.leaving || d.here.moving) continue;
			springsOf(d).forEach((s) => s.stop());
			drawn.delete(id);
			dirty = true;
		}
		if (!dirty && !everything().some((s) => s.moving)) return;
		dirty = false;
		draw();
	}

	function readPalette() {
		const style = getComputedStyle(host);
		const read = (name: string) => parseColor(style.getPropertyValue(name));
		palette = new Map(['orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'pink', 'rest'].map((tone) => [tone, read(`--flow-${tone}`)]));
		palette.set('ink', read('--viz-on-freed'));
		font = style.fontFamily || 'sans-serif';
		dirty = true;
		wake();
	}

	function fit() {
		if (size.w === host.clientWidth && size.h === host.clientHeight) return;
		size = { w: host.clientWidth, h: host.clientHeight };
		const ratio = window.devicePixelRatio || 1;
		canvas.width = Math.round(size.w * ratio);
		canvas.height = Math.round(size.h * ratio);
		// The first time it has a size, the crates come in; after that a new size is not a movement.
		if (ready && size.w > 0) arrange(drawn.size > 0);
		draw();
	}

	function hit(event: PointerEvent | MouseEvent): string | null {
		const at = host.getBoundingClientRect();
		const here = [...drawn.values()].filter((d) => !d.leaving);
		const i = tileAt(here.map(boxOf), event.clientX - at.left, event.clientY - at.top);
		return i < 0 ? null : here[i].crate.id;
	}

	function onMove(event: PointerEvent) {
		// Between two crates the last one stays read: the heading does not blink along the seams.
		const id = hit(event);
		if (id !== null && id !== hot) onHot(id);
	}

	function onClick(event: MouseEvent) {
		const id = hit(event);
		if (id) onPick(id);
	}

	$effect(() => {
		void yard;
		void tones;
		if (ready && size.w > 0) untrack(() => arrange(false));
	});

	$effect(() => {
		const id = hot;
		if (!ready) return;
		for (const d of drawn.values()) d.hover.go(d.crate.id === id ? 1 : 0);
		anyHover.go(id !== null && drawn.has(id) ? 1 : 0);
	});

	onMount(() => {
		const timer = setTimeout(() => (waited = true), PATIENCE);
		ctx = canvas.getContext('2d');
		if (!ctx) return () => clearTimeout(timer);
		readPalette();
		fit();
		ready = true;
		const off = onFrame(frame);
		const unwatch = watchSurface(host, fit, readPalette);
		return () => {
			clearTimeout(timer);
			off();
			unwatch();
			everything().forEach((s) => s.stop());
		};
	});
</script>

<div class="yard">
	<header class="head">
		<div class="said">
			<h2 class="steady" class:reading={over} data-rest={resting}><span>{heading}</span></h2>
			<p class="steady" class:reading={over} data-rest={about}><span>{caption}</span></p>
		</div>
		<Segmented options={METRICS} value={metric} label={t('Measure')} onChange={(next) => (metric = next)} />
	</header>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="field"
		class:low={running.length < 4}
		class:pointing={over !== undefined}
		bind:this={host}
		aria-hidden="true"
		data-testid="container-yard"
		onpointermove={onMove}
		onpointerleave={() => onHot(null)}
		onclick={onClick}
	>
		<canvas bind:this={canvas}></canvas>
	</div>
</div>

<style>
	.yard {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
	}

	.said {
		flex: 1;
		min-width: 0;
	}

	h2 {
		margin: 0;
		font-size: var(--text-2xl);
		font-weight: var(--font-weight-semibold);
		letter-spacing: -0.02em;
		line-height: var(--leading-tight);
		font-variant-numeric: tabular-nums;
	}

	p {
		min-height: 1.5rem;
		margin: var(--space-1) 0 0;
		color: var(--color-ink-muted);
		font-size: var(--text-base);
		line-height: 1.5rem;
	}

	.field {
		height: 15rem;
	}

	.field.low {
		height: 9rem;
	}

	.field.pointing {
		cursor: pointer;
	}

	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
</style>
