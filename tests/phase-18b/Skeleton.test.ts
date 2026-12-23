/**
 * Phase 18B — the placeholder block.
 *
 * Its job is to hold the space a result is about to take, so the panel does not jump when the
 * result lands. Its other job is to stay out of the accessibility tree: a screen reader
 * announcing eight empty boxes is worse than silence, and the operation's real status belongs
 * to the ProgressBar caption, which is the live region.
 *
 * Phase 61B reshaped it like the lists it stands in for — ruled rows, a name bar and a figure bar
 * — so the row and the bar are separate elements now; the selectors below were rewritten in
 * place, and every claim is the one 18B made.
 */
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Skeleton from '../../src/lib/Skeleton.svelte';

describe('Skeleton', () => {
	it('is hidden from assistive technology', () => {
		const { container } = render(Skeleton);

		expect(container.querySelector('.skeleton')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('draws the number of rows asked for', () => {
		const { container } = render(Skeleton, { rows: 8 });

		expect(container.querySelectorAll('.row')).toHaveLength(8);
	});

	it('applies the requested row height, which is what reserves the space', () => {
		const { container } = render(Skeleton, { rows: 1, height: '3rem' });

		expect((container.querySelector('.row') as HTMLElement).style.height).toBe('3rem');
	});

	it('defaults to the list row height, so the result lands without moving the page', () => {
		const { container } = render(Skeleton, { rows: 1 });

		expect((container.querySelector('.row') as HTMLElement).style.height).toBe('var(--row-height)');
	});

	it('varies the row widths so the block reads as a list, not a slab', () => {
		const { container } = render(Skeleton, { rows: 4 });

		const widths = Array.from(container.querySelectorAll('.bar:not(.figure)')).map(
			(bar) => (bar as HTMLElement).style.width
		);
		expect(new Set(widths).size).toBeGreaterThan(1);
	});
});
