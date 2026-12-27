<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import { onMount, untrack } from 'svelte';
	import type { OpenPort } from './portGroups';
	import { Spring, clamp, mix, onFrame, wake } from './spring';
	import { REST } from './viz/appMosaic';
	import type { AppTone } from './viz/appTone';
	import { contrast, css, mixRgb, parseColor, type Rgb } from './viz/color';
	import { SEAM, laneNumbers, layPortFlow, portFlowFor, type FlowProgram, type FlowReach, type Lane } from './viz/portFlow';
	import { watchSurface } from './viz/surface';

	/**
	 * Phase 64 — the main ports as ribbons: from the program that has them open to whoever can
	 * reach them, as thick as how many there are, with their numbers written on them.
	 *
	 * What it answers at a glance is the question of this page: what can be reached from outside.
	 * The heading reads what is under the pointer. The canvas repeats the list below, so it is
	 * hidden from assistive technology.
	 */
	interface Props {
		main: OpenPort[];
		tones: ReadonlyMap<string, AppTone>;
		hot?: string | null;
		onHot?: (program: string | null) => void;
		onPick?: (program: string) => void;
	}

	const { main, tones, hot = null, onHot = () => {}, onPick = () => {} }: Props = $props();

	const WHITE: Rgb = [255, 255, 255];
	const WHERE: Record<FlowReach['kind'], string> = { network: t('from any network'), address: t('through one address'), here: t('from this computer only') };

	interface Ribbon {
		lane: Lane;
		order: number;
		leaving: boolean;
		from: Spring;
		to: Spring;
		h: Spring;
		/** How far it has unrolled, from the program (0) to where it lands (1). */
		run: Spring;
		hover: Spring;
	}
	interface End<T> {
		of: T;
		leaving: boolean;
		y: Spring;
		h: Spring;
		here: Spring;
	}

	let host: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let ctx: CanvasRenderingContext2D | null = null;
	let ready = $state(false);
	let palette = new Map<string, Rgb>();
	let font = 'sans-serif';
	let size = { w: 0, h: 0 };
	let dirty = true;
	let hotReach = $state<string | null>(null);

	const ribbons = new Map<string, Ribbon>();
	const names = new Map<string, End<FlowProgram>>();
	const plates = new Map<string, End<FlowReach>>();
	const anyHover = new Spring(0, 0.28);

	const model = $derived(portFlowFor(main));
	const layout = $derived(layPortFlow(model));
	const portsOf = (n: number) => plural(n, 'port', 'ports');

	/** A program folded into the last ribbon lights that ribbon. */
	const lit = $derived(hot === null ? null : model.programs.some(({ key }) => key === hot) ? hot : model.programs.at(-1)?.key === REST ? REST : null);
	const reading = $derived.by(() => {
		if (hotReach !== null) {
			const reach = model.reaches.find(({ key }) => key === hotReach);
			const who = model.programs.filter(({ key }) => model.lanes.some((lane) => lane.program === key && lane.reach === hotReach));
			if (reach) return { title: `${reach.key}: ${portsOf(reach.ports)}`, about: who.map(({ name }) => name).join(', ') };
		}
		const program = model.programs.find(({ key }) => key === lit);
		if (!program) return null;
		const ways = model.lanes
			.filter((lane) => lane.program === program.key)
			.map((lane) => `${laneNumbers(lane.ports, (text) => text.length < 60).replaceAll('  ', ', ')} ${WHERE[model.reaches.find(({ key }) => key === lane.reach)!.kind]}`);
		const name = program.count > 1
			? t('{n} more programs', { n: program.count })
			: program.identified
				? program.name
				: t('Not identified, run by {owner}', { owner: program.name });
		return { title: `${name}: ${portsOf(program.ports)}`, about: ways.join('; ') };
	});
	const outside = $derived(main.filter((port) => port.reach.kind !== 'here').length);
	const ABOUT = t('Which program has them open, and who can connect. A firewall can still block it.');
	const headline = $derived(
		outside === 0
			? tn(main.length, 'The only main port answers this computer only', 'All {n} main ports answer this computer only')
			: tn(outside, '{n} of {ports} can be reached from outside|one', '{n} of {ports} can be reached from outside', {
					ports: plural(main.length, 'main port', 'main ports')
				})
	);

	const everything = () => [
		anyHover,
		...[...ribbons.values()].flatMap((r) => [r.from, r.to, r.h, r.run, r.hover]),
		...[...names.values(), ...plates.values()].flatMap((e) => [e.y, e.h, e.here])
	];

	function settle<T>(ends: Map<string, End<T>>, wanted: readonly (T & { key: string })[], at: Map<string, { y: number; h: number }>, wait: (i: number) => number) {
		const staying = new Set(wanted.map(({ key }) => key));
		for (const [key, end] of ends) {
			if (staying.has(key)) continue;
			end.leaving = true;
			end.here.go(0);
		}
		wanted.forEach((of, i) => {
			const { y, h } = at.get(of.key)!;
			let end = ends.get(of.key);
			if (!end) {
				end = { of, leaving: false, y: new Spring(y, 0.6), h: new Spring(h, 0.6), here: new Spring(0, 0.4) };
				ends.set(of.key, end);
			}
			end.of = of;
			end.leaving = false;
			end.y.go(y);
			end.h.go(h);
			end.here.go(1, wait(i));
		});
	}

	function arrange() {
		const first = ribbons.size === 0;
		const { lanes, programs, reaches } = model;
		const staying = new Set(lanes.map(({ key }) => key));
		for (const [key, ribbon] of ribbons) {
			if (staying.has(key)) continue;
			ribbon.leaving = true;
			ribbon.run.go(0);
		}
		settle(names, programs, layout.programs, (i) => (first ? i * 0.05 : 0));
		settle(plates, reaches, layout.reaches, (i) => (first ? 0.3 + i * 0.08 : 0));
		lanes.forEach((lane, order) => {
			const { from, to, h } = layout.lanes.get(lane.key)!;
			let ribbon = ribbons.get(lane.key);
			if (!ribbon) {
				ribbon = { lane, order, leaving: false, from: new Spring(from, 0.6), to: new Spring(to, 0.6), h: new Spring(h, 0.6), run: new Spring(0, 0.95), hover: new Spring(0, 0.26) };
				ribbons.set(lane.key, ribbon);
			}
			Object.assign(ribbon, { lane, order, leaving: false });
			ribbon.from.go(from);
			ribbon.to.go(to);
			ribbon.h.go(h);
			ribbon.run.go(1, first ? order * 0.05 : 0);
		});
		dirty = true;
		wake();
	}

	const columns = () => {
		const left = clamp(size.w * 0.17, 134, 190);
		const right = clamp(size.w * 0.17, 144, 200);
		return { left, right: size.w - right };
	};

	/** Where the middle of a ribbon is, `t` of the way across. Flat at both ends. */
	const bend = (t: number) => {
		const s = clamp((t - 0.12) / 0.76);
		return s * s * s * (s * (s * 6 - 15) + 10);
	};

	function fitted(text: string, width: number): string {
		if (ctx!.measureText(text).width <= width) return text;
		for (let n = text.length - 1; n > 2; n--) {
			const short = `${text.slice(0, n)}…`;
			if (ctx!.measureText(short).width <= width) return short;
		}
		return '';
	}

	const shade = (hover: number) => 1 - anyHover.x * (1 - hover) * 0.72;

	function paintRibbon(r: Ribbon) {
		const c = ctx!;
		const { left, right } = columns();
		const run = clamp(r.run.x);
		if (run < 0.002) return;
		const reach = (right - left) * run;
		const steps = Math.max(2, Math.ceil(reach / 8));
		const top: [number, number][] = [];
		for (let i = 0; i <= steps; i++) {
			const x = left + (reach * i) / steps;
			top.push([x, mix(r.from.x, r.to.x, bend((x - left) / (right - left)))]);
		}
		const h = r.h.x;
		const round = Math.min(8, h / 2, reach / 2);
		c.globalAlpha = shade(r.hover.x);
		const outline = () => {
			c.beginPath();
			c.moveTo(left, top[0][1] + round);
			c.arcTo(left, top[0][1], left + round, top[0][1], round);
			for (const [x, y] of top) if (x >= left + round) c.lineTo(x, y);
			for (const [x, y] of [...top].reverse()) if (x >= left + round) c.lineTo(x, y + h);
			c.arcTo(left, top[0][1] + h, left, top[0][1] + h - round, round);
			c.closePath();
		};
		const base = palette.get(r.lane.program === REST ? 'rest' : (tones.get(r.lane.program) ?? 'rest')) ?? [128, 128, 128];
		// Where two cross, the one on top keeps the seam that parts them everywhere else.
		const alpha = c.globalAlpha;
		c.globalAlpha = 1;
		c.lineWidth = SEAM * 2;
		c.strokeStyle = css(palette.get('page')!);
		c.save();
		c.beginPath();
		c.rect(left, -SEAM, right - left, size.h + SEAM * 2);
		c.clip();
		outline();
		c.stroke();
		c.fillStyle = c.strokeStyle;
		c.fill();
		c.restore();
		c.globalAlpha = alpha;
		outline();
		c.fillStyle = css(mixRgb(base, WHITE, r.hover.x * 0.08));
		c.fill();

		const em = 14;
		c.font = `600 ${em}px ${font}`;
		const text = laneNumbers(r.lane.ports, (line) => c.measureText(line).width <= (right - left) * 0.5);
		c.globalAlpha *= clamp((run - 0.35) / 0.4);
		c.fillStyle = css(contrast(base, WHITE) >= 4.5 ? WHITE : (palette.get('on') ?? [0, 0, 0]));
		c.textBaseline = 'middle';
		c.fillText(text, left + 14, top[0][1] + h / 2 + 0.5);
	}

	function paintName(end: End<FlowProgram>) {
		const c = ctx!;
		const { left } = columns();
		const hover = lit === end.of.key ? 1 : 0;
		const middle = end.y.x + end.h.x / 2;
		const room = left - 16;
		c.globalAlpha = clamp(end.here.x) * (hotReach === null ? Math.max(hover, 1 - anyHover.x * 0.55) : 1);
		c.textBaseline = 'middle';
		c.font = `560 14px ${font}`;
		c.fillStyle = css(palette.get('ink')!);
		if (end.of.identified || end.h.x < 34) {
			const name = fitted(end.of.name, room);
			c.fillText(name, 0, middle);
			if (end.of.identified) return;
			const used = c.measureText(`${name} `).width;
			c.font = `430 12px ${font}`;
			c.fillStyle = css(palette.get('muted')!);
			if (c.measureText(t('not identified')).width <= room - used) c.fillText(t('not identified'), used + 2, middle + 0.5);
			return;
		}
		c.fillText(fitted(end.of.name, room), 0, middle - 9);
		c.font = `430 12px ${font}`;
		c.fillStyle = css(palette.get('muted')!);
		c.fillText(t('not identified'), 0, middle + 9);
	}

	function paintPlate(end: End<FlowReach>) {
		const c = ctx!;
		const { right } = columns();
		c.globalAlpha = clamp(end.here.x);
		c.beginPath();
		c.roundRect(right, end.y.x, size.w - right, end.h.x, [0, 12, 12, 0]);
		c.fillStyle = css(palette.get('plate')!);
		c.fill();
		const x = right + 16;
		const room = size.w - x - 10;
		const middle = end.y.x + end.h.x / 2;
		c.textBaseline = 'middle';
		c.font = `600 15px ${font}`;
		c.fillStyle = css(palette.get('ink')!);
		c.fillText(fitted(end.of.key, room), x, middle - 9);
		c.font = `430 13px ${font}`;
		c.fillStyle = css(palette.get('muted')!);
		c.fillText(portsOf(end.of.ports), x, middle + 11);
	}

	/** Rows below the picture that stay empty. WebKitGTK does not repaint a canvas's last row when
	 *  the page puts it at a fraction of a pixel, and what was there before would stay in sight. */
	const EDGE = 2;

	function draw() {
		if (!ctx || size.w <= 0) return;
		const ratio = window.devicePixelRatio || 1;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, size.w, size.h + EDGE);
		plates.forEach(paintPlate);
		[...ribbons.values()].sort((a, b) => Number(b.leaving) - Number(a.leaving) || a.hover.x - b.hover.x || a.order - b.order).forEach(paintRibbon);
		names.forEach(paintName);
		ctx.globalAlpha = 1;
		ctx.clearRect(0, size.h, size.w, EDGE);
	}

	function frame() {
		for (const [key, r] of ribbons) {
			if (!r.leaving || r.run.moving) continue;
			[r.from, r.to, r.h, r.run, r.hover].forEach((s) => s.stop());
			ribbons.delete(key);
			dirty = true;
		}
		for (const ends of [names, plates]) {
			for (const [key, end] of ends) {
				if (!end.leaving || end.here.moving) continue;
				[end.y, end.h, end.here].forEach((s) => s.stop());
				ends.delete(key);
				dirty = true;
			}
		}
		if (!dirty && !everything().some((s) => s.moving)) return;
		dirty = false;
		draw();
	}

	function readPalette() {
		const style = getComputedStyle(host);
		const read = (name: string) => parseColor(style.getPropertyValue(name));
		palette = new Map(['orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'pink', 'rest'].map((tone) => [tone, read(`--flow-${tone}`)]));
		palette.set('on', read('--viz-on-freed'));
		palette.set('ink', read('--color-ink'));
		palette.set('muted', read('--color-ink-muted'));
		palette.set('page', read('--color-canvas'));
		palette.set('plate', read('--color-surface-2'));
		font = style.fontFamily || 'sans-serif';
		dirty = true;
		wake();
	}

	function fit() {
		if (size.w === host.clientWidth && size.h === host.clientHeight) return;
		size = { w: host.clientWidth, h: host.clientHeight };
		const ratio = window.devicePixelRatio || 1;
		canvas.width = Math.round(size.w * ratio);
		canvas.height = Math.round((size.h + EDGE) * ratio);
		draw();
	}

	/** The program or the destination under the pointer; nothing on bare page. */
	function hit(event: PointerEvent | MouseEvent): { program?: string; reach?: string } | null {
		const at = host.getBoundingClientRect();
		const [x, y] = [event.clientX - at.left, event.clientY - at.top];
		const { left, right } = columns();
		const within = (span: { y: number; h: number }) => y >= span.y && y < span.y + span.h;
		if (x >= right) {
			const reach = [...layout.reaches].find(([, span]) => within(span));
			return reach ? { reach: reach[0] } : null;
		}
		if (x < left) {
			const program = [...layout.programs].find(([, span]) => within(span));
			return program ? { program: program[0] } : null;
		}
		const t = bend((x - left) / (right - left));
		const lane = model.lanes.find(({ key }) => {
			const { from, to, h } = layout.lanes.get(key)!;
			return within({ y: mix(from, to, t), h });
		});
		return lane ? { program: lane.program } : null;
	}

	function onMove(event: PointerEvent) {
		// Off the ribbons the last one stays read, so the heading does not blink between them.
		const found = hit(event);
		if (!found) return;
		hotReach = found.reach ?? null;
		if ((found.program ?? null) !== hot) onHot(found.program ?? null);
	}

	function onLeave() {
		hotReach = null;
		onHot(null);
	}

	function onClick(event: MouseEvent) {
		const program = hit(event)?.program;
		if (program && program !== REST) onPick(program);
	}

	$effect(() => {
		void layout;
		void tones;
		if (ready) untrack(arrange);
	});

	$effect(() => {
		const program = lit;
		const reach = hotReach;
		if (!ready) return;
		for (const r of ribbons.values()) r.hover.go(reach !== null ? Number(r.lane.reach === reach) : Number(r.lane.program === program));
		anyHover.go(reach !== null || program !== null ? 1 : 0);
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
			off();
			unwatch();
			everything().forEach((s) => s.stop());
		};
	});
</script>

<div class="ports-flow">
	<header>
		<h2 class="steady" class:reading data-rest={headline}><span>{reading?.title ?? headline}</span></h2>
		<p class="steady" class:reading data-rest={ABOUT}><span>{reading?.about ?? ABOUT}</span></p>
	</header>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="picture"
		class:pointing={lit !== null && lit !== REST && hotReach === null}
		bind:this={host}
		style:height="{layout.height}px"
		aria-hidden="true"
		data-testid="ports-flow"
		onpointermove={onMove}
		onpointerleave={onLeave}
		onclick={onClick}
	>
		<canvas bind:this={canvas}></canvas>
	</div>
</div>

<style>
	.ports-flow {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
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

	.picture.pointing {
		cursor: pointer;
	}

	canvas {
		display: block;
		width: 100%;
		/* 2px more than the picture: EDGE in the script. */
		height: calc(100% + 2px);
	}
</style>
