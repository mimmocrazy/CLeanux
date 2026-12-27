<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { onMount, untrack } from 'svelte';
	import { formatCpu, formatMemory } from './format';
	import Segmented from './Segmented.svelte';
	import { Spring, clamp, mix, onFrame, reducedMotion, wake } from './spring';
	import { APP_TONES, type AppTone } from './viz/appTone';
	import { contrast, css, parseColor, type Rgb } from './viz/color';
	import { watchColors } from './viz/surface';
	import { OPENING, REST, SPAN_MS, along, ceilingFor, nearest, paceOf, pictured, placed, slopesOf, swell, totalOf, valueOf, windowAt, type FlowMetric, type Reading } from './viz/flow';

	/**
	 * Phase 64 — the machine's last two minutes as a stream, one band per application.
	 *
	 * It is full from the first reading: the width stands for the time measured so far, and it is
	 * that time that grows, up to two minutes. The bands open as a swell rising from the left.
	 *
	 * It moves as one thing, at one pace. The picture is drawn once per reading and carried from
	 * where it is to where it belongs, a little slower than readings arrive, so it never gets there
	 * and never stops. It is carried by one pixel at a time, names included, and not on every frame:
	 * a screen that shows what is using the processor must not be the answer (Phase 70).
	 *
	 * The names do not travel. They stand in one column at the right, where the present is, and only
	 * rise and fall with their band. One too thin for its name goes without.
	 *
	 * With automatic readings off there is no time to show, so the same bands lie down as one bar:
	 * the last reading, and an offer to take more.
	 *
	 * Pointing at it reads that moment in the heading, which is always in the same place. The band
	 * under the pointer lights up and the figures change: nothing is drawn over the picture.
	 *
	 * The picture repeats the table below it and is hidden from assistive technology; the headline
	 * and the two controls are not.
	 */
	interface Props {
		readings: readonly Reading[];
		/** Applications with a band of their own, bottom to top. */
		named: readonly string[];
		tones: ReadonlyMap<string, AppTone>;
		metric: FlowMetric;
		onMetric: (metric: FlowMetric) => void;
		/** Seconds between automatic readings; 0 when they are off. */
		every: number;
		onEvery?: (seconds: number) => void;
		hot?: string | null;
		onHot?: (key: string | null) => void;
	}

	const { readings, named, tones, metric, onMetric, every, onEvery, hot = null, onHot = () => {} }: Props = $props();

	const METRICS: { value: FlowMetric; label: string }[] = [
		{ value: 'cpu', label: 'CPU' },
		{ value: 'memory', label: t('Memory') }
	];
	/** Height of the scale's top line, as a share of the picture. */
	const TOP = 0.94;
	/** Extra picture to the left, uncovered while a new reading comes in. */
	const PAD = 0.4;
	/** Longer than a reading takes, so the move is still going when the next one starts it again. */
	const UNHURRIED = 1.25;
	/** Height a band needs to be given its name, and to keep it. */
	const [ROOM, ENOUGH] = [19, 15];
	const WHITE: Rgb = [255, 255, 255];
	const BLACK: Rgb = [16, 16, 18];

	const last = $derived(readings.at(-1) ?? null);
	const measured = $derived(last !== null && (metric === 'memory' || last.hasCpu));
	const total = $derived(last ? totalOf(last, metric) : 0);
	/** Whatever is not named, as one entry. */
	const restOf = (reading: Reading, of: FlowMetric) => Math.max(0, totalOf(reading, of) - named.reduce((sum, key) => sum + valueOf(reading.apps.get(key), of), 0));
	const say = (value: number) => (metric === 'cpu' ? formatCpu(value) : formatMemory(value));
	const used = (figure: string) => (metric === 'cpu' ? t('{figure} CPU', { figure }) : t('{figure} in memory', { figure }));
	const leader = $derived.by(() => {
		if (!last) return null;
		const top = [...last.apps.values()].sort((a, b) => valueOf(b, metric) - valueOf(a, metric))[0];
		return top && valueOf(top, metric) > 0 ? top.name : null;
	});
	const headline = $derived.by(() => {
		if (!measured) return t('Measuring CPU');
		const figure = used(say(total));
		return leader ? t('{figure}, mostly {app}', { figure, app: leader }) : figure;
	});

	/** Longer than this without a reading and the picture starts again. */
	const gap = $derived(Math.max(6000, every * 2500));
	const shown = $derived(pictured(readings, gap, metric));
	const covered = $derived(shown.length > 1 ? shown[shown.length - 1].at - shown[0].at : 0);
	const caption = $derived.by(() => {
		if (every <= 0) return t('One reading, taken when you refresh.');
		if (shown.length === 0) return t('CPU is the difference between two readings.');
		if (covered < 1500) return t('Right now, by app.');
		const seconds = Math.round(Math.min(covered, SPAN_MS) / 1000);
		return seconds >= 115 ? t('The last two minutes, by app.') : t('The last {n} seconds, by app.', { n: seconds });
	});

	/** With readings off: the last one, lying down. */
	const bar = $derived.by(() => {
		if (!last || !measured || total <= 0) return [];
		const shares = named.map((key) => ({ key, name: last.apps.get(key)?.name ?? '', value: valueOf(last.apps.get(key), metric) }));
		shares.sort((a, b) => b.value - a.value);
		return [...shares, { key: REST, name: t('Everything else'), value: restOf(last, metric) }].filter((s) => s.value / total > 0.002);
	});

	let host = $state<HTMLDivElement | null>(null);
	let canvas = $state<HTMLCanvasElement | null>(null);
	let ctx: CanvasRenderingContext2D | null = null;
	let block = $state<HTMLDivElement | null>(null);
	let palette = $state.raw(new Map<string, Rgb>());
	let ground: Rgb = BLACK;
	let size = $state({ w: 0, h: 0 });
	let dirty = true;
	let pointer: { x: number; y: number } | null = null;
	/** The moment under the pointer. Its applications keep their order, so only figures change. */
	let mark = $state<{ at: number; ago: string; total: string; rows: { key: string; figure: string }[] } | null>(null);

	interface Band {
		here: Spring;
		hover: Spring;
	}
	const bands = new Map<string, Band>();
	/** Bottom to top, including the ones on their way out. */
	let stack: string[] = [REST];
	const shape = new Spring(0, 0.6, 1);
	const tops = { cpu: new Spring(10, 0.6, 1), memory: new Spring(1, 0.6, 1) };
	/** The last reading but one takes its slope from the one after it: this eases it in. */
	const bend = new Spring(1, 0.9, 1);
	/** When the opening began; null once it is over. */
	let opened: number | null = null;
	const anyHover = new Spring(0, 0.28);
	const moving = () => [shape, tops.cpu, tops.memory, bend, anyHover, ...[...bands.values()].flatMap((b) => [b.here, b.hover])].some((s) => s.moving);

	function bandOf(key: string): Band {
		let band = bands.get(key);
		if (!band) {
			band = { here: new Spring(1, 0.5, 1), hover: new Spring(0, 0.26) };
			bands.set(key, band);
		}
		return band;
	}

	const pad = () => Math.round(size.w * PAD);
	/** The stretch of time the picture is drawn for, and the one on screen while it gets there. */
	let drawn: [number, number] = [0, 1];
	let glide: { from: number; to: number; first: number; beat: number; start: number; duration: number } | null = null;
	/** How far each name travels during the glide. */
	let names: { node: HTMLElement; from: number; to: number }[] = [];
	/** Milliseconds between two steps of the glide, and the one being waited for. */
	let pace = 100;
	let next: ReturnType<typeof setTimeout> | undefined;
	let asked = 0;
	/** False while the picture is scrolled out of sight. */
	let inSight = true;
	const seenAt = (g: NonNullable<typeof glide>, t: number) => windowAt(mix(g.from, g.to, t), g.first, g.beat);
	const onScreen = (): [number, number] => (glide ? seenAt(glide, clamp((performance.now() - glide.start) / glide.duration)) : drawn);
	const across = (at: number, [left, right]: readonly [number, number]) => ((at - left) / (right - left)) * size.w;

	/** Height of one value, as a share of the picture; `settled` is where a move in progress ends. */
	function rise(cpu: number, kilobytes: number, settled: boolean) {
		const now = (s: Spring) => (settled ? s.to : s.x);
		return mix(cpu / now(tops.cpu), kilobytes / now(tops.memory), now(shape)) * TOP;
	}

	/** How thick every band is at one reading, bottom to top. */
	function thickness(reading: Reading, settled: boolean): number[] {
		let loose = rise(totalOf(reading, 'cpu'), totalOf(reading, 'memory'), settled);
		const own = stack.map((key) => {
			if (key === REST) return 0;
			const app = reading.apps.get(key);
			const { here } = bandOf(key);
			const h = rise(valueOf(app, 'cpu'), valueOf(app, 'memory'), settled) * clamp(settled ? here.to : here.x);
			loose -= h;
			return h;
		});
		own[stack.indexOf(REST)] = Math.max(0, loose);
		return own;
	}

	/** One reading on the picture: each band's thickness, and its slope there. */
	interface Column {
		x: number;
		thick: number[];
		slope: number[];
	}

	function columns(settled = false): Column[] {
		const run = shown.map((reading) => ({ x: across(reading.at, drawn), thick: thickness(reading, settled) }));
		if (run.length === 0) return [];
		// The first reading is level to the left edge, and the last to the right one.
		if (run[0].x > -pad()) run.unshift({ ...run[0], x: -pad() });
		if (run[run.length - 1].x < size.w || run.length < 2) run.push({ ...run[run.length - 1], x: size.w + 1 });
		const xs = run.map((p) => p.x);
		const slopes = stack.map((_, band) => slopesOf(xs, run.map((p) => p.thick[band])));
		const newest = run.length - 2;
		return run.map((p, i) => ({ ...p, slope: slopes.map((s) => s[i] * (i === newest && !settled ? bend.x : 1)) }));
	}

	/** Every band's thickness at `x`, between two readings. */
	function cut(run: readonly Column[], x: number): number[] {
		let i = 0;
		while (i < run.length - 2 && run[i + 1].x < x) i++;
		const [a, b] = [run[i], run[i + 1]];
		const step = b.x - a.x;
		const t = clamp((x - a.x) / Math.max(1e-6, step));
		return stack.map((_, band) => Math.max(0, along(a.thick[band], b.thick[band], a.slope[band], b.slope[band], step, t)));
	}

	/** The picture part way through its opening: cut finely, each band at the height it has risen to. */
	function rising(run: readonly Column[], t: number): Column[] {
		const cuts = Math.max(32, Math.round((size.w + pad()) / 18));
		// The swell crosses the screen, not the drawing, which is being carried along meanwhile.
		const { scale, shift } = placed(drawn, onScreen(), size.w);
		const cutsAt = Array.from({ length: cuts + 1 }, (_, n) => -pad() + (n / cuts) * (size.w + pad()));
		const thick = cutsAt.map((x) => cut(run, x).map((h, band) => h * swell(t, clamp((scale * x + shift) / size.w), band)));
		const slopes = stack.map((_, band) => slopesOf(cutsAt, thick.map((c) => c[band])));
		return cutsAt.map((x, i) => ({ x, thick: thick[i], slope: slopes.map((s) => s[i]) }));
	}

	/** Upper edges, one line per band, each on top of the one below. */
	interface Edge {
		x: number;
		y: number;
		/** Rise per pixel. */
		m: number;
	}
	function edgesOf(points: readonly Column[]): Edge[][] {
		const low = points.map((p) => ({ x: p.x, y: size.h, m: 0 }));
		const lines = [low];
		stack.forEach((_, band) => {
			const under = lines[band];
			lines.push(points.map((p, i) => ({ x: p.x, y: under[i].y - p.thick[band] * size.h, m: under[i].m - p.slope[band] * size.h })));
		});
		return lines;
	}

	function trace(line: readonly Edge[], back: boolean) {
		const points = back ? [...line].reverse() : line;
		if (back) ctx!.lineTo(points[0].x, points[0].y);
		else ctx!.moveTo(points[0].x, points[0].y);
		for (let i = 1; i < points.length; i++) {
			const [a, b] = [points[i - 1], points[i]];
			const third = (b.x - a.x) / 3;
			ctx!.bezierCurveTo(a.x + third, a.y + a.m * third, b.x - third, b.y - b.m * third, b.x, b.y);
		}
	}

	function draw() {
		if (!ctx || size.w <= 0 || !last) return;
		const c = ctx;
		const { w, h } = size;
		const ratio = window.devicePixelRatio || 1;
		c.setTransform(ratio, 0, 0, ratio, pad() * ratio, 0);
		c.clearRect(-pad(), 0, w + pad(), h);
		const run = columns();
		if (run.length === 0) return;
		const t = opened === null ? OPENING : (performance.now() - opened) / 1000;
		const lines = edgesOf(t < OPENING ? rising(run, t) : run);
		stack.forEach((key, i) => {
			const band = bandOf(key);
			c.beginPath();
			trace(lines[i + 1], false);
			trace(lines[i], true);
			c.closePath();
			c.globalAlpha = 1 - anyHover.x * (1 - band.hover.x) * 0.74;
			c.fillStyle = css(colorOf(key));
			c.fill();
			c.globalAlpha = 1;
			c.strokeStyle = css(ground);
			c.lineWidth = 1.5;
			c.stroke();
		});
	}

	const colorOf = (key: string) => palette.get(key === REST ? 'rest' : (tones.get(key) ?? 'rest')) ?? BLACK;

	/** The name of every band that has one now. */
	const titles = $derived([...named, REST].map((key) => ({ key, name: nameOf(key) })));
	function nameOf(key: string): string {
		if (key === REST) return t('Everything else');
		return last?.apps.get(key)?.name ?? [...readings].reverse().find((r) => r.apps.has(key))?.apps.get(key)?.name ?? '';
	}

	const tags = new Map<string, HTMLElement>();
	function tag(node: HTMLElement, key: string) {
		tags.set(key, node);
		return { destroy: () => void (tags.get(key) === node && tags.delete(key)) };
	}

	const lift = (y: number) => `translateY(${y.toFixed(1)}px) translateY(-50%)`;

	/** Puts each name on its band where the picture is going: at once, eased, or along with it. */
	function settle(how: 'now' | 'eased' | 'along') {
		if (size.w <= 0) return;
		names = [];
		const run = columns(true);
		if (run.length === 0) return;
		for (const [key, node] of tags) {
			const band = stack.indexOf(key);
			const [left, wide] = [node.offsetLeft, node.offsetWidth];
			// The name has to fit all along its length, not only at its middle.
			let [floor, roof] = [0, 1];
			for (let n = 0; n <= 6 && band >= 0; n++) {
				const thick = cut(run, left - 6 + (n / 6) * (wide + 12));
				const low = thick.slice(0, band).reduce((sum, h) => sum + h, 0);
				floor = Math.max(floor, low);
				roof = Math.min(roof, low + thick[band]);
			}
			const was = node.dataset.on === 'true';
			const on = band >= 0 && opened === null && (roof - floor) * size.h >= (was ? ENOUGH : ROOM);
			if (on) {
				const to = size.h * (1 - (roof + floor) / 2);
				const from = Number(node.dataset.y ?? to);
				const travels = was && how === 'along' && glide !== null;
				node.style.transitionDuration = `${was && how === 'eased' && !reducedMotion() ? 700 : 0}ms, 350ms`;
				if (travels) names.push({ node, from, to });
				else node.style.transform = lift(to);
				node.dataset.y = String(travels ? from : to);
				const color = colorOf(key);
				node.style.color = css(contrast(color, WHITE) >= 4.5 ? WHITE : BLACK);
			}
			node.dataset.on = String(on);
		}
	}

	/** Bands easing to a new reading move by a few pixels: every other frame is enough for that. */
	const EASING = 40;
	let painted = 0;

	function frame() {
		const now = performance.now();
		const easing = moving() && opened === null && !anyHover.moving && !shape.moving;
		if (easing && now - painted < EASING) dirty = true;
		else if (dirty || moving() || opened !== null) {
			dirty = false;
			painted = now;
			if (opened !== null && now - opened >= OPENING * 1000) {
				opened = null;
				settle('now');
			}
			// A band that has shrunk to nothing gives its place back.
			stack = stack.filter((key) => key === REST || named.includes(key) || bandOf(key).here.moving);
			draw();
		}
		return opened !== null;
	}

	/** Puts the picture and the names where they are due now, then waits until that shows. */
	function step() {
		asked = 0;
		if (!glide || !canvas) return;
		const t = clamp((performance.now() - glide.start) / glide.duration);
		const { scale, shift } = placed(drawn, seenAt(glide, t), size.w);
		canvas.style.transform = `translate3d(${shift}px,0,0) scaleX(${scale})`;
		for (const { node, from, to } of names) {
			const y = mix(from, to, t);
			node.dataset.y = String(y);
			node.style.transform = lift(y);
		}
		// The picture passes under a pointer that is not moving.
		if (pointer) point();
		if (t < 1 && inSight) next = setTimeout(() => (asked = requestAnimationFrame(step)), pace);
	}

	function halt() {
		clearTimeout(next);
		cancelAnimationFrame(asked);
	}

	/** Carries the picture from the stretch of time on screen to the one ending at `to`. */
	function carry(from: number, to: number, duration: number) {
		const [first, beat] = [shown[0].at, every * 1000];
		halt();
		glide = null;
		names = [];
		drawn = windowAt(to, first, beat);
		if (canvas) canvas.style.transform = '';
		if (reducedMotion() || !canvas || from >= to) return;
		// Never further back than there is picture for.
		const start = Math.max(from, to - PAD * 0.98 * (drawn[1] - drawn[0]));
		glide = { from: start, to, first, beat, start: performance.now(), duration };
		const { scale, shift } = placed(drawn, seenAt(glide, 0), size.w);
		pace = paceOf(Math.max(Math.abs(shift), Math.abs(shift + size.w * (scale - 1))), duration);
		step();
	}

	/** The app being pointed at, by the band that carries it. */
	const hotKey = $derived(hot === null ? null : tones.has(hot) ? hot : REST);
	/** The heading while the pointer is on the picture: that app at that moment, out of the whole. */
	const said = $derived.by(() => {
		if (!mark) return null;
		const row = mark.rows.find((each) => each.key === hotKey);
		const total = used(mark.total);
		return `${row ? t('{app} {figure} of {total}', { app: nameOf(row.key), figure: row.figure, total }) : total}, ${mark.ago}`;
	});

	/** Reads the moment under the pointer, and lights the band there. */
	function point() {
		if (!pointer || !last || size.w <= 0) {
			if (mark) mark = null;
			return;
		}
		const view = onScreen();
		const reading = nearest(shown, view[0] + (pointer.x / size.w) * (view[1] - view[0]));
		if (!reading) return void (mark = null);
		let up = 1 - pointer.y / size.h;
		const under = thickness(reading, false).findIndex((h) => up >= 0 && (up -= h) < 0);
		const lit = stack[under] ?? null;
		if (lit !== hot) onHot(lit);
		const seconds = Math.round((last.at - reading.at) / 1000);
		const ago = seconds < 1 ? t('now') : t('{n} s ago', { n: seconds });
		const all = say(totalOf(reading, metric));
		if (mark && mark.at === reading.at && mark.ago === ago && mark.total === all) return;
		mark = {
			at: reading.at,
			ago,
			total: all,
			rows: [...named.map((key) => ({ key, figure: say(valueOf(reading.apps.get(key), metric)) })), { key: REST, figure: say(restOf(reading, metric)) }]
		};
	}

	function onMove(event: PointerEvent) {
		const box = host!.getBoundingClientRect();
		pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
		point();
		wake();
	}

	function onLeave() {
		pointer = null;
		mark = null;
		if (hot !== null) onHot(null);
	}

	function readPalette() {
		if (!block) return;
		const style = getComputedStyle(block);
		palette = new Map([...Object.keys(APP_TONES), 'rest'].map((tone) => [tone, parseColor(style.getPropertyValue(`--flow-${tone}`))]));
		ground = parseColor(style.getPropertyValue('--color-canvas'));
		dirty = true;
		wake();
	}

	function fit() {
		if (!host || !canvas) return;
		size = { w: host.clientWidth, h: host.clientHeight };
		const ratio = window.devicePixelRatio || 1;
		canvas.width = Math.round((size.w + pad()) * ratio);
		canvas.height = Math.round(size.h * ratio);
		dirty = false;
		draw();
		settle('now');
	}

	let seen = 0;

	$effect(() => {
		const latest = last;
		const [wanted, how] = [named, metric];
		void readings;
		void tones;
		untrack(() => {
			for (const key of wanted) {
				if (stack.includes(key)) bandOf(key).here.go(1);
				else {
					const first = stack.length === 1;
					stack = [...stack, key];
					if (first || seen === 0) bandOf(key).here.jump(1);
					else bandOf(key).here.jump(0).go(1);
				}
			}
			for (const key of stack) if (key !== REST && !wanted.includes(key)) bandOf(key).here.go(0);

			for (const of of ['cpu', 'memory'] as const) {
				const top = ceilingFor(Math.max(0, ...shown.map((r) => totalOf(r, of))), of);
				if (seen === 0) tops[of].jump(top);
				else tops[of].go(top);
			}
			if (seen === 0) shape.jump(how === 'memory' ? 1 : 0);
			else shape.go(how === 'memory' ? 1 : 0);
			let arriving = 0;
			if (latest && shown.length > 0 && latest.at > seen) {
				const added = latest.at - seen;
				if (seen === 0 || added > gap) {
					// The first picture, or the first after a break: full width, bands rising.
					carry(latest.at, latest.at, 0);
					bend.jump(1);
					opened = reducedMotion() ? null : performance.now();
				} else {
					arriving = Math.max(added, every * 1000) * UNHURRIED;
					carry(onScreen()[1], latest.at, arriving);
					bend.jump(0).go(1);
				}
				seen = latest.at;
			}
			// A name keeps pace with the picture, unless its band is moving faster than that.
			const quick = [shape, tops.cpu, tops.memory].some((s) => s.moving) || arriving === 0;
			settle(quick ? 'eased' : 'along');
			dirty = true;
			wake();
			point();
		});
	});

	$effect(() => {
		const lit = hot;
		untrack(() => {
			const key = lit === null ? null : stack.includes(lit) ? lit : REST;
			for (const [id, band] of bands) band.hover.go(id === key ? 1 : 0);
			anyHover.go(key === null ? 0 : 1);
		});
	});

	const ceiling = $derived(ceilingFor(Math.max(0, ...shown.map((r) => totalOf(r, metric))), metric));

	$effect(() => {
		if (!canvas || !host) return;
		ctx = canvas.getContext('2d');
		if (!ctx) return;
		return untrack(() => {
			readPalette();
			fit();
			const off = onFrame(frame);
			const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
			resized?.observe(host!);
			const watched = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
				inSight = entry.isIntersecting;
				halt();
				if (inSight) step();
			});
			watched?.observe(host!);
			return () => {
				off();
				resized?.disconnect();
				watched?.disconnect();
				halt();
			};
		});
	});

	onMount(() => {
		readPalette();
		const unwatch = watchColors(readPalette);
		return () => {
			unwatch();
			for (const s of [shape, tops.cpu, tops.memory, bend, anyHover]) s.stop();
			for (const b of bands.values()) [b.here, b.hover].forEach((s) => s.stop());
		};
	});

	const toneVar = (key: string) => `var(--flow-${key === REST ? 'rest' : (tones.get(key) ?? 'rest')})`;
	const inkVar = (key: string) => {
		const color = palette.get(key === REST ? 'rest' : (tones.get(key) ?? 'rest'));
		return !color || contrast(color, WHITE) >= 4.5 ? 'var(--viz-on-used)' : 'var(--viz-on-freed)';
	};
</script>

<div class="flow-block" bind:this={block}>
	<header class="head">
		<div class="said">
			<h2 class="steady" class:reading={said !== null} data-rest={headline}><span>{said ?? headline}</span></h2>
			{#if mark}
				<ul class="then" aria-hidden="true">
					{#each mark.rows as row (row.key)}
						<li class:dim={hotKey !== null && row.key !== hotKey}>
							<i style:background={toneVar(row.key)}></i>{nameOf(row.key)}<strong>{row.figure}</strong>
						</li>
					{/each}
				</ul>
			{:else}
				<p>
					{caption}
					{#if every <= 0 && onEvery}
						<button type="button" class="offer" onclick={() => onEvery(2)}>{t('Read every 2 seconds')}</button>
					{/if}
				</p>
			{/if}
		</div>
		<Segmented options={METRICS} value={metric} label={t('Measure')} onChange={onMetric} />
	</header>

	{#if every > 0}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="flow" bind:this={host} aria-hidden="true" onpointermove={onMove} onpointerleave={onLeave}>
			<span class="scale" style:bottom="{TOP * 100}%">{say(ceiling)}</span>
			<div class="window">
				<!-- It is stretched from the left edge of the window, not from its own. -->
				<canvas bind:this={canvas} style:left="{-PAD * 100}%" style:width="{100 + PAD * 100}%" style:transform-origin="{(PAD / (1 + PAD)) * 100}% 0"></canvas>
				{#each titles as title (title.key)}
					<span class="name" class:dim={hot !== null && title.key !== (tones.has(hot) ? hot : REST)} data-on="false" use:tag={title.key}>{title.name}</span>
				{/each}
			</div>
		</div>
	{:else}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="lying" aria-hidden="true" onpointerleave={() => onHot(null)}>
			{#each bar as part (part.key)}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="part"
					class:dim={hot !== null && hot !== part.key && (tones.has(hot) || part.key !== REST)}
					style:flex-grow={part.value}
					style:background={toneVar(part.key)}
					style:color={inkVar(part.key)}
					onpointerenter={() => onHot(part.key)}
				>
					<span class="fit"></span>
					<span class="what">{part.name}<small>{say(part.value)}</small></span>
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.flow-block {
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

	/* One line of one height, whether it describes the picture or reads a moment of it. */
	.said p,
	.then {
		height: 1.5rem;
		margin: var(--space-1) 0 0;
		overflow: hidden;
		color: var(--color-ink-muted);
		font-size: var(--text-base);
		line-height: 1.5rem;
	}

	/* What does not fit goes to a second line that is not shown: an entry is whole or absent. */
	.then {
		display: flex;
		flex-wrap: wrap;
		column-gap: var(--space-5);
		padding: 0;
		list-style: none;
		font-size: var(--text-sm);
	}

	.then li {
		display: flex;
		align-items: center;
		height: 1.5rem;
		white-space: nowrap;
		transition: opacity var(--motion-fast) var(--ease-standard);
	}

	.then li.dim {
		opacity: 0.45;
	}

	.then i {
		width: 9px;
		height: 9px;
		margin-right: 7px;
		border-radius: var(--radius-mark);
	}

	/* Wide enough for any figure, so the next entry never moves. */
	.then strong {
		min-width: 4.1rem;
		margin-left: 6px;
		color: var(--color-ink);
		font-weight: var(--font-weight-medium);
		font-variant-numeric: tabular-nums;
	}

	.offer {
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		font: inherit;
		font-weight: var(--font-weight-medium);
		text-decoration: underline;
		text-decoration-color: var(--color-ink-faint);
		text-underline-offset: 3px;
		cursor: pointer;
	}

	.offer:hover {
		text-decoration-color: currentcolor;
	}

	/* Out to the window's own edge: readings arrive from there. */
	.flow {
		position: relative;
		height: clamp(130px, 23vh, 230px);
		margin-inline: calc(-1 * var(--page-gutter));
		overflow-x: clip;
	}

	.window {
		position: absolute;
		inset: 0;
		overflow: hidden;
	}

	canvas {
		position: absolute;
		top: 0;
		height: 100%;
		will-change: transform;
	}

	/* The oldest readings leave rather than being cut off. */
	.window::after {
		content: '';
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--page-gutter);
		background: linear-gradient(to right, var(--color-canvas), transparent);
	}

	/* One column, on the page's right margin, whatever the picture does behind it. */
	.name {
		position: absolute;
		top: 0;
		right: var(--page-gutter);
		max-width: 14rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-sm);
		font-weight: var(--font-weight-semibold);
		line-height: 1.3;
		opacity: 0;
		transition-property: transform, opacity;
		transition-timing-function: cubic-bezier(0.3, 0.7, 0.2, 1), ease;
	}

	.name:global([data-on='true']) {
		opacity: 1;
	}

	.name:global([data-on='true']).dim {
		opacity: 0.25;
	}

	/* The top of the picture, and what it stands for. */
	.scale {
		position: absolute;
		inset-inline: 0;
		padding: 0 var(--page-gutter) 3px;
		border-bottom: 1px solid var(--color-hairline);
		text-align: right;
		color: var(--color-ink-faint);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}

	.lying {
		display: flex;
		gap: 2px;
		height: 84px;
		border-radius: var(--radius-md);
		overflow: hidden;
	}

	/* The empty first item takes the only line there is when the name needs more than the part is
	   wide, and the name wraps out of sight: a name is whole or absent, never cut. */
	.part {
		display: flex;
		flex: 1 1 0;
		flex-wrap: wrap;
		align-content: flex-start;
		min-width: 0;
		overflow: hidden;
		transition:
			flex-grow var(--motion-flow) var(--ease-flow),
			opacity var(--motion-slow) var(--ease-standard);
	}

	.part.dim {
		opacity: 0.35;
	}

	.fit {
		width: 1px;
		height: 100%;
	}

	.what {
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		box-sizing: border-box;
		height: 100%;
		padding: 0 14px 12px 13px;
		font-size: var(--text-sm);
		font-weight: var(--font-weight-semibold);
		line-height: 1.35;
		white-space: nowrap;
	}

	.what small {
		font-size: var(--text-xs);
		font-weight: var(--font-weight-normal);
		font-variant-numeric: tabular-nums;
	}

	@media (prefers-reduced-motion: reduce) {
		.part {
			transition: none;
		}
	}
</style>
