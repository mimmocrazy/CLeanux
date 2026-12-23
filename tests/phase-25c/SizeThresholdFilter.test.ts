/**
 * Phase 25C — the size threshold for the "Large & Old Files" section.
 *
 * Phase 61C moved it from a chip row to a select in the page header's filter row. What it
 * offers and what it reports are unchanged: five 1024-based presets, and the exact byte value
 * of the one chosen.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SizeThresholdFilter from '../../src/lib/SizeThresholdFilter.svelte';

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe('SizeThresholdFilter', () => {
	it('shows the current threshold on a select named for what it sets', () => {
		render(SizeThresholdFilter, { minSizeBytes: 500 * MB, onChange: vi.fn() });

		expect(screen.getByRole('combobox', { name: 'Minimum file size' })).toHaveTextContent('500 MB');
		expect(screen.getByText('At least')).toBeInTheDocument();
	});

	it('offers every preset, with the current one selected', async () => {
		render(SizeThresholdFilter, { minSizeBytes: 500 * MB, onChange: vi.fn() });

		await fireEvent.click(screen.getByRole('combobox', { name: 'Minimum file size' }));

		const options = screen.getAllByRole('option');
		expect(options.map((option) => option.textContent?.trim())).toEqual([
			'100 MB',
			'250 MB',
			'500 MB',
			'1 GB',
			'2 GB'
		]);
		expect(screen.getByRole('option', { name: '500 MB' })).toHaveAttribute('aria-selected', 'true');
		expect(screen.getByRole('option', { name: '100 MB' })).toHaveAttribute('aria-selected', 'false');
	});

	it('reports the exact byte value of the preset chosen', async () => {
		const onChange = vi.fn();
		render(SizeThresholdFilter, { minSizeBytes: 100 * MB, onChange });

		await fireEvent.click(screen.getByRole('combobox', { name: 'Minimum file size' }));
		await fireEvent.click(screen.getByRole('option', { name: '1 GB' }));

		expect(onChange).toHaveBeenCalledWith(1 * GB);
	});

	it('shows 2 GB when that is the current threshold', () => {
		render(SizeThresholdFilter, { minSizeBytes: 2 * GB, onChange: vi.fn() });

		expect(screen.getByRole('combobox', { name: 'Minimum file size' })).toHaveTextContent('2 GB');
	});
});
