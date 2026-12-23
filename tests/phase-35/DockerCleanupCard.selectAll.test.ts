/**
 * Phase 35 — DockerCleanupCard's "Select all" shortcut.
 *
 * Distinct from the existing "Select all safe items" (which deliberately skips a check-first,
 * still-tagged image): "Select all" ticks every volume and every image regardless of `dangling`
 * in one click. Fixture layout matches `tests/phase-17d`'s own checkbox-index convention: master
 * checkboxes are rendered ahead of their section's rows and stay in the DOM (only CSS-hidden)
 * whether or not the accordion section is open, so no section needs opening here — same as the
 * existing "requests removal of exactly the selected volumes and images" test in
 * `tests/phase-17d/DockerCleanupCard.test.ts`.
 *
 * Phase 64 moved both buttons beside the page's tabs (App.svelte), so the card is asked through
 * the two functions they call, and put Images ahead of Volumes, as in the slab.
 *
 * Phase 60 retired the card's third section (Exited Containers) in favour of the live container
 * list's own bulk-select — see `docs/phases/phase-60.md` — so this fixture is volumes/images only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/svelte';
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
		volumes: [volume(), volume({ name: 'vol-b' })],
		images: [
			image({ id: 'sha256:dangling', tags: [], dangling: true }),
			image({ id: 'sha256:tagged', tags: ['keep:latest'], dangling: false })
		],
		build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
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

// Fixed by the fixture above: 0 = Images master, 1-2 its two rows (dangling, tagged), 3 = Volumes
// master, 4-5 its two rows.
const IMAGES_MASTER = 0;
const TAGGED_IMAGE_ROW = 2;

describe('DockerCleanupCard — Select all', () => {
	it('puts both shortcuts beside the tabs', () => {
		const app = readFileSync(join(process.cwd(), 'src/App.svelte'), 'utf8');
		const end = app.slice(app.indexOf('{#snippet selectReclaimable()}'));
		expect(end).toMatch(/dockerView\?\.selectSafe\(\)[\s\S]*Select all safe[\s\S]*dockerView\?\.selectEverything\(\)[\s\S]*Select all/);
	});

	it('"Select all safe" leaves everything marked "Check first" unselected', async () => {
		const { component } = render(DockerCleanupCard, props());

		component.selectAllSafe();
		await tick();

		const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
		expect(checkboxes[TAGGED_IMAGE_ROW].checked).toBe(false);
		expect(checkboxes[IMAGES_MASTER].indeterminate).toBe(true);
		// A volume is somebody's data: no shortcut called "safe" ticks one.
		expect(checkboxes.slice(3).some((box) => box.checked)).toBe(false);
	});

	it('"Select all" ticks every volume and every image (tagged included)', async () => {
		const { component } = render(DockerCleanupCard, props());

		component.selectAllReclaimable();
		await tick();

		for (const box of screen.getAllByRole('checkbox')) {
			expect((box as HTMLInputElement).checked).toBe(true);
		}
	});
});
