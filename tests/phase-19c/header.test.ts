/**
 * Phase 19C — one page header on every screen, and a segmented control that behaves like one.
 *
 * Before this phase each view's title, subtitle, inner tabs and toolbar were emitted *inside*
 * the `{#key tab}` panel and inside the scroll container. Two consequences worth testing
 * against: scrolling a long list carried the title off the top of the window, and every tab
 * change re-mounted the whole header so the tabs faded out and back in under the pointer.
 *
 * The structural assertions read `App.svelte` rather than a rendered tree, because what they
 * are checking is *where* an element sits relative to the scroll container — which is a fact
 * about the markup, not about any one rendered state.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import InnerTabs from '../../src/lib/InnerTabs.svelte';
import PageHeader from '../../src/lib/PageHeader.svelte';

const app = readFileSync(resolve(__dirname, '../../src/App.svelte'), 'utf-8');
const innerTabsSource = readFileSync(
	resolve(__dirname, '../../src/lib/InnerTabs.svelte'),
	'utf-8'
);
const headerStyle =
	readFileSync(resolve(__dirname, '../../src/lib/PageHeader.svelte'), 'utf-8').match(
		/<style>([\s\S]*?)<\/style>/
	)?.[1] ?? '';

describe('PageHeader', () => {
	it('renders the section title as the page heading', () => {
		render(PageHeader, { props: { title: 'Disk', subtitle: 'Where the space went.' } });

		expect(screen.getByRole('heading', { level: 1, name: 'Disk' })).toBeInTheDocument();
		expect(screen.getByText('Where the space went.')).toBeInTheDocument();
	});

	it('renders without a subtitle', () => {
		render(PageHeader, { props: { title: 'Disk' } });

		expect(screen.getByRole('heading', { level: 1, name: 'Disk' })).toBeInTheDocument();
	});

	it('shows its bottom hairline only once the panel below has scrolled', () => {
		// A rule always drawn under the header is a line the eye stops reading; one that appears
		// when there is content above the fold says something true.
		expect(headerStyle).toMatch(/\.page-header\s*\{[^}]*border-bottom:\s*1px solid transparent/);
		expect(headerStyle).toMatch(
			/\.page-header\.scrolled\s*\{[^}]*border-bottom-color:\s*var\(--color-hairline\)/
		);
	});

	it('caps the subtitle at a readable measure', () => {
		expect(headerStyle).toMatch(/\.subtitle\s*\{[^}]*max-width:\s*\d+ch/);
	});
});

describe('the header does not scroll away', () => {
	it('sits outside the scrolling container in App.svelte', () => {
		const header = app.indexOf('<PageHeader');
		const scroller = app.indexOf('class="content"');

		expect(header).toBeGreaterThan(-1);
		expect(scroller).toBeGreaterThan(-1);
		expect(header).toBeLessThan(scroller);
	});

	it('sits outside the {#key tab} block, so a tab change does not re-mount it', () => {
		const header = app.indexOf('<PageHeader');
		const keyed = app.indexOf('{#key tab}');

		expect(keyed).toBeGreaterThan(-1);
		expect(header).toBeLessThan(keyed);
	});

	it('is the only thing that owns the title — no inline <h1> is left behind', () => {
		expect(app).not.toMatch(/<h1[\s>]/);
	});

	it('feeds the header from a subtitle lookup rather than an inline if-chain', () => {
		expect(app).toMatch(/const SUBTITLES:/);
	});

	it('tracks scroll position and hands it to the header', () => {
		expect(app).toMatch(/onscroll=/);
		expect(app).toMatch(/\{scrolled\}/);
	});
});

// Phase 61B: the segmented control became underline tabs — places, not a setting. The keyboard
// pattern above is unchanged; the four visual assertions below are rewritten from the thumb to
// the underline that replaced it.
describe('InnerTabs are underline tabs (a segmented control until Phase 61B)', () => {
	const TABS = [
		{ id: 'live', label: 'Live' },
		{ id: 'startup', label: 'Startup' },
		{ id: 'installed', label: 'Installed' }
	];

	it('is a tablist whose selected tab is the only focus stop', () => {
		render(InnerTabs, { props: { tabs: TABS, active: 'startup', onSelect: vi.fn() } });

		const tablist = screen.getByRole('tablist');
		const tabs = within(tablist).getAllByRole('tab');

		expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
			'false',
			'true',
			'false'
		]);
		expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
	});

	it('selects on click', async () => {
		const onSelect = vi.fn();
		render(InnerTabs, { props: { tabs: TABS, active: 'live', onSelect } });

		await fireEvent.click(screen.getByRole('tab', { name: 'Installed' }));

		expect(onSelect).toHaveBeenCalledWith('installed');
	});

	it('moves with the arrow keys and wraps at both ends', async () => {
		const onSelect = vi.fn();
		const view = render(InnerTabs, { props: { tabs: TABS, active: 'live', onSelect } });

		await fireEvent.keyDown(screen.getByRole('tab', { name: 'Live' }), { key: 'ArrowRight' });
		expect(onSelect).toHaveBeenLastCalledWith('startup');

		await fireEvent.keyDown(screen.getByRole('tab', { name: 'Live' }), { key: 'ArrowLeft' });
		expect(onSelect).toHaveBeenLastCalledWith('installed');

		view.unmount();
	});

	it('jumps to the ends with Home and End', async () => {
		const onSelect = vi.fn();
		render(InnerTabs, { props: { tabs: TABS, active: 'startup', onSelect } });

		await fireEvent.keyDown(screen.getByRole('tab', { name: 'Startup' }), { key: 'End' });
		expect(onSelect).toHaveBeenLastCalledWith('installed');

		await fireEvent.keyDown(screen.getByRole('tab', { name: 'Startup' }), { key: 'Home' });
		expect(onSelect).toHaveBeenLastCalledWith('live');
	});

	it('ignores keys that are not part of the pattern', async () => {
		const onSelect = vi.fn();
		render(InnerTabs, { props: { tabs: TABS, active: 'live', onSelect } });

		await fireEvent.keyDown(screen.getByRole('tab', { name: 'Live' }), { key: 'a' });

		expect(onSelect).not.toHaveBeenCalled();
	});

	it('renders one underline that travels, rather than a mark per tab', () => {
		render(InnerTabs, { props: { tabs: TABS, active: 'live', onSelect: vi.fn() } });

		const bar = screen.getByRole('tablist').querySelectorAll('.bar');
		expect(bar).toHaveLength(1);
		expect(bar[0].getAttribute('style')).toMatch(/transform: translateX\(/);
		expect(bar[0].getAttribute('aria-hidden')).toBe('true');
	});

	it('does not slide in from the left edge before it has been measured', () => {
		// `measured` gates both the bar's visibility and its transition; without it the bar would
		// animate from x=0 on first paint.
		expect(innerTabsSource).toMatch(/\.bar\s*\{[^}]*opacity:\s*0/);
		expect(innerTabsSource).not.toMatch(/\.bar\s*\{[^}]*transition:/);
		expect(innerTabsSource).toMatch(/\.bar\.measured\s*\{[^}]*transition:/);
	});

	it('is a hairline and an ink underline, with no tint on the active label', () => {
		const style = innerTabsSource.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

		expect(style).toMatch(/\.tabs\s*\{[^}]*border-bottom:\s*1px solid var\(--color-hairline\)/);
		expect(style).toMatch(/\.bar\s*\{[^}]*background:\s*var\(--color-ink\)/);
		expect(style).toMatch(/\.tab\.active\s*\{[^}]*color:\s*var\(--color-ink\)/);
		expect(style).not.toContain('--color-active');
		expect(style).not.toContain('rgba(');
	});

	it('stands still under prefers-reduced-motion', () => {
		const reduced =
			innerTabsSource.match(
				/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\t\}/
			)?.[1] ?? '';

		expect(reduced).toContain('.bar.measured');
		expect(reduced).toContain('transition: none');
	});
});
