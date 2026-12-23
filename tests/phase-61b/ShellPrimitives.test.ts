/**
 * Phase 61B — the shell's new primitives: ActionBar, FilterBar, FootnoteBand, StatusCallout.
 *
 * Built in this phase and shown in the gallery; views adopt them in their own sub-phases
 * (61D–61F). What is pinned here is each one's contract, so adoption cannot quietly bend it:
 *
 * - ActionBar: absent at zero, says how many and how much, and holds the screen's verbs.
 * - FilterBar: search on the left, the caller's controls on the right.
 * - FootnoteBand: what a footnote marker means, said once at the foot of the page.
 * - StatusCallout: a tone in words as well as colour, and a retry only when one is offered.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';

import ActionBar from '../../src/lib/ActionBar.svelte';
import FilterBar from '../../src/lib/FilterBar.svelte';
import FootnoteBand from '../../src/lib/FootnoteBand.svelte';
import StatusCallout from '../../src/lib/StatusCallout.svelte';

function style(name: string): string {
	const source = readFileSync(join(process.cwd(), 'src/lib', name), 'utf8');
	return (source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
}

const snippet = (html: string) => createRawSnippet(() => ({ render: () => html }));
const verbs = snippet(
	'<span><button type="button" class="btn btn-secondary">Clear</button><button type="button" class="btn btn-danger">Delete…</button></span>'
);

describe('ActionBar', () => {
	it('is absent with nothing selected — no empty bar waiting at the bottom', () => {
		const { container } = render(ActionBar, { count: 0, children: verbs });

		expect(container.querySelector('.action-bar')).toBeNull();
		expect(screen.queryByRole('button')).toBeNull();
	});

	it('says how many, in the right number, and how much of the total', () => {
		render(ActionBar, { count: 3, noun: ['file', 'files'], size: '1.2 GB', total: '4.1 GB', children: verbs });

		const region = screen.getByRole('region', { name: 'Selection' });
		expect(region).toHaveTextContent('3 files selected');
		expect(region).toHaveTextContent('1.2 GB');
		expect(region).toHaveTextContent('of 4.1 GB');
	});

	it('uses the singular for one', () => {
		render(ActionBar, { count: 1, noun: ['file', 'files'], children: verbs });

		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('1 file selected');
	});

	it('announces the summary politely, so a changing selection is heard without stealing focus', () => {
		const { container } = render(ActionBar, { count: 2, children: verbs });

		expect(container.querySelector('.summary')).toHaveAttribute('aria-live', 'polite');
	});

	it('holds the verbs the screen passes, in the order it passes them', () => {
		render(ActionBar, { count: 2, children: verbs });

		expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Clear', 'Delete…']);
		// The destructive verb opens a confirmation, so it carries the ellipsis — and it is the
		// screen's red, at the moment of the verb, rather than a wall of red on every row.
		expect(screen.getByRole('button', { name: 'Delete…' })).toHaveClass('btn-danger');
	});

	it('draws no share when no total was given', () => {
		const { container } = render(ActionBar, { count: 2, children: verbs });

		expect(container.querySelector('.share')).toBeNull();
	});

	it('sticks to the foot of the scroll area, above the content and below menus', () => {
		const bar = style('ActionBar.svelte').match(/\.action-bar\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(bar).toMatch(/position:\s*sticky/);
		expect(bar).toMatch(/bottom:\s*var\(--space-3\)/);
		expect(bar).toMatch(/z-index:\s*var\(--z-sticky\)/);
	});

	it('arrives without motion under reduced motion', () => {
		expect(style('ActionBar.svelte')).toMatch(
			/prefers-reduced-motion: reduce\)\s*\{\s*\.action-bar\s*\{\s*animation:\s*none/
		);
	});
});

describe('FilterBar', () => {
	it('puts a labelled search first and the caller’s controls after it', () => {
		const { container } = render(FilterBar, {
			search: '',
			onSearch: () => {},
			searchLabel: 'Search applications',
			children: snippet('<button type="button">Auto-refresh</button>')
		});

		const search = screen.getByRole('searchbox', { name: 'Search applications' });
		const control = screen.getByRole('button', { name: 'Auto-refresh' });
		expect(search.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(container.querySelector('.controls')).toContainElement(control);
	});

	it('reports what was typed', async () => {
		const onSearch = vi.fn();
		render(FilterBar, { search: '', onSearch, searchLabel: 'Search applications' });

		await fireEvent.input(screen.getByRole('searchbox', { name: 'Search applications' }), {
			target: { value: 'firefox' }
		});
		expect(onSearch).toHaveBeenLastCalledWith('firefox');
	});

	it('draws no empty controls group when the caller has none', () => {
		const { container } = render(FilterBar, { search: '', onSearch: () => {}, searchLabel: 'Search' });

		expect(container.querySelector('.controls')).toBeNull();
	});
});

describe('FootnoteBand', () => {
	it('lists each note once, in order, as the notes of this page', () => {
		render(FootnoteBand, {
			notes: [
				{ mark: '1', text: 'Disk I/O is readable only for your own processes.' },
				{ mark: '2', text: 'Snap sizes exclude shared runtimes.' }
			]
		});

		const band = screen.getByRole('complementary', { name: 'Notes' });
		expect(band.querySelectorAll('li')).toHaveLength(2);
		expect(band).toHaveTextContent(/1\s*Disk I\/O is readable only for your own processes\./);
	});

	it('is absent when there is nothing to qualify', () => {
		render(FootnoteBand, { notes: [] });

		expect(screen.queryByRole('complementary')).toBeNull();
	});
});

describe('StatusCallout', () => {
	it.each([
		['info', 'status', 'Note'],
		['warn', 'status', 'Check first'],
		['error', 'alert', 'Error']
	] as const)('a %s callout is a %s, and names its tone in words', (tone, role, kind) => {
		render(StatusCallout, { tone, title: 'Scan incomplete' });

		const callout = screen.getByRole(role);
		expect(callout).toHaveClass(tone);
		expect(callout).toHaveTextContent(`${kind}Scan incomplete`);
	});

	it('offers a retry only when the caller can retry, and calls back', async () => {
		const onRetry = vi.fn();
		const { unmount } = render(StatusCallout, { tone: 'error', title: 'Could not read Docker' });
		expect(screen.queryByRole('button')).toBeNull();
		unmount();

		render(StatusCallout, { tone: 'error', title: 'Could not read Docker', onRetry });
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(onRetry).toHaveBeenCalledOnce();
	});

	it('carries no side stripe: the tone is the icon and the word, not an accent bar', () => {
		expect(style('StatusCallout.svelte')).not.toMatch(/border-left|::before/);
	});
});
