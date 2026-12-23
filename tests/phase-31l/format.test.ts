/**
 * Phase 31L — direct unit coverage for the `format.ts` exports Phase 1's `format.test.ts` left
 * untouched: `formatBytes`, `formatCount`, `formatLoad`, `formatIfaceKind`, `formatFrequency`,
 * `formatContainerCpu`, `containerExitCode`, `exitCodeVariant`, `socketTone`, `protocolTone`.
 *
 * Same style as `tests/phase-1/format.test.ts` — plain `expect(...)` against pure functions, no
 * rendering, no mocking.
 */
import { describe, expect, it } from 'vitest';
import {
	containerExitCode,
	exitCodeVariant,
	formatBytes,
	formatContainerCpu,
	formatCount,
	formatFrequency,
	formatIfaceKind,
	formatLoad,
	protocolTone,
	socketTone
} from '../../src/lib/format';

describe('formatBytes', () => {
	it('rejects negative and non-finite input', () => {
		expect(formatBytes(-1)).toBe('unknown');
		expect(formatBytes(Number.NaN)).toBe('unknown');
		expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('unknown');
	});

	it('renders sub-kilobyte counts in bytes', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(512)).toBe('512 B');
	});

	it('renders kilobytes with one decimal below 10, whole above', () => {
		expect(formatBytes(1536)).toBe('1.5 kB');
		expect(formatBytes(20 * 1024)).toBe('20 kB');
	});

	it('renders megabytes the same way', () => {
		expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
		expect(formatBytes(20 * 1024 * 1024)).toBe('20 MB');
	});

	it('renders gigabytes with one decimal always', () => {
		expect(formatBytes(2.3 * 1024 * 1024 * 1024)).toBe('2.3 GB');
	});
});

describe('formatCount', () => {
	it('renders a dash for null, undefined and non-finite values', () => {
		expect(formatCount(null)).toBe('—');
		expect(formatCount(undefined)).toBe('—');
		expect(formatCount(Number.NaN)).toBe('—');
	});

	it('groups thousands with commas', () => {
		expect(formatCount(1842)).toBe('1,842');
		expect(formatCount(0)).toBe('0');
	});

	it('rounds fractional counts', () => {
		expect(formatCount(12.6)).toBe('13');
	});
});

describe('formatLoad', () => {
	it('renders a dash for null, undefined and non-finite values', () => {
		expect(formatLoad(null)).toBe('—');
		expect(formatLoad(undefined)).toBe('—');
		expect(formatLoad(Number.NaN)).toBe('—');
	});

	it('renders two decimal places', () => {
		expect(formatLoad(0)).toBe('0.00');
		expect(formatLoad(1.5)).toBe('1.50');
		expect(formatLoad(12.345)).toBe('12.35');
	});
});

describe('formatIfaceKind', () => {
	it('names wifi and ethernet', () => {
		expect(formatIfaceKind('wifi')).toBe('Wi-Fi');
		expect(formatIfaceKind('ethernet')).toBe('Ethernet');
	});

	it('renders nothing for other, null and undefined', () => {
		expect(formatIfaceKind('other')).toBeNull();
		expect(formatIfaceKind(null)).toBeNull();
		expect(formatIfaceKind(undefined)).toBeNull();
	});
});

describe('formatFrequency', () => {
	it('renders a dash for null and non-finite values', () => {
		expect(formatFrequency(null)).toBe('—');
		expect(formatFrequency(Number.NaN)).toBe('—');
	});

	it('renders one decimal place with a GHz suffix', () => {
		expect(formatFrequency(3.4)).toBe('3.4 GHz');
		expect(formatFrequency(2)).toBe('2.0 GHz');
	});
});

describe('formatContainerCpu', () => {
	it('renders a dash for null, undefined and non-finite values', () => {
		expect(formatContainerCpu(null)).toBe('—');
		expect(formatContainerCpu(undefined)).toBe('—');
		expect(formatContainerCpu(Number.NaN)).toBe('—');
	});

	it('renders a flat 0% below the noise floor', () => {
		expect(formatContainerCpu(0)).toBe('0%');
		expect(formatContainerCpu(0.04)).toBe('0%');
	});

	it('keeps one decimal place under 10%', () => {
		expect(formatContainerCpu(0.05)).toBe('0.1%');
		expect(formatContainerCpu(9.9)).toBe('9.9%');
	});

	it('rounds to a whole percent at and above 10%', () => {
		expect(formatContainerCpu(10)).toBe('10%');
		expect(formatContainerCpu(142.7)).toBe('143%');
	});
});

describe('containerExitCode', () => {
	it('reads the code out of an Exited status line', () => {
		expect(containerExitCode('Exited (137) 3 hours ago')).toBe(137);
		expect(containerExitCode('Exited (0) 2 minutes ago')).toBe(0);
	});

	it('returns null for a status with no exit code', () => {
		expect(containerExitCode('Up 2 hours')).toBeNull();
		expect(containerExitCode('Created')).toBeNull();
	});
});

describe('exitCodeVariant', () => {
	it('treats null and zero as neutral', () => {
		expect(exitCodeVariant(null)).toBe('neutral');
		expect(exitCodeVariant(0)).toBe('neutral');
	});

	it('treats 137 (SIGKILL) as check-first, not danger', () => {
		expect(exitCodeVariant(137)).toBe('check-first');
	});

	it('treats every other non-zero code as danger', () => {
		expect(exitCodeVariant(1)).toBe('danger');
		expect(exitCodeVariant(255)).toBe('danger');
	});
});

describe('socketTone', () => {
	it('maps listen to open and established to active', () => {
		expect(socketTone('listen')).toBe('open');
		expect(socketTone('established')).toBe('active');
	});

	it('maps every other known state to transient', () => {
		expect(socketTone('time_wait')).toBe('transient');
		expect(socketTone('syn_sent')).toBe('transient');
	});

	it('gives an unrecognised (object-shaped) state no tone', () => {
		expect(socketTone({ unknown: 'made_up_state' } as unknown as Parameters<typeof socketTone>[0])).toBeUndefined();
	});
});

describe('protocolTone', () => {
	it('treats tcp and tcp6 as a stream', () => {
		expect(protocolTone('tcp')).toBe('stream');
		expect(protocolTone('tcp6')).toBe('stream');
	});

	it('treats everything else as a datagram', () => {
		expect(protocolTone('udp')).toBe('datagram');
		expect(protocolTone('udp6')).toBe('datagram');
	});
});
