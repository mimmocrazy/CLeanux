/**
 * Phase 31L — direct unit coverage for `src/lib/homeMetrics.ts`, the pure math extracted out of
 * `HomeView.svelte`'s `$derived`/`$derived.by` bindings.
 *
 * Same style as `format.test.ts`: plain `expect(...)` against pure functions, no `render()`, no
 * store, no Tauri mocking — these functions take only their arguments.
 */
import { describe, expect, it } from 'vitest';
import {
	cleanupBytesFor,
	cleanupPartsFor,
	cleanupSegmentsFor,
	diskEmptyReasonFor,
	graphAreaFor,
	graphEndFor,
	graphPointsFor,
	primaryFilesystemFor,
	updatePartsFor,
	updateSegmentsFor,
	updatesCountFor
} from '../../src/lib/homeMetrics';
import type { CleanupReport, Filesystem, UpdateReport } from '../../src/lib/types';

function filesystem(overrides: Partial<Filesystem> & { mount_point: string }): Filesystem {
	return {
		source: '/dev/sda1',
		fs_type: 'ext4',
		medium_label: 'SSD',
		capacity: null,
		...overrides
	} as Filesystem;
}

function capacity(totalBytes: number, usedBytes: number) {
	return {
		total_bytes: totalBytes,
		used_bytes: usedBytes,
		available_bytes: totalBytes - usedBytes
	};
}

describe('graphPointsFor', () => {
	it('renders nothing for an empty or single-sample history', () => {
		expect(graphPointsFor([])).toBe('');
		expect(graphPointsFor([42])).toBe('');
	});

	it('spreads samples evenly across x and flips y for SVG', () => {
		const points = graphPointsFor([0, 100]);
		expect(points).toBe('0.0,30.0 100.0,0.0');
	});

	it('clamps out-of-range values into 0..100 before mapping to y', () => {
		const points = graphPointsFor([-50, 150]);
		expect(points).toBe('0.0,30.0 100.0,0.0');
	});
});

describe('graphAreaFor', () => {
	it('renders nothing for an empty points string', () => {
		expect(graphAreaFor('')).toBe('');
	});

	it('closes the polyline down to the baseline at both ends', () => {
		expect(graphAreaFor('0.0,30.0 100.0,0.0')).toBe('0,30 0.0,30.0 100.0,0.0 100,30');
	});
});

describe('graphEndFor', () => {
	it('is null with fewer than two samples', () => {
		expect(graphEndFor([])).toBeNull();
		expect(graphEndFor([50])).toBeNull();
	});

	it('is the newest sample, clamped, at the right edge', () => {
		expect(graphEndFor([10, 20, 80])).toEqual({ x: 100, y: 30 - (80 / 100) * 30 });
	});

	it('clamps an out-of-range newest sample', () => {
		expect(graphEndFor([10, 150])).toEqual({ x: 100, y: 0 });
		expect(graphEndFor([10, -50])).toEqual({ x: 100, y: 30 });
	});
});

function cleanupReport(overrides: Partial<CleanupReport> = {}): CleanupReport {
	return {
		cache: [],
		trash: [],
		apt_archives: [],
		...overrides
	} as CleanupReport;
}

describe('cleanupPartsFor', () => {
	it('is null with no report', () => {
		expect(cleanupPartsFor(null)).toBeNull();
	});

	it('sums size_bytes per category', () => {
		const report = cleanupReport({
			cache: [{ path: '/a', size_bytes: 100 } as never, { path: '/b', size_bytes: 50 } as never],
			trash: [{ path: '/c', size_bytes: 30 } as never],
			apt_archives: [{ path: '/d', size_bytes: 20 } as never]
		});
		expect(cleanupPartsFor(report)).toEqual({ cache: 150, trash: 30, packages: 20 });
	});

	it('is all zeroes for an empty-but-present report', () => {
		expect(cleanupPartsFor(cleanupReport())).toEqual({ cache: 0, trash: 0, packages: 0 });
	});
});

describe('cleanupBytesFor', () => {
	it('is null with no parts', () => {
		expect(cleanupBytesFor(null)).toBeNull();
	});

	it('sums the three parts', () => {
		expect(cleanupBytesFor({ cache: 150, trash: 30, packages: 20 })).toBe(200);
	});
});

describe('cleanupSegmentsFor', () => {
	it('is null with no parts, no bytes, or zero bytes', () => {
		expect(cleanupSegmentsFor(null, 200)).toBeNull();
		expect(cleanupSegmentsFor({ cache: 0, trash: 0, packages: 0 }, null)).toBeNull();
		expect(cleanupSegmentsFor({ cache: 0, trash: 0, packages: 0 }, 0)).toBeNull();
	});

	it('is each part as a fraction of the total', () => {
		expect(cleanupSegmentsFor({ cache: 150, trash: 30, packages: 20 }, 200)).toEqual({
			cache: 0.75,
			trash: 0.15,
			packages: 0.1
		});
	});
});

function updateReport(overrides: Partial<UpdateReport> = {}): UpdateReport {
	return {
		apt: [],
		snaps: [],
		flatpaks: [],
		...overrides
	} as UpdateReport;
}

describe('updatePartsFor', () => {
	it('is null with no report', () => {
		expect(updatePartsFor(null)).toBeNull();
	});

	it('counts pending updates per manager', () => {
		const report = updateReport({
			apt: [{} as never, {} as never],
			snaps: [{} as never],
			flatpaks: []
		});
		expect(updatePartsFor(report)).toEqual({ apt: 2, snap: 1, flatpak: 0 });
	});
});

describe('updatesCountFor', () => {
	it('is null with no parts', () => {
		expect(updatesCountFor(null)).toBeNull();
	});

	it('sums the three managers', () => {
		expect(updatesCountFor({ apt: 2, snap: 1, flatpak: 0 })).toBe(3);
	});
});

describe('updateSegmentsFor', () => {
	it('is null with no parts, no count, or zero count', () => {
		expect(updateSegmentsFor(null, 3)).toBeNull();
		expect(updateSegmentsFor({ apt: 0, snap: 0, flatpak: 0 }, null)).toBeNull();
		expect(updateSegmentsFor({ apt: 0, snap: 0, flatpak: 0 }, 0)).toBeNull();
	});

	it('is each manager as a fraction of the total', () => {
		expect(updateSegmentsFor({ apt: 2, snap: 1, flatpak: 0 }, 3)).toEqual({
			apt: 2 / 3,
			snap: 1 / 3,
			flatpak: 0
		});
	});
});

describe('primaryFilesystemFor', () => {
	it('is null with no filesystems, an empty list, or none measured', () => {
		expect(primaryFilesystemFor(null)).toBeNull();
		expect(primaryFilesystemFor([])).toBeNull();
		expect(primaryFilesystemFor([filesystem({ mount_point: '/' })])).toBeNull();
	});

	it('prefers root over every other mount', () => {
		const root = filesystem({ mount_point: '/', capacity: capacity(100, 50) });
		const home = filesystem({ mount_point: '/home', capacity: capacity(200, 10) });
		expect(primaryFilesystemFor([home, root])).toBe(root);
	});

	it('falls back to /home when root is not measured', () => {
		const home = filesystem({ mount_point: '/home', capacity: capacity(200, 10) });
		const data = filesystem({ mount_point: '/data', capacity: capacity(500, 10) });
		expect(primaryFilesystemFor([data, home])).toBe(home);
	});

	it('falls back to the largest measured mount when neither / nor /home qualify', () => {
		const small = filesystem({ mount_point: '/mnt/small', capacity: capacity(100, 10) });
		const large = filesystem({ mount_point: '/mnt/large', capacity: capacity(900, 10) });
		expect(primaryFilesystemFor([small, large])).toBe(large);
	});
});

describe('diskEmptyReasonFor', () => {
	it('distinguishes an unreadable mount table from an empty one from an unmeasured one', () => {
		expect(diskEmptyReasonFor(null)).toBe('Could not read the mount table.');
		expect(diskEmptyReasonFor([])).toBe('No ordinary filesystem to report.');
		expect(diskEmptyReasonFor([filesystem({ mount_point: '/' })])).toBe(
			'No filesystem reported its size. The Disk tab lists them.'
		);
	});
});
