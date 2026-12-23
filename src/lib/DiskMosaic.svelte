<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { formatBytes, formatShare } from './format';
	import { Spring, clamp, mix, onFrame, smooth, wake } from './spring';
	import type { DiskLevel } from './types';
	import { css, mixRgb, parseColor, type Rgb } from './viz/color';
	import {
		MOSAIC_TONES,
		SMALLER,
		cameraAt,
		isOpenable,
		partsOf,
		sceneOf,
		tileHolding,
		type MosaicPart,
		type MosaicScene,
		type MosaicTile
	} from './viz/mosaicModel';
	import { watchSurface } from './viz/surface';
	import { flow, rowsOf, tileAt, type Rect } from './viz/treemap';

	/**
	 * Phase 64 — one folder as a field of tiles, to scale, on one canvas.
	 *
	 * Opening a folder moves the camera into its tile until it is the field, and going back moves
	 * out again: the picture never swaps, so where you are is something you saw happen. Every
	 * tile that is a folder already shows its own parts, and those parts are the next field.
	 *
	 * The canvas repeats what the list beside it says, so it is hidden from assistive technology
	 * and nothing can be done here that the list cannot do.
	 */
	interface Props {
		level: DiskLevel;
		/** Reads a folder's biggest children from the tree in memory, for the parts of its tile. */
		load?: (path: string) => Promise<DiskLevel>;
		selected?: ReadonlySet<string>;
		/** The entry lit up here and in the list. */
		hot?: string | null;
		onHot?: (path: string | null) => void;
		onOpen?: (path: string) => void;
		/** A file has nowhere to go: pressing it ticks it, like its row. */
		onToggle?: (path: string) => void;
	}

	const { level, load, selected = new Set(), hot = null, onHot = () => {}, onOpen = () => {}, onToggle = () => {} }: Props = $props();

	/** Space between tiles, and between the parts of one tile. */
	const GAP = 6;
	const PART_GAP = 2;
	const RADIUS = 14;
	const PART_RADIUS = 4;
	/** A tile smaller than this share of the field has no room to show parts. */
	const PARTS_FROM = 0.015;

	interface Motion {
		hover: Spring;
		tick: Spring;
		/** How far a tile's parts have come up, once they are known. */
		parts: Spring;
	}

	let host: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let ctx: CanvasRenderingContext2D | null = null;
	let ready = $state(false);
	let palette: Record<string, Rgb> = {};
	let font = 'sans-serif';
	let size = { w: 0, h: 0 };
	let dirty = true;
	let tip = $state<{ x: number; y: number; name: string; detail: string } | null>(null);
	let pointing = $state(false);

	/** What is on screen, or where the camera is heading from when `pair` is set. */
	let scene: MosaicScene | null = null;
	let pair: { outer: MosaicScene; inner: MosaicScene } | null = null;
	let boxes: { tile: MosaicTile; box: Rect }[] = [];
	const parts = new Map<string, MosaicPart[]>();
	const asked = new Set<string>();
	const layouts = new WeakMap<object, { w: number; h: number; rects: Rect[] }>();
	const motion = new Map<string, Motion>();

	const zoom = new Spring(0, 0.62, 1);
	const enter = new Spring(0, 0.9, 1);
	const anyHover = new Spring(0, 0.28);
	const everything = () => [zoom, enter, anyHover, ...[...motion.values()].flatMap((m) => [m.hover, m.tick, m.parts])];

	function motionOf(id: string): Motion {
		let m = motion.get(id);
		if (!m) {
			m = { hover: new Spring(0, 0.26), tick: new Spring(0, 0.34, 0.8), parts: new Spring(0, 0.5) };
			motion.set(id, m);
		}
		return m;
	}

	/** Where each piece sits in a field the size of the whole canvas. Kept per list of pieces. */
	function layoutOf(pieces: readonly MosaicPart[]): Rect[] {
		const kept = layouts.get(pieces);
		if (kept && kept.w === size.w && kept.h === size.h) return kept.rects;
		const sizes = pieces.map((p) => p.bytes);
		const rects = flow(rowsOf(sizes, size.w, size.h), sizes, { x: 0, y: 0, w: size.w, h: size.h });
		layouts.set(pieces, { ...size, rects });
		return rects;
	}

	/** A piece's place in the full field, moved into `box`, leaving `gap` before its neighbours. */
	function place(r: Rect, box: Rect, gap: number): Rect {
		const x = box.x + (r.x / size.w) * box.w;
		const y = box.y + (r.y / size.h) * box.h;
		const right = r.x + r.w >= size.w - 0.5;
		const foot = r.y + r.h >= size.h - 0.5;
		return {
			x,
			y,
			w: Math.max(0, (r.w / size.w) * box.w - (right ? 0 : gap)),
			h: Math.max(0, (r.h / size.h) * box.h - (foot ? 0 : gap))
		};
	}

	/** Moves to `next`: into it, out to it, or across when the two are not on one path. */
	function go(next: MosaicScene) {
		tip = null;
		if (pair && next.path === pair.outer.path) {
			pair.outer = next;
			scene = next;
			zoom.go(0);
		} else if (pair && next.path === pair.inner.path) {
			pair.inner = next;
			scene = next;
			zoom.go(1);
		} else if (!scene || scene.path === next.path) {
			if (!scene) enter.jump(0).go(1);
			scene = next;
		} else if (tileHolding(scene, next.path)) {
			pair = { outer: scene, inner: next };
			scene = next;
			zoom.jump(0).go(1);
		} else if (tileHolding(next, scene.path)) {
			pair = { outer: next, inner: scene };
			scene = next;
			zoom.jump(1).go(0);
		} else {
			pair = null;
			scene = next;
			enter.jump(0).go(1);
		}
		dirty = true;
		wake();
		void fill(next);
	}

	/** Asks for the parts of every tile with room for them. Memory only: nothing is measured. */
	async function fill(of: MosaicScene) {
		if (!ctx || !load) return;
		const wanted = of.tiles.filter((t) => t.openable && !asked.has(t.id) && t.bytes / of.bytes >= PARTS_FROM);
		await Promise.all(
			wanted.map(async ({ id }) => {
				asked.add(id);
				try {
					// A folder that only holds one folder shows what that one holds, however deep it goes:
					// `/home` with a single account in it is a wrapper, not a thing to look at.
					const wrappers = [id];
					let inside = await load!(id);
					while (inside.children.length === 1 && isOpenable(inside.children[0]) && wrappers.length < 8) {
						wrappers.push(inside.children[0].path);
						inside = await load!(inside.children[0].path);
					}
					const found = partsOf(inside);
					if (found.length > 1) {
						for (const path of wrappers) {
							asked.add(path);
							parts.set(path, found);
						}
					}
				} catch {
					// The tile stays whole. Opening it reports what is wrong with it.
				}
			})
		);
		reveal();
	}

	/** Brings up the parts of the tiles on screen, once the camera is still. */
	function reveal() {
		if (!scene || pair) return;
		scene.tiles.forEach((t, i) => {
			if (parts.has(t.id)) motionOf(t.id).parts.go(1, Math.min(i, 8) * 0.03);
		});
		dirty = true;
		wake();
	}

	const WHITE: Rgb = [255, 255, 255];
	const BLACK: Rgb = [0, 0, 0];
	const colorOf = (tone: string, shade: number) => mixRgb(palette[tone] ?? palette.system, BLACK, shade);

	function shape(r: Rect, radius: number) {
		ctx!.beginPath();
		ctx!.roundRect(r.x, r.y, r.w, r.h, Math.min(radius, r.w / 4, r.h / 4));
	}

	/**
	 * Name and size at the foot of `r`, larger on a larger tile, only when both fit. Returns 1 when
	 * they do and 0 when not, so a tile can ask before it draws: `strength` 0 only measures.
	 */
	function label(r: Rect, name: string, bytes: number, strength: number): number {
		if (!ctx) return 0;
		const big = smooth(Math.min(r.w, r.h), 150, 380);
		const em = mix(14, 21, big);
		const inset = mix(13, 20, big);
		ctx.font = `560 ${em}px ${font}`;
		const width = ctx.measureText(name).width;
		const fits = r.w >= width + inset * 2 && r.h >= em * 3.8 ? 1 : 0;
		const room = fits * strength;
		if (room <= 0.01) return fits;
		const foot = r.y + r.h - inset - 2;
		ctx.fillStyle = css(WHITE, room);
		ctx.fillText(name, r.x + inset, foot - em * 1.32);
		ctx.font = `430 ${mix(13, 16, big)}px ${font}`;
		ctx.fillStyle = css(WHITE, room * 0.88);
		ctx.fillText(formatBytes(bytes), r.x + inset, foot);
		return fits;
	}

	function tick(r: Rect, on: number) {
		if (!ctx || on <= 0.01) return;
		const s = mix(0.5, 1, clamp(on)) * smooth(Math.min(r.w, r.h), 20, 34);
		if (s <= 0.01) return;
		ctx.save();
		shape({ x: r.x + 1.5, y: r.y + 1.5, w: r.w - 3, h: r.h - 3 }, RADIUS - 1.5);
		ctx.strokeStyle = css(palette.ink, clamp(on));
		ctx.lineWidth = 3;
		ctx.stroke();
		ctx.translate(r.x + r.w - 24, r.y + 24);
		ctx.scale(s, s);
		ctx.beginPath();
		ctx.moveTo(-7, 0);
		ctx.lineTo(-2, 5);
		ctx.lineTo(8, -6);
		ctx.strokeStyle = css(WHITE, clamp(on));
		ctx.lineWidth = 2.6;
		ctx.lineCap = ctx.lineJoin = 'round';
		ctx.stroke();
		ctx.restore();
	}

	interface Look {
		box: Rect;
		gap: number;
		radius: number;
		alpha: number;
		text: number;
		/** While moving in, a tile still wears its parent's colour and takes its own on the way. */
		from?: { tone: string; pieces: MosaicPart[] | undefined; t: number };
	}

	function paint(of: MosaicScene, look: Look): { tile: MosaicTile; box: Rect }[] {
		const c = ctx!;
		const rects = layoutOf(of.tiles);
		const field = { x: 0, y: 0, ...size };
		return of.tiles.flatMap((tile, i) => {
			const r = place(rects[i], look.box, look.gap);
			if (r.w < 0.5 || r.h < 0.5 || r.x > field.w || r.y > field.h || r.x + r.w < 0 || r.y + r.h < 0) return [];
			const m = motionOf(tile.id);
			// Coming in, tiles settle one after another from the largest.
			const come = pair ? 1 : smooth(enter.x * 1.7 - Math.min(i, 12) * 0.058, 0, 1);
			const shown = come < 1 ? { x: r.x + (r.w * (1 - come)) / 14, y: r.y + (r.h * (1 - come)) / 14 + (1 - come) * 14, w: r.w * (1 - (1 - come) / 7), h: r.h * (1 - (1 - come) / 7) } : r;
			c.globalAlpha = look.alpha * come * (1 - anyHover.x * (1 - m.hover.x) * 0.42);
			let base = colorOf(tile.tone, tile.shade);
			if (look.from) {
				const was = look.from.pieces?.find((p) => p.id === tile.id)?.shade ?? 0.1;
				base = mixRgb(colorOf(look.from.tone, was), base, look.from.t);
			}
			base = mixRgb(base, WHITE, m.hover.x * 0.07);
			shape(shown, look.radius);
			c.fillStyle = css(base);
			c.fill();

			const inside = parts.get(tile.id);
			// The name goes on the biggest part, where no gap runs through it. A tile whose biggest
			// part is too small for that keeps its name and stays whole.
			const front = inside ? place(layoutOf(inside)[0], shown, PART_GAP) : shown;
			const named = inside ? label(front, tile.label, tile.bytes, 0) : 0;
			const up = !inside ? 0 : look.from ? (of.tiles.length === 1 ? 1 : 0) : m.parts.x * (pair ? 1 : named);
			if (inside && up > 0.01) {
				c.save();
				c.clip();
				const strength = c.globalAlpha;
				c.globalAlpha = strength * up;
				c.fillStyle = css(palette.bg);
				c.fillRect(shown.x, shown.y, shown.w, shown.h);
				layoutOf(inside).forEach((q, k) => {
					const p = place(q, shown, PART_GAP);
					if (p.w < 0.5 || p.h < 0.5) return;
					shape(p, PART_RADIUS);
					c.fillStyle = css(mixRgb(colorOf(tile.tone, 1 - (1 - tile.shade) * (1 - inside[k].shade)), WHITE, m.hover.x * 0.07));
					c.fill();
				});
				c.restore();
			}
			label(up > 0.5 ? front : shown, tile.label, tile.bytes, look.text * (inside ? Math.abs(up * 2 - 1) : 1));
			tick(shown, m.tick.x);
			c.globalAlpha = 1;
			return [{ tile, box: r }];
		});
	}

	function draw() {
		if (!ctx || !scene || size.w <= 0) return;
		const ratio = window.devicePixelRatio || 1;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, size.w, size.h);
		const field = { x: 0, y: 0, ...size };
		if (!pair) {
			boxes = paint(scene, { box: field, gap: GAP, radius: RADIUS, alpha: 1, text: 1 });
			return;
		}
		boxes = [];
		const z = clamp(zoom.x);
		const { outer, inner } = pair;
		const door = tileHolding(outer, inner.path);
		const at = door ? layoutOf(outer.tiles)[outer.tiles.indexOf(door)] : field;
		const [ox, sx] = cameraAt(at.x / size.w, at.w / size.w, z);
		const [oy, sy] = cameraAt(at.y / size.h, at.h / size.h, z);
		const world = { x: (-ox / sx) * size.w, y: (-oy / sy) * size.h, w: size.w / sx, h: size.h / sy };
		ctx.save();
		shape(field, RADIUS);
		ctx.clip();
		paint(outer, { box: world, gap: GAP, radius: RADIUS, alpha: 1, text: 1 - smooth(z, 0.04, 0.35) });
		if (door) {
			const room = place(at, world, GAP * (1 - z));
			// The tile being opened gives way to the background, or its colour would show between and
			// through the new ones and vanish at the end.
			ctx.globalAlpha = smooth(z, 0.12, 0.5);
			ctx.fillStyle = css(palette.bg);
			shape(room, PART_RADIUS);
			ctx.fill();
			ctx.globalAlpha = 1;
			paint(inner, {
				box: room,
				gap: mix(PART_GAP, GAP, z),
				radius: mix(PART_RADIUS, RADIUS, z),
				alpha: smooth(z, 0, 0.3),
				text: smooth(z, 0.6, 0.98),
				from: { tone: door.tone, pieces: parts.get(door.id), t: smooth(z, 0.25, 0.95) }
			});
		}
		ctx.restore();
	}

	function frame() {
		if (pair && !zoom.moving) {
			pair = null;
			dirty = true;
			reveal();
		}
		if (!dirty && !everything().some((s) => s.moving)) return;
		dirty = false;
		draw();
	}

	function readPalette() {
		const style = getComputedStyle(host);
		const read = (name: string) => parseColor(style.getPropertyValue(name));
		palette = Object.fromEntries([...MOSAIC_TONES, 'system'].map((t) => [t, read(`--viz-${t}`)]));
		palette.bg = read('--color-canvas');
		palette.ink = read('--color-ink');
		font = style.fontFamily || 'sans-serif';
		dirty = true;
		wake();
	}

	function fit() {
		size = { w: host.clientWidth, h: host.clientHeight };
		const ratio = window.devicePixelRatio || 1;
		canvas.width = Math.round(size.w * ratio);
		canvas.height = Math.round(size.h * ratio);
		dirty = false;
		draw();
	}

	function hit(event: PointerEvent | MouseEvent) {
		if (pair) return null;
		const at = host.getBoundingClientRect();
		const i = tileAt(boxes.map((b) => b.box), event.clientX - at.left, event.clientY - at.top);
		return i < 0 ? null : boxes[i];
	}

	function onMove(event: PointerEvent) {
		const found = hit(event);
		const id = found?.tile.id ?? null;
		if (id !== hot) onHot(id);
		pointing = found !== null && id !== SMALLER;
		if (!found || !scene) {
			tip = null;
			return;
		}
		const at = host.getBoundingClientRect();
		tip = {
			x: clamp(event.clientX - at.left, 100, Math.max(100, size.w - 100)),
			y: Math.max(event.clientY - at.top, 40),
			name: found.tile.label,
			detail: `${formatBytes(found.tile.bytes)} · ${formatShare((found.tile.bytes / scene.bytes) * 100)}`
		};
	}

	function onLeave() {
		tip = null;
		pointing = false;
		if (hot !== null) onHot(null);
	}

	function onClick(event: MouseEvent) {
		const found = hit(event);
		if (!found || found.tile.id === SMALLER) return;
		if (found.tile.openable) onOpen(found.tile.id);
		else onToggle(found.tile.id);
	}

	$effect(() => {
		const next = sceneOf(level);
		if (ready) untrack(() => go(next));
	});

	$effect(() => {
		const [path, chosen] = [hot, selected];
		void level;
		if (!ready) return;
		untrack(() => {
			const here = scene?.tiles ?? [];
			// A row deeper in the list lights the tile its branch belongs to.
			const lit = path === null || path === SMALLER || !scene ? path : (tileHolding(scene, path)?.id ?? null);
			for (const [id, m] of motion) {
				m.hover.go(id === lit ? 1 : 0);
				m.tick.go(chosen.has(id) ? 1 : 0);
			}
			for (const { id } of here) {
				motionOf(id).hover.go(id === lit ? 1 : 0);
				motionOf(id).tick.go(chosen.has(id) ? 1 : 0);
			}
			anyHover.go(here.some((t) => t.id === lit) ? 1 : 0);
		});
	});

	onMount(() => {
		ctx = canvas.getContext('2d');
		if (!ctx) return;
		readPalette();
		fit();
		ready = true;
		const off = onFrame(frame);
		const onSize = () => {
			if (size.w !== host.clientWidth || size.h !== host.clientHeight) fit();
		};
		const unwatch = watchSurface(host, onSize, readPalette);
		return () => {
			off();
			unwatch();
			everything().forEach((s) => s.stop());
		};
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="mosaic"
	class:pointing
	bind:this={host}
	aria-hidden="true"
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
	.mosaic {
		position: relative;
		width: 100%;
		height: 100%;
	}

	.mosaic.pointing {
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
