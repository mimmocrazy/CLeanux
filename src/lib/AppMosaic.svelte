<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { onMount, untrack } from 'svelte';
	import { formatBytes, formatShare } from './format';
	import { Spring, clamp, mix, onFrame, smooth, wake } from './spring';
	import type { InstalledApp } from './types';
	import { REST, TILE_TONES, appTilesFor, tileTone, type AppTile, type TileTone } from './viz/appMosaic';
	import { iconHue } from './viz/appTone';
	import { css, mixRgb, parseColor, type Rgb } from './viz/color';
	import { watchSurface } from './viz/surface';
	import { flow, rowsOf, tileAt, type Rect } from './viz/treemap';

	/**
	 * Phase 64 — the installed applications, each as large as what it takes on disk, in the colour
	 * of its own icon.
	 *
	 * Searching or choosing a source lays the field out again: what no longer matches closes up
	 * and the rest travels into the room it left. Pressing a tile finds its row in the table.
	 * The canvas repeats what the table says, so it is hidden from assistive technology.
	 */
	interface Props {
		apps: readonly InstalledApp[];
		hot?: string | null;
		onHot?: (id: string | null) => void;
		onPick?: (id: string) => void;
	}

	const { apps, hot = null, onHot = () => {}, onPick = () => {} }: Props = $props();

	const GAP = 5;
	const RADIUS = 12;
	const WHITE: Rgb = [255, 255, 255];
	const BLACK: Rgb = [0, 0, 0];

	interface Drawn {
		tile: AppTile;
		order: number;
		/** How many larger tiles have the same tone: two neighbours of one colour stay two tiles. */
		repeat: number;
		leaving: boolean;
		x: Spring;
		y: Spring;
		w: Spring;
		h: Spring;
		/** 0 while it is not there yet, 1 once it is. */
		here: Spring;
		hover: Spring;
	}

	let host: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let ctx: CanvasRenderingContext2D | null = null;
	let ready = $state(false);
	let palette: Record<string, Rgb> = {};
	let font = 'sans-serif';
	let size = { w: 0, h: 0 };
	let total = 1;
	let dirty = true;
	let tip = $state<{ x: number; y: number; name: string; detail: string } | null>(null);
	let pointing = $state(false);

	const drawn = new Map<string, Drawn>();
	const icons = new Map<string, HTMLImageElement>();
	const tones = new Map<string, TileTone>();
	const anyHover = new Spring(0, 0.28);

	const springsOf = (d: Drawn) => [d.x, d.y, d.w, d.h, d.here, d.hover];
	const everything = () => [anyHover, ...[...drawn.values()].flatMap(springsOf)];

	/** Decoded once per picture; the tile shows its initial until then. */
	function iconOf(tile: AppTile): HTMLImageElement | null {
		if (!tile.icon) return null;
		let image = icons.get(tile.icon);
		if (!image) {
			image = new Image();
			image.onload = repaint;
			image.src = tile.icon;
			icons.set(tile.icon, image);
		}
		return image.complete && image.naturalWidth > 0 ? image : null;
	}

	function repaint() {
		dirty = true;
		wake();
	}

	/** Learns the colours of the icons it has not seen, then lets the tiles in. */
	async function learn(tiles: readonly AppTile[]) {
		await Promise.all(
			tiles
				.filter((tile) => !tones.has(tile.id))
				.map(async (tile) => {
					const hue = tile.icon ? await iconHue(tile.icon) : null;
					tones.set(tile.id, tileTone(tile.id, hue));
				})
		);
	}

	let turn = 0;
	async function show(next: readonly InstalledApp[]) {
		const tiles = appTilesFor(next);
		const mine = ++turn;
		await learn(tiles);
		if (mine !== turn || !ctx) return;
		arrange(tiles, false);
	}

	/** Sends every tile to its place among `tiles`; the ones not in it close up where they are. */
	function arrange(tiles: readonly AppTile[], jump: boolean) {
		const sizes = tiles.map((tile) => tile.bytes);
		const rects = flow(rowsOf(sizes, size.w, size.h), sizes, { x: 0, y: 0, ...size });
		const first = drawn.size === 0;
		total = sizes.reduce((sum, bytes) => sum + bytes, 0) || 1;
		const staying = new Set(tiles.map((tile) => tile.id));
		for (const d of drawn.values()) {
			if (staying.has(d.tile.id)) continue;
			d.leaving = true;
			d.here.go(0);
		}
		const repeats = new Map<TileTone, number>();
		tiles.forEach((tile, i) => {
			const tone = tones.get(tile.id) ?? 'system';
			const repeat = repeats.get(tone) ?? 0;
			repeats.set(tone, repeat + 1);
			const r = rects[i];
			let d = drawn.get(tile.id);
			if (!d) {
				const at = (x: number) => new Spring(x, 0.6, 0.92);
				d = { tile, order: i, repeat, leaving: false, x: at(r.x), y: at(r.y), w: at(r.w), h: at(r.h), here: new Spring(0, 0.55, 0.9), hover: new Spring(0, 0.26) };
				drawn.set(tile.id, d);
			}
			d.tile = tile;
			d.order = i;
			d.repeat = repeat;
			d.leaving = false;
			const wait = first ? Math.min(i, 14) * 0.028 : 0;
			for (const side of ['x', 'y', 'w', 'h'] as const) {
				if (jump) d[side].jump(r[side]);
				else d[side].go(r[side]);
			}
			if (jump) d.here.jump(1);
			else d.here.go(1, wait);
		});
		repaint();
	}

	/** Where a tile is right now, short of the gap to its neighbours and of its own arrival. */
	function boxOf(d: Drawn): Rect {
		const right = d.x.to + d.w.to >= size.w - 0.5 ? 0 : GAP;
		const foot = d.y.to + d.h.to >= size.h - 0.5 ? 0 : GAP;
		const w = Math.max(0, d.w.x - right);
		const h = Math.max(0, d.h.x - foot);
		const s = mix(0.82, 1, clamp(d.here.x, 0, 1.1));
		return { x: d.x.x + (w * (1 - s)) / 2, y: d.y.x + (h * (1 - s)) / 2, w: w * s, h: h * s };
	}

	/** No picture to show: the same round initial the table uses, or how many are folded here. */
	function initial(tile: AppTile, x: number, y: number, s: number) {
		const c = ctx!;
		const rest = tile.id === REST;
		if (!rest) {
			c.beginPath();
			c.arc(x + s / 2, y + s / 2, s / 2, 0, Math.PI * 2);
			c.fillStyle = css(WHITE, 0.2);
			c.fill();
		}
		c.font = `600 ${rest ? Math.max(12, s * 0.5) : s * 0.5}px ${font}`;
		c.fillStyle = css(WHITE);
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		c.fillText(rest ? `+${tile.count}` : ([...tile.name][0]?.toLocaleUpperCase() ?? ''), x + s / 2, y + s * 0.53);
		c.textAlign = 'left';
		c.textBaseline = 'alphabetic';
	}

	function paint(d: Drawn) {
		const c = ctx!;
		const r = boxOf(d);
		if (r.w < 0.5 || r.h < 0.5) return;
		c.globalAlpha = clamp(d.here.x) * (1 - anyHover.x * (1 - d.hover.x) * 0.42);
		const base = mixRgb(palette[tones.get(d.tile.id) ?? 'system'], BLACK, (d.repeat % 3) * 0.12);
		c.beginPath();
		c.roundRect(r.x, r.y, r.w, r.h, Math.min(RADIUS, r.w / 4, r.h / 4));
		c.fillStyle = css(mixRgb(base, WHITE, d.hover.x * 0.07));
		c.fill();

		const small = Math.min(r.w, r.h);
		const inset = mix(10, 18, smooth(small, 70, 200));
		const em = mix(13, 19, smooth(small, 90, 260));
		c.font = `560 ${em}px ${font}`;
		const named = r.w >= c.measureText(d.tile.name).width + inset * 2 && r.h >= em * 2.6 + inset * 1.4;
		const image = iconOf(d.tile);
		const edge = mix(22, 52, smooth(small, 70, 260));
		// With its name, the icon stands above it; without, it has the tile to itself.
		const roomy = named && r.h >= edge + em * 2.6 + inset * 2.2;
		if (roomy || (!named && small >= 20)) {
			const s = roomy ? edge : Math.min(edge, small * 0.6);
			const x = roomy ? r.x + inset : r.x + (r.w - s) / 2;
			const y = roomy ? r.y + inset : r.y + (r.h - s) / 2;
			if (image) c.drawImage(image, x, y, s, s);
			else initial(d.tile, x, y, s);
		}
		if (named) {
			const foot = r.y + r.h - inset;
			c.font = `560 ${em}px ${font}`;
			c.fillStyle = css(WHITE);
			c.fillText(d.tile.name, r.x + inset, foot - em * 1.3);
			c.font = `430 ${mix(12, 15, smooth(small, 90, 260))}px ${font}`;
			c.fillStyle = css(WHITE, 0.88);
			c.fillText(formatBytes(d.tile.bytes), r.x + inset, foot);
		}
		c.globalAlpha = 1;
	}

	function draw() {
		if (!ctx || size.w <= 0) return;
		const ratio = window.devicePixelRatio || 1;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, size.w, size.h);
		// What is leaving goes under what is moving in; the smallest are drawn last, on top.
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
		palette = Object.fromEntries([...Object.keys(TILE_TONES), 'system'].map((t) => [t, read(`--viz-${t}`)]));
		font = style.fontFamily || 'sans-serif';
		repaint();
	}

	function fit() {
		if (size.w === host.clientWidth && size.h === host.clientHeight) return;
		size = { w: host.clientWidth, h: host.clientHeight };
		const ratio = window.devicePixelRatio || 1;
		canvas.width = Math.round(size.w * ratio);
		canvas.height = Math.round(size.h * ratio);
		if (drawn.size > 0) arrange([...drawn.values()].filter((d) => !d.leaving).sort((a, b) => a.order - b.order).map((d) => d.tile), true);
		draw();
	}

	function hit(event: PointerEvent | MouseEvent): Drawn | null {
		const at = host.getBoundingClientRect();
		const here = [...drawn.values()].filter((d) => !d.leaving);
		const i = tileAt(here.map(boxOf), event.clientX - at.left, event.clientY - at.top);
		return i < 0 ? null : here[i];
	}

	function onMove(event: PointerEvent) {
		const found = hit(event);
		const id = found?.tile.id ?? null;
		if (id !== hot) onHot(id);
		pointing = found !== null && id !== REST;
		if (!found) {
			tip = null;
			return;
		}
		const at = host.getBoundingClientRect();
		const { name, bytes, count } = found.tile;
		tip = {
			x: clamp(event.clientX - at.left, 110, Math.max(110, size.w - 110)),
			y: Math.max(event.clientY - at.top, 40),
			name: count > 1 ? t('{names} applications', { names: name }) : name,
			detail: `${formatBytes(bytes)} · ${formatShare((bytes / total) * 100)}`
		};
	}

	function onLeave() {
		tip = null;
		pointing = false;
		if (hot !== null) onHot(null);
	}

	function onClick(event: MouseEvent) {
		const id = hit(event)?.tile.id;
		if (id && id !== REST) onPick(id);
	}

	$effect(() => {
		const next = apps;
		if (ready) untrack(() => void show(next));
	});

	$effect(() => {
		const id = hot;
		if (!ready) return;
		// A row folded into the last tile lights that tile.
		const lit = id === null || drawn.has(id) ? id : apps.some((app) => app.id === id && (app.size_bytes ?? 0) > 0) ? REST : null;
		for (const d of drawn.values()) d.hover.go(d.tile.id === lit ? 1 : 0);
		anyHover.go(lit !== null && drawn.has(lit) ? 1 : 0);
	});

	onMount(() => {
		ctx = canvas.getContext('2d');
		if (!ctx) return;
		readPalette();
		fit();
		ready = true;
		const off = onFrame(frame);
		const unwatch = watchSurface(host, fit, readPalette);
		return () => {
			turn++;
			off();
			unwatch();
			everything().forEach((s) => s.stop());
		};
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="app-mosaic"
	class:pointing
	bind:this={host}
	aria-hidden="true"
	data-testid="app-mosaic"
	onpointermove={onMove}
	onpointerleave={onLeave}
	onclick={onClick}
>
	<canvas bind:this={canvas}></canvas>
	{#if tip}
		<div class="tip" style:left="{tip.x}px" style:top="{tip.y}px">
			<strong>{tip.name}</strong>
			<span>{tip.detail}</span>
		</div>
	{/if}
</div>

<style>
	.app-mosaic {
		position: relative;
		width: 100%;
		height: 100%;
	}

	.app-mosaic.pointing {
		cursor: pointer;
	}

	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}

	.tip {
		position: absolute;
		z-index: 2;
		display: flex;
		gap: var(--space-2);
		padding: 7px 12px;
		border-radius: var(--radius-md);
		background: var(--color-surface-3);
		box-shadow: var(--shadow-overlay);
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		white-space: nowrap;
		pointer-events: none;
		transform: translate(-50%, calc(-100% - 14px));
	}

	.tip strong {
		color: var(--color-ink);
		font-weight: var(--font-weight-semibold);
	}
</style>
