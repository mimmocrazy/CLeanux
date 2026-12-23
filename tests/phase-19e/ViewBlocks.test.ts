/**
 * Phase 19E — the restyled view blocks, asserted where the restyle changed behaviour rather
 * than only appearance.
 *
 * Three things are worth a regression test here:
 *
 * 1. **Startup rows identify the application.** An icon and a status are what make a
 *    list of `.desktop` files reviewable (Phase 61C retired the impact badge: it was guessed from
 *    words in the command line, which a status pill must never be); without them the user is being asked to approve
 *    something they cannot recognise. The row's own action stays a *button* on purpose — it
 *    opens a confirmation dialog, and `Switch.svelte` says a control that does that must not
 *    look like one that has already acted.
 * 2. **`DiskView` uses the in-app Select and keeps every caveat.** 18B's summary card moved
 *    into the header band, and in 61D into the page's footnotes; "moved" must not have meant
 *    "lost a sentence".
 * 3. **Clean Safe is a shortcut to the preview, never past it.** It is the one functional
 *    addition in this phase, so it is the one most worth pinning down. Phase 61C turned it into
 *    "Select all safe" in the header's filter row (`CleanupView.selectSafe()`): it now fills the
 *    shared selection, and the selection bar's "Delete…" is still the only way to the preview.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type {
	CleanupItem,
	CleanupReport,
	DiskEntry,
	DiskLevel,
	DiskScanSummary,
} from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const StartupView = (await import('../../src/lib/StartupView.svelte')).default;
const DiskView = (await import('../../src/lib/DiskView.svelte')).default;
const CleanupView = (await import('../../src/lib/CleanupView.svelte')).default;

const STARTUP_REPORT = {
	desktop: 'GNOME',
	autostart: [
		{
			id: 'nextcloud.desktop',
			name: 'Nextcloud',
			exec: '/usr/bin/nextcloud --background',
			icon: 'nextcloud',
			icon_data_uri: 'data:image/png;base64,AAAA',
			source: 'system',
			hidden: false,
			no_display: false,
			only_show_in: [],
			not_show_in: [],
		},
		{
			id: 'obscure.desktop',
			name: 'Obscure Helper',
			exec: '/usr/bin/obscure',
			icon: null,
			icon_data_uri: null,
			source: 'user',
			hidden: false,
			no_display: false,
			only_show_in: [],
			not_show_in: [],
		},
	],
	user_units: [],
	system_units: [],
	systemd_available: true,
	systemd_error: null,
};

describe('Startup rows identify the application they are about to change', () => {
	beforeEach(() => {
		resetScanStores();
		invoke.mockReset();
		invoke.mockImplementation((command: string) => {
			if (command === 'startup_available') return Promise.resolve(true);
			if (command === 'scan_startup') return Promise.resolve(STARTUP_REPORT);
			return Promise.resolve(null);
		});
	});

	it('renders the parsed icon when there is one and a monogram when there is not', async () => {
		// Phase 31S: StartupView split into 'startup'/'services' sub-tabs; these rows come from
		// AutostartList, which only renders under section === 'startup'.
		const { container } = render(StartupView, { props: { section: 'startup' } });

		await screen.findByText('Nextcloud');
		const rows = container.querySelectorAll('.entry');
		expect(rows).toHaveLength(2);

		// Real icon: the data URI the Rust side resolved from `Icon=`.
		expect(within(rows[0] as HTMLElement).getByRole('presentation')).toHaveAttribute(
			'src',
			'data:image/png;base64,AAAA'
		);
		// No icon on disk: a deterministic monogram rather than a blank square or a broken image.
		const monogram = (rows[1] as HTMLElement).querySelector('.initial');
		expect(monogram?.textContent).toBe('O');
	});

	it('shows a status on every row and keeps the row action a button', async () => {
		// Phase 31S: StartupView split into 'startup'/'services' sub-tabs; these rows come from
		// AutostartList, which only renders under section === 'startup'.
		const { container } = render(StartupView, { props: { section: 'startup' } });

		await screen.findByText('Nextcloud');
		const row = container.querySelector('.entry') as HTMLElement;
		expect(within(row).getByText(/^(enabled|disabled)$/)).toBeInTheDocument();
		expect(within(row).queryByText(/Impact$/)).toBeNull();

		// A switch reads as "this has happened". Disabling an autostart entry opens a
		// confirmation dialog first, so the control that starts it stays a button.
		expect(within(row).queryByRole('switch')).toBeNull();
		expect(within(row).getByRole('button')).toBeInTheDocument();
	});
});

function entry(name: string, path: string): DiskEntry {
	return {
		name,
		path,
		kind: 'directory',
		disk_bytes: 42_000_000_000,
		apparent_bytes: 43_000_000_000,
		entry_count: 12_400,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: 0,
	};
}

const LEVEL: DiskLevel = {
	entry: entry('u', '/home/u'),
	children: [],
	breadcrumb: [entry('u', '/home/u')],
};

const SUMMARY: DiskScanSummary = {
	root: '/home/u',
	disk_bytes: 42_000_000_000,
	apparent_bytes: 43_000_000_000,
	entries_seen: 12_400,
	unreadable_count: 2,
	unreadable_examples: ['/home/u/.gvfs'],
	crossed_mounts_skipped: ['/home/u/mnt'],
	hard_links_deduplicated: 17,
	cancelled: false,
};

describe('DiskView header band', () => {
	beforeEach(() => {
		resetScanStores();
		invoke.mockReset();
		invoke.mockImplementation((command: string) => {
			switch (command) {
				case 'last_disk_scan':
					return Promise.resolve({ summary: SUMMARY, level: LEVEL, complete: true });
				case 'disk_level':
					return Promise.resolve(LEVEL);
				case 'list_filesystems':
					return Promise.resolve([]);
				default:
					return Promise.resolve(null);
			}
		});
	});

	it('offers the folder choice through the in-app Select, not a native <select>', async () => {
		const { container } = render(DiskView);

		expect(container.querySelector('select')).toBeNull();
		expect(screen.getByRole('combobox')).toBeInTheDocument();
	});

	it('keeps every caveat from the summary on screen after the move into the footnotes', async () => {
		render(DiskView);

		// Phase 61D: the pills became footnotes — each sentence always visible, none dropped.
		const notes = await screen.findByRole('complementary', { name: 'Notes' });
		expect(within(notes).getByText(/2 folders could not be read/)).toBeInTheDocument();
		expect(within(notes).getByText(/on another filesystem/)).toBeInTheDocument();
		expect(within(notes).getByText(/17 files have more than one name/)).toBeInTheDocument();
		expect(within(notes).getByText(/apparent size/)).toBeInTheDocument();
	});

});

function cleanupItem(name: string, sizeBytes: number): CleanupItem {
	return {
		name,
		path: `/home/u/.cache/${name}`,
		size_bytes: sizeBytes,
		original_path: null,
		deleted_at: null,
	};
}

function cleanupReport(overrides: Partial<CleanupReport> = {}): CleanupReport {
	return {
		cache: [cleanupItem('thumbnails', 1024), cleanupItem('fontconfig', 2048)],
		trash: [],
		apt_archives: [],
		...overrides,
	};
}

describe('Clean Safe (Phase 61C: "Select all safe")', () => {
	function cleanupProps(overrides: Record<string, unknown> = {}) {
		return {
			section: 'cache' as const,
			report: cleanupReport(),
			loading: false,
			onScan: vi.fn(),
			onRequestDelete: vi.fn(),
			...overrides,
		};
	}

	function selectSafe(component: unknown) {
		flushSync(() => (component as { selectSafe: () => void }).selectSafe());
	}

	it('selects every Safe item, hands nothing to the preview, and deletes nothing itself', () => {
		const props = cleanupProps();
		const { component } = render(CleanupView, props);

		selectSafe(component);

		expect(screen.getByRole('checkbox', { name: /thumbnails/ })).toBeChecked();
		expect(screen.getByRole('checkbox', { name: /fontconfig/ })).toBeChecked();
		// It only selects: no preview was asked for, and nothing was invoked.
		expect(props.onRequestDelete).not.toHaveBeenCalled();
		expect(invoke).not.toHaveBeenCalledWith('delete_cleanup_items', expect.anything());
	});

	it('still reaches the deletion only through the preview, grouped per category', async () => {
		const props = cleanupProps({ report: cleanupReport({ trash: [cleanupItem('x', 1)] }) });
		const { component } = render(CleanupView, props);

		selectSafe(component);
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		// One group per category — each one its own request, with its own consequence said.
		expect(props.onRequestDelete).toHaveBeenCalledWith([
			{
				category: 'cache',
				items: [expect.objectContaining({ name: 'thumbnails' }), expect.objectContaining({ name: 'fontconfig' })],
			},
			{ category: 'trash', items: [expect.objectContaining({ name: 'x' })] },
		]);
		expect(screen.queryByRole('button', { name: /clean everything|clean all/i })).toBeNull();
	});

	it('selects nothing when nothing qualifies', () => {
		const { component } = render(CleanupView, cleanupProps({ report: cleanupReport({ cache: [] }) }));

		selectSafe(component);

		expect(screen.queryByRole('region', { name: 'Selection' })).toBeNull();
	});

	it('adds to what was ticked by hand rather than replacing it', async () => {
		const props = cleanupProps();
		const { component } = render(CleanupView, props);

		await fireEvent.click(screen.getByRole('checkbox', { name: /thumbnails/ }));
		selectSafe(component);

		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent(/2 items selected/);
	});
});
