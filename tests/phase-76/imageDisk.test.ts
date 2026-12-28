/**
 * Phase 76 — on an image-based system no disk is mounted on `/`: the one that matters is `/var`,
 * and the home folders are in it.
 */
import { describe, expect, it } from 'vitest';
import { diskLineFor } from '../../src/lib/headerFigures';
import { primaryFilesystemFor } from '../../src/lib/homeMetrics';
import { diskModelFor } from '../../src/lib/viz/diskModel';
import type { DiskScan, Filesystem } from '../../src/lib/types';

const disk = (mount_point: string, total_bytes: number) =>
	({ mount_point, source: '/dev/x', fs_type: 'ext4', medium_label: 'SSD', capacity: { total_bytes, used_bytes: total_bytes / 2, available_bytes: total_bytes / 2 } }) as unknown as Filesystem;
const SILVERBLUE = [disk('/boot', 20), disk('/boot/efi', 5), disk('/run/media/ada/Backup', 9000), disk('/var', 1000)];

const folder = (path: string, disk_bytes: number) => ({ path, name: path.split('/').pop(), disk_bytes, excluded_from_total: false });
const SCAN = {
	complete: true,
	summary: { root: '/var' },
	level: { children: [folder('/var/home', 200), folder('/var/lib', 150)] }
} as unknown as DiskScan;
const CACHE = [{ id: 'cache', label: 'App cache', items: [{ path: '/var/home/ann/.cache/app', size_bytes: 40 }] }];

describe('the disk of an image-based system', () => {
	it('is /var, not a larger one plugged in', () => {
		expect(primaryFilesystemFor(SILVERBLUE)?.mount_point).toBe('/var');
		expect(diskLineFor(SILVERBLUE, null)).toBe('500 B free of 1000 B on this disk.');
	});

	it('draws what can be freed in the home folder as part of it', () => {
		const model = diskModelFor(SILVERBLUE[3], SILVERBLUE, CACHE as never);
		expect(model?.bands.at(-1)).toMatchObject({ label: 'Can be freed', bytes: 40 });
	});

	it('gives its folders the names they have elsewhere', () => {
		const model = diskModelFor(SILVERBLUE[3], SILVERBLUE, CACHE as never, SCAN);
		expect(model?.bands.map((band) => [band.label, band.bytes])).toEqual([
			['Home folder', 160],
			['App and system data', 150],
			['Everything else', 150],
			['Can be freed', 40]
		]);
	});
});
