import { afterEach, describe, expect, it, vi } from 'vitest';
import { Spring, clamp, mix, reducedMotion, smooth, springEasing } from '../../src/lib/spring';

/** Runs a spring to rest by hand, without the animation loop. */
function settle(spring: Spring, frames = 600): number[] {
	const seen: number[] = [];
	for (let i = 0; i < frames; i++) {
		const moving = spring.step(1 / 60);
		seen.push(spring.x);
		if (!moving) return seen;
	}
	throw new Error('never settled');
}

afterEach(() => vi.restoreAllMocks());

describe('phase 64: springs', () => {
	it('arrives exactly on its target and stops', () => {
		const spring = new Spring(0);
		spring.go(1);
		settle(spring);
		expect(spring.x).toBe(1);
		expect(spring.v).toBe(0);
		expect(spring.moving).toBe(false);
	});

	it('does not overshoot when critically damped, and does when it is meant to settle', () => {
		const calm = new Spring(0, 0.4, 1);
		calm.go(1);
		expect(Math.max(...settle(calm))).toBeLessThanOrEqual(1.0005);
		const lively = new Spring(0, 0.4, 0.6);
		lively.go(1);
		expect(Math.max(...settle(lively))).toBeGreaterThan(1.02);
	});

	it('turns around without losing its speed when the target changes midway', () => {
		const spring = new Spring(0, 0.5, 1);
		spring.go(1);
		for (let i = 0; i < 6; i++) spring.step(1 / 60);
		const { x, v } = spring;
		expect(v).toBeGreaterThan(0);
		spring.go(0);
		expect(spring.x).toBe(x);
		expect(spring.v).toBe(v);
		settle(spring);
		expect(spring.x).toBe(0);
	});

	it('waits for its delay before moving', () => {
		const spring = new Spring(0);
		spring.go(1, 0.1);
		spring.step(1 / 60);
		expect(spring.x).toBe(0);
	});

	it('stays stable across a stalled frame', () => {
		const spring = new Spring(0, 0.2, 1);
		spring.go(100);
		spring.step(0.5);
		expect(spring.x).toBeGreaterThan(0);
		expect(spring.x).toBeLessThan(120);
	});

	it('is simply there when the system asks for less motion', () => {
		vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
		expect(reducedMotion()).toBe(true);
		const spring = new Spring(0);
		spring.go(1, 5);
		expect(spring.x).toBe(1);
		expect(spring.moving).toBe(false);
	});

	it('eases a transition from 0 to exactly 1', () => {
		const ease = springEasing();
		expect(ease(0)).toBe(0);
		expect(ease(1)).toBe(1);
		expect(ease(0.3)).toBeGreaterThan(0.5);
	});

	it('has the usual helpers', () => {
		expect(clamp(3)).toBe(1);
		expect(mix(10, 20, 0.5)).toBe(15);
		expect([smooth(0, 1, 2), smooth(1.5, 1, 2), smooth(3, 1, 2)]).toEqual([0, 0.5, 1]);
	});
});
