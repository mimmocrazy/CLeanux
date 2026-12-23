/**
 * Phase 17B — the standalone filter/selection pill. Its first real consumer is
 * Toolbar.svelte's refresh-interval control in Phase 17C, replacing that control's
 * joined-fieldset segmented look with individually-clickable chips.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import FilterChip from '../../src/lib/FilterChip.svelte';

describe('FilterChip', () => {
	it('renders its label', () => {
		render(FilterChip, { label: 'Cache', active: false, onClick: vi.fn() });

		expect(screen.getByRole('button', { name: 'Cache' })).toBeInTheDocument();
	});

	it('reflects the active state via aria-pressed', () => {
		render(FilterChip, { label: 'Cache', active: true, onClick: vi.fn() });

		expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
	});

	it('reflects the inactive state via aria-pressed', () => {
		render(FilterChip, { label: 'Cache', active: false, onClick: vi.fn() });

		expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'false');
	});

	it('calls onClick when clicked', async () => {
		const onClick = vi.fn();
		render(FilterChip, { label: 'Cache', active: false, onClick });

		await fireEvent.click(screen.getByRole('button'));

		expect(onClick).toHaveBeenCalledOnce();
	});

	it('shows an optional trailing count', () => {
		render(FilterChip, { label: 'Cache', active: false, onClick: vi.fn(), count: 12 });

		expect(screen.getByRole('button', { name: 'Cache 12' })).toBeInTheDocument();
	});

	it('omits the count element entirely when not provided', () => {
		render(FilterChip, { label: 'Cache', active: false, onClick: vi.fn() });

		expect(screen.getByRole('button', { name: 'Cache' })).toBeInTheDocument();
	});
});
