/**
 * Phase 64 — springs, described the way a person feels them: how long the move takes and how
 * much it settles.
 *
 * Every value that moves on a data picture is one of these. The reason is interruption: a spring
 * keeps its speed when its target changes, so leaving the Cleaner halfway through its opening
 * turns the camera around instead of restarting an animation.
 *
 * One `requestAnimationFrame` loop drives them all and it stops as soon as nothing moves — a
 * still window costs nothing.
 */

/** Read on every use, not once at load: the setting can change while the window is open. */
export function reducedMotion(): boolean {
	return typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
}

/** Longest step the loop will take. A stalled frame resumes the move; it never skips it. */
const MAX_STEP = 0.034;
/** Integration step: small enough that a stiff spring stays stable on a slow frame. */
const SUBSTEP = 0.004;
const EPSILON = 0.0004;

const live = new Set<Spring>();
const painters = new Set<() => void | boolean>();
let running = false;
let last = 0;

function tick(now: number) {
	const dt = Math.min(MAX_STEP, Math.max(0, (now - last) / 1000));
	last = now;
	for (const spring of live) if (!spring.step(dt)) live.delete(spring);
	let more = false;
	for (const paint of painters) if (paint() === true) more = true;
	if (live.size > 0 || more) requestAnimationFrame(tick);
	else running = false;
}

/** Asks for at least one more frame. */
export function wake(): void {
	if (running || typeof requestAnimationFrame === 'undefined') return;
	running = true;
	last = performance.now();
	requestAnimationFrame(tick);
}

/**
 * Registers a painter, called once per frame while anything moves. One that runs on its own clock
 * returns true to ask for the next frame. Returns the unregister.
 */
export function onFrame(paint: () => void | boolean): () => void {
	painters.add(paint);
	wake();
	return () => {
		painters.delete(paint);
	};
}

export class Spring {
	x: number;
	to: number;
	v = 0;
	private wait = 0;
	private readonly w: number;
	private readonly z: number;

	/** `response`: seconds the move takes, roughly. `damping`: 1 never overshoots, below 1 does. */
	constructor(x: number, response = 0.42, damping = 1) {
		this.x = this.to = x;
		this.w = (2 * Math.PI) / response;
		this.z = damping;
	}

	/** Heads for `to` from wherever it is, at whatever speed it already has. */
	go(to: number, delay = 0): this {
		if (to === this.to && (this.x === to || live.has(this))) return this;
		this.to = to;
		this.wait = delay;
		if (reducedMotion()) return this.jump(to);
		live.add(this);
		wake();
		return this;
	}

	/** Is there, without travelling. */
	jump(x: number): this {
		this.x = this.to = x;
		this.v = 0;
		this.wait = 0;
		live.delete(this);
		wake();
		return this;
	}

	get moving(): boolean {
		return this.x !== this.to || this.v !== 0;
	}

	/** Advances by `dt` seconds. False once it has come to rest exactly on its target. */
	step(dt: number): boolean {
		if (this.wait > 0) {
			this.wait -= dt;
			return true;
		}
		const n = Math.max(1, Math.ceil(dt / SUBSTEP));
		const h = dt / n;
		for (let i = 0; i < n; i++) {
			this.v += (this.w * this.w * (this.to - this.x) - 2 * this.z * this.w * this.v) * h;
			this.x += this.v * h;
		}
		const eps = EPSILON * Math.max(1, Math.abs(this.to));
		if (Math.abs(this.to - this.x) < eps && Math.abs(this.v) < eps * 12) {
			this.x = this.to;
			this.v = 0;
			return false;
		}
		return true;
	}

	/** Leaves the loop: for a component going away mid-move. */
	stop(): void {
		live.delete(this);
	}
}

export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 0 below `a`, 1 above `b`, an eased ramp between. */
export function smooth(x: number, a: number, b: number): number {
	const t = clamp((x - a) / (b - a));
	return t * t * (3 - 2 * t);
}

/**
 * The same spring as an easing curve, for a Svelte transition. Closed form, so it needs no loop.
 * `turns` is how many natural periods fit in the transition's duration.
 */
export function springEasing(damping = 0.84, turns = 1.35): (t: number) => number {
	const z = Math.min(0.999, damping);
	const w = 2 * Math.PI * turns;
	const wd = w * Math.sqrt(1 - z * z);
	const at = (t: number) => 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
	const end = at(1);
	return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : at(t) / end);
}
