/**
 * Phase 31G, item 5 — `DiskView`'s "not scanning" Refresh control was still the legacy
 * `<button class="btn btn-primary">`, the one place in the app that hadn't moved onto the
 * shared `RefreshButton` component every other manual-refresh control already uses.
 *
 * Phase 61D: there is no in-view Refresh at all any more. Refresh is the page header's icon
 * button on every screen, and on Disk it calls the view's `rescan()` (wired in `App.svelte`
 * through `onReport`). What this file still pins is the original point — the Disk tab carries
 * no one-off filled Refresh of its own — plus the rule the old `disabled` encoded: nothing is
 * re-measured before a folder has been chosen.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DiskView from '../../src/lib/DiskView.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SOURCE = readFileSync(join(process.cwd(), 'src/lib/DiskView.svelte'), 'utf8');
const APP = readFileSync(join(process.cwd(), 'src/App.svelte'), 'utf8');

beforeEach(() => {
	invoke.mockReset();
	invoke.mockImplementation(() => new Promise(() => {}));
});

describe('the Disk tab has no Refresh of its own; the header’s drives it', () => {
	it('renders no Refresh button and no legacy .btn-primary', () => {
		const { container } = render(DiskView);

		expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
		expect(container.querySelector('.btn.btn-primary')).toBeNull();
		expect(SOURCE).not.toContain('RefreshButton');
	});

	it('exposes rescan(), and the shell offers it only once a folder has been chosen', () => {
		expect(SOURCE).toMatch(/export function rescan\(\)\s*\{\s*if \(root === UNSELECTED_ROOT/);
		expect(APP).toContain("if (tab === 'disk' && diskReport?.canRescan) {");
		expect(APP).toContain('run: () => diskView?.rescan()');
	});
});
