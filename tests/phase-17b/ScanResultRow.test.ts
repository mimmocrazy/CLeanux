/**
 * Phase 17B — the shared row every cleanup-adjacent list (dpkg, Docker, Flatpak, snap,
 * cache/trash/apt-archives) will retrofit onto in Phase 17D. Covers every prop combination
 * those five screens actually need: checkbox present/absent, plain vs. composite label, all
 * three size states, badge present/absent, and the expandable-detail snippet.
 */
import { createRawSnippet } from 'svelte';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import ScanResultRow from '../../src/lib/ScanResultRow.svelte';

describe('ScanResultRow', () => {
	it('renders without a checkbox when checked is omitted (Flatpak\'s mode)', () => {
		render(ScanResultRow, { label: 'org.example.Runtime', size: { kind: 'unknown' } });

		expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
		expect(screen.getByText('org.example.Runtime')).toBeInTheDocument();
	});

	it('renders a checkbox and reports toggles when checked is provided', async () => {
		const onCheckedChange = vi.fn();
		render(ScanResultRow, {
			checked: false,
			onCheckedChange,
			label: 'brave',
			size: { kind: 'bytes', value: 1024 }
		});

		const checkbox = screen.getByRole('checkbox');
		expect(checkbox).not.toBeChecked();

		await fireEvent.click(checkbox);

		expect(onCheckedChange).toHaveBeenCalledWith(true);
	});

	it('renders a plain string label', () => {
		render(ScanResultRow, { label: 'simple-label', size: { kind: 'unknown' } });

		expect(screen.getByText('simple-label')).toBeInTheDocument();
	});

	it('renders a composite label with its primary and every part', () => {
		render(ScanResultRow, {
			label: { primary: 'brave', parts: ['1.92.143', 'revision 658'] },
			size: { kind: 'unknown' }
		});

		expect(screen.getByText('brave')).toBeInTheDocument();
		expect(screen.getByText('1.92.143')).toBeInTheDocument();
		expect(screen.getByText('revision 658')).toBeInTheDocument();
	});

	it('formats a bytes size', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'bytes', value: 1_048_576 } });

		expect(screen.getByText('1.0 MB')).toBeInTheDocument();
	});

	it('shows an em dash for an unknown size', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'unknown' } });

		expect(screen.getByText('—')).toBeInTheDocument();
	});

	it('shows literal text for a text size', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'text', value: 'database entry only' } });

		expect(screen.getByText('database entry only')).toBeInTheDocument();
	});

	it('shows no badge when none is passed', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'unknown' } });

		expect(screen.queryByText(/Safe to Clean/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Check first/)).not.toBeInTheDocument();
	});

	it('Phase 31F: shows no badge for "safe" — the safe case is the standard, not news worth repeating', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'unknown' }, badge: 'safe' });

		expect(screen.queryByText(/Safe to Clean/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Check first/)).not.toBeInTheDocument();
	});

	it('shows the check-first badge', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'unknown' }, badge: 'check-first' });

		expect(screen.getByText(/Check first/)).toBeInTheDocument();
	});

	it('shows an explanation when provided', () => {
		render(ScanResultRow, {
			label: 'item',
			size: { kind: 'unknown' },
			explanation: 'Why this is here.'
		});

		expect(screen.getByText('Why this is here.')).toBeInTheDocument();
	});

	it('shows a titleHint as "from {hint}"', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'unknown' }, titleHint: '/tmp/old' });

		expect(screen.getByText('from /tmp/old')).toBeInTheDocument();
	});

	it('hides the detail snippet until the disclosure toggle is clicked', async () => {
		const detail = createRawSnippet(() => ({
			render: () => `<p>hidden detail</p>`
		}));
		render(ScanResultRow, { label: 'item', size: { kind: 'unknown' }, detail });

		expect(screen.queryByText('hidden detail')).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Show details' }));

		expect(screen.getByText('hidden detail')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Hide details' })).toBeInTheDocument();
	});

	it('uses a custom discloseLabel when provided', async () => {
		const detail = createRawSnippet(() => ({ render: () => `<p>x</p>` }));
		render(ScanResultRow, {
			label: 'item',
			size: { kind: 'unknown' },
			detail,
			discloseLabel: (expanded: boolean) => (expanded ? 'Hide files (3)' : 'Show files (3)')
		});

		expect(screen.getByRole('button', { name: 'Show files (3)' })).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Show files (3)' }));

		expect(screen.getByRole('button', { name: 'Hide files (3)' })).toBeInTheDocument();
	});

	it('renders no disclosure button when no detail is passed', () => {
		render(ScanResultRow, { label: 'item', size: { kind: 'unknown' } });

		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});
});
