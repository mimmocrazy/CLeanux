/** Phase 1 — rendering figures the way a person reads them. */
import { describe, expect, it } from 'vitest';
import {
	formatCpu,
	formatDuration,
	formatMemory,
	formatOrigin,
	formatProcessCount,
	secondsSinceStart
} from '../../src/lib/format';

describe('formatMemory', () => {
	it('keeps small figures in kilobytes', () => {
		expect(formatMemory(512)).toBe('512 kB');
	});

	it('switches to megabytes, with a decimal only where it helps', () => {
		expect(formatMemory(1536)).toBe('1.5 MB');
		expect(formatMemory(102_400)).toBe('100 MB');
	});

	it('renders the headline case from the requirements', () => {
		// "Claude — 7 processes, 1.2 GB"
		expect(formatMemory(1_258_291)).toBe('1.2 GB');
	});

	it('refuses to invent a number it does not have', () => {
		expect(formatMemory(Number.NaN)).toBe('unknown');
		expect(formatMemory(-1)).toBe('unknown');
	});
});

describe('formatProcessCount', () => {
	it('never says "1 processes"', () => {
		expect(formatProcessCount(1)).toBe('1 process');
		expect(formatProcessCount(7)).toBe('7 processes');
	});
});

describe('formatOrigin', () => {
	it('names where an application came from', () => {
		// Short, static labels by design: the row already carries the app's name and icon,
		// so the subtitle only needs to name the category, not repeat the snap/app ID too.
		expect(formatOrigin({ kind: 'snap', name: 'firefox' })).toBe('Snap');
		expect(formatOrigin({ kind: 'flatpak', app_id: 'com.obsproject.Studio' })).toBe('Flatpak');
		expect(formatOrigin({ kind: 'deb' })).toBe('System package');
		expect(formatOrigin({ kind: 'user' })).toBe('Installed');
		expect(formatOrigin({ kind: 'unknown' })).toBe('Unknown');
	});
});

describe('formatCpu', () => {
	it('shows a dash when usage has not been measured yet', () => {
		// Not the same statement as "idle": usage only exists as a difference between two
		// readings, so the first listing after start-up genuinely does not know.
		expect(formatCpu(null)).toBe('—');
	});

	it('shows zero for a process that is genuinely idle', () => {
		expect(formatCpu(0)).toBe('0%');
		expect(formatCpu(0.01)).toBe('0%');
	});

	it('keeps a decimal where it carries information', () => {
		expect(formatCpu(4.5)).toBe('4.5%');
		expect(formatCpu(42.4)).toBe('42%');
	});
});

describe('formatDuration', () => {
	it('says "just now" rather than counting seconds', () => {
		expect(formatDuration(5)).toBe('just now');
		expect(formatDuration(59)).toBe('just now');
	});

	it('reads the way a person would say it', () => {
		expect(formatDuration(60 * 42)).toBe('42m');
		expect(formatDuration(3600 * 3 + 60 * 12)).toBe('3h 12m');
		expect(formatDuration(3600 * 5)).toBe('5h');
		expect(formatDuration(86_400 * 2 + 3600 * 3)).toBe('2d 3h');
	});

	it('refuses to invent a duration it does not have', () => {
		expect(formatDuration(Number.NaN)).toBe('unknown');
		expect(formatDuration(-1)).toBe('unknown');
	});
});

describe('secondsSinceStart', () => {
	it('turns start ticks into an age using the machine boot time', () => {
		// Started 600s after a boot that happened 1000s ago, so it is 400s old.
		const boot = 1_000_000;
		const now = boot + 1000;

		expect(secondsSinceStart(60_000, boot, 100, now)).toBeCloseTo(400, 5);
	});

	it('reports nothing when the boot time is unknown', () => {
		// Better an em dash than an age counted from 1970.
		expect(Number.isNaN(secondsSinceStart(60_000, 0, 100))).toBe(true);
	});

	it('never reports a negative age', () => {
		const boot = 1_000_000;
		expect(secondsSinceStart(60_000, boot, 100, boot)).toBe(0);
	});
});
