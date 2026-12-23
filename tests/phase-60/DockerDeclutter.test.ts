/**
 * Phase 60 — one place to remove a container.
 *
 * Before this phase, an `exited`/`dead`/`created` container had two independent removal
 * surfaces: the live container list's own bulk-select toolbar (Phase 59), and a separate
 * "Exited containers" section folded into `DockerCleanupCard`'s "Reclaimable space" — its own
 * checkbox list, its own selection, feeding the same card's "Remove selected…" alongside
 * volumes and images. This regression test locks in that the second surface is gone for good:
 * a future phase reintroducing it would fail this test rather than silently duplicating the
 * removal path again. `docs/phases/phase-60.md` has the full rationale.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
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

describe('DockerCleanupCard — no second container-removal surface', () => {
	it('renders no "Exited containers" heading', () => {
		render(DockerCleanupCard, props());

		expect(screen.queryByText('Exited containers')).not.toBeInTheDocument();
	});

	it('renders exactly two section master checkboxes (Volumes, Images) — no third', () => {
		const { container } = render(DockerCleanupCard, props());

		// Build cache, Images, Volumes: three titled lists, but only the last two have a master
		// Select-All checkbox in their heading.
		expect(container.querySelectorAll('section > header input[type="checkbox"]')).toHaveLength(2);
	});

	it('calls onRequestRemove with exactly two lists (volumes, images), never a third', async () => {
		const p = props();
		const { component } = render(DockerCleanupCard, p);

		component.selectAllReclaimable();
		await tick();
		await fireEvent.click(screen.getByRole('button', { name: 'Remove selected…' }));

		expect(p.onRequestRemove).toHaveBeenCalledOnce();
		expect(p.onRequestRemove.mock.calls[0]).toHaveLength(2);
	});
});
