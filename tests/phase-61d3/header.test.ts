/**
 * Phase 61D.3 — the page title below the window controls, and the header's rhythm.
 *
 * The developer's note: "updates sta nella stessa linea del semaforo… deve essere più in basso".
 * The controls keep a band of their own at the top of the frame and the title starts below it,
 * so nothing has to reserve room on the title's right any more. The rail's wordmark follows the
 * title down, and the header's three bands (title, figures, tabs) are 32px apart. Cleaner's
 * "Select all safe" acts on the list under the tabs, so it moved onto the tabs' row.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import InnerTabs from '../../src/lib/InnerTabs.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { NIGHT, ROOT, stripComments } from '../phase-61a/tokenSheet';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

function style(path: string): string {
	const raw = readFileSync(join(ROOT, path), 'utf8');
	return stripComments(raw.slice(raw.indexOf('<style>')));
}

function rule(css: string, selector: string): string {
	const match = css.match(new RegExp(`(^|[}\\s])${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
	if (!match) throw new Error(`no rule ${selector}`);
	return match[2];
}

const PAGE_HEADER = style('src/lib/PageHeader.svelte');
const NAV_RAIL = style('src/lib/NavRail.svelte');

describe('the title clears the window controls', () => {
	it('starts the header one controls band plus a step below the frame', () => {
		// The band is the controls' height plus the shell gutter above them.
		expect(NIGHT.get('--page-header-top')).toBe(
			'calc(var(--control-sm) + var(--shell-gutter) + var(--space-2))'
		);
	});

	it('reserves nothing on the title row’s right, since the controls are no longer on its line', () => {
		expect(NIGHT.get('--titlebar-reserve')).toBe('0px');
		expect(rule(PAGE_HEADER, '.title-row')).toMatch(/padding-right:\s*var\(--titlebar-reserve\)/);
	});

	it('starts the rail’s wordmark one step inside the rail, not pushed down to the title', () => {
		const brand = rule(NAV_RAIL, '.rail-brand');
		expect(brand).toMatch(/padding:\s*var\(--space-5\) var\(--space-4\) var\(--space-4\)/);
		expect(brand).not.toMatch(/--page-header-top/);
	});
});

describe('the header’s rhythm', () => {
	it('puts 24px between the title and what follows it', () => {
		// Phase 64: the figures are the sentence under the title now, so there is one gap, not two.
		expect(rule(PAGE_HEADER, '.title-row')).toMatch(/padding-bottom:\s*var\(--space-6\)/);
	});

	it('starts the content one step below the header', () => {
		const app = style('src/App.svelte');
		// Phase 64: the step scrolls away with the content instead of being padding a sticky head
		// has to reach over.
		expect(app).toMatch(/\n\tmain \{[^}]*--scroll-inset-top:\s*0px/);
		expect(app).toMatch(/\n\tmain::before \{[^}]*height:\s*var\(--space-4\)/);
	});
});

describe('InnerTabs’ end slot', () => {
	const tabs = [
		{ id: 'a', label: 'First' },
		{ id: 'b', label: 'Second' }
	];

	it('renders a control at the end of the tabs’ row, outside the tab list', () => {
		const end = createRawSnippet(() => ({ render: () => '<button type="button">Act on the list</button>' }));
		const { container } = render(InnerTabs, { props: { tabs, active: 'a', onSelect: () => {}, end } });

		const slot = container.querySelector('.tabs > .end');
		expect(slot).not.toBeNull();
		expect(within(slot as HTMLElement).getByRole('button', { name: 'Act on the list' })).toBeInTheDocument();
		expect(container.querySelector('[role="tablist"] .end')).toBeNull();
	});

	it('renders nothing there without one', () => {
		const { container } = render(InnerTabs, { props: { tabs, active: 'a', onSelect: () => {} } });
		expect(container.querySelector('.end')).toBeNull();
	});

	it('pushes the slot to the right edge', () => {
		expect(rule(style('src/lib/InnerTabs.svelte'), '.end')).toMatch(/margin-left:\s*auto/);
	});
});

describe('Cleaner’s "Select all safe"', () => {
	function preferences() {
		return {
			refresh_seconds: 0,
			sort_column: 'memory',
			sort_descending: true,
			show_system: false,
			system_overrides: {},
			onboarding_completed: true,
			ui_scale: 1.0,
			vitals_poll_ms: 5000,
			big_files_min_size_bytes: 100 * 1024 * 1024
		};
	}

	async function settle() {
		await vi.advanceTimersByTimeAsync(0);
	}

	async function openCleaner(tab?: string) {
		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Cleaner' }));
		if (tab) await fireEvent.click(screen.getByRole('tab', { name: tab }));
		await settle();
	}

	beforeEach(() => {
		vi.useFakeTimers();
		resetScanStores();
		invoke.mockReset();
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') return Promise.resolve(preferences());
			return Promise.resolve(null);
		});
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('sits on the tabs’ row on System & Trash, not on a row of its own', async () => {
		const { container } = render(App);
		await settle();
		await openCleaner();

		const row = container.querySelector('.tabs-row') as HTMLElement;
		expect(within(row).getByRole('button', { name: 'Select all safe' })).toBeInTheDocument();
		const filters = container.querySelector('.filters-row');
		expect(filters?.textContent ?? '').not.toMatch(/Select all safe/);
	});

	it('is disabled until there is a scan result to select from', async () => {
		render(App);
		await settle();
		await openCleaner();

		expect(screen.getByRole('button', { name: 'Select all safe' })).toBeDisabled();
	});

	it('leaves the other Cleaner tabs without it', async () => {
		render(App);
		await settle();
		await openCleaner('Large Files');

		expect(screen.queryByRole('button', { name: 'Select all safe' })).not.toBeInTheDocument();
	});
});
