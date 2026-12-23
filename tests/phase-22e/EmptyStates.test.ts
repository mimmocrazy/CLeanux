/**
 * Phase 22E — the two empty states 21D missed, and the compact form they needed.
 *
 * 21D replaced four hand-written "nothing scanned yet" paragraphs with one `EmptyState`, and
 * stopped at the four *views*. Cleaner → Apps holds two **cards**, and both of them kept their
 * own grey sentence: `SnapRevisionsList` and `FlatpakUnusedList`. A card is a smaller object
 * than a view, so this is not simply the same block one level down — the full `--space-8` block
 * inside a sub-card would push its sibling off the fold to announce that nothing had happened
 * yet, and a bordered surface inside a bordered card is a box in a box.
 *
 * Hence `compact`: the same component, the same words-and-mark anatomy, at a card's scale and
 * without the surface the card already supplies. The assertions below are that the variant is a
 * variant — every value still off the space scale, no second implementation — and that neither
 * card kept a private `.empty` rule to fall back to.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import EmptyState from '../../src/lib/EmptyState.svelte';
import FlatpakUnusedList from '../../src/lib/FlatpakUnusedList.svelte';
import SnapRevisionsList from '../../src/lib/SnapRevisionsList.svelte';

/** Reads a component's own `<style>` block, since jsdom resolves no custom properties. */
function styleSource(name: string): string {
	const source = readFileSync(join(process.cwd(), `src/lib/${name}.svelte`), 'utf8');
	return (source.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
}

const snapProps = {
	available: true,
	revisions: null,
	totalBytes: 0,
	loading: false,
	onScan: vi.fn(),
	onRequestRemove: vi.fn()
};

const flatpakProps = {
	available: true,
	report: null,
	loading: false,
	onScan: vi.fn(),
	onRequestClean: vi.fn()
};

// ------------------------------------------------------------------------ the compact variant

describe('a card gets the same block at a card scale', () => {
	it('is one component with a variant, not a second implementation', () => {
		const styles = styleSource('EmptyState');

		// The full block is still the default: 21D's assertions about it stand.
		expect(styles).toMatch(/\.empty-state\s*{[^}]*padding:\s*var\(--space-8\)\s+var\(--bleed\)/);
		expect(styles).toMatch(/\.empty-state\.compact\s*{[^}]*padding:\s*var\(--space-5\)\s+var\(--bleed\)/);
	});

	it('takes its rhythm from the same scale the full block does', () => {
		// A compact variant that invented its own round numbers would be the drift 21D removed,
		// reintroduced at half the size.
		const compact = styleSource('EmptyState').match(/\.empty-state\.compact\s*{([^}]*)}/)?.[1] ?? '';
		const spacing = compact.match(/(?:gap|padding|margin-top):[^;]+;/g) ?? [];

		expect(spacing.length).toBeGreaterThan(0);
		for (const declaration of spacing) {
			expect(declaration).toMatch(/var\(--space-\d\)/);
		}
	});

	// Phase 61D.2: every empty state is a card, and one that sits inside another card goes
	// flat — the box-in-a-box rule this test has always held, now enforced by the stylesheet.
	it('draws no surface of its own, full or compact', () => {
		// Phase 64: nothing in a page sits on a card, so an empty list is words on the canvas too.
		for (const compact of [true, false]) {
			const { container, unmount } = render(EmptyState, { props: { title: 'A', description: 'B', compact } });
			const block = container.querySelector('.empty-state');
			expect(block?.classList.contains('compact')).toBe(compact);
			expect(block?.classList.contains('bleed')).toBe(true);
			for (const box of ['card', 'surface', 'well', 'ruled']) expect(block?.classList.contains(box)).toBe(false);
			unmount();
		}
		expect(styleSource('EmptyState')).not.toMatch(/\.empty-state[^{]*\{[^}]*(box-shadow|background|border)\s*:/);
	});

	// Phase 61D: standing alone in a view it was ruled like the rows it stands in for. Phase
	// 61D.2: it sits on a card like the list it stands in for, at the full scale rather than
	// the compact one.
	// Phase 61B: the disc behind the glyph is gone in both forms (a boxed icon is the generic
	// template's mark), so "do not leave a view-sized disc in a card" became "the glyph is smaller
	// in a card" — the claim is the same scale step, read off the icon size and its line box.
	it('shrinks the mark rather than leaving a view-sized glyph in a card', () => {
		const styles = styleSource('EmptyState');
		expect(readFileSync(join(process.cwd(), 'src/lib/EmptyState.svelte'), 'utf8')).toMatch(/size=\{compact \? 16 : 20\}/);
		expect(styles).toMatch(/\.compact\s+\.mark\s*{[^}]*height:\s*calc\(var\(--text-base\)/);
		expect(styles).not.toMatch(/\.mark\s*{[^}]*(background|border-radius)/);
	});

	it('invents no action in the compact form either', () => {
		const { container } = render(EmptyState, {
			props: { title: 'A', description: 'B', compact: true }
		});

		expect(container.querySelectorAll('button')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------- the two cards

describe('the two Cleaner cards use it', () => {
	it('Snap, before anything has been listed', () => {
		const { container } = render(SnapRevisionsList, { props: snapProps });

		expect(container.querySelector('.empty-state.compact')).not.toBeNull();
		expect(screen.getByText('Nothing scanned yet')).not.toBeNull();
	});

	// Phase 61C: only "nothing scanned yet" is an EmptyState block now. A scan in flight is a
	// progress bar, and "not installed" / "nothing found" are one plain line under the group head,
	// the way the Cleaner's other empty groups read — a result, not a placeholder.
	it('Snap says what a scan costs, not only that nothing has happened', () => {
		render(SnapRevisionsList, { props: snapProps });

		expect(screen.getByText(/removes nothing/i)).not.toBeNull();
	});

	it('Snap shows snapd being asked as progress, not as an empty list', () => {
		render(SnapRevisionsList, { props: { ...snapProps, loading: true } });

		expect(screen.getByRole('progressbar', { name: 'Asking snapd' })).not.toBeNull();
		expect(screen.queryByText('Nothing scanned yet')).toBeNull();
	});

	it('Snap, when snap is not installed at all', () => {
		const { container } = render(SnapRevisionsList, {
			props: { ...snapProps, available: false }
		});

		expect(container.querySelector('.empty-state')).toBeNull();
		expect(screen.getByText(/Snap is not installed/)).not.toBeNull();
	});

	it('Snap, when the scan found nothing being kept', () => {
		const { container } = render(SnapRevisionsList, {
			props: { ...snapProps, revisions: [] }
		});

		expect(container.querySelector('.empty-state')).toBeNull();
		expect(screen.getByText(/No old revisions/)).not.toBeNull();
	});

	it('Flatpak, before anything has been listed', () => {
		const { container } = render(FlatpakUnusedList, { props: flatpakProps });

		expect(container.querySelector('.empty-state.compact')).not.toBeNull();
		expect(screen.getByText('Nothing scanned yet')).not.toBeNull();
	});

	it('Flatpak says what a scan costs, not only that nothing has happened', () => {
		render(FlatpakUnusedList, { props: flatpakProps });

		expect(screen.getByText(/removes nothing/i)).not.toBeNull();
	});

	it('Flatpak shows flatpak being asked as progress, not as an empty list', () => {
		render(FlatpakUnusedList, { props: { ...flatpakProps, loading: true } });

		expect(screen.getByRole('progressbar', { name: 'Asking flatpak' })).not.toBeNull();
		expect(screen.queryByText('Nothing scanned yet')).toBeNull();
	});

	it('Flatpak, when flatpak is not installed at all', () => {
		const { container } = render(FlatpakUnusedList, {
			props: { ...flatpakProps, available: false }
		});

		expect(container.querySelector('.empty-state')).toBeNull();
		expect(screen.getByText(/Flatpak is not installed/)).not.toBeNull();
	});

	it('Flatpak, when neither installation has an unused runtime', () => {
		const { container } = render(FlatpakUnusedList, {
			props: { ...flatpakProps, report: { user: [], system: [] } }
		});

		expect(container.querySelector('.empty-state')).toBeNull();
		expect(screen.getByText(/No unused runtimes/)).not.toBeNull();
	});

	it('neither card starts a scan of its own from the empty block', () => {
		// Refresh is the page header's (Phase 61C). An `EmptyState` that grew a button would be a
		// second scan control nobody wired to anything.
		const scan = vi.fn();
		const { container } = render(SnapRevisionsList, { props: { ...snapProps, onScan: scan } });

		expect(container.querySelector('.empty-state button')).toBeNull();
		expect(scan).not.toHaveBeenCalled();
	});
});

// ------------------------------------------------------------------ the 21D guard, extended

describe('nothing grows a hand-rolled empty rule back', () => {
	it('holds for the four views 21D covered', () => {
		for (const view of ['PortsView', 'UpdatesView', 'CleanupView', 'DiskView']) {
			expect(styleSource(view)).not.toMatch(/^\s*\.empty\s*{/m);
		}
	});

	it('and now for the two cards 21D missed', () => {
		// Both of these carried `padding: var(--space-8) var(--space-4); text-align: center` —
		// the same rule the four views had, one level down, which is exactly how the four drifted
		// apart in the first place.
		for (const card of ['SnapRevisionsList', 'FlatpakUnusedList']) {
			expect(styleSource(card)).not.toMatch(/^\s*\.empty\s*{/m);
		}
	});
});
