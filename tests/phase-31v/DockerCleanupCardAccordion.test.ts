/**
 * Phase 31V — Docker Reclaimable Space's three sections become collapsible accordions.
 *
 * Volumes/Images used to be permanently expanded under a plain `<h4>` (a third section, Exited
 * containers, existed here too until Phase 60 retired it in favour of the live container list's
 * own bulk-select — see `docs/phases/phase-60.md`). This locks in the CleanupView.svelte-style
 * accordion behavior added in this phase: each section starts closed (`.section` without
 * `.open`), a `.chevron-toggle` button flips it open and rotates, and the header's own Select-All
 * checkbox still works without expanding the section — clicking it does not toggle `.open`.
 * Build cache has no chevron at all: it has no list. Phase 64: both lists start open, and the
 * heading itself is the button (`FoldGroup.svelte`).
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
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
		build_cache: { entries: [], reclaimable_bytes: 50_000_000, in_use_bytes: 10_000_000 },
		sizes_unknown: 0,
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		reclaimable: reclaimable(),
		loading: false,
		onScan: vi.fn(),
		onRequestRemove: vi.fn(),
		onRequestPrune: vi.fn(),
		...overrides
	};
}

describe('DockerCleanupCard — collapsible sections', () => {
	const region = (name: string) => screen.getByRole('region', { name });

	it('every list starts open', () => {
		render(DockerCleanupCard, props());

		for (const name of ['Images nothing is using', 'Volumes nothing is using']) {
			expect(region(name)).toHaveClass('open');
			expect(within(region(name)).getAllByRole('listitem')).toHaveLength(1);
		}
	});

	it('the chevron folds Volumes away, says so, and leaves Images alone', async () => {
		render(DockerCleanupCard, props());

		const toggle = screen.getByRole('button', { name: 'Volumes nothing is using' });
		expect(toggle).toHaveAttribute('aria-expanded', 'true');

		await fireEvent.click(toggle);

		expect(region('Volumes nothing is using')).not.toHaveClass('open');
		await vi.waitFor(() => expect(within(region('Volumes nothing is using')).queryByRole('listitem')).toBeNull());
		expect(toggle).toHaveAttribute('aria-expanded', 'false');
		expect(region('Images nothing is using')).toHaveClass('open');
	});

	it('a section with no items renders no chevron at all', () => {
		const { container } = render(
			DockerCleanupCard,
			props({ reclaimable: reclaimable({ volumes: [] }) })
		);

		expect(container.querySelectorAll('.fold-chevron')).toHaveLength(1);
	});

	it('Select-All in the header does not fold or unfold the section', async () => {
		render(DockerCleanupCard, props());

		await fireEvent.click(within(region('Volumes nothing is using')).getByRole('checkbox', { name: 'Select all' }));

		expect(region('Volumes nothing is using')).toHaveClass('open');
	});

	it('Build cache has a heading and one verb, and no chevron', () => {
		const { container } = render(DockerCleanupCard, props());

		const cache = region('Build cache');
		expect(cache.querySelector('.fold-chevron')).toBeNull();
		expect(within(cache).getByRole('button', { name: 'Prune build cache…' })).toBeInTheDocument();
		// The order of the slab above it, from the safest to somebody's data.
		expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
			'Build cache',
			'Images nothing is using',
			'Volumes nothing is using'
		]);
	});
});
