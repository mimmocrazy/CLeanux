import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toasts } from '../../src/lib/toasts.svelte';

describe('notifications', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		toasts.toasts = [];
	});
	afterEach(() => {
		toasts.toasts = [];
		vi.useRealTimers();
	});

	it('keeps an error until it is closed', () => {
		toasts.error('dnf could not work out what to do');
		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(toasts.toasts.map((t) => t.message)).toEqual(['dnf could not work out what to do']);
		toasts.remove(toasts.toasts[0].id);
		expect(toasts.toasts).toEqual([]);
	});

	it('lets a success go by itself', () => {
		toasts.success('Upgraded 1 item(s)');
		vi.advanceTimersByTime(4000);
		expect(toasts.toasts).toEqual([]);
	});

	it('says the same error once, however many times it is retried', () => {
		toasts.error('No network');
		toasts.error('Another problem');
		toasts.error('No network');
		expect(toasts.toasts.map((t) => t.message)).toEqual(['Another problem', 'No network']);
	});
});
