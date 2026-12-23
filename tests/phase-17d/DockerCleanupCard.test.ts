/**
 * Phase 17D — DockerCleanupCard retrofitted onto ScanResultRow.
 *
 * No dedicated test file existed before this phase (only indirect coverage through
 * DockerView.test.ts, which never renders this card's own markup). The badge mapping is the
 * behavior most worth locking in: volumes are uniformly Check First because a volume is
 * somebody's data with no per-item signal to say otherwise, while images use the daemon's
 * own `dangling` flag — untagged and unreferenced is Safe, anything still tagged is Check
 * First — rather than a guess dressed up as a fact.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import DockerCleanupCard from '../../src/lib/DockerCleanupCard.svelte';
import type { DanglingVolume, Reclaimable, UnusedImage } from '../../src/lib/types';

function volume(overrides: Partial<DanglingVolume> = {}): DanglingVolume {
	return {
		name: 'vol-a',
		driver: 'local',
		mountpoint: '/var/lib/docker/volumes/vol-a/_data',
		size_bytes: 104_857_600,
		...overrides
	};
}

function image(overrides: Partial<UnusedImage> = {}): UnusedImage {
	return {
		id: 'sha256:abcdef1234567890',
		tags: ['myapp:latest'],
		size_bytes: 500_000_000,
		shared_bytes: 0,
		exclusive_bytes: 500_000_000,
		dangling: false,
		created_epoch: 0,
		...overrides
	};
}

function reclaimable(overrides: Partial<Reclaimable> = {}): Reclaimable {
	return {
		volumes: [volume()],
		images: [image()],
		build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
		sizes_unknown: 0,
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		reclaimable: null,
		loading: false,
		onScan: vi.fn(),
		onRequestRemove: vi.fn(),
		onRequestPrune: vi.fn(),
		...overrides
	};
}

describe('DockerCleanupCard', () => {
	it('does not scan on its own', () => {
		const p = props();
		render(DockerCleanupCard, p);

		expect(p.onScan).not.toHaveBeenCalled();
		expect(screen.getByText(/Nothing measured yet/)).toBeInTheDocument();
	});

	it('scans on request', async () => {
		const p = props();
		render(DockerCleanupCard, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
		expect(p.onScan).toHaveBeenCalledOnce();
	});

	// Phase 64: a progress bar instead of a disabled button, so a second scan still cannot start.
	it('offers no scan button while scanning', () => {
		render(DockerCleanupCard, props({ loading: true }));

		expect(screen.getByRole('progressbar')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /scan/i })).toBeNull();
	});

	it('lists every volume individually', () => {
		render(
			DockerCleanupCard,
			props({
				reclaimable: reclaimable({ volumes: [volume(), volume({ name: 'vol-b' })] })
			})
		);

		expect(screen.getByText('vol-a')).toBeInTheDocument();
		expect(screen.getByText('vol-b')).toBeInTheDocument();
	});

	it('shows a dash rather than an invented size for a volume the daemon could not measure', () => {
		render(
			DockerCleanupCard,
			props({ reclaimable: reclaimable({ volumes: [volume({ size_bytes: null })] }) })
		);

		// The row and its group's total: neither is a zero.
		expect(screen.getAllByText('—')).toHaveLength(2);
	});

	it('marks every volume Check First — a volume is somebody\'s data', () => {
		render(
			DockerCleanupCard,
			props({
				reclaimable: reclaimable({
					volumes: [volume(), volume({ name: 'vol-b' })],
					images: []
				})
			})
		);

		expect(screen.getAllByText('Check first')).toHaveLength(2);
	});

	it('shows no badge for a dangling image (the safe case) and Check First for a tagged one', () => {
		render(
			DockerCleanupCard,
			props({
				reclaimable: reclaimable({
					volumes: [],
					images: [
						image({ id: 'sha256:dangling', tags: [], dangling: true }),
						image({ id: 'sha256:tagged', tags: ['keep:latest'], dangling: false })
					]
				})
			})
		);

		// Phase 31F: "Safe to Clean" no longer renders at all — only one Check First badge shows,
		// for the tagged image; the dangling one renders none.
		expect(screen.queryByText('🟢 Safe to Clean')).not.toBeInTheDocument();
		expect(screen.getByText('Check first')).toBeInTheDocument();
	});

	it('shows the shared-bytes note only for an image that shares layers with others', () => {
		render(
			DockerCleanupCard,
			props({
				reclaimable: reclaimable({
					volumes: [],
					images: [
						image({ id: 'sha256:shared', tags: ['a:latest'], shared_bytes: 200_000_000 }),
						image({ id: 'sha256:solo', tags: ['b:latest'], shared_bytes: 0 })
					]
				})
			})
		);

		expect(screen.getByText(/shared with other images/)).toBeInTheDocument();
	});

	it('offers no remove verb until something is selected', () => {
		render(DockerCleanupCard, props({ reclaimable: reclaimable() }));

		// Phase 61D: the verb lives in the selection bar, which is absent at zero.
		expect(screen.queryByRole('button', { name: 'Remove selected…' })).toBeNull();
	});

	it('requests removal of exactly the selected volumes and images, and removes nothing itself', async () => {
		const p = props({
			reclaimable: reclaimable({
				volumes: [volume({ name: 'vol-a' }), volume({ name: 'vol-b' })],
				images: [image({ id: 'sha256:one' }), image({ id: 'sha256:two' })]
			})
		});
		render(DockerCleanupCard, p);

		// Phase 31M added a master Select-All checkbox to each section header, ahead of its rows:
		// Phase 64 put Images first, as in the slab: index 0 is the Images master, 1/2 are its two
		// rows, 3 is the Volumes master, 4/5 its two rows.
		const checkboxes = screen.getAllByRole('checkbox');
		await fireEvent.click(checkboxes[4]); // vol-a
		await fireEvent.click(checkboxes[1]); // sha256:one

		await fireEvent.click(screen.getByRole('button', { name: 'Remove selected…' }));

		expect(p.onRequestRemove).toHaveBeenCalledOnce();
		const [volumes, images] = p.onRequestRemove.mock.calls[0] as [DanglingVolume[], UnusedImage[]];
		expect(volumes.map((v) => v.name)).toEqual(['vol-a']);
		expect(images.map((i) => i.id)).toEqual(['sha256:one']);
	});

	it('says plainly when nothing is unused, per category', () => {
		render(DockerCleanupCard, props({ reclaimable: reclaimable({ volumes: [], images: [] }) }));

		expect(screen.getByText('None. Every volume is attached to a container.')).toBeInTheDocument();
		expect(screen.getByText('None. Every image is behind a container.')).toBeInTheDocument();
	});

	it('disables build cache pruning when there is nothing reclaimable', () => {
		render(
			DockerCleanupCard,
			props({
				reclaimable: reclaimable({ build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 } })
			})
		);

		expect(screen.getByRole('button', { name: 'Prune build cache…' })).toBeDisabled();
	});

	it('prunes the build cache without a per-item preview, and says why', async () => {
		const p = props({
			reclaimable: reclaimable({
				build_cache: { entries: [], reclaimable_bytes: 50_000_000, in_use_bytes: 10_000_000 }
			})
		});
		render(DockerCleanupCard, p);

		expect(screen.getByText(/no way to delete one record, and no dry run/)).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Prune build cache…' }));
		expect(p.onRequestPrune).toHaveBeenCalledOnce();
	});
});
