/**
 * Phase 61D — what the header says about Disk, Updates, Ports and Docker.
 *
 * Phase 64 turned the strip of labelled figures into one sentence under the title. The honesty
 * is the one the views keep, and it is what these tests hold on to:
 * - nothing measured yet is no sentence at all, never a row of zeros;
 * - a size the source could not report is counted beside the total, not folded into it as 0;
 * - a partial measurement says it is partial.
 */
import { describe, expect, it } from 'vitest';
import { diskLineFor, dockerLineFor, portsLineFor, updatesLineFor } from '../../src/lib/headerFigures';
import { formatBytes } from '../../src/lib/format';
import type { ContainerListing, Filesystem, Reclaimable, SocketScan, UpdateReport } from '../../src/lib/types';

function container(state: string, project: string | null) {
	return { id: Math.random().toString(16), name: 'c', image: 'i', state, status: '', ports: [], project, service: null, created_epoch: 0 };
}

describe('dockerLineFor', () => {
	const LISTING = {
		stacks: [
			{ project: 'shop', containers: [container('running', 'shop'), container('restarting', 'shop'), container('exited', 'shop')] },
			{ project: null, containers: [container('created', null)] },
		],
		unreadable: 0,
	} as unknown as ContainerListing;

	const RECLAIMABLE = {
		volumes: [
			{ name: 'a', driver: 'local', mountpoint: '/a', size_bytes: 1_000_000_000 },
			{ name: 'b', driver: 'local', mountpoint: '/b', size_bytes: null },
		],
		images: [{ id: 'x', tags: [], size_bytes: 500, shared_bytes: 200, exclusive_bytes: 300_000_000, dangling: true, created_epoch: 0 }],
		build_cache: { entries: [], reclaimable_bytes: 700_000_000, in_use_bytes: 0 },
		sizes_unknown: 1,
	} as unknown as Reclaimable;

	it('says nothing before anything was read', () => {
		expect(dockerLineFor(null, null)).toBeNull();
	});

	it('counts restarting as running, and promises no space it has not measured', () => {
		expect(dockerLineFor(LISTING, null)).toBe('2 of 4 containers running.');
	});

	it('says there are none as a measured fact', () => {
		expect(dockerLineFor({ stacks: [], unreadable: 0 } as unknown as ContainerListing, null)).toBe('No containers on this machine.');
	});

	it('sums only known sizes and names the unknown ones beside the figure', () => {
		expect(dockerLineFor(null, RECLAIMABLE)).toBe(`${formatBytes(2_000_000_000)} can be freed, plus 1 item of unknown size.`);
	});

	it('leaves the caveat out when every size is known', () => {
		expect(dockerLineFor(null, { ...RECLAIMABLE, sizes_unknown: 0 })).toBe(`${formatBytes(2_000_000_000)} can be freed.`);
	});
});

describe('diskLineFor', () => {
	const ROOT_FS = [
		{ mount_point: '/', source: '/dev/x', fs_type: 'ext4', capacity: { total_bytes: 400, available_bytes: 100, used_bytes: 300 } },
	] as unknown as Filesystem[];

	it('says nothing with neither a mount table nor a scan', () => {
		expect(diskLineFor(null, null)).toBeNull();
	});

	it('leaves out an unmeasured root rather than showing it as empty', () => {
		const unmeasured = [{ ...ROOT_FS[0], capacity: null }] as unknown as Filesystem[];
		expect(diskLineFor(unmeasured, null)).toBeNull();
	});

	it('says the free space from the mount table alone', () => {
		expect(diskLineFor(ROOT_FS, null)).toBe('100 B free of 400 B on this disk.');
	});

	it('marks a cancelled walk as a floor, not as the whole', () => {
		const summary = { disk_bytes: 10, apparent_bytes: 9, entries_seen: 1234 } as never;
		expect(diskLineFor(null, { summary, complete: false })).toBe('At least 10 B measured in 1,234 items.');
		expect(diskLineFor(null, { summary, complete: true })).toBe('10 B measured in 1,234 items.');
	});
});

describe('updatesLineFor', () => {
	const REPORT = {
		apt: [
			{ name: 'a', status: 'ready' },
			{ name: 'b', status: { phased: { percent: 40 } } },
			{ name: 'c', status: 'held_back' },
		],
		apt_available: true,
		snaps: [],
		snap_available: true,
		snap_schedule: { timer: null, last: null, next: null },
		flatpaks: [
			{ reference: 'x', installation: 'user' },
			{ reference: 'y', installation: 'system' },
		],
		flatpak_available: true,
		context: { index_age_seconds: 7200, unattended_upgrades: true, reboot_required: false, reboot_required_by: [] },
	} as unknown as UpdateReport;

	it('says nothing before the scan answers', () => {
		expect(updatesLineFor(null, 'apt')).toBeNull();
	});

	it('splits apt into ready, phased and held back — phased is not ready', () => {
		expect(updatesLineFor(REPORT, 'apt')).toBe(
			'3 packages to update: 1 ready, 1 still rolling out and 1 held back.'
		);
	});

	it('keeps Flatpak user and system installations apart', () => {
		expect(updatesLineFor(REPORT, 'flatpak')).toBe('2 Flatpaks to update. 1 system-wide, which asks for your password.');
	});

	it('says nothing for a manager that is not installed, or whose scan failed — never "up to date"', () => {
		expect(updatesLineFor({ ...REPORT, apt_available: false }, 'apt')).toBeNull();
		expect(updatesLineFor({ ...REPORT, apt_error: 'locked' } as UpdateReport, 'apt')).toBeNull();
		expect(updatesLineFor({ ...REPORT, snap_error: 'no snapd' } as UpdateReport, 'snap')).toBeNull();
		expect(updatesLineFor(REPORT, 'dnf')).toBeNull();
		expect(updatesLineFor(REPORT, 'pacman')).toBeNull();
	});

	it('says a scan that found nothing', () => {
		expect(updatesLineFor(REPORT, 'snap')).toBe('Nothing to update from snap.');
	});
});

describe('portsLineFor', () => {
	const scan = (unattributed: number) =>
		({ sockets: ['0.0.0.0:22', '127.0.0.1:631'].map((local, inode) => ({ protocol: 'tcp', local, remote: null, state: 'listen', uid: 0, inode, holders: [] })), summary: { total: 4, listening: 2, unattributed, unattributed_other_user: unattributed } }) as unknown as SocketScan;

	it('says nothing before the scan answers', () => {
		expect(portsLineFor(null)).toBeNull();
	});

	it('counts the main ports and every socket, and leaves who can reach them to the picture', () => {
		expect(portsLineFor(scan(0))).toBe('2 main ports open, 4 sockets in all.');
		// The unnamed ones are the line above the list, once, with the button that names them.
		expect(portsLineFor(scan(1))).toBe(portsLineFor(scan(0)));
	});
});
