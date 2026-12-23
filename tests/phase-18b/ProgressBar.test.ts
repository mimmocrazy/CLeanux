/**
 * Phase 18B — the progress bar, and the number it refuses to invent.
 *
 * A disk scan does not know how many entries it will find until it has found them. A bar that
 * showed "37%" while that was true would be making a claim the program cannot support, which
 * is the same failure as a total that quietly omits an unreadable folder — just prettier. So
 * indeterminate is the default, determinate is opt-in, and a caller that half-knows its total
 * gets the honest mode rather than an extrapolation.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import ProgressBar from '../../src/lib/ProgressBar.svelte';

describe('ProgressBar', () => {
	it('is indeterminate by default and states no percentage', () => {
		render(ProgressBar, { label: 'Measuring disk usage' });

		const bar = screen.getByRole('progressbar', { name: 'Measuring disk usage' });
		expect(bar.getAttribute('aria-valuenow')).toBeNull();
		expect(bar.getAttribute('aria-valuemax')).toBeNull();
	});

	it('shows the caption as a live region, so the honest figures are the ones announced', () => {
		render(ProgressBar, {
			label: 'Measuring disk usage',
			caption: 'Measured 412,003 items, 31.2 GB so far…'
		});

		const caption = screen.getByText('Measured 412,003 items, 31.2 GB so far…');
		expect(caption.getAttribute('aria-live')).toBe('polite');
	});

	it('reports a real fraction when the caller genuinely knows the total', () => {
		render(ProgressBar, { label: 'Copying', value: 25, max: 100 });

		const bar = screen.getByRole('progressbar', { name: 'Copying' });
		expect(bar.getAttribute('aria-valuenow')).toBe('25');
		expect(bar.getAttribute('aria-valuemax')).toBe('100');
	});

	it('stays indeterminate when only one half of the total is known', () => {
		// A caller with a `value` and no `max` does not know the total, whatever it thinks.
		render(ProgressBar, { label: 'Measuring', value: 25 });

		expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull();
	});

	it('stays indeterminate rather than dividing by a zero total', () => {
		render(ProgressBar, { label: 'Measuring', value: 0, max: 0 });

		expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull();
	});

	it('never claims more than complete', () => {
		render(ProgressBar, { label: 'Copying', value: 900, max: 100 });

		// Phase 27 moved the determinate fill from an inline `width` to a `transform: scaleX(...)`
		// (DESIGN.md's transform-only rule for animated properties, since width triggers layout);
		// clamping to 100% is now a clamp on the scale factor, not on a percentage string.
		const fill = document.querySelector('.fill') as HTMLElement;
		expect(fill.style.transform).toBe('scaleX(1)');
	});
});
