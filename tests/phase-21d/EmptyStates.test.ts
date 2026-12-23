/**
 * Phase 21D — the density half: what the four scan-first views show before they have anything.
 *
 * These screens are the first thing a new user sees, and until this phase each of them said
 * "nothing scanned yet" in its own hand-written grey paragraph, centred in an otherwise blank
 * column. Four near-identical strings drifting apart independently is exactly the shape of
 * problem a shared component fixes, so the assertions below are about the *shared* part:
 * the same block, on a surface, filling the width it was given.
 *
 * What is deliberately **not** asserted is any button inside the empty state. `EmptyState`
 * never invents an action, and a test that expected one would push the next person to add one.
 * The Refresh control each view already owns lives in its toolbar, above the block.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import CleanupView from '../../src/lib/CleanupView.svelte';
import DiskView from '../../src/lib/DiskView.svelte';
import EmptyState from '../../src/lib/EmptyState.svelte';
import PortsView from '../../src/lib/PortsView.svelte';
import UpdatesView from '../../src/lib/UpdatesView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

/** Reads a component's own `<style>` block, since jsdom resolves no custom properties. */
function styleSource(name: string): string {
	const source = readFileSync(join(process.cwd(), `src/lib/${name}.svelte`), 'utf8');
	return (source.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	// Every one of these views mounts something on start-up — a socket scan, an availability
	// probe, `last_disk_scan`. A promise that never settles keeps each of them in the state
	// under test without any of them reaching a real backend.
	invoke.mockImplementation(() => new Promise(() => {}));
});

// -------------------------------------------------------------- the block itself

describe('the empty state is one block, not a stranded sentence', () => {
	it('fills the column it is in', () => {
		// The whole point of the pass. A centred paragraph half the width of the content area
		// reads as a note left on the screen; a surface that occupies the column belongs to it.
		const styles = styleSource('EmptyState');

		expect(styles).toMatch(/\.empty-state\s*{[^}]*width:\s*100%/);
		// Phase 64: straight on the canvas; it reaches out by the bleed and pads by the same, so
		// its words start on the headline's edge.
		expect(styles).toMatch(/\.empty-state\s*{[^}]*padding:\s*var\(--space-8\)\s+var\(--bleed\)/);
	});

	it('takes its vertical rhythm from the space scale and not from round numbers', () => {
		const styles = styleSource('EmptyState');
		const spacing = styles.match(/(?:gap|padding|margin-top):[^;]+;/g) ?? [];

		expect(spacing.length).toBeGreaterThan(0);
		for (const declaration of spacing) {
			expect(declaration).toMatch(/var\(--space-\d\)/);
		}
	});

	it('holds the sentence to a readable measure even though the block is full width', () => {
		expect(styleSource('EmptyState')).toMatch(/\.words\s*{[^}]*max-width:/);
	});

	it('shows a title and a description', () => {
		render(EmptyState, {
			props: { title: 'Nothing scanned yet', description: 'A scan only looks.' }
		});

		expect(screen.getByText('Nothing scanned yet')).not.toBeNull();
		expect(screen.getByText('A scan only looks.')).not.toBeNull();
	});

	it('renders without an icon, because not every caller has one', () => {
		const { container } = render(EmptyState, { props: { title: 'A', description: 'B' } });

		expect(container.querySelector('.mark')).toBeNull();
		expect(container.querySelector('.empty-state')).not.toBeNull();
	});

	it('hides the icon from the accessibility tree when there is one', () => {
		// It repeats the view's own header icon: announcing it would read the section name twice.
		const { container } = render(EmptyState, {
			props: { title: 'A', description: 'B', icon: EmptyState as never }
		});

		expect(container.querySelector('.mark')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('adds no action of its own', () => {
		// A screen with no data must not suggest that data exists, and a button this component
		// invented would be one nobody wired up.
		const { container } = render(EmptyState, { props: { title: 'A', description: 'B' } });

		expect(container.querySelector('.action')).toBeNull();
		expect(container.querySelectorAll('button')).toHaveLength(0);
	});
});

// ------------------------------------------------------------------ the four views

describe('every scan-first view uses it', () => {
	it('Ports, when its scan on mount produced nothing', async () => {
		// Ports is the one view that scans on mount, so its empty state is not the first thing
		// drawn — it is what remains when the scan came back with nothing to show. Driving it
		// there needs a rejected scan; a pending one leaves the progress bar up, which is
		// correct and is not what this test is about.
		invoke.mockRejectedValueOnce(new Error('no /proc/net'));
		const { container } = render(PortsView);

		await waitFor(() => expect(container.querySelector('.empty-state')).not.toBeNull());
		expect(screen.getByText('No sockets read yet')).not.toBeNull();
	});

	it('Updates, before anything has been looked up', () => {
		const { container } = render(UpdatesView);

		expect(container.querySelector('.empty-state')).not.toBeNull();
		expect(screen.getByText('Nothing scanned yet')).not.toBeNull();
	});

	it('Cleaner, before anything has been listed', () => {
		const { container } = render(CleanupView, {
			props: { section: 'cache', report: null, loading: false, onScan: vi.fn(), onRequestDelete: vi.fn() }
		});

		expect(container.querySelector('.empty-state')).not.toBeNull();
		expect(screen.getByText('Nothing scanned yet')).not.toBeNull();
	});

	it('Disk, before anything has been measured', () => {
		const { container } = render(DiskView);

		expect(container.querySelector('.empty-state')).not.toBeNull();
		// Phase 31Q: the copy changed from "Nothing measured yet" to an invitation to pick a
		// folder, since picking one now starts the scan on its own rather than needing Refresh.
		expect(screen.getByText('Select a folder to analyze')).not.toBeNull();
	});

	it('says what a scan costs rather than only that nothing happened', () => {
		render(CleanupView, {
			props: { section: 'cache', report: null, loading: false, onScan: vi.fn(), onRequestDelete: vi.fn() }
		});

		// The sentence has to earn the space the block now takes. "Nothing scanned yet" alone in
		// a full-width surface is a bigger version of the same stranded note.
		expect(screen.getByText(/removes nothing/i)).not.toBeNull();
	});

	it('leaves no view with its own hand-rolled empty rule', () => {
		// Four copies of `padding: 2rem 0; text-align: center` is how they drifted apart the
		// first time. If one comes back, this is where it is caught.
		for (const view of ['PortsView', 'UpdatesView', 'CleanupView', 'DiskView']) {
			expect(styleSource(view)).not.toMatch(/^\s*\.empty\s*{/m);
		}
	});
});
