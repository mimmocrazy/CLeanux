/**
 * Phase 17D — the Safe/Check-First mapping, screen by screen.
 *
 * A badge is a safety claim made to someone who has not read the list. If one silently
 * flips, the app tells a user that deleting something is fine when it is not — the worst
 * bug this UI could ship, and one no type checker catches. So the mapping lives here as an
 * executable contract rather than only as a table in the phase document.
 *
 * Every mapping asserted below is grounded in a signal the backend already computes. Where
 * no such signal exists, the screen is uniform by construction, and that uniformity is
 * asserted too — so adding a per-item badge later has to be a deliberate change, not a
 * silent one.
 *
 * DockerCleanupCard's two mappings (volumes uniformly Check First, images keyed on the
 * daemon's `dangling` flag) are covered in DockerCleanupCard.test.ts alongside the rest of
 * that card's behaviour.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';
import DpkgView from '../../src/lib/DpkgView.svelte';
import FlatpakUnusedList from '../../src/lib/FlatpakUnusedList.svelte';
import SnapRevisionsList from '../../src/lib/SnapRevisionsList.svelte';
import type {
	CleanupItem,
	CleanupReport,
	Conffile,
	FlatpakReport,
	ResidualPackage,
	SnapRevision,
	UnusedRef
} from '../../src/lib/types';

const SAFE = '🟢 Safe to Clean';
const CHECK_FIRST = '🟡 Check First';

function conffile(overrides: Partial<Conffile> = {}): Conffile {
	return { path: '/etc/example.conf', state: 'unmodified', size_bytes: 1024, ...overrides };
}

function pkg(overrides: Partial<ResidualPackage> = {}): ResidualPackage {
	return {
		name: 'example-package',
		architecture: 'amd64',
		selector: 'example-package:amd64',
		version: '1.2.3',
		summary: 'an example residual package',
		conffiles: [conffile()],
		info_files: [],
		bytes_on_disk: 1024,
		...overrides
	};
}

function dpkgProps(packages: ResidualPackage[]) {
	return { packages, loading: false, onScan: vi.fn(), onRequestPurge: vi.fn() };
}

// Phase 61C: the row pill reads "Check first", the label the Spec Sheet's Cleaner uses (the
// emoji went with the old badge). The mapping it carries is unchanged, and the screens that are
// uniform by construction must show neither spelling.
const CHECK_FIRST_PILL = 'Check first';

describe('DpkgView badge mapping', () => {
	// Phase 31F: "Safe to Clean" no longer renders at all — the safe case is the default, not
	// news worth repeating on every row. The mapping itself (Safe vs. Check First) is unchanged;
	// what changed is only that the Safe half of it is now silent, so these assertions read as
	// "no badge shown" rather than "the safe badge shown".
	it('shows no badge when every configuration file is untouched (the safe case)', () => {
		render(DpkgView, dpkgProps([pkg({ conffiles: [conffile(), conffile({ path: '/etc/b.conf' })] })]));

		expect(screen.queryByText(SAFE)).not.toBeInTheDocument();
		expect(screen.queryByText(CHECK_FIRST_PILL)).not.toBeInTheDocument();
	});

	it('marks a package Check First when a configuration file has been edited', () => {
		render(DpkgView, dpkgProps([pkg({ conffiles: [conffile({ state: 'locally_modified' })] })]));

		expect(screen.getByText(CHECK_FIRST_PILL)).toBeInTheDocument();
		expect(screen.queryByText(SAFE)).not.toBeInTheDocument();
	});

	it('marks a package Check First when a configuration file could not be read', () => {
		// `ConffileState::Unreadable` exists precisely so the backend does not quietly assume
		// an uncomparable file is unmodified. Badging it Safe would put that assumption back
		// in the UI, one layer up, where nothing records it.
		render(DpkgView, dpkgProps([pkg({ conffiles: [conffile({ state: 'unreadable' })] })]));

		expect(screen.getByText(CHECK_FIRST_PILL)).toBeInTheDocument();
		expect(screen.queryByText(SAFE)).not.toBeInTheDocument();
	});

	it('says why an unreadable file is not cleared, rather than showing an unexplained badge', () => {
		render(DpkgView, dpkgProps([pkg({ conffiles: [conffile({ state: 'unreadable' })] })]));

		expect(screen.getByText(/no way to tell whether you edited it/i)).toBeInTheDocument();
	});

	it('keeps "already deleted" out of the warning — there is nothing left to lose', () => {
		render(DpkgView, dpkgProps([pkg({ conffiles: [conffile({ state: 'already_deleted' })] })]));

		expect(screen.queryByText(SAFE)).not.toBeInTheDocument();
		expect(screen.queryByText(CHECK_FIRST_PILL)).not.toBeInTheDocument();
	});

	it('classifies each package on its own conffiles, not on the list as a whole', () => {
		render(
			DpkgView,
			dpkgProps([
				pkg({ name: 'clean', selector: 'clean:amd64' }),
				pkg({
					name: 'edited',
					selector: 'edited:amd64',
					conffiles: [conffile({ state: 'locally_modified' })]
				})
			])
		);

		// The clean package renders no badge at all; only the edited one shows Check First.
		expect(screen.queryAllByText(SAFE)).toHaveLength(0);
		expect(screen.getAllByText(CHECK_FIRST_PILL)).toHaveLength(1);
	});
});

function ref(overrides: Partial<UnusedRef> = {}): UnusedRef {
	return {
		id: 'org.kde.Platform',
		branch: '5.15-25.08',
		installation: 'system',
		size_bytes: 974_300_000,
		...overrides
	};
}

describe('FlatpakUnusedList badge mapping', () => {
	it('shows no badge for any unused runtime, in both installations — Safe is the silent default', () => {
		// Unused means nothing references it. There is no per-ref risk signal to key on, and
		// inventing one would be decoration.
		const report: FlatpakReport = {
			user: [ref({ id: 'org.gnome.Platform', installation: 'user' })],
			system: [ref(), ref({ id: 'org.freedesktop.Platform' })]
		};
		render(FlatpakUnusedList, {
			available: true,
			report,
			loading: false,
			onScan: vi.fn(),
			onRequestClean: vi.fn()
		});

		expect(screen.queryAllByText(SAFE)).toHaveLength(0);
		expect(screen.queryByText(CHECK_FIRST)).not.toBeInTheDocument();
		expect(screen.queryByText(CHECK_FIRST_PILL)).not.toBeInTheDocument();
	});
});

function revision(overrides: Partial<SnapRevision> = {}): SnapRevision {
	return {
		name: 'brave',
		revision: '658',
		selector: 'brave:658',
		version: '1.92.143',
		channel: 'latest/stable',
		size_bytes: 211_050_496,
		is_active: false,
		...overrides
	};
}

describe('SnapRevisionsList badge mapping', () => {
	it('shows no badge for any old revision — the active one is never in this list, and Safe is silent', () => {
		render(SnapRevisionsList, {
			available: true,
			revisions: [revision(), revision({ revision: '657', selector: 'brave:657' })],
			totalBytes: 422_100_992,
			loading: false,
			onScan: vi.fn(),
			onRequestRemove: vi.fn()
		});

		expect(screen.queryAllByText(SAFE)).toHaveLength(0);
		expect(screen.queryByText(CHECK_FIRST)).not.toBeInTheDocument();
		expect(screen.queryByText(CHECK_FIRST_PILL)).not.toBeInTheDocument();
	});
});

function item(overrides: Partial<CleanupItem> = {}): CleanupItem {
	return {
		name: 'app-a',
		path: '/home/user/.cache/app-a',
		size_bytes: 1024,
		original_path: null,
		deleted_at: null,
		...overrides
	};
}

describe('CleanupView badge mapping', () => {
	it('shows no badge for any item across all three categories — Safe is silent', () => {
		const report: CleanupReport = {
			cache: [item(), item({ name: 'app-b', path: '/home/user/.cache/app-b' })],
			trash: [item({ name: 'old.txt', path: '/home/user/.local/share/Trash/files/old.txt' })],
			apt_archives: [item({ name: 'pkg.deb', path: '/var/cache/apt/archives/pkg.deb' })]
		};
		render(CleanupView, {
			section: 'cache',
			report,
			loading: false,
			onScan: vi.fn(),
			onRequestDelete: vi.fn()
		});

		// Phase 61C: every row is on screen without opening anything — and still carries no pill.
		expect(screen.getByText('pkg.deb')).toBeInTheDocument();
		expect(screen.queryAllByText(SAFE)).toHaveLength(0);
		expect(screen.queryByText(CHECK_FIRST)).not.toBeInTheDocument();
		expect(screen.queryByText(CHECK_FIRST_PILL)).not.toBeInTheDocument();
	});

	it('does not badge the apt-archives authentication requirement as a risk', () => {
		// Needing authentication is a privilege axis, not a safety one. Conflating them would
		// teach the user to read the yellow pill as "this needs a password".
		const report: CleanupReport = {
			cache: [],
			trash: [],
			apt_archives: [item({ name: 'pkg.deb', path: '/var/cache/apt/archives/pkg.deb' })]
		};
		render(CleanupView, {
			section: 'cache',
			report,
			loading: false,
			onScan: vi.fn(),
			onRequestDelete: vi.fn()
		});

		expect(screen.queryByText(SAFE)).not.toBeInTheDocument();
		expect(screen.getByText(/requires authentication/i)).toBeInTheDocument();
	});
});
