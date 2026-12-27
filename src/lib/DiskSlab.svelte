<script module lang="ts">
	/**
	 * Home and the Cleaner each draw a slab, and it has to be the *same* slab: pressing "Review"
	 * moves the camera into the slice, it does not swap one picture for another. The one on
	 * screen offers its position here; the next one to mount starts from it.
	 */
	interface Snapshot {
		rect: { x: number; y: number; w: number; h: number };
		zoom: number;
		sizes: Map<string, number>;
		at: number;
	}
	let onScreen: (() => Snapshot | null) | null = null;
	let left: Snapshot | null = null;
	/** Older than this and it is a new visit, not a continued move. */
	const HANDOFF_MS = 400;

	/** Called just before the screen changes, while the outgoing slab is still laid out. */
	export function rememberSlab(): void {
		left = onScreen?.() ?? null;
	}
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { onMount, untrack } from 'svelte';
	import { formatBytes, formatShare } from './format';
	import { Spring, clamp, onFrame, smooth, wake } from './spring';
	import { css, mixRgb, parseColor, type Rgb } from './viz/color';
	import { FREED, type DiskModel, type Tone } from './viz/diskModel';
	import { PROUD, layoutSlab, type SlabCell, type SlabLayout } from './viz/slab';
	import { watchSurface } from './viz/surface';

	/**
	 * Phase 64 — one disk, drawn as one bar to scale, on one canvas.
	 *
	 * `view="disk"` stands back: every part of the disk, with what can be freed standing proud of
	 * the rest. `view="slice"` moves the camera in until that slice fills the width and each item
	 * in it can be pressed. The canvas is a picture of facts that are also on the page as text
	 * (the key, the list), so it is hidden from assistive technology and never the only way to
	 * do something.
	 */
	interface Props {
		model: DiskModel | null;
		view?: 'disk' | 'slice';
		/** False for a slab that is not the disk of Home and the Cleaner: it neither hands its place
		 *  over nor takes theirs. */
		travels?: boolean;
		selected?: ReadonlySet<string>;
		/** The piece or band to light up, wherever the pointer is. */
		hot?: string | null;
		onHot?: (id: string | null) => void;
		/** A band was pressed while standing back, or a piece while moved in. */
		onPick?: (pick: { band: string; ids: string[] }) => void;
	}

	const { model, view = 'disk', travels = true, selected = new Set(), hot = null, onHot = () => {}, onPick = () => {} }: Props = $props();

	/** Room around the slab for the caption, the proud slice and a lifted piece. */
	const PAD = { x: 8, top: 52, bottom: 20 };
	const TONES: Tone[] = ['home', 'apps', 'docker', 'system', 'cache', 'trash', 'packages'];

	interface Motion {
		size: Spring;
		lift: Spring;
		hover: Spring;
	}
	/** A piece as it is drawn: kept after its data goes, until it has finished shrinking. */
	interface Drawn {
		id: string;
		band: string;
		label: string;
		tone: Tone;
		shade: number;
		members?: string[];
		order: number;
	}

	let host: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let ctx: CanvasRenderingContext2D | null = null;
	let palette: Record<string, Rgb> = {};
	let font = 'sans-serif';
	let tip = $state<{ x: number; y: number; name: string; detail: string } | null>(null);
	let pointing = $state(false);

	const motion = new Map<string, Motion>();
	let drawn: Drawn[] = [];
	let layout: SlabLayout = { bands: [], pieces: [], rest: [] };
	/** The canvas' box in the host's own coordinates. Held still while the slab travels. */
	let box = { x: 0, y: 0, w: 0, h: 0 };
	let dirty = true;

	const zoom = new Spring(untrack(() => (view === 'slice' ? 1 : 0)), 0.62, 0.96);
	const anySelected = new Spring(0, 0.34);
	const rect = { x: new Spring(0, 0.56, 0.94), y: new Spring(0, 0.56, 0.94), w: new Spring(0, 0.56, 0.94), h: new Spring(0, 0.56, 0.94) };
	const bandHover = new Map<string, Spring>();
	/** How much of each cell's name is there. */
	const named = new Map<string, Spring>();
	const everything = () => [zoom, anySelected, ...Object.values(rect), ...bandHover.values(), ...named.values(), ...[...motion.values()].flatMap((m) => [m.size, m.lift, m.hover])];

	function motionOf(id: string): Motion {
		let m = motion.get(id);
		if (!m) {
			m = { size: new Spring(0, 0.62, 1), lift: new Spring(0, 0.34, 0.78), hover: new Spring(0, 0.26) };
			motion.set(id, m);
		}
		return m;
	}

	/** Heads every piece for its new size. What is gone shrinks in place; what is new grows. */
	function retarget(next: DiskModel | null, first: boolean) {
		const bands = next?.bands ?? [];
		const fresh: Drawn[] = bands.flatMap((b) => b.pieces.map((p, i) => ({ ...p, band: b.id, order: i })));
		const ids = new Set(fresh.map((p) => p.id));
		const total = next?.total ?? 1;
		const leaving = drawn.filter((p) => !ids.has(p.id) && motionOf(p.id).size.x > total * 1e-7);
		// A piece on its way out keeps its place among the ones that stay.
		const order = [...new Set([...bands.map((b) => b.id), ...drawn.map((p) => p.band)])].sort(
			(a, b) => Number(a === FREED) - Number(b === FREED)
		);
		drawn = [...fresh, ...leaving].sort((a, b) => order.indexOf(a.band) - order.indexOf(b.band) || a.order - b.order);
		leaving.forEach((p, i) => motionOf(p.id).size.go(0, Math.min(i, 10) * 0.03));
		bands.forEach((b, bi) =>
			b.pieces.forEach((p) => motionOf(p.id).size.go(p.bytes, first ? 0.08 + bi * 0.07 : 0))
		);
		dirty = true;
		wake();
	}

	function readPalette() {
		const style = getComputedStyle(host);
		const read = (name: string) => parseColor(style.getPropertyValue(name));
		palette = Object.fromEntries(TONES.map((t) => [t, read(`--viz-${t}`)]));
		palette.free = read('--viz-free');
		palette.bg = read('--color-canvas');
		palette.ink = read('--color-ink');
		palette.ink2 = read('--color-ink-muted');
		palette.onFreed = read('--viz-on-freed');
		font = style.fontFamily || 'sans-serif';
		dirty = true;
		wake();
	}

	const travelling = () => Object.values(rect).some((s) => s.moving);

	/** Sizes the canvas to cover the slab where it is and where it is going. */
	function fit(jump: boolean) {
		const w = host.clientWidth;
		const h = host.clientHeight;
		if (jump) {
			rect.x.jump(0);
			rect.y.jump(0);
			rect.w.jump(w);
			rect.h.jump(h);
		}
		const x0 = Math.min(0, rect.x.x) - PAD.x;
		const y0 = Math.min(0, rect.y.x) - PAD.top;
		const x1 = Math.max(w, rect.x.x + rect.w.x) + PAD.x;
		const y1 = Math.max(h, rect.y.x + rect.h.x) + PAD.bottom;
		box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
		const ratio = window.devicePixelRatio || 1;
		canvas.width = Math.round(box.w * ratio);
		canvas.height = Math.round(box.h * ratio);
		canvas.style.width = `${box.w}px`;
		canvas.style.height = `${box.h}px`;
		canvas.style.transform = `translate(${box.x}px, ${box.y}px)`;
		dirty = true;
		wake();
	}

	function path(c: SlabCell) {
		ctx!.beginPath();
		ctx!.roundRect(c.x, c.y, c.w, c.h, [c.left, c.right, c.right, c.left]);
	}

	/**
	 * Name and size at the foot of a cell, there only when the cell has room for all of both. They
	 * fade in time, not with the width: a cell can come to rest at any width, and words left half
	 * faded read as a fault.
	 */
	function label(c: SlabCell, name: string, bytes: number, ink: Rgb, strength = 1) {
		if (!ctx || strength <= 0.01) return;
		ctx.font = `550 14px ${font}`;
		const nameWidth = ctx.measureText(name).width;
		ctx.font = `430 13px ${font}`;
		const width = Math.max(nameWidth, ctx.measureText(formatBytes(bytes)).width);
		const fits = c.w >= width + 27 && c.h >= 57 ? 1 : 0;
		let shown = named.get(c.id);
		if (!shown) named.set(c.id, (shown = new Spring(fits, 0.24)));
		const room = shown.go(fits).x * strength;
		if (room <= 0.01) return;
		const foot = c.y + c.h - 16;
		ctx.font = `550 14px ${font}`;
		ctx.fillStyle = css(ink, room);
		ctx.fillText(name, c.x + 14, foot - 19);
		ctx.font = `430 13px ${font}`;
		ctx.fillStyle = css(ink, room * 0.86);
		ctx.fillText(formatBytes(bytes), c.x + 14, foot);
	}

	function tick(c: SlabCell, ink: Rgb, strength: number) {
		const a = strength * smooth(c.w, 38, 40);
		if (!ctx || a <= 0.01) return;
		const x = c.x + c.w - 26;
		const y = c.y + 14;
		ctx.strokeStyle = css(ink, a);
		ctx.lineWidth = 1.75;
		ctx.lineCap = ctx.lineJoin = 'round';
		ctx.beginPath();
		ctx.moveTo(x, y + 6);
		ctx.lineTo(x + 4.5, y + 10.5);
		ctx.lineTo(x + 13, y + 1);
		ctx.stroke();
	}

	function draw() {
		if (!ctx || !model) {
			if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
			return;
		}
		const zz = clamp(zoom.x);
		const ids = [...new Set(drawn.map((p) => p.band))];
		const byId = new Map(drawn.map((p) => [p.id, p]));
		const bands = ids.map((id) => ({
			id,
			proud: id === FREED,
			hover: bandHover.get(id)?.x ?? 0,
			pieces: drawn
				.filter((p) => p.band === id)
				.map((p) => {
					const m = motionOf(p.id);
					return { id: p.id, bytes: m.size.x, lift: m.lift.x, hover: m.hover.x };
				})
		}));
		layout = layoutSlab(model.total, bands, model.rest, FREED, zoom.x, {
			x: rect.x.x,
			y: rect.y.x,
			w: rect.w.x,
			h: rect.h.x
		});

		const ratio = window.devicePixelRatio || 1;
		ctx.setTransform(ratio, 0, 0, ratio, -box.x * ratio, -box.y * ratio);
		ctx.clearRect(box.x, box.y, box.w, box.h);

		for (const c of layout.rest) {
			path(c);
			ctx.fillStyle = css(c.id === 'free' ? palette.free : mixRgb(palette.free, palette.bg, 0.45));
			ctx.fill();
			const part = model.rest.find((r) => r.id === c.id)!;
			label(c, part.label, part.bytes, palette.ink2, 1 - smooth(zz, 0.1, 0.5));
		}

		const black: Rgb = [0, 0, 0];
		const white: Rgb = [255, 255, 255];
		const freedShown = clamp(zz * 12 + (bandHover.get(FREED)?.x ?? 0) * 2);
		for (const c of layout.pieces) {
			const p = byId.get(c.id);
			if (!p) continue;
			const m = motionOf(p.id);
			const base = mixRgb(palette[p.tone], p.shade < 0 ? white : black, Math.abs(p.shade));
			if (p.band !== FREED) {
				path(c);
				ctx.fillStyle = css(mixRgb(base, white, (bandHover.get(p.band)?.x ?? 0) * 0.08 + m.hover.x * 0.1));
				ctx.fill();
				continue;
			}
			// With something selected, the rest steps back towards the page; hovering brings it forward.
			const off = anySelected.x * (1 - clamp(m.lift.x));
			const back = off * 0.7 - m.hover.x * off * 0.3;
			path(c);
			ctx.fillStyle = css(mixRgb(mixRgb(base, white, m.hover.x * 0.14), palette.bg, clamp(back)), freedShown);
			ctx.fill();
			const ink = back > 0.35 ? palette.ink : palette.onFreed;
			label(c, p.label, m.size.x, ink, smooth(zz, 0.55, 0.95));
			tick(c, palette.onFreed, clamp(m.lift.x));
		}

		// A folder is named once, on its largest piece: a name across a gap reads as a misprint, and
		// the key under the slab names every folder anyway.
		for (const c of layout.bands) {
			if (c.id === FREED) continue;
			const own = drawn.filter((p) => p.band === c.id);
			const name = model.bands.find((b) => b.id === c.id)?.label;
			const first = layout.pieces.find((piece) => piece.id === own[0]?.id);
			if (name && first) label(first, name, own.reduce((s, p) => s + motionOf(p.id).size.x, 0), white, 1 - smooth(zz, 0.1, 0.5));
		}

		const freed = layout.bands.find((c) => c.id === FREED);
		if (freed) {
			const face = (1 - smooth(zz, 0.08, 0.5)) * (1 - (bandHover.get(FREED)?.x ?? 0) * 0.8);
			if (face > 0.01) {
				path(freed);
				ctx.fillStyle = css(palette.cache, face);
				ctx.fill();
			}
			caption(freed, 1 - smooth(zz, 0.02, 0.25));
		}
	}

	/** "Can be freed 6.9 GB", centred over the slice and kept inside the slab's width. */
	function caption(c: SlabCell, strength: number) {
		if (!ctx || strength <= 0.01) return;
		const bytes = drawn.filter((p) => p.band === FREED).reduce((s, p) => s + motionOf(p.id).size.x, 0);
		const name = t('Can be freed');
		const size = formatBytes(bytes);
		ctx.font = `570 14.5px ${font}`;
		const nameWidth = ctx.measureText(name).width;
		ctx.font = `430 14.5px ${font}`;
		const width = nameWidth + 7 + ctx.measureText(size).width;
		const x = Math.min(Math.max(c.x + c.w / 2 - width / 2, rect.x.x), rect.x.x + rect.w.x - width);
		const y = rect.y.x - PROUD - 14;
		ctx.fillStyle = css(palette.ink2, strength);
		ctx.fillText(size, x + nameWidth + 7, y);
		ctx.font = `570 14.5px ${font}`;
		ctx.fillStyle = css(palette.ink, strength);
		ctx.fillText(name, x, y);
	}

	function frame() {
		const moving = everything().some((s) => s.moving);
		if (!moving && !dirty) return;
		dirty = false;
		draw();
		// Arrived: give the canvas back the size of what it shows.
		if (!travelling() && (box.x !== -PAD.x || box.y !== -PAD.top || Math.abs(box.h - host.clientHeight - PAD.top - PAD.bottom) > 0.5)) {
			fit(true);
			draw();
		}
	}

	/** The cell under the pointer: a band standing back (and which part of it), a piece moved in. */
	function hit(event: PointerEvent | MouseEvent): { cell: SlabCell; piece?: Drawn; part?: Drawn } | null {
		const at = host.getBoundingClientRect();
		const x = event.clientX - at.left;
		const inside = (c: SlabCell, slack = 0) => x >= c.x - slack && x < c.x + c.w + slack + 3;
		if (view === 'slice') {
			const cell = layout.pieces.find((c) => c.band === FREED && inside(c));
			return cell ? { cell, piece: drawn.find((p) => p.id === cell.id) } : null;
		}
		// The slice may be a few pixels wide: it gets first pick, and room to be pressed.
		const freed = layout.bands.find((c) => c.id === FREED);
		if (freed && inside(freed, Math.max(0, (24 - freed.w) / 2))) return { cell: freed };
		const cell = [...layout.bands, ...layout.rest].find((c) => inside(c));
		if (!cell) return null;
		const part = layout.pieces.find((c) => c.band === cell.id && inside(c));
		return { cell, part: drawn.find((p) => p.id === part?.id) };
	}

	function onMove(event: PointerEvent) {
		const found = travelling() ? null : hit(event);
		const id = found?.cell.id ?? null;
		if (id !== hot) onHot(id);
		light(found?.part?.id ?? null);
		pointing = found !== null && !model?.rest.some((r) => r.id === id);
		if (!found || !model) {
			tip = null;
			return;
		}
		const band = model.bands.find((b) => b.id === id);
		const rest = model.rest.find((r) => r.id === id);
		const one = found.piece ?? found.part;
		const bytes = one ? motionOf(one.id).size.to : (band?.bytes ?? rest?.bytes ?? 0);
		const at = host.getBoundingClientRect();
		tip = {
			x: clamp(event.clientX - at.left, 90, Math.max(90, at.width - 90)),
			y: found.cell.y,
			name: one?.label ?? band?.label ?? rest?.label ?? '',
			detail: `${formatBytes(bytes)} · ${share(bytes, view === 'slice' ? freedBytes() : model.total)}`
		};
	}
	const freedBytes = () => model?.bands.find((b) => b.id === FREED)?.bytes ?? 0;
	function share(bytes: number, of: number): string {
		if (of <= 0) return '';
		const part = formatShare((bytes / of) * 100);
		return view === 'slice' ? t('{share} of what was found', { share: part }) : t('{share} of the disk', { share: part });
	}

	/** Standing back, the part under the pointer comes forward a little inside its folder. */
	function light(part: string | null) {
		if (view === 'slice') return;
		drawn.forEach((p) => motionOf(p.id).hover.go(p.id === part ? 1 : 0));
		wake();
	}

	function onLeave() {
		tip = null;
		light(null);
		pointing = false;
		if (hot !== null) onHot(null);
	}

	function onClick(event: MouseEvent) {
		const found = hit(event);
		if (!found || model?.rest.some((r) => r.id === found.cell.id)) return;
		onPick({ band: found.cell.band, ids: found.piece ? (found.piece.members ?? [found.piece.id]) : [] });
	}

	$effect(() => {
		const next = model;
		untrack(() => retarget(next, false));
	});

	$effect(() => {
		zoom.go(view === 'slice' ? 1 : 0);
	});

	$effect(() => {
		const chosen = selected;
		const on = view === 'slice' ? hot : null;
		const bands = view === 'slice' ? null : hot;
		void model;
		untrack(() => {
			let any = 0;
			drawn.forEach((p) => {
				const m = motionOf(p.id);
				const is = p.members ? p.members.some((id) => chosen.has(id)) : chosen.has(p.id);
				if (is) any = 1;
				m.lift.go(is ? 1 : 0);
				if (view === 'slice') m.hover.go(p.id === on || (on !== null && p.members?.includes(on)) ? 1 : 0);
				if (!bandHover.has(p.band)) bandHover.set(p.band, new Spring(0, 0.28));
			});
			for (const [id, s] of bandHover) s.go(id === bands ? 1 : 0);
			anySelected.go(any);
			dirty = true;
			wake();
		});
	});

	onMount(() => {
		ctx = canvas.getContext('2d');
		if (!ctx) return;
		readPalette();
		const from = travels && left && performance.now() - left.at < HANDOFF_MS ? left : null;
		if (travels) left = null;
		fit(true);
		if (from) {
			const at = host.getBoundingClientRect();
			rect.x.jump(from.rect.x - at.left).go(0);
			rect.y.jump(from.rect.y - at.top).go(0);
			rect.w.jump(from.rect.w).go(host.clientWidth);
			rect.h.jump(from.rect.h).go(host.clientHeight);
			zoom.jump(from.zoom).go(view === 'slice' ? 1 : 0);
			for (const [id, bytes] of from.sizes) {
				const size = motion.get(id)?.size;
				if (size) size.jump(bytes).go(model?.bands.flatMap((b) => b.pieces).find((p) => p.id === id)?.bytes ?? 0);
			}
			fit(false);
		}
		draw();
		dirty = false;
		const off = onFrame(frame);
		const snapshot = (): Snapshot | null => {
			const at = host.getBoundingClientRect();
			if (at.width === 0) return null;
			return {
				rect: { x: at.left + rect.x.x, y: at.top + rect.y.x, w: rect.w.x, h: rect.h.x },
				zoom: zoom.x,
				sizes: new Map([...motion].map(([id, m]) => [id, m.size.x])),
				at: performance.now()
			};
		};
		if (travels) onScreen = snapshot;

		const onSize = () => {
			if (!travelling() && (rect.w.x !== host.clientWidth || rect.h.x !== host.clientHeight)) fit(true);
		};
		const unwatch = watchSurface(host, onSize, readPalette);

		return () => {
			off();
			unwatch();
			if (onScreen === snapshot) onScreen = null;
			everything().forEach((s) => s.stop());
		};
	});
</script>

<div class="slab" bind:this={host} aria-hidden="true">
	<canvas bind:this={canvas}></canvas>
	<!-- The canvas reaches past the slab, over the title and the tabs, so it never takes the
	     pointer; this strip is the slab itself. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="reach" class:pointing onpointermove={onMove} onpointerleave={onLeave} onclick={onClick}></div>
	{#if tip}
		<div class="tip" style:left="{tip.x}px" style:top="{tip.y}px">
			<strong>{tip.name}</strong>
			<span>{tip.detail}</span>
		</div>
	{/if}
</div>

<style>
	.slab {
		position: relative;
		width: 100%;
		height: 100%;
	}

	canvas {
		position: absolute;
		left: 0;
		top: 0;
		display: block;
		pointer-events: none;
	}

	.reach {
		position: absolute;
		inset: -12px 0 0;
	}

	.reach.pointing {
		cursor: pointer;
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
		transform: translate(-50%, calc(-100% - 12px));
	}

	.tip strong {
		color: var(--color-ink);
		font-weight: var(--font-weight-semibold);
	}
</style>
