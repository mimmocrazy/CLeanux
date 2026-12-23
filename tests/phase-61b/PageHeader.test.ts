/**
 * Phase 61B — the Spec Sheet page header.
 *
 * The anatomy `PageHeader.svelte` documents: the title, one line under it with what the screen
 * measured, the screen's picture when it has one (Phase 64), and a quiet refresh — an icon
 * button with the time of the last reading, never a filled "Refresh" (which was the loudest
 * thing on every screen before this phase).
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import PageHeader from '../../src/lib/PageHeader.svelte';

const source = readFileSync(join(process.cwd(), 'src/lib/PageHeader.svelte'), 'utf8');
const style = (source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) =>
	style.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

describe('the title', () => {
	it('titles the page with one h1 and the line under it', () => {
		render(PageHeader, { props: { title: 'Cleaner', subtitle: 'What can be freed, and why.' } });

		expect(screen.getByRole('heading', { level: 1, name: 'Cleaner' })).toBeInTheDocument();
		expect(screen.getByText('What can be freed, and why.')).toBeInTheDocument();
	});

	it('leaves the section glyph to the rail, where it is lit on the same line', () => {
		const { container } = render(PageHeader, { props: { title: 'Home' } });

		expect(container.querySelector('.titles svg')).toBeNull();
	});

	it('leaves no empty line where nothing has been measured', () => {
		const { container } = render(PageHeader, { props: { title: 'Ports' } });

		expect(container.querySelector('.subtitle')).toBeNull();
	});
});

describe('the stage', () => {
	it('draws the screen\'s picture under the title, and leaves no gap on a screen without one', () => {
		const stage = createRawSnippet(() => ({ render: () => '<div data-testid="picture"></div>' }));
		const { container, rerender } = render(PageHeader, { props: { title: 'Cleaner', stage } });

		expect(container.querySelector('.stage [data-testid="picture"]')).not.toBeNull();
		return rerender({ title: 'Cleaner', stage: undefined }).then(() => expect(container.querySelector('.stage')).toBeNull());
	});
});

describe('refresh', () => {
	it('is an icon button named for the screen, and calls back', async () => {
		const onRefresh = vi.fn();
		render(PageHeader, { props: { title: 'Applications', onRefresh } });

		const button = screen.getByRole('button', { name: 'Refresh Applications' });
		expect(button).toHaveClass('btn-icon', 'btn-ghost');
		expect(button).not.toHaveClass('btn-primary');
		await fireEvent.click(button);
		expect(onRefresh).toHaveBeenCalledOnce();
	});

	it('is busy and disabled while a reading is in flight', () => {
		render(PageHeader, { props: { title: 'Applications', onRefresh: () => {}, refreshing: true } });

		const button = screen.getByRole('button', { name: 'Refresh Applications' });
		expect(button).toBeDisabled();
		expect(button).toHaveAttribute('aria-busy', 'true');
	});

	it('says when the figures were read, as a machine-readable time', () => {
		const updatedAt = new Date(2026, 9, 12, 14, 2);
		const { container } = render(PageHeader, { props: { title: 'Applications', onRefresh: () => {}, updatedAt } });

		const time = container.querySelector('.updated time');
		expect(time).toHaveAttribute('datetime', updatedAt.toISOString());
		expect(time?.textContent).toMatch(/14.02/);
	});

	it('shows neither the button nor a time on a screen with nothing to re-read', () => {
		const { container } = render(PageHeader, { props: { title: 'Home', updatedAt: new Date() } });

		expect(screen.queryByRole('button')).toBeNull();
		expect(container.querySelector('.updated')).toBeNull();
	});
});

describe('layout', () => {
	it('is a drag region, and keeps the window controls clear', () => {
		const { container } = render(PageHeader, { props: { title: 'Home' } });

		expect(container.querySelector('header')).toHaveAttribute('data-tauri-drag-region');
		expect(rule('.title-row')).toMatch(/padding-right:\s*var\(--titlebar-reserve\)/);
	});

	it('wraps the actions under the title on a narrow window instead of squeezing it', () => {
		expect(rule('.title-row')).toMatch(/flex-wrap:\s*wrap/);
		expect(rule('.titles')).toMatch(/flex:\s*1 1 \d+rem/);
	});
});
