/**
 * Phase 31M — master "Select All" tri-state controls for the two checkbox-multi-select lists
 * that did not already have one: `DpkgView`'s residual-config list, and each of
 * `DockerCleanupCard`'s sections (Volumes, Images — Phase 60 retired the card's third section,
 * Exited Containers, in favour of the live container list's own bulk-select; see
 * `docs/phases/phase-60.md`).
 *
 * `CleanupView.svelte` already had this pattern for its four sections (Cache, Trash, Apt
 * Archives, Dev Cache, Leftovers, Large Files) before this phase — see its own `KeyedSelection`
 * usage — so it needs no new coverage here.
 *
 * Both components reuse `Checkbox.svelte`'s existing `indeterminate` prop, unmodified: partial
 * selection draws the dash, full selection draws the tick, empty selection draws neither.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import DpkgView from '../../src/lib/DpkgView.svelte';
import DockerCleanupCard from '../../src/lib/DockerCleanupCard.svelte';
import type {
	Conffile,
	DanglingVolume,
	Reclaimable,
	ResidualPackage,
	UnusedImage
} from '../../src/lib/types';

function conffile(overrides: Partial<Conffile> = {}): Conffile {
	return { path: '/etc/example.conf', state: 'unmodified', size_bytes: 1024, ...overrides };
}

function pkg(overrides: Partial<ResidualPackage> = {}): ResidualPackage {
	return {
		name: 'example-package',
		architecture: 'amd64',
		selector: 'example-package:amd64',
		version: '1.2.3',
		summary: 'an example residual package',
		conffiles: [conffile()],
		info_files: [],
		bytes_on_disk: 1024,
		...overrides
	};
}

function dpkgProps(overrides: Record<string, unknown> = {}) {
	return {
		packages: [pkg({ name: 'first', selector: 'first:amd64' }), pkg({ name: 'second', selector: 'second:amd64' })],
		loading: false,
		onScan: vi.fn(),
		onRequestPurge: vi.fn(),
		...overrides
	};
}

describe('DpkgView — master Select All', () => {
	it('is unchecked and not indeterminate with nothing selected', () => {
		render(DpkgView, dpkgProps());

		const master = screen.getAllByRole('checkbox')[0] as HTMLInputElement;
		expect(master.checked).toBe(false);
		expect(master.indeterminate).toBe(false);
	});

	it('goes indeterminate after one of several rows is ticked', async () => {
		render(DpkgView, dpkgProps());

		const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
		await fireEvent.click(checkboxes[1]); // first row, not the master

		expect(checkboxes[0].indeterminate).toBe(true);
		expect(checkboxes[0].checked).toBe(false);
	});

	it('ticking the master selects every package and shows the full selected total', async () => {
		render(DpkgView, dpkgProps());

		const master = screen.getAllByRole('checkbox')[0];
		await fireEvent.click(master);

		// Phase 61C: the count is the selection bar's, which exists only while something is ticked.
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('2 packages selected');
		for (const box of screen.getAllByRole('checkbox') as HTMLInputElement[]) {
			expect(box.checked).toBe(true);
		}
	});

	it('clicking the master again while everything is selected clears the selection', async () => {
		render(DpkgView, dpkgProps());

		const master = screen.getAllByRole('checkbox')[0];
		await fireEvent.click(master);
		await fireEvent.click(master);

		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
		for (const box of screen.getAllByRole('checkbox') as HTMLInputElement[]) {
			expect(box.checked).toBe(false);
		}
	});

	it('is disabled when there is nothing to purge', () => {
		render(DpkgView, dpkgProps({ packages: [] }));

		expect(screen.queryByText('Removed but not purged')).not.toBeInTheDocument();
	});
});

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
		volumes: [volume(), volume({ name: 'vol-b' })],
		images: [image(), image({ id: 'sha256:0', dangling: true })],
		build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
		sizes_unknown: 0,
		...overrides
	};
}

function dockerProps(overrides: Record<string, unknown> = {}) {
	return {
		reclaimable: reclaimable(),
		loading: false,
		onScan: vi.fn(),
		onRequestRemove: vi.fn(),
		onRequestPrune: vi.fn(),
		...overrides
	};
}

describe('DockerCleanupCard — per-section master Select All', () => {
	it('gives each of Volumes and Images its own master checkbox, all unchecked at rest', () => {
		render(DockerCleanupCard, dockerProps());

		const volumesHeader = screen.getByText('Volumes nothing is using').closest('header')!;
		const imagesHeader = screen.getByText('Images nothing is using').closest('header')!;

		for (const header of [volumesHeader, imagesHeader]) {
			const master = header.querySelector('input[type="checkbox"]') as HTMLInputElement;
			expect(master.checked).toBe(false);
			expect(master.indeterminate).toBe(false);
		}
	});

	it('ticks every volume when the Volumes master is clicked, and leaves Images untouched', async () => {
		render(DockerCleanupCard, dockerProps());

		const volumesMaster = screen
			.getByText('Volumes nothing is using')
			.closest('header')!
			.querySelector('input[type="checkbox"]')!;
		await fireEvent.click(volumesMaster);

		expect(screen.getByText(/2 items selected/)).toBeInTheDocument();

		const imagesMaster = screen
			.getByText('Images nothing is using')
			.closest('header')!
			.querySelector('input[type="checkbox"]') as HTMLInputElement;
		expect(imagesMaster.checked).toBe(false);
	});

	it('leaves everything marked "Check first" alone when only what is safe is asked for', async () => {
		const { component } = render(DockerCleanupCard, dockerProps());

		component.selectAllSafe();
		await tick();

		// Phase 64: the one image with no name left. Volumes used to be ticked here too, under
		// rows that said "Check first".
		expect(screen.getByText(/1 item selected/)).toBeInTheDocument();
	});

	it('draws no section master when that section is empty', () => {
		render(DockerCleanupCard, dockerProps({ reclaimable: reclaimable({ volumes: [] }) }));

		const volumes = screen.getByRole('region', { name: 'Volumes nothing is using' });
		expect(within(volumes).queryByRole('checkbox')).toBeNull();
	});
});
